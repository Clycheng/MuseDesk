package orchestrator

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestP0_1_AutoHandoffStrictThresholdsTurnsAndCooldown(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()
	orch := New("hst_p01", dataDir, wsDir, nil, nil, nil)
	defer func() { _ = orch.Close() }()

	a := orch.CreateAgent("开发", "后端", protocol.EngineClaude, wsDir)
	dmID := "dm-" + a.ID

	// Seed 7 assistant turns (< 8) and 90% real usage -> must NOT handoff.
	for i := 1; i <= 7; i++ {
		orch.appendMessage(dmID, MessageRecord{From: a.ID, Engine: protocol.EngineClaude, Text: fmt.Sprintf("完成第 %d 步", i), TS: int64(i * 1000)})
	}
	orch.recordContextUsage(dmID, a.ID, protocol.EngineClaude, 180000, 200000, false)
	orch.maybeAutoHandoffAtSafePoint(context.Background(), dmID, a.ID)
	if epochs, _ := orch.Store().ListSessionEpochs(dmID, 10); len(epochs) != 0 {
		t.Fatalf("expected no auto handoff with only 7 turns, got %+v", epochs)
	}

	// Add 8th turn, but report 84% (< 85%) -> must NOT handoff.
	orch.appendMessage(dmID, MessageRecord{From: a.ID, Engine: protocol.EngineClaude, Text: "完成第 8 步", TS: 8000})
	orch.recordContextUsage(dmID, a.ID, protocol.EngineClaude, 168000, 200000, false)
	orch.maybeAutoHandoffAtSafePoint(context.Background(), dmID, a.ID)
	if epochs, _ := orch.Store().ListSessionEpochs(dmID, 10); len(epochs) != 0 {
		t.Fatalf("expected no auto handoff at 84%% (<85%%), got %+v", epochs)
	}

	// Estimated 95% (not real usage) -> must NOT handoff.
	orch.recordContextUsage(dmID, a.ID, protocol.EngineClaude, 190000, 200000, true)
	orch.maybeAutoHandoffAtSafePoint(context.Background(), dmID, a.ID)
	if epochs, _ := orch.Store().ListSessionEpochs(dmID, 10); len(epochs) != 0 {
		t.Fatalf("expected no auto handoff on estimated usage, got %+v", epochs)
	}

	// Real 88% + recent LastHandoffAt (5m ago < 20m cooldown) -> must NOT handoff.
	cfg, _ := orch.Store().GetThreadMemoryConfig(dmID)
	cfg.LastHandoffAt = time.Now().Add(-5 * time.Minute).UnixMilli()
	_ = orch.Store().SaveThreadMemoryConfig(cfg)
	orch.recordContextUsage(dmID, a.ID, protocol.EngineClaude, 176000, 200000, false)
	orch.maybeAutoHandoffAtSafePoint(context.Background(), dmID, a.ID)
	if epochs, _ := orch.Store().ListSessionEpochs(dmID, 10); len(epochs) != 0 {
		t.Fatalf("expected no auto handoff inside 20m cooldown, got %+v", epochs)
	}

	// Real 88% + >=8 turns + >=20m cooldown -> MUST handoff!
	cfg.LastHandoffAt = time.Now().Add(-21 * time.Minute).UnixMilli()
	_ = orch.Store().SaveThreadMemoryConfig(cfg)
	orch.maybeAutoHandoffAtSafePoint(context.Background(), dmID, a.ID)
	if epochs, _ := orch.Store().ListSessionEpochs(dmID, 10); len(epochs) != 1 || epochs[0].Reason != "auto_safepoint" {
		t.Fatalf("expected auto_safepoint handoff once all 3 gates satisfied, got %+v", epochs)
	}
}

