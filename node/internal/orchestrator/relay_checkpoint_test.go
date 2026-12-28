package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/diagnostics"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/syncvault"
)

func TestExtractMentionedGroupMembersAntiMisfireAndDedup(t *testing.T) {
	agents := map[string]*AgentRecord{
		"a_sender": {ID: "a_sender", Name: "主控"},
		"a_short":  {ID: "a_short", Name: "测试"},
		"a_long":   {ID: "a_long", Name: "测试专家"},
		"a_alex":   {ID: "a_alex", Name: "Alex"},
		"a_dev":    {ID: "a_dev", Name: "Dev"},
	}
	members := []string{"a_sender", "a_short", "a_long", "a_alex", "a_dev"}

	reply := strings.Join([]string{
		"```go",
		"// fenced backtick @测试 @Dev",
		"```",
		"~~~markdown",
		"fenced tilde @Alex",
		"~~~",
		"> 引用原文里提到 @Dev 和 @测试，不应触发",
		"  > 缩进引用 @Alex 也不应触发",
		"行内代码 `const x = \"@Dev\"` 与双反引号 ``@测试`` 不应触发。",
		"联系邮箱 owner@Alex.com 以及标识符 foo_@Dev 不应触发。",
		"请 @测试专家 复核一下（不能因前缀误触短名）。",
		"再次确认交给 @测试专家 处理。",
	}, "\n")

	got := extractMentionedGroupMembers(reply, "a_sender", members, agents)
	if len(got) != 1 || got[0] != "a_long" {
		t.Fatalf("expected ONLY [a_long] (longest match, no email/quote/code misfire), got %v", got)
	}

	// Verify queue coalescing: two senders mentioning the same teammate merge into ONE queued step.
	var q []relayStep
	q = enqueueOrMergeRelayStep(q, "a_long", "前端A", "请检查样式回归", 1)
	q = enqueueOrMergeRelayStep(q, "a_long", "后端B", "请检查接口超时", 1)
	if len(q) != 1 {
		t.Fatalf("expected in-wave duplicate mentions to coalesce into 1 step, got %d", len(q))
	}
	if !strings.Contains(q[0].prompt, "前端A") || !strings.Contains(q[0].prompt, "后端B") {
		t.Fatalf("expected merged prompt to retain both sender attributions, got:\n%s", q[0].prompt)
	}
}

func TestExtractMentionedGroupMembersBacktickExactMember(t *testing.T) {
	agents := map[string]*AgentRecord{
		"a_sender": {ID: "a_sender", Name: "主控"},
		"a_review": {ID: "a_review", Name: "代码审查"},
		"a_qa":     {ID: "a_qa", Name: "测试工程师"},
	}
	members := []string{"a_sender", "a_review", "a_qa"}

	// 1. Standalone backtick-wrapped exact member DOES trigger relay handoff.
	got := extractMentionedGroupMembers("请 `@代码审查` 开始审查", "a_sender", members, agents)
	if len(got) != 1 || got[0] != "a_review" {
		t.Fatalf("expected [`a_review`] for standalone backtick exact mention, got %v", got)
	}

	// 2. Multi-token code snippet containing "@代码审查" does NOT trigger.
	if got := extractMentionedGroupMembers("在代码里写 `const x = \"@代码审查\"` 不要触发", "a_sender", members, agents); len(got) != 0 {
		t.Fatalf("expected multi-token inline code not to trigger, got %v", got)
	}

	// 3. Fenced code block containing `@代码审查` does NOT trigger.
	fenced := "```\n`@代码审查`\n```"
	if got := extractMentionedGroupMembers(fenced, "a_sender", members, agents); len(got) != 0 {
		t.Fatalf("expected fenced code block not to trigger, got %v", got)
	}

	// 4. Broadcast aliases wrapped in backticks (`@全体成员` / `@所有人` / `@All`) do NOT trigger.
	if got := extractMentionedGroupMembers("通知 `@全体成员` `@所有人` `@All` 查看结果", "a_sender", members, agents); len(got) != 0 {
		t.Fatalf("expected backtick broadcast aliases not to trigger, got %v", got)
	}

	// 5. Quoted line containing `@代码审查` still does NOT trigger.
	if got := extractMentionedGroupMembers("> 上文提到 `@代码审查`", "a_sender", members, agents); len(got) != 0 {
		t.Fatalf("expected blockquote backtick mention not to trigger, got %v", got)
	}
}

