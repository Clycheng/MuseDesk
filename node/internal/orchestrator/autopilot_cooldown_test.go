package orchestrator

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/procguard"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func waitCooldownCond(t *testing.T, timeout time.Duration, pred func() bool, desc string) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if pred() {
			return
		}
		time.Sleep(15 * time.Millisecond)
	}
	t.Fatalf("timeout waiting for %s", desc)
}

func TestAutopilotCooldown_ThreeWavesThenBudgetSummaryIdempotent(t *testing.T) {
	dataDir, wsDir := t.TempDir(), t.TempDir()
	var mu sync.Mutex
	turns := 0
	var summaryNotices []string

	drv := &autoMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
			mu.Lock()
			turns++
			n := turns
			mu.Unlock()
			// Emit WAVE_DONE with NO @next so every wave transitions via cooldown timer.
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: fmt.Sprintf("第 %d 波发布完成\nWAVE_DONE", n)}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("h_cd_3w", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, func(env protocol.Envelope) {
		if env.Type == protocol.EnvelopeTypeAgentEvent && env.Body["kind"] == "system.notice" {
			if msg, _ := env.Body["message"].(string); strings.Contains(msg, "【每日波次总结】") {
				mu.Lock()
				summaryNotices = append(summaryNotices, msg)
				mu.Unlock()
			}
		}
	})
	defer func() { _ = o.Close() }()
	o.auto.autopilotCooldownDelayFn = func(int) time.Duration { return 30 * time.Millisecond }

	a1 := o.CreateAgent("负责人", "Lead", protocol.EngineClaude, wsDir)
	a2 := o.CreateAgent("研发", "Dev", protocol.EngineClaude, wsDir)
	grp := o.CreateGroup("自动冷却续波群", []string{a1.ID, a2.ID}, a1.ID, wsDir)

	cfg := protocol.ThreadAutopilotConfig{MaxWavesPerDay: 3, MaxTurnsPerWave: 20, MaxConsecutiveFailures: 2, CooldownSec: 15}
	if err := o.SetThreadAutopilot(grp.ID, true, &cfg); err != nil {
		t.Fatalf("SetThreadAutopilot: %v", err)
	}

	o.HandleUserMessage(context.Background(), grp.ID, "开始连续 3 波自动交付")

	waitCooldownCond(t, 5*time.Second, func() bool {
		row, _ := o.Store().GetThreadRun(grp.ID, testThreadScope(o, grp.ID))
		return row != nil && row.Status == storage.RunStatusCompleted
	}, "3 waves completion and daily budget halt")

	mu.Lock()
	gotTurns := turns
	gotSummaries := append([]string(nil), summaryNotices...)
	mu.Unlock()
	if gotTurns != 3 {
		t.Fatalf("expected exactly 3 waves across cooldown chain, got %d", gotTurns)
	}
	if len(gotSummaries) != 1 || !strings.Contains(gotSummaries[0], "3/3") {
		t.Fatalf("expected 1 idempotent daily summary containing 3/3, got %v", gotSummaries)
	}
	ap, _ := o.Store().GetThreadRunAutopilot(grp.ID, testThreadScope(o, grp.ID), time.Now())
	if ap == nil || ap.WavesToday != 3 || ap.CooldownUntilMs != 0 {
		t.Fatalf("expected wavesToday=3 and cooldownUntilMs=0, got %+v", ap)
	}
}

func TestAutopilotCooldown_CancelOnStopDiscussionAndUserMessage(t *testing.T) {
	dataDir, wsDir := t.TempDir(), t.TempDir()
	var mu sync.Mutex
	turns := 0

	drv := &autoMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
			mu.Lock()
			turns++
			n := turns
			mu.Unlock()
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: fmt.Sprintf("波次 %d 收口\nWAVE_DONE", n)}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("h_cd_cancel", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	defer func() { _ = o.Close() }()
	o.auto.autopilotCooldownDelayFn = func(int) time.Duration { return 180 * time.Millisecond }

	a1 := o.CreateAgent("负责人", "Lead", protocol.EngineClaude, wsDir)
	a2 := o.CreateAgent("研发", "Dev", protocol.EngineClaude, wsDir)
	grp := o.CreateGroup("急停取消群", []string{a1.ID, a2.ID}, a1.ID, wsDir)
	if err := o.SetThreadAutopilot(grp.ID, true, nil); err != nil {
		t.Fatalf("SetThreadAutopilot: %v", err)
	}

	// 1) User stop during cooldown cancels wakeup and clears cooldown_until_ms.
	o.HandleUserMessage(context.Background(), grp.ID, "第一波")
	ap1, _ := o.Store().GetThreadRunAutopilot(grp.ID, testThreadScope(o, grp.ID), time.Now())
	if ap1 == nil || ap1.CooldownUntilMs <= 0 {
		t.Fatalf("expected cooldown_until_ms > 0 after wave 1, got %+v", ap1)
	}
	o.HandleRuntimeStop(context.Background(), grp.ID)
	time.Sleep(240 * time.Millisecond)
	mu.Lock()
	if turns != 1 {
		mu.Unlock()
		t.Fatalf("expected 0 wakeups after HandleRuntimeStop, got turns=%d", turns)
	}
	mu.Unlock()
	apStopped, _ := o.Store().GetThreadRunAutopilot(grp.ID, testThreadScope(o, grp.ID), time.Now())
	if apStopped == nil || apStopped.Enabled || apStopped.CooldownUntilMs != 0 {
		t.Fatalf("expected disabled + cooldown=0 after stop, got %+v", apStopped)
	}

	// 2) Switching to discussion during cooldown cancels wakeup.
	_ = o.SetThreadAutopilot(grp.ID, true, nil)
	o.HandleUserMessage(context.Background(), grp.ID, "第二波")
	_ = o.SetThreadRunMode(grp.ID, storage.RunModeDiscussion)
	time.Sleep(240 * time.Millisecond)
	mu.Lock()
	if turns != 2 {
		mu.Unlock()
		t.Fatalf("expected 0 wakeups after switching to discussion, got turns=%d", turns)
	}
	mu.Unlock()

	// 3) New user message during cooldown cancels old timer (user instruction takes priority).
	_ = o.SetThreadAutopilot(grp.ID, true, nil)
	o.HandleUserMessage(context.Background(), grp.ID, "第三波")
	o.HandleUserMessage(context.Background(), grp.ID, "插队新需求")
	o.HandleRuntimeStop(context.Background(), grp.ID)
	time.Sleep(220 * time.Millisecond)
	mu.Lock()
	if turns != 4 {
		mu.Unlock()
		t.Fatalf("expected exactly 4 turns total, got %d", turns)
	}
	mu.Unlock()
}

