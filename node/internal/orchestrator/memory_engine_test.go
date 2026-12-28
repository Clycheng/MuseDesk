package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

type scriptedSession struct {
	id         string
	bootstrap  string
	events     chan protocol.AgentEvent
	onSend     func(turn int, text string) []protocol.AgentEvent
	turnCount  int
	closed     bool
	mu         sync.Mutex
}

func (s *scriptedSession) NativeID() string { return s.id }
func (s *scriptedSession) Alive() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return !s.closed
}
func (s *scriptedSession) SendPrompt(_ context.Context, text string, _ ...driver.PromptAttachment) error {
	s.mu.Lock()
	s.turnCount++
	turn := s.turnCount
	s.mu.Unlock()
	evs := s.onSend(turn, text)
	go func() {
		for _, ev := range evs {
			s.events <- ev
		}
	}()
	return nil
}
func (s *scriptedSession) AnswerPermission(_ context.Context, _ string, _ bool) error { return nil }
func (s *scriptedSession) Interrupt(_ context.Context) error                         { return nil }
func (s *scriptedSession) Events() <-chan protocol.AgentEvent                        { return s.events }
func (s *scriptedSession) Close() error {
	s.mu.Lock()
	s.closed = true
	s.mu.Unlock()
	return nil
}

type scriptedDriver struct {
	id         protocol.EngineID
	mu         sync.Mutex
	openCount  int
	boots      []string
	resumes    []string
	prompts    []string
	sessions   []*scriptedSession
	turnScript func(openIdx, turn int, prompt string) []protocol.AgentEvent
}

func (d *scriptedDriver) ID() protocol.EngineID { return d.id }
func (d *scriptedDriver) Detect(_ context.Context) (protocol.EngineStatus, error) {
	return protocol.EngineStatus{Engine: d.id, Installed: true, LoggedIn: true}, nil
}
func (d *scriptedDriver) Quota(_ context.Context) (*protocol.EngineQuota, error) {
	return &protocol.EngineQuota{Engine: d.id, LoggedIn: true}, nil
}
func (d *scriptedDriver) OpenSession(_ context.Context, opts driver.SessionOptions) (driver.EngineSession, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.openCount++
	openIdx := d.openCount
	d.boots = append(d.boots, opts.BootstrapCtx)
	d.resumes = append(d.resumes, opts.ResumeID)
	nid := opts.ResumeID
	if nid == "" {
		nid = fmt.Sprintf("native-%s-%d", d.id, openIdx)
	}
	ss := &scriptedSession{
		id:        nid,
		bootstrap: opts.BootstrapCtx,
		events:    make(chan protocol.AgentEvent, 32),
		onSend: func(turn int, text string) []protocol.AgentEvent {
			d.mu.Lock()
			d.prompts = append(d.prompts, text)
			fn := d.turnScript
			d.mu.Unlock()
			if fn != nil {
				return fn(openIdx, turn, text)
			}
			return []protocol.AgentEvent{
				{Kind: "turn.started", TurnID: fmt.Sprintf("t_%d_%d", openIdx, turn)},
				{Kind: "message.delta", Delta: "收到。"},
				{Kind: "turn.completed", TurnID: fmt.Sprintf("t_%d_%d", openIdx, turn), Status: "completed"},
			}
		},
	}
	d.sessions = append(d.sessions, ss)
	return ss, nil
}

