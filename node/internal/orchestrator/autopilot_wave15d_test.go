package orchestrator

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestAutopilotSignalsPreview_WorkspaceIsolatedReadOnlyAndNewGroup(t *testing.T) {
	dataDir, wsA := t.TempDir(), t.TempDir()
	if err := os.WriteFile(filepath.Join(wsA, "EVOLUTION.md"), []byte("# WS-A 宪法\n"), 0o644); err != nil {
		t.Fatalf("write EVOLUTION.md: %v", err)
	}

	var mu sync.Mutex
	var lastWireAutopilot *protocol.ThreadAutopilotState
	o := New("h_sig_15d", dataDir, wsA, nil, nil, func(env protocol.Envelope) {
		if env.Type != "runtime.state.updated" {
			return
		}
		ap, _ := env.Body["autopilot"].(*protocol.ThreadAutopilotState)
		if ap != nil {
			mu.Lock()
			lastWireAutopilot = ap.Clone()
			mu.Unlock()
		}
	})
	defer func() { _ = o.Close() }()

	a1 := o.CreateAgent("负责人", "Lead", protocol.EngineClaude, wsA)
	a2 := o.CreateAgent("研发", "Dev", protocol.EngineClaude, wsA)
	grpA := o.CreateGroup("巡检群A", []string{a1.ID, a2.ID}, a1.ID, wsA)

	wsIDA := testThreadScope(o, grpA.ID)
	wsIDB := wsIDA + "_isolated_other"
	nowMs := time.Now().UnixMilli()

	// Seed defects in wsA and wsB, plus a node-global recentError that MUST never leak into preview.
	if _, err := o.Store().UpsertEvolutionDefect(storage.EvolutionDefectRow{
		WorkspaceID: wsIDA, Fingerprint: "fp-ws-a-crit", SignalType: "build_fail", Severity: "critical",
		Title: "WS-A 编译报错需要修复", Status: storage.EvolutionDefectStatusOpen, LastSeenAt: nowMs,
	}); err != nil {
		t.Fatalf("upsert wsA defect: %v", err)
	}
	if _, err := o.Store().UpsertEvolutionDefect(storage.EvolutionDefectRow{
		WorkspaceID: wsIDB, Fingerprint: "fp-ws-b-secret", SignalType: "build_fail", Severity: "critical",
		Title: "WS-B 跨空间机密缺陷绝不可串读", Status: storage.EvolutionDefectStatusOpen, LastSeenAt: nowMs,
	}); err != nil {
		t.Fatalf("upsert wsB defect: %v", err)
	}
	o.recentErrors.Record("sync", "ERR", "global-secret-error-never-leak")

	// Confirm brand-new group starts with th.Autopilot == nil and preview works even while thMu is held.
	thMu := o.getThreadTurnMutex(grpA.ID)
	thMu.Lock()
	o.handleIncomingRuntime(context.Background(), protocol.Envelope{
		Type: protocol.EnvelopeTypeRuntimePreviewAutopilotSignals,
		Body: map[string]any{"threadId": grpA.ID},
	})
	waitCooldownCond(t, 3*time.Second, func() bool {
		mu.Lock()
		defer mu.Unlock()
		return lastWireAutopilot != nil && lastWireAutopilot.LastSignalCount >= 1
	}, "preview broadcast while thMu held")
	thMu.Unlock()

	mu.Lock()
	got := lastWireAutopilot.Clone()
	mu.Unlock()
	if !got.ConstitutionFound || got.Enabled || got.WaveIndex != 0 || got.WaveTurns != 0 || got.CooldownUntilMs != 0 {
		t.Fatalf("preview must stay read-only and keep wave counters untouched, got %+v", got)
	}
	joined := strings.Join(got.LastSignals, "\n")
	if !strings.Contains(joined, "WS-A 编译报错需要修复") {
		t.Fatalf("expected wsA defect in lastSignals, got %v", got.LastSignals)
	}
	if strings.Contains(joined, "WS-B 跨空间机密缺陷") || strings.Contains(joined, "global-secret-error-never-leak") {
		t.Fatalf("cross-workspace or global error leaked into lastSignals: %v", got.LastSignals)
	}
}