func TestFreeGroupDefault8TurnCheckpointRestartContinueAndStop(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	var mu sync.Mutex
	var emitted []protocol.Envelope
	turnsA := 0
	turnsB := 0

	makeDrivers := func() map[protocol.EngineID]driver.EngineDriver {
		return map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineAntigravity: &fakeDriver{
				id: protocol.EngineAntigravity,
				replyFn: func(string) string {
					mu.Lock()
					turnsA++
					n := turnsA
					mu.Unlock()
					if n >= 9 {
						return "第九次回复收尾 <PROJECT_COMPLETED>"
					}
					return fmt.Sprintf("A 第 %d 轮完成，请 @开发B 接力。", n)
				},
			},
			protocol.EngineCodex: &fakeDriver{
				id: protocol.EngineCodex,
				replyFn: func(string) string {
					mu.Lock()
					turnsB++
					n := turnsB
					mu.Unlock()
					return fmt.Sprintf("B 第 %d 轮完成，交回 @负责人A 继续。", n)
				},
			},
		}
	}

	orch1 := New("hst_cp", dataDir, wsDir, makeDrivers(), nil, func(env protocol.Envelope) {
		mu.Lock()
		emitted = append(emitted, env)
		mu.Unlock()
	})
	a1 := orch1.CreateAgent("负责人A", "Lead", protocol.EngineAntigravity)
	a2 := orch1.CreateAgent("开发B", "Dev", protocol.EngineCodex)
	grp := orch1.CreateGroup("自由协作群", []string{a1.ID, a2.ID}, a1.ID)
	// Legacy 8-turn setting upgrades seamlessly to 15 turns per US-03N1b.
	if err := orch1.SetGroupRelayLimit(grp.ID, 8); err != nil {
		t.Fatalf("SetGroupRelayLimit(8): %v", err)
	}

	// 1. Default 15-turn limit pauses cleanly after 15 actual executed turns (8A + 7B).
	orch1.HandleUserMessage(context.Background(), grp.ID, "启动长讨论")

	mu.Lock()
	gotA, gotB := turnsA, turnsB
	mu.Unlock()
	if gotA != 8 || gotB != 7 {
		t.Fatalf("expected default checkpoint pause at 15 turns (8A+7B), got A=%d B=%d", gotA, gotB)
	}

	orch1.mu.Lock()
	cp1 := protocol.CloneRelayCheckpoint(orch1.threads[grp.ID].RelayCheckpoint)
	orch1.mu.Unlock()
	if cp1 == nil || cp1.Status != protocol.RelayCheckpointPaused || cp1.ExecutedTurns != 15 || cp1.RoundLimit != 15 {
		t.Fatalf("unexpected persisted checkpoint: %+v", cp1)
	}
	if len(cp1.PendingQueue) != 1 || cp1.PendingQueue[0].AgentID != a2.ID {
		t.Fatalf("expected next pending step to be a2, got %+v", cp1.PendingQueue)
	}
	if len(cp1.SummaryItems) == 0 || len(cp1.SummaryItems) > 5 {
		t.Fatalf("expected 1..5 summary items, got %d", len(cp1.SummaryItems))
	}

	// Verify WS broadcast stripped PendingQueue.
	var sawCheckpointUpdated bool
	mu.Lock()
	for _, env := range emitted {
		if env.Type == "relay.checkpoint.updated" && env.ThreadID == grp.ID {
			raw, _ := json.Marshal(env.Body)
			if strings.Contains(string(raw), "pendingQueue") {
				mu.Unlock()
				t.Fatalf("expected WS relay.checkpoint.updated to strip pendingQueue, got: %s", string(raw))
			}
			sawCheckpointUpdated = true
		}
	}
	mu.Unlock()
	if !sawCheckpointUpdated {
		t.Fatalf("expected relay.checkpoint.updated broadcast")
	}

	// 2. Restart Orchestrator from SQLite and verify checkpoint survives restart & continues cleanly.
	_ = orch1.Close()

	var emitted2 []protocol.Envelope
	orch2 := New("hst_cp", dataDir, wsDir, makeDrivers(), nil, func(env protocol.Envelope) {
		mu.Lock()
		emitted2 = append(emitted2, env)
		mu.Unlock()
	})
	defer orch2.Close()

	orch2.mu.Lock()
	restoredCP := protocol.CloneRelayCheckpoint(orch2.threads[grp.ID].RelayCheckpoint)
	orch2.mu.Unlock()
	if restoredCP == nil || restoredCP.ExecutedTurns != 15 || len(restoredCP.PendingQueue) != 1 {
		t.Fatalf("checkpoint did not survive SQLite restart: %+v", restoredCP)
	}

	// Trigger concurrent double-click continue to prove atomic idempotency.
	var wg sync.WaitGroup
	wg.Add(2)
	go func() { defer wg.Done(); orch2.HandleRelayCheckpointAction(context.Background(), grp.ID, "continue") }()
	go func() { defer wg.Done(); orch2.HandleRelayCheckpointAction(context.Background(), grp.ID, "continue") }()
	wg.Wait()

	// Wait for resumed worker to finish turn 17 (9A+8B, <PROJECT_COMPLETED>).
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		mu.Lock()
		done := turnsA >= 9
		mu.Unlock()
		if done {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	mu.Lock()
	finalA, finalB := turnsA, turnsB
	mu.Unlock()
	if finalA != 9 || finalB != 8 {
		t.Fatalf("expected resumed relay to complete turn 17 cleanly (9A+8B), got A=%d B=%d", finalA, finalB)
	}

	// Verify explicit `"checkpoint":null` was emitted on clear.
	var sawNullClear bool
	mu.Lock()
	for _, env := range emitted2 {
		if env.Type == "relay.checkpoint.updated" && env.ThreadID == grp.ID {
			raw, _ := json.Marshal(env.Body)
			if strings.Contains(string(raw), `"checkpoint":null`) {
				sawNullClear = true
			}
		}
	}
	mu.Unlock()
	if !sawNullClear {
		t.Fatalf("expected explicit '\"checkpoint\":null' broadcast on checkpoint clear")
	}

	// 3. Switch relay limit to 15 (deep discussion) and verify SyncVault merge preserves local RelayMaxTurns & Checkpoint.
	if err := orch2.SetGroupRelayLimit(grp.ID, 15); err != nil {
		t.Fatalf("SetGroupRelayLimit(15): %v", err)
	}
	if err := orch2.SetGroupRelayLimit(grp.ID, 99); err == nil {
		t.Fatalf("expected SetGroupRelayLimit(99) to fail")
	}
	orch2.mu.Lock()
	orch2.threads[grp.ID].RelayCheckpoint = &protocol.RelayCheckpoint{
		Status: protocol.RelayCheckpointPaused, RoundLimit: 15, ExecutedTurns: 15, NextContinueBonus: 10, PausedAt: time.Now().UnixMilli(),
	}
	orch2.persistThreadLocked(orch2.threads[grp.ID])
	orch2.mu.Unlock()

	// Simulate Vault merge pulling the same thread without relay fields.
	_, err := orch2.ImportVaultPayload(context.Background(), &syncvault.VaultPayload{
		Threads: []syncvault.SyncedThread{
			{ID: grp.ID, Type: "group", Name: "自由协作群", Members: []string{a1.ID, a2.ID}, LeadAgentID: a1.ID, WorkspacePath: wsDir},
		},
	})
	if err != nil {
		t.Fatalf("ImportVaultPayload: %v", err)
	}
	orch2.mu.Lock()
	gotMax := orch2.threads[grp.ID].RelayMaxTurns
	gotCP := orch2.threads[grp.ID].RelayCheckpoint
	orch2.mu.Unlock()
	if gotMax != 15 || gotCP == nil || gotCP.Status != protocol.RelayCheckpointPaused {
		t.Fatalf("expected SyncVault merge to preserve RelayMaxTurns=15 and RelayCheckpoint, got max=%d cp=%+v", gotMax, gotCP)
	}

	// 4. Implicit clear via ClearThread.
	if err := orch2.ClearThread(context.Background(), grp.ID); err != nil {
		t.Fatalf("ClearThread: %v", err)
	}
	orch2.mu.Lock()
	afterClearCP := orch2.threads[grp.ID].RelayCheckpoint
	orch2.mu.Unlock()
	if afterClearCP != nil {
		t.Fatalf("expected ClearThread to clear RelayCheckpoint, got %+v", afterClearCP)
	}
}