func TestDeterministicMemoryExtractionConstraintsDecisionsToolEvents(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	// Create 14 real Go files so working_set extraction computes SHA-256[:12] hashes and exercises the 12-item cap.
	for i := 1; i <= 14; i++ {
		rel := fmt.Sprintf("pkg/file_%02d.go", i)
		full := filepath.Join(wsDir, rel)
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(fmt.Sprintf("package pkg\nconst FileNum%d = %d\n", i, i)), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	orch := New("hst_mem", dataDir, wsDir, nil, nil, nil)
	defer orch.Close()

	a := orch.CreateAgent("架构师", "后端", protocol.EngineClaude, wsDir)
	dmID := "dm-" + a.ID

	longLog := "必须 " + strings.Repeat("日志内容很长", 50)
	userMsg := strings.Join([]string{
		"不要修改线上数据库 schema！",
		"Never touch production migrations.",
		"统一用 SQLite WAL 模式。",
		"We will use Go 1.26 for the daemon.",
		"```go\n// 禁止在代码块里误提取\n```",
		longLog,
	}, "\n")

	n := orch.extractMemoryFromUserMessage(dmID, "", userMsg, 2)
	if n != 2 {
		t.Fatalf("expected 2 extracted decision items (broad constraint regex disabled by P0-2), got %d", n)
	}

	// Tool dead end + working set + verified fact
	okFalse := false
	okTrue := true
	orch.extractMemoryFromToolEvent(dmID, "", a.ID, wsDir, protocol.AgentEvent{
		Kind:    "tool.completed",
		Name:    "bash",
		Summary: "go test ./pkg failed: undefined symbol in pkg/file_01.go",
		OK:      &okFalse,
	}, 3)

	// Touch 14 files across tool events -> cap auto working_set to 12 most recent
	for i := 1; i <= 14; i++ {
		orch.extractMemoryFromToolEvent(dmID, "", a.ID, wsDir, protocol.AgentEvent{
			Kind:    "tool.completed",
			Name:    "edit_file",
			Summary: fmt.Sprintf("updated pkg/file_%02d.go", i),
			OK:      &okTrue,
		}, 4+i)
	}

	// Verified test success fact
	orch.extractMemoryFromToolEvent(dmID, "", a.ID, wsDir, protocol.AgentEvent{
		Kind:    "tool.completed",
		Name:    "bash",
		Summary: "go test -race ./... PASS (all 12 packages)",
		OK:      &okTrue,
	}, 20)

	items, err := orch.Store().ListMemoryItems(dmID)
	if err != nil {
		t.Fatal(err)
	}

	counts := map[string]int{}
	var hasCNDecision, hasENDecision, hasDeadEnd, hasFact, hasHashedFile bool
	for _, it := range items {
		counts[it.Slot]++
		if strings.Contains(it.Content, "代码块里误提取") || strings.Contains(it.Content, "日志内容很长") {
			t.Fatalf("should skip fenced code blocks and >220 rune clauses, got %+v", it)
		}
		switch it.Slot {
		case "constraint":
			t.Fatalf("P0-2: broad keyword regex must not auto-extract constraints, got %+v", it)
		case "decision":
			if strings.Contains(it.Content, "统一用 SQLite WAL") {
				hasCNDecision = true
			}
			if strings.Contains(it.Content, "We will use Go 1.26") {
				hasENDecision = true
			}
		case "dead_end":
			if strings.Contains(it.Content, "工具 bash 失败") && it.Source == "tool_verified" {
				hasDeadEnd = true
			}
		case "working_set":
			if len(it.FileHash) == 12 && it.FilePath != "" {
				hasHashedFile = true
			}
		case "fact":
			if strings.Contains(it.Content, "go test -race") && it.Source == "tool_verified" {
				hasFact = true
			}
		}
	}

	if !hasCNDecision || !hasENDecision {
		t.Fatalf("missing user extracted decision items: cnD=%v enD=%v", hasCNDecision, hasENDecision)
	}
	if !hasDeadEnd || !hasFact || !hasHashedFile {
		t.Fatalf("missing tool extracted items: deadEnd=%v fact=%v hashedFile=%v", hasDeadEnd, hasFact, hasHashedFile)
	}
	if counts["working_set"] != maxAutoWorkingSetItems {
		t.Fatalf("expected working_set capped at %d, got %d", maxAutoWorkingSetItems, counts["working_set"])
	}
}

func TestCodeGroundedStalenessDetection(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()
	targetFile := filepath.Join(wsDir, "service.go")
	origBytes := []byte("package app\nfunc Version() string { return \"v1\" }\n")
	if err := os.WriteFile(targetFile, origBytes, 0o644); err != nil {
		t.Fatal(err)
	}

	orch := New("hst_stale", dataDir, wsDir, nil, nil, nil)
	defer orch.Close()

	a := orch.CreateAgent("开发", "后端", protocol.EngineCodex, wsDir)
	dmID := "dm-" + a.ID

	okTrue := true
	orch.extractMemoryFromToolEvent(dmID, "", a.ID, wsDir, protocol.AgentEvent{
		Kind:    "tool.completed",
		Name:    "write_file",
		Summary: "edited service.go",
		OK:      &okTrue,
	}, 2)

	// Initially fresh
	orch.refreshMemoryStaleness(dmID, wsDir)
	items, _ := orch.Store().ListMemoryItems(dmID)
	if len(items) != 1 || items[0].Stale || len(items[0].FileHash) != 12 {
		t.Fatalf("expected 1 fresh hashed working_set item, got %+v", items)
	}

	// Modify file on disk -> Stale flips to true
	if err := os.WriteFile(targetFile, []byte("package app\nfunc Version() string { return \"v2-changed\" }\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	orch.refreshMemoryStaleness(dmID, wsDir)
	items, _ = orch.Store().ListMemoryItems(dmID)
	if len(items) != 1 || !items[0].Stale {
		t.Fatalf("expected item to become stale after disk modification, got %+v", items)
	}

	// BuildAntiAmnesiaContext should annotate stale working_set entry
	boot := orch.BuildAntiAmnesiaContext(dmID, a.ID)
	if !strings.Contains(boot, "[文件已变更，请核实]") {
		t.Fatalf("expected stale warning annotation in bootstrap context, got:\n%s", boot)
	}

	// Restore original file -> Stale flips back to false
	if err := os.WriteFile(targetFile, origBytes, 0o644); err != nil {
		t.Fatal(err)
	}
	orch.refreshMemoryStaleness(dmID, wsDir)
	items, _ = orch.Store().ListMemoryItems(dmID)
	if len(items) != 1 || items[0].Stale {
		t.Fatalf("expected item staleness to clear when original hash restored, got %+v", items)
	}
}

func TestGroupAgentIdentityHeaderNeverLost(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	dClaude := &scriptedDriver{id: protocol.EngineClaude}
	dCodex := &scriptedDriver{id: protocol.EngineCodex}
	orch := New("hst_grp", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: dClaude,
		protocol.EngineCodex:  dCodex,
	}, nil, nil)
	defer orch.Close()

	a1 := orch.CreateAgent("前端小助手", "前端工程师", protocol.EngineClaude, wsDir)
	a2 := orch.CreateAgent("后端老张", "后端工程师", protocol.EngineCodex, wsDir)
	grp := orch.CreateGroup("联调群", []string{a1.ID, a2.ID}, a1.ID, wsDir)
	if grp == nil {
		t.Fatal("expected group created")
	}

	// Turn 1: fresh session -> <agent_identity> injected in BootstrapCtx
	orch.HandleUserMessage(context.Background(), grp.ID, "请分工完成登录页")
	if len(dClaude.boots) != 1 {
		t.Fatalf("expected 1 claude bootstrap, got %d", len(dClaude.boots))
	}
	boot := dClaude.boots[0]
	for _, want := range []string{
		"<agent_identity>",
		"You are 前端小助手 (Role: 前端工程师",
		"前端小助手 (前端工程师)",
		"后端老张 (后端工程师)",
		"Group Lead: 前端小助手 (前端工程师)",
		"NEVER impersonate",
	} {
		if !strings.Contains(strings.ToLower(boot), strings.ToLower(want)) {
			t.Fatalf("expected group bootstrap identity guard to contain %q, got:\n%s", want, boot)
		}
	}

	// Turn 2: resumed live group session -> <agent_identity> STILL prepended to prompt!
	orch.HandleUserMessage(context.Background(), grp.ID, "继续优化按钮交互")
	if len(dClaude.prompts) < 2 {
		t.Fatalf("expected 2 claude prompts, got %d", len(dClaude.prompts))
	}
	if !strings.Contains(dClaude.prompts[1], "<agent_identity>") || !strings.Contains(dClaude.prompts[1], "前端小助手") {
		t.Fatalf("expected resumed group turn prompt to include <agent_identity>, got:\n%s", dClaude.prompts[1])
	}
}

func TestBuildAntiAmnesiaContextStructureAndHeartbeat(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	orch := New("hst_ctx", dataDir, wsDir, nil, nil, nil)
	defer orch.Close()

	a := orch.CreateAgent("主程", "全栈架构", protocol.EngineClaude, wsDir)
	dmID := "dm-" + a.ID

	// Add user messages to form a verbatim timeline
	orch.appendMessage(dmID, MessageRecord{From: "user", Text: "必须保留原有 REST API 路径结构，绝对不能破坏旧客户端。", TS: 100})
	orch.appendMessage(dmID, MessageRecord{From: a.ID, Engine: protocol.EngineClaude, Text: "明白，保持路径兼容。", TS: 101})
	orch.appendMessage(dmID, MessageRecord{From: "user", Text: "定下来：认证统一用 JWT Cookie。", TS: 102})

	// Lock a constraint and populate remaining ledger slots
	_, _ = orch.Store().UpsertMemoryItem(storage.MemoryItem{
		ThreadID: dmID, Slot: "constraint", Content: "严禁在生产环境执行 DROP TABLE", Source: "user_locked", Locked: true, RefSeq: 2,
	})
	_, _ = orch.Store().UpsertMemoryItem(storage.MemoryItem{
		ThreadID: dmID, Slot: "dead_end", Content: "方案 A 的内存锁在多节点下失效", Source: "tool_verified", RefSeq: 3,
	})
	_, _ = orch.Store().UpsertMemoryItem(storage.MemoryItem{
		ThreadID: dmID, Slot: "cursor", Content: "已完成 Wave 1，正在接入 Wave 2A", Source: "user_explicit", RefSeq: 4,
	})

	boot := orch.BuildAntiAmnesiaContext(dmID, a.ID)
	for _, want := range []string{
		"<agent_identity>",
		"## Hard Constraints (NEVER VIOLATE)",
		"[LOCKED] [ref: seq 2] 严禁在生产环境执行 DROP TABLE",
		"## User Verbatim Timeline (Original Requirements & Corrections)",
		"必须保留原有 REST API 路径结构",
		"## Structured Working Memory Ledger (6 Slots)",
		"认证统一用 JWT Cookie",
		"方案 A 的内存锁在多节点下失效",
		"已完成 Wave 1，正在接入 Wave 2A",
		"## L2 Recent Hot Window",
		"## Virtual Memory Lazy Hydration Rule",
		fmt.Sprintf("musedesk_read_turn(threadId=%q, seq=N)", dmID),
		fmt.Sprintf("musedesk_get_working_memory(threadId=%q)", dmID),
	} {
		if !strings.Contains(boot, want) {
			t.Fatalf("expected BuildAntiAmnesiaContext to include %q, got:\n%s", want, boot)
		}
	}

	// Defense 1: Constraint Heartbeat triggers at >= 35% context usage and stays <= 600 runes
	orch.recordContextUsage(dmID, a.ID, protocol.EngineClaude, 80000, 200000, false) // 40%
	hb := orch.buildConstraintHeartbeat(dmID)
	if !strings.Contains(hb, "<active_constraints_heartbeat>") || !strings.Contains(hb, "[LOCKED] 严禁在生产环境执行 DROP TABLE") {
		t.Fatalf("expected constraint heartbeat block, got:\n%s", hb)
	}
	if utf8.RuneCountInString(hb) > 600 {
		t.Fatalf("expected constraint heartbeat <= 600 runes, got %d", utf8.RuneCountInString(hb))
	}
}

func TestManualAndAutoSafePointHandoffLifecycle(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	var mu sync.Mutex
	var emitted []protocol.Envelope
	dClaude := &scriptedDriver{
		id: protocol.EngineClaude,
		turnScript: func(openIdx, turn int, _ string) []protocol.AgentEvent {
			ctxTokens := 40000
			// On session #2 turn #8, report 88% real context occupancy to satisfy >=85% & >=8 turns!
			if openIdx == 2 && turn >= 8 {
				ctxTokens = 176000
			}
			return []protocol.AgentEvent{
				{Kind: "turn.started", TurnID: fmt.Sprintf("t_%d_%d", openIdx, turn)},
				{Kind: "usage.updated", Engine: protocol.EngineClaude, ContextTokens: ctxTokens, ContextWindow: 200000},
				{Kind: "message.delta", Delta: fmt.Sprintf("回复 #%d-%d", openIdx, turn)},
				{Kind: "turn.completed", TurnID: fmt.Sprintf("t_%d_%d", openIdx, turn), Status: "completed"},
			}
		},
	}

	orch := New("hst_ho", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: dClaude,
	}, nil, func(env protocol.Envelope) {
		mu.Lock()
		emitted = append(emitted, env)
		mu.Unlock()
	})
	defer orch.Close()

	a := orch.CreateAgent("全栈助手", "全栈", protocol.EngineClaude, wsDir)
	dmID := "dm-" + a.ID

	// Explicitly lock a user constraint so handoff carries it forward.
	_, _ = orch.Store().UpsertMemoryItem(storage.MemoryItem{
		ThreadID: dmID,
		Slot:     "constraint",
		Content:  "必须保持零外部依赖，不要引入 Redis。",
		Source:   "user_locked",
		Locked:   true,
	})
	// Turn 1: establishes native session #1
	orch.HandleUserMessage(context.Background(), dmID, "开始推进第一步")
	if dClaude.openCount != 1 {
		t.Fatalf("expected 1 session opened, got %d", dClaude.openCount)
	}
	th := orch.getThread(dmID)
	if th.NativeRefs["claude"] == "" {
		t.Fatalf("expected native ref recorded before handoff")
	}

	// Manual handoff: evicts old session, clears NativeRefs, creates Epoch #2, emits [[MUSEDESK_HANDOFF]] card
	if err := orch.PerformContextHandoff(context.Background(), dmID, a.ID, "manual"); err != nil {
		t.Fatalf("PerformContextHandoff failed: %v", err)
	}

	if dClaude.sessions[0].Alive() {
		t.Fatalf("expected old session to be closed/evicted on handoff")
	}
	th = orch.getThread(dmID)
	if th.NativeRefs["claude"] != "" {
		t.Fatalf("expected NativeRefs cleared after handoff, got %q", th.NativeRefs["claude"])
	}
	epochs, err := orch.Store().ListSessionEpochs(dmID, 10)
	if err != nil || len(epochs) != 1 || epochs[0].EpochNum != 2 || epochs[0].Reason != "manual" {
		t.Fatalf("expected 1 SessionEpoch (epochNum=2, reason=manual), got %+v", epochs)
	}

	// Verify [[MUSEDESK_HANDOFF]] JSON payload in thread messages
	lastMsg := th.Messages[len(th.Messages)-1]
	if !strings.HasPrefix(lastMsg.Text, handoffMarkerPrefix) {
		t.Fatalf("expected [[MUSEDESK_HANDOFF]] divider message, got %q", lastMsg.Text)
	}
	var card map[string]any
	if err := json.Unmarshal([]byte(strings.TrimPrefix(lastMsg.Text, handoffMarkerPrefix)), &card); err != nil {
		t.Fatalf("invalid handoff divider JSON: %v", err)
	}
	if card["fromEpoch"].(float64) != 1 || card["toEpoch"].(float64) != 2 {
		t.Fatalf("unexpected epoch transition in card: %+v", card)
	}
	afterPct := card["afterPercent"].(float64)
	if afterPct < 5 || afterPct > 15 {
		t.Fatalf("expected post-handoff afterPercent in [5..15], got %v", afterPct)
	}

	// Backdate manual handoff timestamp by 25 minutes to satisfy >=20m cooldown once >=8 turns complete.
	if cfg, err := orch.Store().GetThreadMemoryConfig(dmID); err == nil {
		cfg.LastHandoffAt = time.Now().Add(-25 * time.Minute).UnixMilli()
		_ = orch.Store().SaveThreadMemoryConfig(cfg)
	}

	// Next 7 turns on session #2 must NOT trigger auto handoff (<8 completed turns).
	for i := 1; i <= 7; i++ {
		orch.HandleUserMessage(context.Background(), dmID, fmt.Sprintf("继续推进第 %d 步", i+1))
	}
	if dClaude.openCount != 2 {
		t.Fatalf("expected brand-new session #2 opened after handoff, got openCount=%d", dClaude.openCount)
	}
	if dClaude.resumes[1] != "" {
		t.Fatalf("expected clean ResumeID on fresh post-handoff session, got %q", dClaude.resumes[1])
	}
	if !strings.Contains(dClaude.boots[1], "必须保持零外部依赖") {
		t.Fatalf("expected post-handoff bootstrap to preserve hard constraint, got:\n%s", dClaude.boots[1])
	}
	epochs, _ = orch.Store().ListSessionEpochs(dmID, 10)
	if len(epochs) != 1 {
		t.Fatalf("expected no premature auto handoff before 8 completed turns, got %+v", epochs)
	}

	// Turn #8 on session #2 reports 88% real usage (>=85%, >=8 turns, >=20m cooldown) -> auto safe-point handoff triggers!
	orch.HandleUserMessage(context.Background(), dmID, "再做一次完整压测")
	epochs, _ = orch.Store().ListSessionEpochs(dmID, 10)
	if len(epochs) != 2 || epochs[0].EpochNum != 3 || epochs[0].Reason != "auto_safepoint" {
		t.Fatalf("expected auto_safepoint handoff to create Epoch #3, got %+v", epochs)
	}
	th = orch.getThread(dmID)
	if th.NativeRefs["claude"] != "" {
		t.Fatalf("expected NativeRefs cleared after auto safe-point handoff, got %q", th.NativeRefs["claude"])
	}
}

func TestNativeCompactionEmergencyRescue(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	dCodex := &scriptedDriver{
		id: protocol.EngineCodex,
		turnScript: func(openIdx, turn int, _ string) []protocol.AgentEvent {
			if turn == 1 {
				return []protocol.AgentEvent{
					{Kind: "turn.started", TurnID: "t1"},
					{Kind: "context.compacted", Engine: protocol.EngineCodex, Compacted: true},
					{Kind: "usage.updated", Engine: protocol.EngineCodex, ContextTokens: 30000, ContextWindow: 200000},
					{Kind: "message.delta", Delta: "已处理第一轮。"},
					{Kind: "turn.completed", TurnID: "t1", Status: "completed"},
				}
			}
			return []protocol.AgentEvent{
				{Kind: "turn.started", TurnID: fmt.Sprintf("t%d", turn)},
				{Kind: "usage.updated", Engine: protocol.EngineCodex, ContextTokens: 36000, ContextWindow: 200000},
				{Kind: "message.delta", Delta: fmt.Sprintf("已处理第%d轮。", turn)},
				{Kind: "turn.completed", TurnID: fmt.Sprintf("t%d", turn), Status: "completed"},
			}
		},
	}

	orch := New("hst_rescue", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineCodex: dCodex,
	}, nil, nil)
	defer orch.Close()

	a := orch.CreateAgent("后端专家", "Go", protocol.EngineCodex, wsDir)
	dmID := "dm-" + a.ID

	_, _ = orch.Store().UpsertMemoryItem(storage.MemoryItem{
		ThreadID: dmID, Slot: "constraint", Content: "严禁改动公开 RPC 字段名", Source: "user_locked", Locked: true,
	})
	_, _ = orch.Store().UpsertMemoryItem(storage.MemoryItem{
		ThreadID: dmID, Slot: "decision", Content: "队列采用单线程 FIFO 批处理", Source: "user_explicit",
	})

	// Turn 1 triggers native compaction event
	orch.HandleUserMessage(context.Background(), dmID, "开始重构队列模块")

	cfg, err := orch.Store().GetThreadMemoryConfig(dmID)
	if err != nil || cfg.CompactionRescues != 1 {
		t.Fatalf("expected CompactionRescues == 1, got %+v (err=%v)", cfg, err)
	}

	// Verify [[MUSEDESK_RESCUE]] divider card was appended to the thread
	th := orch.getThread(dmID)
	foundRescueCard := false
	for _, m := range th.Messages {
		if strings.HasPrefix(m.Text, rescueMarkerPrefix) {
			var payload map[string]any
			if err := json.Unmarshal([]byte(strings.TrimPrefix(m.Text, rescueMarkerPrefix)), &payload); err != nil {
				t.Fatalf("invalid rescue divider JSON: %v", err)
			}
			if payload["reason"] == "native_compaction_rescue" {
				foundRescueCard = true
			}
		}
	}
	if !foundRescueCard {
		t.Fatalf("expected [[MUSEDESK_RESCUE]] divider card in thread messages")
	}

	// Turn 2 on same live session must receive <post_compaction_memory_rescue> with locked constraint + decision
	orch.HandleUserMessage(context.Background(), dmID, "继续写单元测试")
	if len(dCodex.prompts) < 2 {
		t.Fatalf("expected 2 codex prompts, got %d", len(dCodex.prompts))
	}
	p2 := dCodex.prompts[1]
	if !strings.Contains(p2, "<post_compaction_memory_rescue>") ||
		!strings.Contains(p2, "严禁改动公开 RPC 字段名") ||
		!strings.Contains(p2, "队列采用单线程 FIFO 批处理") {
		t.Fatalf("expected turn 2 prompt to include compaction rescue block, got:\n%s", p2)
	}

	// Turn 3 must NOT re-inject the consumed rescue block
	orch.HandleUserMessage(context.Background(), dmID, "最后跑一遍验证")
	if strings.Contains(dCodex.prompts[2], "<post_compaction_memory_rescue>") {
		t.Fatalf("expected rescue block to be consumed once, but turn 3 still contained it")
	}
}

