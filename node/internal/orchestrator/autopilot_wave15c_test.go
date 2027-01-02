package orchestrator

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestAutopilotTrigger_ManualCancelsCooldownAndInjectsConstitution(t *testing.T) {
	dataDir, wsDir := t.TempDir(), t.TempDir()
	constBody := "# 产品宪法\n100% 纯本地，零付费墙。\n"
	if err := os.WriteFile(filepath.Join(wsDir, "EVOLUTION.md"), []byte(constBody), 0o644); err != nil {
		t.Fatalf("write EVOLUTION.md: %v", err)
	}

	var mu sync.Mutex
	var prompts []string
	drv := &autoMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(_ context.Context, prompt string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
			mu.Lock()
			prompts = append(prompts, prompt)
			mu.Unlock()
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "手动波次完成"}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("h_trig_cd", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, func(protocol.Envelope) {})
	defer func() { _ = o.Close() }()
	o.auto.autopilotCooldownDelayFn = func(int) time.Duration { return 180 * time.Millisecond }

	a1 := o.CreateAgent("负责人", "Lead", protocol.EngineClaude, wsDir)
	a2 := o.CreateAgent("研发", "Dev", protocol.EngineClaude, wsDir)
	grp := o.CreateGroup("手动开波群", []string{a1.ID, a2.ID}, a1.ID, wsDir)

	cfg := protocol.ThreadAutopilotConfig{MaxWavesPerDay: 6, MaxTurnsPerWave: 20, MaxConsecutiveFailures: 2, CooldownSec: 120}
	if err := o.SetThreadAutopilot(grp.ID, true, &cfg); err != nil {
		t.Fatalf("SetThreadAutopilot: %v", err)
	}

	// Arm a pending cooldown timer (180ms) and immediately trigger manually.
	o.armAutopilotCooldownTimer(grp.ID, 180*time.Millisecond)
	o.handleIncomingRuntime(context.Background(), protocol.Envelope{
		Type: protocol.EnvelopeTypeRuntimeTriggerAutopilotWave,
		Body: map[string]any{"threadId": grp.ID, "resetBreakers": true},
	})

	waitCooldownCond(t, 3*time.Second, func() bool {
		mu.Lock()
		defer mu.Unlock()
		return len(prompts) >= 1
	}, "manual wave prompt dispatch")

	// Wait past the old cooldown window (180ms) to verify zero duplicate wakeup firing.
	time.Sleep(300 * time.Millisecond)

	mu.Lock()
	gotPrompts := append([]string(nil), prompts...)
	mu.Unlock()
	if len(gotPrompts) != 1 {
		t.Fatalf("expected exactly 1 wave dispatch (old cooldown cancelled), got %d", len(gotPrompts))
	}
	if !strings.Contains(gotPrompts[0], "【手动立即开波】") || !strings.Contains(gotPrompts[0], "100% 纯本地") {
		t.Fatalf("expected manual prefix and mounted EVOLUTION.md in prompt, got:\n%s", gotPrompts[0])
	}
}

func TestAutopilotTrigger_BusyTryLockAndConcurrentRace(t *testing.T) {
	dataDir, wsDir := t.TempDir(), t.TempDir()
	started := make(chan struct{}, 1)
	release := make(chan struct{})
	var dispatches atomic.Int32

	var errMu sync.Mutex
	var busyErrors int
	drv := &autoMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
			dispatches.Add(1)
			select {
			case started <- struct{}{}:
			default:
			}
			<-release
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "done"}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("h_trig_busy", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, func(env protocol.Envelope) {
		if env.Type == protocol.EnvelopeTypeAgentEvent && env.Body["kind"] == protocol.EventKindError {
			if code, _ := env.Body["code"].(string); code == protocol.CodeAutopilotWaveBusy {
				errMu.Lock()
				busyErrors++
				errMu.Unlock()
			}
		}
	})
	defer func() { _ = o.Close() }()

	a1 := o.CreateAgent("负责人", "Lead", protocol.EngineClaude, wsDir)
	a2 := o.CreateAgent("研发", "Dev", protocol.EngineClaude, wsDir)
	grp := o.CreateGroup("防重入群", []string{a1.ID, a2.ID}, a1.ID, wsDir)
	cfg := protocol.ThreadAutopilotConfig{MaxWavesPerDay: 6, MaxTurnsPerWave: 20, MaxConsecutiveFailures: 2, CooldownSec: 60}
	if err := o.SetThreadAutopilot(grp.ID, true, &cfg); err != nil {
		t.Fatalf("SetThreadAutopilot: %v", err)
	}

	// Start first manual wave and wait until driver is actively running.
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		o.TriggerAutopilotWave(context.Background(), grp.ID, true, false)
	}()
	<-started

	// Hammer 6 concurrent trigger requests while turn is in flight; all must immediately fail with autopilot_wave_busy.
	var burst sync.WaitGroup
	for i := 0; i < 6; i++ {
		burst.Add(1)
		go func() {
			defer burst.Done()
			o.TriggerAutopilotWave(context.Background(), grp.ID, true, false)
		}()
	}
	burst.Wait()
	close(release)
	wg.Wait()

	errMu.Lock()
	gotBusy := busyErrors
	errMu.Unlock()
	if gotBusy != 6 {
		t.Fatalf("expected 6 autopilot_wave_busy errors, got %d", gotBusy)
	}
	if dispatches.Load() != 1 {
		t.Fatalf("expected exactly 1 wave dispatch (zero queued double-fire), got %d", dispatches.Load())
	}
}