type blockingControllableSession struct {
	id         string
	startedCh  chan struct{}
	releaseCh  chan struct{}
	interrupted atomic.Bool
	closed     atomic.Bool
	replyText  string
	mu         sync.Mutex
	evCh       chan protocol.AgentEvent
}

func (s *blockingControllableSession) NativeID() string { return s.id }
func (s *blockingControllableSession) Alive() bool      { return !s.closed.Load() }
func (s *blockingControllableSession) Events() <-chan protocol.AgentEvent {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.evCh == nil {
		s.evCh = make(chan protocol.AgentEvent, 8)
	}
	return s.evCh
}
func (s *blockingControllableSession) SendPrompt(ctx context.Context, _ string, _ ...driver.PromptAttachment) error {
	s.mu.Lock()
	ch := s.evCh
	if ch == nil {
		ch = make(chan protocol.AgentEvent, 8)
		s.evCh = ch
	}
	s.mu.Unlock()
	go func() {
		select {
		case s.startedCh <- struct{}{}:
		default:
		}
		select {
		case <-ctx.Done():
			ch <- protocol.AgentEvent{Kind: "turn.completed", Status: "interrupted"}
			return
		case <-s.releaseCh:
		}
		ch <- protocol.AgentEvent{Kind: "message.delta", Delta: s.replyText}
		ch <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
	}()
	return nil
}
func (s *blockingControllableSession) AnswerPermission(context.Context, string, bool) error { return nil }
func (s *blockingControllableSession) Interrupt(context.Context) error {
	s.interrupted.Store(true)
	return nil
}
func (s *blockingControllableSession) Close() error {
	s.closed.Store(true)
	return nil
}