func TestMemoryWebSocketRPCsAndClearThreadPreservesLocked(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	var mu sync.Mutex
	var emitted []protocol.Envelope
	orch := New("hst_rpc", dataDir, wsDir, nil, nil, func(env protocol.Envelope) {
		mu.Lock()
		emitted = append(emitted, env)
		mu.Unlock()
	})
	defer orch.Close()

	a := orch.CreateAgent("测试搭档", "QA", protocol.EngineClaude, wsDir)
	dmID := "dm-" + a.ID

	sendRPC := func(typ string, body map[string]any) {
		raw, _ := json.Marshal(protocol.Envelope{
			V:        protocol.ProtocolVersion,
			Type:     typ,
			ThreadID: dmID,
			Body:     body,
		})
		orch.HandleIncoming(context.Background(), raw)
	}

	// 1. Upsert locked constraint + unlocked decision
	sendRPC("memory.upsert", map[string]any{"threadId": dmID, "slot": "constraint", "content": "严禁提交密钥文件", "locked": true})
	sendRPC("memory.upsert", map[string]any{"threadId": dmID, "slot": "decision", "content": "临时选用方案 B", "locked": false})

	items, _ := orch.Store().ListMemoryItems(dmID)
	if len(items) != 2 {
		t.Fatalf("expected 2 memory items after upsert, got %d", len(items))
	}
	var lockedID, unlockedID string
	for _, it := range items {
		if it.Locked {
			lockedID = it.ID
			if it.Source != "user_locked" {
				t.Fatalf("expected locked item source user_locked, got %q", it.Source)
			}
		} else {
			unlockedID = it.ID
		}
	}

	// 2. User edits locked item directly (without temporary unlock) + toggle lock round-trip
	sendRPC("memory.upsert", map[string]any{"threadId": dmID, "id": lockedID, "slot": "constraint", "content": "严禁提交密钥与私钥文件"})
	itemsAfterEdit, _ := orch.Store().ListMemoryItems(dmID)
	foundEditedLocked := false
	for _, it := range itemsAfterEdit {
		if it.ID == lockedID {
			if !it.Locked || it.Content != "严禁提交密钥与私钥文件" || it.Source != "user_locked" {
				t.Fatalf("expected direct user edit on locked item to keep lock and update content, got %+v", it)
			}
			foundEditedLocked = true
		}
	}
	if !foundEditedLocked {
		t.Fatalf("locked item %s missing after edit", lockedID)
	}
	sendRPC("memory.toggleLock", map[string]any{"threadId": dmID, "id": unlockedID, "locked": true})
	sendRPC("memory.toggleLock", map[string]any{"threadId": dmID, "id": unlockedID, "locked": false})

	// 3. Toggle auto handoff
	sendRPC("memory.setAutoHandoff", map[string]any{"threadId": dmID, "enabled": false})
	cfg, _ := orch.Store().GetThreadMemoryConfig(dmID)
	if cfg.AutoHandoff {
		t.Fatalf("expected AutoHandoff disabled via memory.setAutoHandoff")
	}

	// 4. host.sync includes contextHealth map
	sendRPC("host.sync", map[string]any{})
	// 5. memory.handoff (async) emits memory.handoff.result
	sendRPC("memory.handoff", map[string]any{"threadId": dmID, "reason": "manual"})

	var sawHostStateHealth, sawHandoffResult, sawMemoryState bool
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		mu.Lock()
		for _, env := range emitted {
			if env.Type == "host.state" {
				if ch, ok := env.Body["contextHealth"].(map[string]protocol.ContextHealth); ok {
					if _, exists := ch[dmID]; exists {
						sawHostStateHealth = true
					}
				}
			}
			if env.Type == "memory.handoff.result" && env.Body["ok"] == true {
				sawHandoffResult = true
			}
			if env.Type == "memory.state" && env.ThreadID == dmID {
				sawMemoryState = true
			}
		}
		mu.Unlock()
		if sawHostStateHealth && sawHandoffResult && sawMemoryState {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	if !sawHostStateHealth || !sawHandoffResult || !sawMemoryState {
		t.Fatalf("expected WS events host.state.contextHealth=%v handoff.result=%v memory.state=%v", sawHostStateHealth, sawHandoffResult, sawMemoryState)
	}

	// 6. ClearThread preserves locked constraint, removes unlocked item, and resets health to 0%
	orch.recordContextUsage(dmID, a.ID, protocol.EngineClaude, 120000, 200000, false)
	if err := orch.ClearThread(context.Background(), dmID); err != nil {
		t.Fatal(err)
	}
	afterClear, _ := orch.Store().ListMemoryItems(dmID)
	if len(afterClear) != 1 || afterClear[0].ID != lockedID || !afterClear[0].Locked {
		t.Fatalf("expected ClearThread to preserve only locked constraint %s, got %+v", lockedID, afterClear)
	}
	healthAfterClear := orch.buildThreadHealth(dmID)
	if healthAfterClear.UsedPercent != 0 {
		t.Fatalf("expected ClearThread to reset health usedPercent to 0, got %v", healthAfterClear.UsedPercent)
	}

	// 7. memory.delete deletes the remaining item
	sendRPC("memory.delete", map[string]any{"threadId": dmID, "id": lockedID})
	afterDel, _ := orch.Store().ListMemoryItems(dmID)
	if len(afterDel) != 0 {
		t.Fatalf("expected 0 items after memory.delete, got %d", len(afterDel))
	}
}

func TestManualHandoffRejectedDuringActiveTurnAndGroupRotatesAllMembers(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	var mu sync.Mutex
	var emitted []protocol.Envelope
	dClaude := &scriptedDriver{
		id: protocol.EngineClaude,
		turnScript: func(openIdx, turn int, _ string) []protocol.AgentEvent {
			// Member 1 (session 1) high watermark 82%, Member 2 (session 2) low watermark 18%
			ctxTokens := 164000
			if openIdx == 2 {
				ctxTokens = 36000
			}
			return []protocol.AgentEvent{
				{Kind: "turn.started", TurnID: fmt.Sprintf("t_%d_%d", openIdx, turn)},
				{Kind: "usage.updated", Engine: protocol.EngineClaude, ContextTokens: ctxTokens, ContextWindow: 200000},
				{Kind: "message.delta", Delta: "done"},
				{Kind: "turn.completed", TurnID: fmt.Sprintf("t_%d_%d", openIdx, turn), Status: "completed"},
			}
		},
	}
	orch := New("hst_grp_handoff", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: dClaude,
	}, nil, func(env protocol.Envelope) {
		mu.Lock()
		emitted = append(emitted, env)
		mu.Unlock()
	})
	defer orch.Close()

	a1 := orch.CreateAgent("架构师", "后端", protocol.EngineClaude, wsDir)
	a2 := orch.CreateAgent("审查员", "QA", protocol.EngineClaude, wsDir)
	grp := orch.CreateGroup("研发群", []string{a1.ID, a2.ID}, a1.ID, wsDir)

	// Disable auto-handoff so we can explicitly inspect high/low watermark behavior before rotating.
	cfg, _ := orch.Store().GetThreadMemoryConfig(grp.ID)
	cfg.AutoHandoff = false
	_ = orch.Store().SaveThreadMemoryConfig(cfg)

	// Warm up both members: a1 at 82% (high), then a2 at 18% (low)
	orch.HandleUserMessage(context.Background(), grp.ID, "@架构师 第一轮")
	if h := orch.buildThreadHealth(grp.ID); h.UsedPercent != 82 || h.AgentID != a1.ID {
		t.Fatalf("expected group health 82%% (%s) after a1 turn, got %.1f%% (%s)", a1.ID, h.UsedPercent, h.AgentID)
	}
	orch.HandleUserMessage(context.Background(), grp.ID, "@审查员 第二轮")
	// Low-watermark a2 (18%) MUST NOT overwrite high-watermark a1 (82%)!
	if h := orch.buildThreadHealth(grp.ID); h.UsedPercent != 82 || h.AgentID != a1.ID {
		t.Fatalf("low-watermark member a2 must NOT overwrite high-watermark a1 (82%%), got %.1f%% (%s)", h.UsedPercent, h.AgentID)
	}

	orch.mu.Lock()
	if len(orch.sessions) != 2 {
		orch.mu.Unlock()
		t.Fatalf("expected 2 live group member sessions before handoff, got %d", len(orch.sessions))
	}
	origRefsCount := len(orch.threads[grp.ID].NativeRefs)
	if origRefsCount != 2 {
		orch.mu.Unlock()
		t.Fatalf("expected 2 NativeRefs before handoff, got %d", origRefsCount)
	}
	// Simulate an active turn in flight -> manual handoff (both direct & WS RPC) must be rejected cleanly
	orch.liveTurns[grp.ID] = &liveTurnSnapshot{ThreadID: grp.ID, AgentID: a1.ID, Engine: protocol.EngineClaude}
	orch.mu.Unlock()

	if err := orch.PerformContextHandoff(context.Background(), grp.ID, "", "manual"); err == nil || !strings.Contains(err.Error(), errHandoffActiveTurn) {
		t.Fatalf("expected manual handoff to be rejected with %q, got %v", errHandoffActiveTurn, err)
	}

	// Verify WS RPC handleMemoryHandoff also returns ok=false with exact error message
	orch.handleMemoryHandoff(context.Background(), grp.ID, "", "manual")
	mu.Lock()
	sawRejectRPC := false
	for _, env := range emitted {
		if env.Type == "memory.handoff.result" && env.Body["ok"] == false && env.Body["error"] == errHandoffActiveTurn {
			sawRejectRPC = true
		}
	}
	mu.Unlock()
	if !sawRejectRPC {
		t.Fatalf("expected memory.handoff.result with ok=false and active-turn error")
	}

	orch.mu.Lock()
	delete(orch.liveTurns, grp.ID)
	liveAfterReject := len(orch.sessions)
	refsAfterReject := len(orch.threads[grp.ID].NativeRefs)
	sess1Alive := dClaude.sessions[0].Alive()
	sess2Alive := dClaude.sessions[1].Alive()
	orch.mu.Unlock()
	if liveAfterReject != 2 || refsAfterReject != 2 || !sess1Alive || !sess2Alive {
		t.Fatalf("rejected handoff must NOT kill active sessions or clear NativeRefs, got sessions=%d refs=%d alive=(%v,%v)",
			liveAfterReject, refsAfterReject, sess1Alive, sess2Alive)
	}

	// Raise a2 to 65% and perform single-member handoff on a1:
	// a1 rotates cleanly, while a2's session/NativeRef stay intact and group health reflects a2 (65%), not a false reset!
	orch.recordContextUsage(grp.ID, a2.ID, protocol.EngineClaude, 130000, 200000, false)
	if err := orch.PerformContextHandoff(context.Background(), grp.ID, a1.ID, "auto_safepoint"); err != nil {
		t.Fatalf("single-member group handoff failed: %v", err)
	}
	if h := orch.buildThreadHealth(grp.ID); h.UsedPercent != 65 || h.AgentID != a2.ID {
		t.Fatalf("single-member handoff of a1 must re-aggregate to remaining high member a2 (65%%), got %.1f%% (%s)", h.UsedPercent, h.AgentID)
	}
	orch.mu.Lock()
	if _, ok := orch.sessions[grp.ID+":"+a1.ID]; ok {
		orch.mu.Unlock()
		t.Fatalf("expected a1 session evicted after single-member handoff")
	}
	if _, ok := orch.sessions[grp.ID+":"+a2.ID]; !ok {
		orch.mu.Unlock()
		t.Fatalf("expected a2 session preserved after single-member handoff of a1")
	}
	orch.mu.Unlock()

	// Re-warm a1 so both members have live sessions & NativeRefs again, then run manual full-group handoff (agentID=="")
	orch.HandleUserMessage(context.Background(), grp.ID, "@架构师 再次发言")
	if err := orch.PerformContextHandoff(context.Background(), grp.ID, "", "manual"); err != nil {
		t.Fatalf("group manual handoff failed: %v", err)
	}
	orch.mu.Lock()
	remainingSessions := len(orch.sessions)
	remainingRefs := len(orch.threads[grp.ID].NativeRefs)
	remainingSynced := len(orch.threads[grp.ID].SyncedCounts)
	orch.mu.Unlock()
	if remainingSessions != 0 || remainingRefs != 0 || remainingSynced != 0 {
		t.Fatalf("expected ALL group member sessions, NativeRefs & SyncedCounts cleared, got sessions=%d refs=%d synced=%d",
			remainingSessions, remainingRefs, remainingSynced)
	}
	if h := orch.buildThreadHealth(grp.ID); h.UsedPercent > 15 {
		t.Fatalf("expected full-group manual handoff to reset group health to <=15%%, got %.1f%%", h.UsedPercent)
	}
}

