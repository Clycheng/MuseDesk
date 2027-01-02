package orchestrator

import (
	"context"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestAutonomousRuntimeSettersLatchAndThreeLayerStopCheck(t *testing.T) {
	tmp := t.TempDir()
	ws := filepath.Join(tmp, "ws")
	_ = os.MkdirAll(ws, 0o755)
	orch := New("h_auto_split", filepath.Join(tmp, "data"), ws, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeA2ADriver{},
	}, nil, nil)
	defer func() { _ = orch.Close() }()

	orch.SetRecoveryDelay(5 * time.Second)
	orch.SetBrokenChainDelay(7 * time.Second)
	orch.SetWatchdogInterval(11 * time.Second)
	orch.mu.Lock()
	if orch.auto.recoveryDelay != 5*time.Second || orch.auto.brokenChainDelay != 7*time.Second || orch.auto.watchdogInterval != 11*time.Second {
		orch.mu.Unlock()
		t.Fatalf("unexpected setter durations")
	}
	orch.mu.Unlock()

	ag := orch.CreateAgent("小巡", "开发", protocol.EngineClaude, ws)
	tid := "dm-" + ag.ID
	if orch.isTargetThreadUserStopped("") || orch.isTargetThreadUserStopped(tid) {
		t.Fatalf("fresh thread should not be user_stopped")
	}

	// 1) In-memory latch layer.
	orch.setUserStoppedLatch(tid)
	if !orch.isUserStoppedLatched(tid) || !orch.isTargetThreadUserStopped(tid) {
		t.Fatalf("expected latch layer to report user_stopped")
	}
	orch.clearUserStoppedLatch(tid)
	if orch.isUserStoppedLatched(tid) || orch.isTargetThreadUserStopped(tid) {
		t.Fatalf("expected clearUserStoppedLatch to reset latch")
	}

	// 2) Persisted SQLite + memory layer, then cleared via clearUserStoppedLatch.
	orch.persistUserStopped(tid, "manual")
	if !orch.isTargetThreadUserStopped(tid) {
		t.Fatalf("expected persisted user_stopped")
	}
	// Clear latch only to verify memory + SQLite fallback layers still detect user_stopped.
	orch.auto.runtimeMu.Lock()
	delete(orch.auto.userStoppedLatch, tid)
	orch.auto.runtimeMu.Unlock()
	if !orch.isTargetThreadUserStopped(tid) {
		t.Fatalf("expected memory layer user_stopped")
	}
	orch.mu.Lock()
	orch.threads[tid].RunStatus = storage.RunStatusIdle
	orch.mu.Unlock()
	if !orch.isTargetThreadUserStopped(tid) {
		t.Fatalf("expected SQLite fallback layer user_stopped")
	}
	orch.clearUserStoppedLatch(tid)
	if orch.isTargetThreadUserStopped(tid) {
		t.Fatalf("expected clearUserStoppedLatch to reset SQLite user_stopped to idle")
	}
}

func TestAutonomousTurnLifecycleControlsAndConcurrency(t *testing.T) {
	tmp := t.TempDir()
	ws := filepath.Join(tmp, "ws2")
	_ = os.MkdirAll(ws, 0o755)
	orch := New("h_auto_life", filepath.Join(tmp, "data"), ws, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeA2ADriver{},
	}, nil, nil)
	defer func() { _ = orch.Close() }()

	ag := orch.CreateAgent("小执", "后端", protocol.EngineClaude, ws)
	tid := "dm-" + ag.ID
	wsScope := orch.resolveWorkspacePathScope(ws)

	if err := orch.SetThreadRunMode("", "execution"); err == nil {
		t.Fatalf("expected empty threadId error")
	}
	if err := orch.SetThreadRunMode(tid, "invalid_mode"); err == nil {
		t.Fatalf("expected invalid mode error")
	}
	if err := orch.SetThreadRunMode("nonexistent", "execution"); err == nil {
		t.Fatalf("expected missing thread error")
	}
	if err := orch.SetThreadRunMode(tid, "execution"); err != nil {
		t.Fatalf("SetThreadRunMode err = %v", err)
	}

	if !orch.onTurnStartRuntime(context.Background(), tid, wsScope, ag.ID, "turn_1", false) {
		t.Fatalf("expected onTurnStartRuntime to succeed")
	}
	row1, _ := orch.getOrInitThreadRunRow(tid)
	firstProgress := row1.LastProgressAt
	time.Sleep(5 * time.Millisecond)
	if !orch.onTurnStartRuntime(context.Background(), tid, wsScope, ag.ID, "turn_nudge", true) {
		t.Fatalf("expected watchdog nudge onTurnStartRuntime to succeed")
	}
	row2, _ := orch.getOrInitThreadRunRow(tid)
	if row2.LastProgressAt != firstProgress {
		t.Fatalf("watchdog nudge must not refresh LastProgressAt: %d != %d", row2.LastProgressAt, firstProgress)
	}

	orch.markTurnSideEffect(tid, wsScope)
	orch.clearActiveTurnPreserveRunning(tid)
	row3, _ := orch.getOrInitThreadRunRow(tid)
	if row3.Status != storage.RunStatusRunning || row3.ActiveTurnID != "" || row3.HasSideEffect {
		t.Fatalf("unexpected row after clearActiveTurnPreserveRunning: %+v", row3)
	}

	if n := orch.recordThreadRunProgress(tid, false); n != 1 {
		t.Fatalf("expected NoProgressTurns=1, got %d", n)
	}
	orch.finalizeThreadRunIfNotShutdown(context.Background(), tid, storage.RunStatusStalled, "stalled")
	orch.HandleRuntimeClearStall(context.Background(), tid)
	row4, _ := orch.getOrInitThreadRunRow(tid)
	if row4.Status != storage.RunStatusIdle || row4.NoProgressTurns != 0 {
		t.Fatalf("expected stalled cleared to idle, got %+v", row4)
	}

	var wg sync.WaitGroup
	for range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_ = orch.isTargetThreadUserStopped(tid)
			_ = orch.recordThreadRunProgress(tid, true)
		}()
	}
	wg.Wait()
}