type controllableDriver struct {
	id       protocol.EngineID
	mu       sync.Mutex
	openCnt  int
	resumeIDs []string
	makeSess func(openIdx int, opts driver.SessionOptions) driver.EngineSession
}

func (d *controllableDriver) ID() protocol.EngineID { return d.id }
func (d *controllableDriver) Detect(context.Context) (protocol.EngineStatus, error) {
	return protocol.EngineStatus{Engine: d.id, Installed: true, LoggedIn: true}, nil
}
func (d *controllableDriver) Quota(context.Context) (*protocol.EngineQuota, error) {
	return &protocol.EngineQuota{Engine: d.id, LoggedIn: true}, nil
}
func (d *controllableDriver) OpenSession(_ context.Context, opts driver.SessionOptions) (driver.EngineSession, error) {
	d.mu.Lock()
	d.openCnt++
	idx := d.openCnt
	d.resumeIDs = append(d.resumeIDs, opts.ResumeID)
	d.mu.Unlock()
	return d.makeSess(idx, opts), nil
}

func TestWorkflowConcurrentStartAndFastSteerInterrupt(t *testing.T) {
	startedCh := make(chan struct{}, 4)
	releaseSlow := make(chan struct{})
	var openCount atomic.Int32

	drv := &controllableDriver{
		id: protocol.EngineAntigravity,
		makeSess: func(openIdx int, _ driver.SessionOptions) driver.EngineSession {
			n := openCount.Add(1)
			if n == 1 {
				return &blockingControllableSession{
					id:        "sess_slow_1",
					startedCh: startedCh,
					releaseCh: releaseSlow,
					replyText: "旧版本初稿",
				}
			}
			// Subsequent turns complete immediately.
			ch := make(chan struct{})
			close(ch)
			return &blockingControllableSession{
				id:        fmt.Sprintf("sess_fast_%d", n),
				startedCh: make(chan struct{}, 2),
				releaseCh: ch,
				replyText: "按新指令改写后的稿件",
			}
		},
	}

	orch := New("hst_wf_race", t.TempDir(), t.TempDir(), map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineAntigravity: drv,
	}, nil, nil)
	defer func() {
		close(releaseSlow)
		_ = orch.Close()
	}()

	a1 := orch.CreateAgent("写手", "文案", protocol.EngineAntigravity)
	a2 := orch.CreateAgent("审校", "质检", protocol.EngineAntigravity)
	wf := &protocol.WorkflowState{
		TemplateID: "custom",
		GateMode:   protocol.WorkflowGateCheckpoint,
		MaxBounces: 2,
		Status:     protocol.WorkflowStatusIdle,
		Steps: []protocol.WorkflowStep{
			{StepID: "s1", Title: "起草", AgentID: a1.ID, Status: protocol.WorkflowStepPending},
			{StepID: "s2", Title: "终审", AgentID: a2.ID, Status: protocol.WorkflowStepPending, IsReviewStep: true},
		},
	}
	grp := orch.CreateGroup("并发工作流群", []string{a1.ID, a2.ID}, a1.ID)
	orch.mu.Lock()
	orch.threads[grp.ID].Workflow = wf
	orch.persistThreadLocked(orch.threads[grp.ID])
	orch.mu.Unlock()

	// 1. Concurrent dual-message start from idle -> serialized by workflowCmdMu, no race, second message steers cleanly.
	startAt := time.Now()
	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		orch.handleWorkflowUserMessage(context.Background(), grp.ID, "方向一", SendOptions{})
	}()
	// Wait until first turn actually starts so we specifically test <500ms mid-run interjection.
	select {
	case <-startedCh:
	case <-time.After(2 * time.Second):
		t.Fatalf("first workflow step did not start in time")
	}
	steerAt := time.Now()
	go func() {
		defer wg.Done()
		orch.handleWorkflowUserMessage(context.Background(), grp.ID, "插话纠偏方向二", SendOptions{})
	}()
	wg.Wait()
	elapsed := time.Since(steerAt)
	if elapsed > 500*time.Millisecond {
		t.Fatalf("mid-run steering took too long: %v (want < 500ms)", elapsed)
	}
	_ = startAt

	orch.mu.Lock()
	finalWF := protocol.CloneWorkflowState(orch.threads[grp.ID].Workflow)
	orch.mu.Unlock()
	if finalWF.Status != protocol.WorkflowStatusWaitingApproval {
		t.Fatalf("expected workflow in waiting_approval after steer completion, got %s", finalWF.Status)
	}
	if len(finalWF.Steps[0].Deliverables) != 1 || !strings.Contains(finalWF.Steps[0].Deliverables[0].Content, "按新指令改写") {
		t.Fatalf("expected exactly 1 deliverable from steered run, got %+v", finalWF.Steps[0].Deliverables)
	}
}