func TestQuestionFilterAndRefSeqLazyHydrationRoundTrip(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()
	orch := New("hst_refseq", dataDir, wsDir, nil, nil, nil)
	defer orch.Close()

	a := orch.CreateAgent("开发", "全栈", protocol.EngineClaude, wsDir)
	dmID := "dm-" + a.ID

	// Conversational questions and colloquial fillers must NOT be extracted as constraints or decisions
	noisyInputs := []string{
		"不要紧，慢慢来。",
		"不要问那么多，先看看日志。",
		"要不要采用方案 A",
		"能不能不要改这个文件",
		"是不是必须升级依赖",
		"可不可以统一用 Redis",
		"不要改动表结构吗？",
		"Never break backwards compatibility?",
		"Can we always use SQLite?",
	}
	for _, input := range noisyInputs {
		if n := orch.extractMemoryFromUserMessage(dmID, "", input, 1); n != 0 {
			t.Fatalf("expected 0 extracted items for noisy input %q, got %d", input, n)
		}
	}

	// Build a mixed thread containing:
	// #1 welcome (from CreateAgent)
	// #2 system notice
	// #3 user constraint
	// #4 assistant reply
	// #5 [[MUSEDESK_HANDOFF]] divider card (from PerformContextHandoff)
	// #6 system notice
	// #7 user decision after handoff
	orch.appendMessage(dmID, MessageRecord{From: "system", Text: "会话初始化", TS: 1000})
	orch.appendMessage(dmID, MessageRecord{From: "user", Text: "决定用 SQLite 保持老接口字段兼容", TS: 2000})
	orch.appendMessage(dmID, MessageRecord{From: a.ID, Engine: protocol.EngineClaude, Text: "收到，严格兼容", TS: 3000})
	if err := orch.PerformContextHandoff(context.Background(), dmID, a.ID, "manual"); err != nil {
		t.Fatalf("PerformContextHandoff failed: %v", err)
	}
	orch.appendMessage(dmID, MessageRecord{From: "system", Text: "切入第二阶段联调", TS: 5000})
	orch.appendMessage(dmID, MessageRecord{From: "user", Text: "统一用 Protobuf 作为内部协议", TS: 6000})

	boot := orch.BuildAntiAmnesiaContext(dmID, a.ID)

	// Extract EVERY `[ref: seq N]` from BuildAntiAmnesiaContext and verify exact round-trip via GetThreadMessagesRange!
	reRefSeq := regexp.MustCompile(`\[ref: seq (\d+)\]`)
	matches := reRefSeq.FindAllStringSubmatch(boot, -1)
	if len(matches) < 2 {
		t.Fatalf("expected at least 2 [ref: seq N] anchors in bootstrap context, got:\n%s", boot)
	}
	expectedBySeq := map[int]string{
		3: "决定用 SQLite 保持老接口字段兼容",
		7: "统一用 Protobuf 作为内部协议",
	}
	seenSeqs := map[int]bool{}
	for _, m := range matches {
		seq, err := strconv.Atoi(m[1])
		if err != nil {
			t.Fatalf("invalid seq %q: %v", m[1], err)
		}
		seenSeqs[seq] = true
		rows, total, err := orch.Store().GetThreadMessagesRange(dmID, seq, 0)
		if err != nil || total != 7 || len(rows) != 1 {
			t.Fatalf("GetThreadMessagesRange(seq=%d) failed: total=%d len=%d err=%v", seq, total, len(rows), err)
		}
		want, ok := expectedBySeq[seq]
		if !ok {
			t.Fatalf("unexpected ref seq %d pointing to %q", seq, rows[0].Text)
		}
		if rows[0].Text != want {
			t.Fatalf("refSeq drift at seq %d: got %q, want %q", seq, rows[0].Text, want)
		}
	}
	for seq := range expectedBySeq {
		if !seenSeqs[seq] {
			t.Fatalf("expected [ref: seq %d] in BuildAntiAmnesiaContext, got:\n%s", seq, boot)
		}
	}
}