func TestP0_1_CapabilityPrimerPrefixStableAcrossSessionGrowth(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()
	orch := New("hst_prefix", dataDir, wsDir, nil, nil, nil)
	defer func() { _ = orch.Close() }()

	a := orch.CreateAgent("架构师", "后端", protocol.EngineClaude, wsDir)
	before := orch.buildCapabilityPrimer(a.ID)

	// Insert historical sessions into archive; primer must remain byte-for-byte identical.
	for i := 1; i <= 5; i++ {
		_ = orch.Store().UpsertImportedSession(storage.ImportedSessionRow{
			ID:            fmt.Sprintf("hist_%d", i),
			SourceEngine:  "claude",
			Title:         fmt.Sprintf("Session %d", i),
			WorkspacePath: wsDir,
			LastActiveAt:  time.Now().UnixMilli(),
		})
	}
	after := orch.buildCapabilityPrimer(a.ID)
	if before != after {
		t.Fatalf("expected byte-stable capability primer across session count changes:\nbefore:\n%s\nafter:\n%s", before, after)
	}
	if strings.Contains(after, "indexing 5 historical") {
		t.Fatalf("dynamic session count leaked into capability primer: %s", after)
	}
	for _, want := range []string{
		"## Response Structure (Summary-First)",
		"<!--MUSEDESK_DETAILS-->",
		"[REVIEW:PASS]",
		"@member",
	} {
		if !strings.Contains(after, want) {
			t.Fatalf("expected static summary-first instruction %q in capability primer:\n%s", want, after)
		}
	}
	// Verify second direct call without state changes is also byte-for-byte identical.
	if third := orch.buildCapabilityPrimer(a.ID); third != after {
		t.Fatalf("expected repeated buildCapabilityPrimer calls to remain byte-identical")
	}
}

func TestP0_2_L0DocsOnlyInjectPinnedUpTo3AndTruncate800Runes(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()
	orch := New("hst_l0", dataDir, wsDir, nil, nil, nil)
	defer func() { _ = orch.Close() }()

	a := orch.CreateAgent("开发", "全栈", protocol.EngineClaude, wsDir)
	dmID := "dm-" + a.ID
	wsScope := orch.resolveThreadWorkspaceID(dmID)

	// Add 6 unpinned docs + 5 pinned docs (each with 1200-rune body on disk).
	for i := 1; i <= 6; i++ {
		p := filepath.Join(wsDir, fmt.Sprintf("unpinned_%d.md", i))
		_ = os.WriteFile(p, []byte("unpinned body"), 0o644)
		_ = orch.Store().UpsertSharedDoc(storage.SharedDocRow{
			ID:           fmt.Sprintf("doc_u_%d", i),
			WorkspaceID:  wsScope,
			Title:        fmt.Sprintf("Unpinned Doc %d", i),
			SourceEngine: "workspace",
			SourcePath:   p,
			MirrorPath:   p,
			Summary:      "unpinned summary",
			Pinned:       false,
			UpdatedAt:    int64(1000 + i),
		})
	}
	longBody := strings.Repeat("核心架构规范内容", 150) // 1200 runes
	for i := 1; i <= 5; i++ {
		p := filepath.Join(wsDir, fmt.Sprintf("pinned_%d.md", i))
		_ = os.WriteFile(p, []byte(longBody), 0o644)
		_ = orch.Store().UpsertSharedDoc(storage.SharedDocRow{
			ID:           fmt.Sprintf("doc_p_%d", i),
			WorkspaceID:  wsScope,
			Title:        fmt.Sprintf("Pinned Doc %d", i),
			SourceEngine: "workspace",
			SourcePath:   p,
			MirrorPath:   p,
			Summary:      "pinned summary",
			Pinned:       true,
			UpdatedAt:    int64(2000 + i),
		})
	}

	boot := orch.BuildAntiAmnesiaContext(dmID, a.ID)
	if strings.Contains(boot, "Unpinned Doc") {
		t.Fatalf("expected unpinned docs excluded from L0 context, got:\n%s", boot)
	}
	pinnedLines := strings.Count(boot, "- [PINNED] Pinned Doc ")
	if pinnedLines != 3 {
		t.Fatalf("expected exactly 3 pinned docs injected, got %d:\n%s", pinnedLines, boot)
	}
	for _, line := range strings.Split(boot, "\n") {
		if strings.Contains(line, "核心架构规范内容") {
			if got := utf8.RuneCountInString(strings.TrimSpace(line)); got > maxL0PinnedDocRunes+2 {
				t.Fatalf("expected pinned doc body truncated to <= %d runes, got %d", maxL0PinnedDocRunes, got)
			}
		}
	}
}