func TestAgentStatusCrossThreadRefCountAndInterruptSafety(t *testing.T) {
	startedA := make(chan struct{}, 2)
	releaseA := make(chan struct{})
	startedB := make(chan struct{}, 2)
	releaseB := make(chan struct{})
	var cnt atomic.Int32

	drv := &controllableDriver{
		id: protocol.EngineAntigravity,
		makeSess: func(_ int, _ driver.SessionOptions) driver.EngineSession {
			if cnt.Add(1) == 1 {
				return &blockingControllableSession{id: "sA", startedCh: startedA, releaseCh: releaseA, replyText: "A done"}
			}
			return &blockingControllableSession{id: "sB", startedCh: startedB, releaseCh: releaseB, replyText: "B done"}
		},
	}

	orch := New("hst_ref", t.TempDir(), t.TempDir(), map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineAntigravity: drv,
	}, nil, nil)
	defer orch.Close()

	a1 := orch.CreateAgent("双线员工", "全栈", protocol.EngineAntigravity)
	a2 := orch.CreateAgent("搭档", "测试", protocol.EngineAntigravity)
	dmID := "dm-" + a1.ID
	grp := orch.CreateGroup("项目群A", []string{a1.ID, a2.ID}, a1.ID)
	if grp == nil {
		t.Fatalf("CreateGroup returned nil")
	}

	var wg sync.WaitGroup
	wg.Add(2)
	go func() { defer wg.Done(); orch.HandleUserMessage(context.Background(), grp.ID, "群A长任务") }()
	<-startedA
	go func() { defer wg.Done(); orch.HandleUserMessage(context.Background(), dmID, "单聊B短任务") }()
	<-startedB

	// Interrupt DM B while Group A is STILL running -> agent MUST remain "working"!
	orch.InterruptThread(context.Background(), dmID)

	orch.mu.Lock()
	statusAfterInterruptB := orch.agents[a1.ID].Status
	orch.mu.Unlock()
	if statusAfterInterruptB != "working" {
		close(releaseA)
		close(releaseB)
		wg.Wait()
		t.Fatalf("expected agent to remain 'working' in Group A after interrupting DM B, got %q", statusAfterInterruptB)
	}

	// Release Group A -> now agent transitions to "idle".
	close(releaseA)
	close(releaseB)
	wg.Wait()

	orch.mu.Lock()
	finalStatus := orch.agents[a1.ID].Status
	finalCount := orch.agents[a1.ID].activeTurnCount
	orch.mu.Unlock()
	if finalStatus != "idle" || finalCount != 0 {
		t.Fatalf("expected idle & activeTurnCount=0 after both turns finish, got status=%q count=%d", finalStatus, finalCount)
	}
}

