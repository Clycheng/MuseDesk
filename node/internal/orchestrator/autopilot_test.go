package orchestrator

import (
	"context"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/procguard"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestClassifyRelayTurnProgress_ThreeStatesAndLoopDetection(t *testing.T) {
	kind, _ := ClassifyRelayTurnProgress(RelayProgressInput{
		AgentID:        "a1",
		ReplyText:      "评审完成 `[REVIEW:PASS]`，交棒 @测试 终验",
		NextMentionIDs: []string{"a2"},
	})
	if kind != ProgressSubstantive {
		t.Fatalf("expected substantive for [REVIEW:PASS], got %s", kind)
	}

	kind, _ = ClassifyRelayTurnProgress(RelayProgressInput{
		AgentID:        "a1",
		ReplyText:      "请 @研发 接手处理登录边界",
		NextMentionIDs: []string{"a2"},
		RecentSummaries: []protocol.RelaySummaryItem{
			{AgentID: "a2", Excerpt: "先看下需求"},
		},
	})
	if kind != ProgressValidHandoff {
		t.Fatalf("expected valid_handoff for fresh teammate mention, got %s", kind)
	}

	// Duplicate same-agent excerpt inside window must classify as idle_or_loop.
	kind, _ = ClassifyRelayTurnProgress(RelayProgressInput{
		AgentID:        "a1",
		ReplyText:      "请 @研发 接手处理登录边界",
		NextMentionIDs: []string{"a2"},
		RecentSummaries: []protocol.RelaySummaryItem{
			{AgentID: "a1", Excerpt: "请 @研发 接手处理登录边界"},
			{AgentID: "a2", Excerpt: "收到"},
		},
	})
	if kind != ProgressIdleOrLoop {
		t.Fatalf("expected idle_or_loop for duplicate excerpt, got %s", kind)
	}

	// Self-mention only without progress is idle_or_loop.
	kind, _ = ClassifyRelayTurnProgress(RelayProgressInput{
		AgentID:        "a1",
		ReplyText:      "继续想想",
		NextMentionIDs: []string{"a1"},
	})
	if kind != ProgressIdleOrLoop {
		t.Fatalf("expected idle_or_loop for self-only mention, got %s", kind)
	}
}

func TestAutopilot_MultiWavePast60TurnsAndDailyBudgetBreaker(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()
	var mu sync.Mutex
	turns := 0

	drv := &autoMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
			mu.Lock()
			turns++
			n := turns
			mu.Unlock()
			target := "@成员B"
			if n%2 == 0 {
				target = "@成员A"
			}
			// Emit WAVE_DONE every 22 turns -> 3 waves = 66 turns (> 60 legacy safety valve!).
			if n%22 == 0 {
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: fmt.Sprintf("第 %d 轮闭环上线\nWAVE_DONE\n交棒 %s 启动下一波", n, target)}
			} else {
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: fmt.Sprintf("第 %d 轮 [DEV_IN_PROGRESS] 推进完成，交棒 %s", n, target)}
			}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("h_ap_wave", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	defer func() { _ = o.Close() }()

	a1 := o.CreateAgent("成员A", "负责人", protocol.EngineClaude, wsDir)
	a2 := o.CreateAgent("成员B", "研发", protocol.EngineClaude, wsDir)
	grp := o.CreateGroup("波次进化群", []string{a1.ID, a2.ID}, a1.ID, wsDir)

	cfg := protocol.ThreadAutopilotConfig{MaxWavesPerDay: 3, MaxTurnsPerWave: 25, MaxConsecutiveFailures: 2, CooldownSec: 30}
	if err := o.SetThreadAutopilot(grp.ID, true, &cfg); err != nil {
		t.Fatalf("SetThreadAutopilot: %v", err)
	}
	o.HandleUserMessage(context.Background(), grp.ID, "开始连续波次进化")

	mu.Lock()
	gotTurns := turns
	mu.Unlock()
	if gotTurns != 66 {
		t.Fatalf("expected 3 waves x 22 turns = 66 turns (past 60 valve), got %d", gotTurns)
	}
	ap, err := o.Store().GetThreadRunAutopilot(grp.ID, testThreadScope(o, grp.ID), time.Now())
	if err != nil || ap == nil || ap.WavesToday != 3 {
		t.Fatalf("expected wavesToday=3 after budget halt, got %+v err=%v", ap, err)
	}
	row, _ := o.Store().GetThreadRun(grp.ID, testThreadScope(o, grp.ID))
	if row == nil || row.Status != storage.RunStatusCompleted {
		t.Fatalf("expected completed status on daily budget exhaustion, got %+v", row)
	}
}