func TestAutopilotSignalsPreview_PreserveAcrossSetAutopilotAndConcurrentRace(t *testing.T) {
	dataDir, wsDir := t.TempDir(), t.TempDir()
	o := New("h_sig_race", dataDir, wsDir, nil, nil, func(protocol.Envelope) {})
	defer func() { _ = o.Close() }()

	a1 := o.CreateAgent("负责人", "Lead", protocol.EngineClaude, wsDir)
	a2 := o.CreateAgent("研发", "Dev", protocol.EngineClaude, wsDir)
	grp := o.CreateGroup("并发巡检群", []string{a1.ID, a2.ID}, a1.ID, wsDir)
	wsID := testThreadScope(o, grp.ID)

	for i := 0; i < 7; i++ {
		if _, err := o.Store().UpsertEvolutionDefect(storage.EvolutionDefectRow{
			WorkspaceID: wsID,
			Fingerprint: fmt.Sprintf("fp-%d", i),
			SignalType:  "test_fail",
			Severity:    "warning",
			Title:       fmt.Sprintf("缺陷 #%d %s", i, strings.Repeat("长", 180)),
			Status:      storage.EvolutionDefectStatusOpen,
			LastSeenAt:  time.Now().UnixMilli() + int64(i),
		}); err != nil {
			t.Fatalf("upsert defect %d: %v", i, err)
		}
	}

	o.PreviewAutopilotSignals(context.Background(), grp.ID)

	// Toggle autopilot on -> syncThreadAutopilotToMemoryLocked MUST preserve cached LastSignals.
	cfg := protocol.ThreadAutopilotConfig{MaxWavesPerDay: 6, MaxTurnsPerWave: 20, MaxConsecutiveFailures: 2, CooldownSec: 60}
	if err := o.SetThreadAutopilot(grp.ID, true, &cfg); err != nil {
		t.Fatalf("SetThreadAutopilot: %v", err)
	}

	o.mu.Lock()
	snap := o.threads[grp.ID].Autopilot.Clone()
	o.mu.Unlock()
	if snap == nil || len(snap.LastSignals) != protocol.MaxAutopilotPreWaveSignals || snap.LastSignalCount != protocol.MaxAutopilotPreWaveSignals {
		t.Fatalf("expected %d preserved signals after SetThreadAutopilot, got %+v", protocol.MaxAutopilotPreWaveSignals, snap)
	}
	for _, s := range snap.LastSignals {
		if len([]rune(s)) > protocol.MaxAutopilotSignalRunes {
			t.Fatalf("signal exceeds %d runes: %d", protocol.MaxAutopilotSignalRunes, len([]rune(s)))
		}
	}

	// Concurrent preview + SetThreadAutopilot + Clone must be 100% -race clean.
	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			if idx%2 == 0 {
				o.PreviewAutopilotSignals(context.Background(), grp.ID)
			} else {
				_ = o.SetThreadAutopilot(grp.ID, true, &cfg)
			}
			o.mu.Lock()
			cp := o.threads[grp.ID].Autopilot.Clone()
			o.mu.Unlock()
			if cp != nil && len(cp.LastSignals) > 0 {
				cp.LastSignals[0] = "mutated-copy"
			}
		}(i)
	}
	wg.Wait()

	// Verify NormalizeAutopilotSignals edge cases directly.
	raw := []string{"", "   ", "  alpha  ", strings.Repeat("字", 200), "c", "d", "e", "f", "g"}
	norm := protocol.NormalizeAutopilotSignals(raw)
	if len(norm) != protocol.MaxAutopilotPreWaveSignals || norm[0] != "alpha" || len([]rune(norm[1])) != protocol.MaxAutopilotSignalRunes {
		t.Fatalf("unexpected NormalizeAutopilotSignals output: %+v", norm)
	}
	raw[2] = "mutated"
	if norm[0] != "alpha" {
		t.Fatalf("NormalizeAutopilotSignals must return an independent copy")
	}
}