func TestSessionIdleTTLReaperProtectsActiveAndPendingPermAndResumes(t *testing.T) {
	t.Setenv("MUSEDESK_SESSION_IDLE_TTL", "150ms")

	var mu sync.Mutex
	var sessions []*blockingControllableSession
	var resumeIDs []string

	drv := &controllableDriver{
		id: protocol.EngineAntigravity,
		makeSess: func(idx int, opts driver.SessionOptions) driver.EngineSession {
			rel := make(chan struct{})
			close(rel)
			s := &blockingControllableSession{
				id:        fmt.Sprintf("native_sess_%d", idx),
				startedCh: make(chan struct{}, 2),
				releaseCh: rel,
				replyText: fmt.Sprintf("reply_%d", idx),
			}
			mu.Lock()
			sessions = append(sessions, s)
			resumeIDs = append(resumeIDs, opts.ResumeID)
			mu.Unlock()
			return s
		},
	}

	orch := New("hst_ttl", t.TempDir(), t.TempDir(), map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineAntigravity: drv,
	}, nil, nil)
	defer orch.Close()

	a1 := orch.CreateAgent("常驻员工", "研发", protocol.EngineAntigravity)
	dmID := "dm-" + a1.ID

	// Turn 1 opens native_sess_1.
	orch.HandleUserMessage(context.Background(), dmID, "第一轮对话")

	// Inject a pending permission to verify reaper SKIPS eviction while approval is pending.
	mu.Lock()
	s1 := sessions[0]
	mu.Unlock()
	orch.mu.Lock()
	orch.permIndex["req_hold_1"] = s1
	orch.permAgentIndex["req_hold_1"] = a1.ID
	orch.mu.Unlock()

	time.Sleep(240 * time.Millisecond)
	if !s1.Alive() {
		t.Fatalf("reaper MUST NOT evict session while permission is pending")
	}

	// Clear pending permission -> reaper evicts idle session within TTL.
	orch.mu.Lock()
	delete(orch.permIndex, "req_hold_1")
	delete(orch.permAgentIndex, "req_hold_1")
	orch.mu.Unlock()

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if !s1.Alive() && orch.evictedIdleSessions.Load() >= 1 {
			break
		}
		time.Sleep(25 * time.Millisecond)
	}
	if s1.Alive() || orch.evictedIdleSessions.Load() < 1 {
		t.Fatalf("expected idle session to be evicted by TTL reaper, alive=%v evicted=%d", s1.Alive(), orch.evictedIdleSessions.Load())
	}

	// Turn 2 transparently reopens with ResumeID == "native_sess_1".
	orch.HandleUserMessage(context.Background(), dmID, "回收后的无缝续聊")
	mu.Lock()
	gotResumes := append([]string(nil), resumeIDs...)
	mu.Unlock()
	if len(gotResumes) < 2 || gotResumes[1] != "native_sess_1" {
		t.Fatalf("expected seamless resume with native_sess_1, got resumeIDs=%v", gotResumes)
	}
}