func TestAutopilot_ValidHandoffsDoNotFalseLockAndBrakeAtSix(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()
	var mu sync.Mutex
	turns := 0

	drv := &autoMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
			mu.Lock()
			turns++
			n := turns
			mu.Unlock()
			target := "@成员B"
			if n%2 == 0 {
				target = "@成员A"
			}
			// Unique handoff text with no file edits & no stage markers.
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: fmt.Sprintf("第 %d 步核对边界细节，交棒 %s 确认", n, target)}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("h_ap_handoff", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	defer func() { _ = o.Close() }()

	a1 := o.CreateAgent("成员A", "负责人", protocol.EngineClaude, wsDir)
	a2 := o.CreateAgent("成员B", "审查", protocol.EngineClaude, wsDir)
	grp := o.CreateGroup("交接防误锁群", []string{a1.ID, a2.ID}, a1.ID, wsDir)
	if err := o.SetThreadAutopilot(grp.ID, true, nil); err != nil {
		t.Fatalf("SetThreadAutopilot: %v", err)
	}

	o.HandleUserMessage(context.Background(), grp.ID, "先评审方案")
	mu.Lock()
	gotTurns := turns
	mu.Unlock()
	if gotTurns != AutopilotMaxHandoffStreak {
		t.Fatalf("expected valid handoffs to pass 2-turn threshold and brake at %d, got %d", AutopilotMaxHandoffStreak, gotTurns)
	}
	row, _ := o.Store().GetThreadRun(grp.ID, testThreadScope(o, grp.ID))
	if row == nil || row.Status != storage.RunStatusStalled {
		t.Fatalf("expected stalled after 6 pure handoffs, got %+v", row)
	}
}

func TestAutopilot_ResourceGuardAndUserStopLatch(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()
	calls := 0
	drv := &autoMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
			calls++
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "should not run"}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("h_ap_guard", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	defer func() { _ = o.Close() }()

	a1 := o.CreateAgent("成员A", "负责人", protocol.EngineClaude, wsDir)
	a2 := o.CreateAgent("成员B", "研发", protocol.EngineClaude, wsDir)
	grp := o.CreateGroup("熔断护栏群", []string{a1.ID, a2.ID}, a1.ID, wsDir)
	if err := o.SetThreadAutopilot(grp.ID, true, nil); err != nil {
		t.Fatalf("SetThreadAutopilot: %v", err)
	}

	// NPROC high watermark must block at 0 tokens (calls == 0).
	o.evoHealth.nprocFn = func() procguard.NProcSnapshot {
		return procguard.NProcSnapshot{Current: 900, Limit: 1000, Ratio: 0.90, Supported: true}
	}
	o.HandleUserMessage(context.Background(), grp.ID, "触发资源熔断")
	if calls != 0 {
		t.Fatalf("expected 0-token block under high nproc, got calls=%d", calls)
	}

	// Reset nproc and verify runtime.stop immediately disables autopilot + sets user_stopped.
	o.evoHealth.nprocFn = func() procguard.NProcSnapshot {
		return procguard.NProcSnapshot{Current: 100, Limit: 1000, Ratio: 0.10, Supported: true}
	}
	o.HandleRuntimeClearStall(context.Background(), grp.ID)
	o.HandleRuntimeStop(context.Background(), grp.ID)
	ap, _ := o.Store().GetThreadRunAutopilot(grp.ID, testThreadScope(o, grp.ID), time.Now())
	if ap == nil || ap.Enabled {
		t.Fatalf("expected HandleRuntimeStop to disable autopilot, got %+v", ap)
	}
	row, _ := o.Store().GetThreadRun(grp.ID, testThreadScope(o, grp.ID))
	if row == nil || row.Status != storage.RunStatusUserStopped {
		t.Fatalf("expected user_stopped after HandleRuntimeStop, got %+v", row)
	}
}