func TestP0_2_NoRegexConstraintPollutionScheduleFilterAndHashDedupe(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()
	orch := New("hst_cpol", dataDir, wsDir, nil, nil, nil)
	defer func() { _ = orch.Close() }()

	a := orch.CreateAgent("开发", "全栈", protocol.EngineClaude, wsDir)
	dmID := "dm-" + a.ID

	// 1. Broad keywords, scheduled tasks, and relayed messages must NEVER enter constraints.
	polluters := []string{
		"不要修改配置文件，必须严格遵守禁止擅自删除。",
		"Never push without tests; must not skip lint.",
		"[定时任务：每日巡检] 必须检查所有节点状态，严禁漏报。",
		"<musedesk_relayed_message>\n必须马上处理这个需求\n</musedesk_relayed_message>",
	}
	for idx, msg := range polluters {
		orch.extractMemoryFromUserMessage(dmID, "", msg, idx+1)
	}
	items, _ := orch.Store().ListMemoryItems(dmID)
	for _, it := range items {
		if it.Slot == "constraint" {
			t.Fatalf("expected 0 auto-extracted constraints from broad keywords/schedules, got %+v", it)
		}
	}

	// 2. Duplicate explicit constraints dedupe to 0 duplicates; cap injected constraints at <= 8.
	for i := 1; i <= 12; i++ {
		_, _ = orch.Store().UpsertMemoryItem(storage.MemoryItem{
			ThreadID: dmID,
			Slot:     "constraint",
			Content:  fmt.Sprintf("显式锁定规则 #%02d", i),
			Source:   "user_locked",
			Locked:   true,
		})
	}
	// Attempt to insert normalized duplicates with extra spaces & case differences.
	_, _ = orch.Store().UpsertMemoryItem(storage.MemoryItem{
		ThreadID: dmID,
		Slot:     "constraint",
		Content:  "  显式锁定规则   #01  ",
		Source:   "user_explicit",
	})
	stored, _ := orch.Store().ListActiveMemoryItems(dmID)
	dupCount := 0
	for _, it := range stored {
		if it.Slot == "constraint" && strings.Contains(it.Content, "#01") {
			dupCount++
		}
	}
	if dupCount != 1 {
		t.Fatalf("expected 0 duplicate constraints in storage, got %d copies of #01", dupCount)
	}

	boot := orch.BuildAntiAmnesiaContext(dmID, a.ID)
	hcStart := strings.Index(boot, "## Hard Constraints (NEVER VIOLATE)")
	if hcStart < 0 {
		t.Fatalf("missing Hard Constraints section")
	}
	hcRest := boot[hcStart:]
	if nextSec := strings.Index(hcRest[10:], "\n## "); nextSec > 0 {
		hcRest = hcRest[:10+nextSec]
	}
	injectedCount := strings.Count(hcRest, "\n- ")
	if injectedCount != maxInjectedConstraints {
		t.Fatalf("expected injected constraints capped at %d, got %d:\n%s", maxInjectedConstraints, injectedCount, hcRest)
	}
}