func TestLiveHostDiagnosticsEnvelopeAndRedaction(t *testing.T) {
	var mu sync.Mutex
	var resultEnv *protocol.Envelope

	orch := New("hst_diag", t.TempDir(), t.TempDir(), map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineAntigravity: &fakeDriver{id: protocol.EngineAntigravity, reply: "ok"},
	}, nil, func(env protocol.Envelope) {
		if env.Type == "host.diagnostics.result" {
			cp := env
			mu.Lock()
			resultEnv = &cp
			mu.Unlock()
		}
	})
	defer orch.Close()

	orch.mu.Lock()
	orch.nodeVersion = "0.6.5"
	orch.syncServerURL = "https://user:pw@musedesk.cc/ws/host?token=devtok_live_secret_888"
	orch.syncDeviceToken = "devtok_live_secret_888"
	orch.mu.Unlock()

	if err := orch.engineStore.Save(&config.EnginesFile{
		Version: 1,
		Engines: []config.CustomEngineConfig{
			{
				ID:          "volc-custom",
				DisplayName: "Volc Ark",
				Kind:        protocol.EngineKindAPIOpenAI,
				Provider:    "volcengine",
				Model:       "doubao-pro",
				APIKey:      "ark_volc_non_sk_secret_998877",
				Enabled:     true,
				Env:         map[string]string{"EXTRA_SECRET": "zhipu_env_secret_776655"},
			},
		},
	}); err != nil {
		t.Fatalf("save custom engine config: %v", err)
	}

	// Trigger an error event containing secrets (including non-sk custom engine key/env) and private paths; must be redacted in recentErrors.
	orch.sendEnv("agent.event", "dm-1", "a1", map[string]any{
		"kind":    "error",
		"code":    "provider_err",
		"message": "auth failed sk-ant-LIVE-SECRET-9999999 ark_volc_non_sk_secret_998877 zhipu_env_secret_776655 token=devtok_live_secret_888 path=/Users/secret_bob/repo",
	})

	reqRaw, _ := json.Marshal(protocol.Envelope{
		V:    protocol.ProtocolVersion,
		ID:   "req_diag_1",
		Type: "host.diagnostics",
		Body: map[string]any{"requestId": "diag_req_42"},
	})
	orch.HandleIncoming(context.Background(), reqRaw)

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		mu.Lock()
		got := resultEnv
		mu.Unlock()
		if got != nil {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}

	mu.Lock()
	env := resultEnv
	mu.Unlock()
	if env == nil {
		t.Fatalf("expected host.diagnostics.result envelope")
	}
	if env.Body["requestId"] != "diag_req_42" || env.Body["ok"] != true {
		t.Fatalf("unexpected diagnostics envelope header: %+v", env.Body)
	}
	raw, _ := json.Marshal(env.Body["report"])
	text := string(raw)
	for _, forbidden := range []string{
		"sk-ant-LIVE-SECRET-9999999",
		"ark_volc_non_sk_secret_998877",
		"zhipu_env_secret_776655",
		"devtok_live_secret_888",
		"secret_bob",
		"user:pw",
	} {
		if strings.Contains(text, forbidden) {
			t.Fatalf("SECURITY VIOLATION: %q leaked in live diagnostics report:\n%s", forbidden, text)
		}
	}
	var rep diagnostics.Report
	if err := json.Unmarshal(raw, &rep); err != nil {
		t.Fatalf("unmarshal diagnostics report: %v", err)
	}
	if rep.Source != "node_live" || rep.ServerHost != "musedesk.cc" || len(rep.RecentErrors) != 1 {
		t.Fatalf("unexpected live diagnostics report: %+v", rep)
	}
}