func TestAutopilotTrigger_ResetOnlyAndGuards(t *testing.T) {
	dataDir, wsDir := t.TempDir(), t.TempDir()
	var dispatches atomic.Int32
	var errMu sync.Mutex
	var errCodes []string

	drv := &autoMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
			dispatches.Add(1)
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("h_trig_guard", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, func(env protocol.Envelope) {
		if env.Type == protocol.EnvelopeTypeAgentEvent && env.Body["kind"] == protocol.EventKindError {
			if code, _ := env.Body["code"].(string); code != "" {
				errMu.Lock()
				errCodes = append(errCodes, code)
				errMu.Unlock()
			}
		}
	})
	defer func() { _ = o.Close() }()

	a1 := o.CreateAgent("负责人", "Lead", protocol.EngineClaude, wsDir)
	a2 := o.CreateAgent("研发", "Dev", protocol.EngineClaude, wsDir)
	grp := o.CreateGroup("守卫群", []string{a1.ID, a2.ID}, a1.ID, wsDir)

	// 1) Disabled group rejects immediate trigger with autopilot_not_enabled.
	o.TriggerAutopilotWave(context.Background(), grp.ID, false, false)
	errMu.Lock()
	hasNotEnabled := len(errCodes) > 0 && errCodes[len(errCodes)-1] == protocol.CodeAutopilotNotEnabled
	errMu.Unlock()
	if !hasNotEnabled || dispatches.Load() != 0 {
		t.Fatalf("expected autopilot_not_enabled and 0 dispatches, codes=%v dispatches=%d", errCodes, dispatches.Load())
	}

	// 2) Enable, trip breaker + stall runRow, then call resetOnly=true -> counters cleared, status idle, 0 dispatches.
	cfg := protocol.ThreadAutopilotConfig{MaxWavesPerDay: 2, MaxTurnsPerWave: 10, MaxConsecutiveFailures: 2, CooldownSec: 60}
	if err := o.SetThreadAutopilot(grp.ID, true, &cfg); err != nil {
		t.Fatalf("SetThreadAutopilot: %v", err)
	}
	ap, _ := o.loadThreadAutopilot(grp.ID)
	ap.ConsecutiveFailures = 2
	ap.HandoffStreak = 4
	ap.WaveTurns = 10
	ap.LastStopReason = "连续失败触发熔断"
	ap.CooldownUntilMs = time.Now().Add(time.Minute).UnixMilli()
	o.persistAndSyncAutopilot(grp.ID, ap)
	o.finalizeThreadRunIfNotShutdown(context.Background(), grp.ID, storage.RunStatusStalled, "stalled by breaker")

	o.TriggerAutopilotWave(context.Background(), grp.ID, true, true)
	afterReset, _ := o.loadThreadAutopilot(grp.ID)
	if afterReset.ConsecutiveFailures != 0 || afterReset.HandoffStreak != 0 || afterReset.WaveTurns != 0 || afterReset.LastStopReason != "" || afterReset.CooldownUntilMs != 0 {
		t.Fatalf("expected resetOnly to clear all breaker counters, got %+v", afterReset)
	}
	rowAfter, _ := o.Store().GetThreadRun(grp.ID, testThreadScope(o, grp.ID))
	if rowAfter == nil || rowAfter.Status != storage.RunStatusIdle || rowAfter.PausedReason != "" {
		t.Fatalf("expected runRow reset to idle, got %+v", rowAfter)
	}
	if dispatches.Load() != 0 {
		t.Fatalf("expected 0 dispatches on resetOnly, got %d", dispatches.Load())
	}

	// 3) Daily budget exhausted must still be blocked by CheckAutopilotPreStep even with resetBreakers=true.
	afterReset.WavesToday = 2
	o.persistAndSyncAutopilot(grp.ID, afterReset)
	o.TriggerAutopilotWave(context.Background(), grp.ID, true, false)

	errMu.Lock()
	lastCode := ""
	if len(errCodes) > 0 {
		lastCode = errCodes[len(errCodes)-1]
	}
	errMu.Unlock()
	if lastCode != protocol.CodeAutopilotBudgetExhausted || dispatches.Load() != 0 {
		t.Fatalf("expected autopilot_budget_exhausted and 0 dispatches, lastCode=%q dispatches=%d", lastCode, dispatches.Load())
	}
}