func TestAutopilot_WireSetAutopilotAndHostStateHydration(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()
	var emitted []protocol.Envelope
	var emu sync.Mutex
	o := New("h_ap_wire", dataDir, wsDir, nil, nil, func(env protocol.Envelope) {
		emu.Lock()
		emitted = append(emitted, env)
		emu.Unlock()
	})
	defer func() { _ = o.Close() }()

	a1 := o.CreateAgent("成员A", "负责人", protocol.EngineClaude, wsDir)
	a2 := o.CreateAgent("成员B", "研发", protocol.EngineClaude, wsDir)
	grp := o.CreateGroup("协议群", []string{a1.ID, a2.ID}, a1.ID, wsDir)

	handled := o.handleIncomingRuntime(context.Background(), protocol.Envelope{
		Type:     protocol.EnvelopeTypeRuntimeSetAutopilot,
		ThreadID: grp.ID,
		Body: map[string]any{
			"threadId": grp.ID,
			"enabled":  true,
			"config":   map[string]any{"maxWavesPerDay": float64(10), "maxTurnsPerWave": float64(45)},
		},
	})
	if !handled {
		t.Fatalf("expected runtime.setAutopilot to be handled")
	}
	emu.Lock()
	foundBroadcast := false
	for _, e := range emitted {
		if e.Type == protocol.EnvelopeTypeRuntimeStateUpdated {
			if ap, ok := e.Body["autopilot"].(*protocol.ThreadAutopilotState); ok && ap.Enabled && ap.Config.MaxWavesPerDay == 10 && ap.Config.MaxTurnsPerWave == 45 {
				foundBroadcast = true
			}
		}
	}
	emu.Unlock()
	if !foundBroadcast {
		t.Fatalf("expected runtime.state.updated broadcast with autopilot state")
	}

	// Partial config update must preserve previously saved maxTurnsPerWave (45).
	_ = o.handleIncomingRuntime(context.Background(), protocol.Envelope{
		Type:     protocol.EnvelopeTypeRuntimeSetAutopilot,
		ThreadID: grp.ID,
		Body:     map[string]any{"threadId": grp.ID, "enabled": true, "config": map[string]any{"maxWavesPerDay": float64(12)}},
	})
	apMerged, _ := o.Store().GetThreadRunAutopilot(grp.ID, testThreadScope(o, grp.ID), time.Now())
	if apMerged == nil || apMerged.Config.MaxWavesPerDay != 12 || apMerged.Config.MaxTurnsPerWave != 45 {
		t.Fatalf("expected partial config merge to preserve maxTurnsPerWave=45, got %+v", apMerged)
	}

	// P1-2: switching runMode back to discussion must disable autopilot and broadcast enabled=false.
	if err := o.SetThreadRunMode(grp.ID, storage.RunModeDiscussion); err != nil {
		t.Fatalf("SetThreadRunMode(discussion): %v", err)
	}
	apOff, _ := o.Store().GetThreadRunAutopilot(grp.ID, testThreadScope(o, grp.ID), time.Now())
	if apOff == nil || apOff.Enabled {
		t.Fatalf("expected discussion mode to disable autopilot, got %+v", apOff)
	}
}

func TestAutopilot_ConsecutiveEmptyFailuresTripAndSubstantiveResets(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()
	var mu sync.Mutex
	calls := 0

	// Fail -> Substantive -> Fail -> Fail: non-consecutive first failure resets on turn 2; turns 3+4 trip breaker (cap=2).
	drv := &autoMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
			mu.Lock()
			calls++
			n := calls
			mu.Unlock()
			if n == 2 {
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "[DEV_IN_PROGRESS] 修复完成，交棒 @成员B"}
			}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("h_ap_fail", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	defer func() { _ = o.Close() }()

	a1 := o.CreateAgent("成员A", "负责人", protocol.EngineClaude, wsDir)
	a2 := o.CreateAgent("成员B", "研发", protocol.EngineClaude, wsDir)
	grp := o.CreateGroup("失败熔断群", []string{a1.ID, a2.ID}, a1.ID, wsDir)
	cfg := protocol.ThreadAutopilotConfig{MaxWavesPerDay: 6, MaxTurnsPerWave: 30, MaxConsecutiveFailures: 2, CooldownSec: 60}
	if err := o.SetThreadAutopilot(grp.ID, true, &cfg); err != nil {
		t.Fatalf("SetThreadAutopilot: %v", err)
	}

	// Turn 1: empty failure -> ConsecutiveFailures=1 (not tripped).
	o.HandleUserMessage(context.Background(), grp.ID, "@成员A 第一轮异常")
	ap1, _ := o.Store().GetThreadRunAutopilot(grp.ID, testThreadScope(o, grp.ID), time.Now())
	if ap1 == nil || ap1.ConsecutiveFailures != 1 {
		t.Fatalf("expected ConsecutiveFailures=1 after first empty turn, got %+v", ap1)
	}

	// Turn 2: substantive progress resets ConsecutiveFailures=0, then hands off to @成员B (Turn 3 empty -> 1).
	o.HandleUserMessage(context.Background(), grp.ID, "@成员A 第二轮推进")
	ap2, _ := o.Store().GetThreadRunAutopilot(grp.ID, testThreadScope(o, grp.ID), time.Now())
	if ap2 == nil || ap2.ConsecutiveFailures != 1 {
		t.Fatalf("expected reset on turn 2 then ConsecutiveFailures=1 on turn 3, got %+v", ap2)
	}

	// Turn 4: second consecutive empty failure trips breaker -> stalled.
	o.HandleUserMessage(context.Background(), grp.ID, "@成员A 第四轮再次失败")
	ap3, _ := o.Store().GetThreadRunAutopilot(grp.ID, testThreadScope(o, grp.ID), time.Now())
	if ap3 == nil || ap3.ConsecutiveFailures != 2 {
		t.Fatalf("expected ConsecutiveFailures=2 after consecutive failure trip, got %+v", ap3)
	}
	row, _ := o.Store().GetThreadRun(grp.ID, testThreadScope(o, grp.ID))
	if row == nil || row.Status != storage.RunStatusStalled {
		t.Fatalf("expected stalled after tripping MaxConsecutiveFailures, got %+v", row)
	}
}