func TestHostStateSerializesExplicitNullRelayCheckpoint(t *testing.T) {
	var mu sync.Mutex
	var stateEnv *protocol.Envelope

	orch := New("hst_cp_null", t.TempDir(), t.TempDir(), map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineAntigravity: &fakeDriver{id: protocol.EngineAntigravity, reply: "ok"},
	}, nil, func(env protocol.Envelope) {
		if env.Type == "host.state" {
			cp := env
			mu.Lock()
			stateEnv = &cp
			mu.Unlock()
		}
	})
	defer orch.Close()

	a1 := orch.CreateAgent("成员A", "开发", protocol.EngineAntigravity)
	a2 := orch.CreateAgent("成员B", "测试", protocol.EngineAntigravity)
	g := orch.CreateGroup("显式空检查点测试群", []string{a1.ID, a2.ID}, a1.ID, "")

	// Simulate paused checkpoint followed by manual stop (no user message appended).
	orch.mu.Lock()
	orch.threads[g.ID].RelayCheckpoint = &protocol.RelayCheckpoint{
		Status:            protocol.RelayCheckpointPaused,
		RoundLimit:        8,
		ExecutedTurns:     8,
		NextContinueBonus: 10,
		PausedAt:          time.Now().UnixMilli(),
	}
	orch.mu.Unlock()
	orch.HandleRelayCheckpointAction(context.Background(), g.ID, "stop")

	orch.handleSync(context.Background())
	mu.Lock()
	env := stateEnv
	mu.Unlock()
	if env == nil {
		t.Fatalf("expected host.state envelope")
	}
	raw, err := json.Marshal(env.Body)
	if err != nil {
		t.Fatalf("marshal host.state body: %v", err)
	}
	var parsed struct {
		Threads []map[string]any `json:"threads"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		t.Fatalf("unmarshal host.state threads: %v", err)
	}
	found := false
	for _, th := range parsed.Threads {
		if th["id"] == g.ID {
			found = true
			val, exists := th["relayCheckpoint"]
			if !exists {
				t.Fatalf("host.state thread %s omitted relayCheckpoint key (causes F5 stale red badge resurrection)", g.ID)
			}
			if val != nil {
				t.Fatalf("expected explicit relayCheckpoint:null after stop, got %#v", val)
			}
		}
	}
	if !found {
		t.Fatalf("group %s missing from host.state snapshot", g.ID)
	}
}

func TestExecuteTurnBatchClearsStaleRelayCheckpoint(t *testing.T) {
	var mu sync.Mutex
	var cpEvents []protocol.Envelope

	orch := New("hst_batch_cp", t.TempDir(), t.TempDir(), map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineAntigravity: &fakeDriver{id: protocol.EngineAntigravity, reply: "收到新指令"},
	}, nil, func(env protocol.Envelope) {
		if env.Type == "relay.checkpoint.updated" {
			cp := env
			mu.Lock()
			cpEvents = append(cpEvents, cp)
			mu.Unlock()
		}
	})
	defer orch.Close()

	a1 := orch.CreateAgent("成员A", "开发", protocol.EngineAntigravity)
	a2 := orch.CreateAgent("成员B", "测试", protocol.EngineAntigravity)
	g := orch.CreateGroup("排队清检查点群", []string{a1.ID, a2.ID}, a1.ID, "")

	// Seed a paused checkpoint as if round 8 hit the limit right before the queued batch drained.
	orch.mu.Lock()
	orch.threads[g.ID].RelayCheckpoint = &protocol.RelayCheckpoint{
		Status:            protocol.RelayCheckpointPaused,
		RoundLimit:        8,
		ExecutedTurns:     8,
		NextContinueBonus: 10,
		PausedAt:          time.Now().UnixMilli(),
	}
	orch.mu.Unlock()

	orch.executeTurnBatch(context.Background(), g.ID, []QueuedMessage{
		{
			ID:         "q_1",
			Text:       "@成员A 按最新要求收口",
			EnqueuedAt: time.Now().UnixMilli(),
		},
	}, true)

	orch.mu.Lock()
	afterCP := orch.threads[g.ID].RelayCheckpoint
	orch.mu.Unlock()
	if afterCP != nil {
		t.Fatalf("expected executeTurnBatch to clear stale RelayCheckpoint, got %+v", afterCP)
	}

	mu.Lock()
	events := append([]protocol.Envelope(nil), cpEvents...)
	mu.Unlock()
	clearedBroadcast := false
	for _, ev := range events {
		if ev.ThreadID == g.ID {
			if val, exists := ev.Body["checkpoint"]; exists && val == nil {
				clearedBroadcast = true
			}
		}
	}
	if !clearedBroadcast {
		t.Fatalf("expected relay.checkpoint.updated with checkpoint:null when executeTurnBatch clears checkpoint, got %+v", events)
	}
}