func TestAutopilotCooldown_RestartRecoveryAndResourceBreaker(t *testing.T) {
	dataDir, wsDir := t.TempDir(), t.TempDir()
	var mu sync.Mutex
	resumedTurns := 0

	// Phase 1: Seed group + enabled autopilot with active future cooldown_until_ms, then Close().
	o1 := New("h_cd_rec", dataDir, wsDir, nil, nil, nil)
	a1 := o1.CreateAgent("负责人", "Lead", protocol.EngineClaude, wsDir)
	a2 := o1.CreateAgent("研发", "Dev", protocol.EngineClaude, wsDir)
	grp := o1.CreateGroup("重启续接群", []string{a1.ID, a2.ID}, a1.ID, wsDir)
	scope := testThreadScope(o1, grp.ID)
	cfg := protocol.ThreadAutopilotConfig{MaxWavesPerDay: 2, MaxTurnsPerWave: 20, MaxConsecutiveFailures: 2, CooldownSec: 15}
	_ = o1.SetThreadAutopilot(grp.ID, true, &cfg)
	ap, _ := o1.Store().GetThreadRunAutopilot(grp.ID, scope, time.Now())
	ap.WavesToday = 1
	ap.WaveIndex = 2
	ap.CooldownUntilMs = time.Now().Add(60 * time.Millisecond).UnixMilli()
	_, _ = o1.Store().SaveThreadRunAutopilot(*ap, time.Now())
	_ = o1.Close()

	// Phase 2: Re-open orchestrator; recovered cooldown must fire Wave 2 automatically.
	drv := &autoMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
			mu.Lock()
			resumedTurns++
			mu.Unlock()
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "重启后第 2 波交付完成\nWAVE_DONE"}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}
	o2 := New("h_cd_rec", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	defer func() { _ = o2.Close() }()

	waitCooldownCond(t, 4*time.Second, func() bool {
		mu.Lock()
		defer mu.Unlock()
		return resumedTurns >= 1
	}, "recovered cooldown wakeup after restart")

	// Phase 3: Cooldown expiration under high NPROC must halt at 0 tokens.
	o3 := New("h_cd_nproc", t.TempDir(), wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	defer func() { _ = o3.Close() }()
	o3.auto.autopilotCooldownDelayFn = func(int) time.Duration { return 25 * time.Millisecond }
	b1 := o3.CreateAgent("负责人", "Lead", protocol.EngineClaude, wsDir)
	b2 := o3.CreateAgent("研发", "Dev", protocol.EngineClaude, wsDir)
	grp3 := o3.CreateGroup("到期熔断群", []string{b1.ID, b2.ID}, b1.ID, wsDir)
	_ = o3.SetThreadAutopilot(grp3.ID, true, nil)

	mu.Lock()
	before := resumedTurns
	mu.Unlock()
	o3.evoHealth.nprocFn = func() procguard.NProcSnapshot {
		return procguard.NProcSnapshot{Current: 920, Limit: 1000, Ratio: 0.92, Supported: true}
	}
	o3.armAutopilotCooldownTimer(grp3.ID, 25*time.Millisecond)
	waitCooldownCond(t, 3*time.Second, func() bool {
		row, _ := o3.Store().GetThreadRun(grp3.ID, testThreadScope(o3, grp3.ID))
		return row != nil && row.Status == storage.RunStatusStalled
	}, "0-token nproc halt on cooldown expiry")
	mu.Lock()
	after := resumedTurns
	mu.Unlock()
	if after != before {
		t.Fatalf("expected 0-token block on high nproc cooldown expiry, delta=%d", after-before)
	}
}