func TestAutoSlotCapPreservesLockedAndL2HotWindowTruncatesLongMessages(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()
	orch := New("hst_cap_l2", dataDir, wsDir, nil, nil, nil)
	defer orch.Close()

	a := orch.CreateAgent("架构师", "后端", protocol.EngineClaude, wsDir)
	dmID := "dm-" + a.ID

	// Add 2 locked constraints first
	for i := 1; i <= 2; i++ {
		_, err := orch.Store().UpsertMemoryItem(storage.MemoryItem{
			ThreadID: dmID,
			Slot:     "constraint",
			Content:  fmt.Sprintf("锁定红线 #%d", i),
			Source:   "user_locked",
			Locked:   true,
		})
		if err != nil {
			t.Fatal(err)
		}
	}

	// Auto-extract 16 distinct unlocked decisions -> cap unlocked decisions to 12 while keeping both locked constraints intact.
	for i := 1; i <= 16; i++ {
		orch.extractMemoryFromUserMessage(dmID, "", fmt.Sprintf("统一用第 %02d 套技术决策方案。", i), i+1)
	}
	items, err := orch.Store().ListMemoryItems(dmID)
	if err != nil {
		t.Fatal(err)
	}
	lockedConstraints := 0
	unlockedDecisions := 0
	for _, it := range items {
		if it.Slot == "constraint" && it.Locked {
			lockedConstraints++
		}
		if it.Slot == "decision" && !it.Locked {
			unlockedDecisions++
		}
	}
	if lockedConstraints != 2 {
		t.Fatalf("expected 2 locked constraints preserved, got %d", lockedConstraints)
	}
	if unlockedDecisions != maxAutoSlotItems {
		t.Fatalf("expected unlocked decisions capped at %d, got %d", maxAutoSlotItems, unlockedDecisions)
	}

	// L2 Hot Window truncation: append a 5000-rune message (seq 2 after welcome msg)
	hugeLog := strings.Repeat("日志片段A1", 1000) // 5000 runes
	orch.appendMessage(dmID, MessageRecord{From: a.ID, Engine: protocol.EngineClaude, Text: hugeLog, TS: 9000})

	boot := orch.BuildAntiAmnesiaContext(dmID, a.ID)
	wantSuffix := "... [已截断，完整原文可用 musedesk_read_turn(seq=2) 查看]"
	if !strings.Contains(boot, wantSuffix) {
		t.Fatalf("expected L2 hot window truncation suffix %q in bootstrap context", wantSuffix)
	}
	// Verify the truncated message body in L2 is bounded to <= 2400 runes before the notice
	l2Idx := strings.Index(boot, "## L2 Recent Hot Window")
	if l2Idx < 0 {
		t.Fatalf("missing L2 Recent Hot Window section")
	}
	l2Section := boot[l2Idx:]
	for _, line := range strings.Split(l2Section, "\n") {
		if strings.Contains(line, wantSuffix) {
			prefix := strings.Split(line, wantSuffix)[0]
			colonIdx := strings.Index(prefix, "]: ")
			if colonIdx < 0 {
				t.Fatalf("unexpected L2 line format: %q", line[:min(len(line), 80)])
			}
			body := prefix[colonIdx+3:]
			if got := utf8.RuneCountInString(body); got != maxHotWindowMessageRunes {
				t.Fatalf("expected truncated L2 message body to be %d runes, got %d", maxHotWindowMessageRunes, got)
			}
		}
	}
	// Verify lazy hydration returns the FULL untruncated 5000-rune message at seq=2
	rows, _, err := orch.Store().GetThreadMessagesRange(dmID, 2, 0)
	if err != nil || len(rows) != 1 || rows[0].Text != hugeLog {
		t.Fatalf("expected GetThreadMessagesRange(seq=2) to return full untruncated message")
	}
}