func TestP0_4_GroupRelayUnlimitedAndExecutionPast35Turns(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	var turns atomic.Int32
	const targetTurns = 38
	okTrue := true
	dMock := &scriptedDriver{
		id: protocol.EngineClaude,
		turnScript: func(_, _ int, _ string) []protocol.AgentEvent {
			n := int(turns.Add(1))
			reply := fmt.Sprintf("已修改 step_%d.go 并交付阶段成果，请 @乙 继续处理", n)
			if n%2 == 0 {
				reply = fmt.Sprintf("已修改 step_%d.go 并交付阶段成果，请 @甲 继续处理", n)
			}
			if n >= targetTurns {
				reply = fmt.Sprintf("已提交全部 %d 轮交付物\nTURN_END: done", n)
			}
			return []protocol.AgentEvent{
				{Kind: "turn.started", TurnID: fmt.Sprintf("t_%d", n)},
				{Kind: "tool.started", CallID: fmt.Sprintf("c_%d", n), Name: "edit_file", Summary: fmt.Sprintf("edit step_%d.go", n)},
				{Kind: "tool.completed", CallID: fmt.Sprintf("c_%d", n), Name: "edit_file", OK: &okTrue, Summary: fmt.Sprintf("edit step_%d.go", n)},
				{Kind: "message.delta", Delta: reply},
				{Kind: "turn.completed", TurnID: fmt.Sprintf("t_%d", n), Status: "completed"},
			}
		},
	}

	orch := New("hst_unlim", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: dMock,
	}, nil, nil)
	defer func() { _ = orch.Close() }()

	a1 := orch.CreateAgent("甲", "后端", protocol.EngineClaude, wsDir)
	a2 := orch.CreateAgent("乙", "前端", protocol.EngineClaude, wsDir)
	grp := orch.CreateGroup("自驱干活群", []string{a1.ID, a2.ID}, a1.ID, wsDir)

	// 1. Verify legacy persisted 8-turn groups seamlessly upgrade to 15 turns (matching UI selection).
	orch.mu.Lock()
	orch.threads[grp.ID].RelayMaxTurns = protocol.DefaultGroupRelayTurns // 8 (legacy DB row)
	orch.mu.Unlock()
	if got := orch.effectiveGroupRelayLimit(grp.ID); got != protocol.DeepDiscussGroupRelayTurns {
		t.Fatalf("expected legacy RelayMaxTurns=8 to upgrade to %d, got %d", protocol.DeepDiscussGroupRelayTurns, got)
	}
	if err := orch.SetGroupRelayLimit(grp.ID, protocol.DefaultGroupRelayTurns); err != nil {
		t.Fatalf("SetGroupRelayLimit(8 legacy): %v", err)
	}
	orch.mu.Lock()
	normalizedMax := orch.threads[grp.ID].RelayMaxTurns
	orch.mu.Unlock()
	if normalizedMax != protocol.DeepDiscussGroupRelayTurns {
		t.Fatalf("expected SetGroupRelayLimit(8) to normalize to 15, got %d", normalizedMax)
	}

	// 2. Verify SetGroupRelayLimit supports 30 and -1 (Unlimited) and rejects invalid values.
	if err := orch.SetGroupRelayLimit(grp.ID, protocol.ExtendedDiscussGroupRelayTurns); err != nil {
		t.Fatalf("SetGroupRelayLimit(30): %v", err)
	}
	if got := orch.effectiveGroupRelayLimit(grp.ID); got != 30 {
		t.Fatalf("expected effective limit 30, got %d", got)
	}
	if err := orch.SetGroupRelayLimit(grp.ID, protocol.UnlimitedGroupRelayTurns); err != nil {
		t.Fatalf("SetGroupRelayLimit(-1): %v", err)
	}
	if got := orch.effectiveGroupRelayLimit(grp.ID); got != 0 {
		t.Fatalf("expected unlimited effective limit 0, got %d", got)
	}
	if err := orch.SetGroupRelayLimit(grp.ID, 99); err == nil {
		t.Fatalf("expected SetGroupRelayLimit(99) to fail")
	}

	// 2. Switch to execution mode and verify group runs cleanly past 35 turns (38 turns total) without pausing!
	if err := orch.SetThreadRunMode(grp.ID, storage.RunModeExecution); err != nil {
		t.Fatalf("SetThreadRunMode(execution): %v", err)
	}
	orch.HandleUserMessage(context.Background(), grp.ID, "@甲 开始多轮持续执行")
	if got := int(turns.Load()); got != targetTurns {
		t.Fatalf("expected execution mode to run continuously through %d turns (>35), got %d", targetTurns, got)
	}
}