func TestNativeCompactionSkipsAutoHandoffOnSameTurn(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	dCodex := &scriptedDriver{
		id: protocol.EngineCodex,
		turnScript: func(openIdx, turn int, _ string) []protocol.AgentEvent {
			if turn == 2 {
				// Emit BOTH native compaction AND 88% context usage (>= 78% hard threshold) in the same turn!
				return []protocol.AgentEvent{
					{Kind: "turn.started", TurnID: "t2"},
					{Kind: "usage.updated", Engine: protocol.EngineCodex, ContextTokens: 176000, ContextWindow: 200000},
					{Kind: "context.compacted", Engine: protocol.EngineCodex, Compacted: true},
					{Kind: "message.delta", Delta: "本轮已压缩并继续完成。"},
					{Kind: "turn.completed", TurnID: "t2", Status: "completed"},
				}
			}
			return []protocol.AgentEvent{
				{Kind: "turn.started", TurnID: fmt.Sprintf("t%d", turn)},
				{Kind: "usage.updated", Engine: protocol.EngineCodex, ContextTokens: 40000, ContextWindow: 200000},
				{Kind: "message.delta", Delta: "第一轮完成。"},
				{Kind: "turn.completed", TurnID: fmt.Sprintf("t%d", turn), Status: "completed"},
			}
		},
	}

	orch := New("hst_compact_skip", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineCodex: dCodex,
	}, nil, nil)
	defer orch.Close()

	a := orch.CreateAgent("后端", "Go", protocol.EngineCodex, wsDir)
	dmID := "dm-" + a.ID

	// Turn 1 advances message count past the 3-message hysteresis window
	orch.HandleUserMessage(context.Background(), dmID, "先看一遍代码")
	// Turn 2 triggers context.compacted AND reports 88% usage -> must emit rescue card ONLY, NO auto-handoff!
	orch.HandleUserMessage(context.Background(), dmID, "继续执行大重构")

	cfg, err := orch.Store().GetThreadMemoryConfig(dmID)
	if err != nil || cfg.CompactionRescues != 1 {
		t.Fatalf("expected CompactionRescues == 1, got %+v (err=%v)", cfg, err)
	}
	epochs, err := orch.Store().ListSessionEpochs(dmID, 10)
	if err != nil || len(epochs) != 0 {
		t.Fatalf("expected NO auto-handoff epoch created on same turn as native compaction, got %+v", epochs)
	}
	th := orch.getThread(dmID)
	rescueCards := 0
	handoffCards := 0
	for _, m := range th.Messages {
		if strings.HasPrefix(m.Text, rescueMarkerPrefix) {
			rescueCards++
		}
		if strings.HasPrefix(m.Text, handoffMarkerPrefix) {
			handoffCards++
		}
	}
	if rescueCards != 1 || handoffCards != 0 {
		t.Fatalf("expected exactly 1 rescue card and 0 handoff cards on compacted turn, got rescue=%d handoff=%d", rescueCards, handoffCards)
	}
}
