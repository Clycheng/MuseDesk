package orchestrator

import (
	"context"
	"errors"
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

func TestAutopilotConstitutionInit_RootSubdirNoOverwriteAndSecurity(t *testing.T) {
	dataDir, wsDir, outsideDir := t.TempDir(), t.TempDir(), t.TempDir()
	var mu sync.Mutex
	var lastAutopilot *protocol.ThreadAutopilotState
	var errCodes []string

	o := New("h_init_14c", dataDir, wsDir, nil, nil, func(env protocol.Envelope) {
		mu.Lock()
		defer mu.Unlock()
		if env.Type == protocol.EnvelopeTypeRuntimeStateUpdated {
			if ap, ok := env.Body["autopilot"].(*protocol.ThreadAutopilotState); ok && ap != nil {
				lastAutopilot = ap.Clone()
			}
		}
		if env.Type == protocol.EnvelopeTypeAgentEvent && env.Body["kind"] == "error" {
			if code, _ := env.Body["code"].(string); code != "" {
				errCodes = append(errCodes, code)
			}
		}
	})
	defer func() { _ = o.Close() }()

	a1 := o.CreateAgent("负责人", "Lead", protocol.EngineClaude, wsDir)
	a2 := o.CreateAgent("研发", "Dev", protocol.EngineClaude, wsDir)
	grp := o.CreateGroup("模板初始化群", []string{a1.ID, a2.ID}, a1.ID, wsDir)

	// 1) Root EVOLUTION.md atomic create on fresh group broadcasts ConstitutionFound=true.
	o.handleIncomingRuntime(context.Background(), protocol.Envelope{
		Type: protocol.EnvelopeTypeRuntimeInitAutopilotConstitution,
		Body: map[string]any{"threadId": grp.ID},
	})
	rawRoot, err := os.ReadFile(filepath.Join(wsDir, "EVOLUTION.md"))
	if err != nil || !strings.Contains(string(rawRoot), "群产品宪法") {
		t.Fatalf("expected EVOLUTION.md template created, err=%v body=%q", err, string(rawRoot))
	}
	mu.Lock()
	ap1 := lastAutopilot
	mu.Unlock()
	if ap1 == nil || !ap1.ConstitutionFound || ap1.Config.ConstitutionPath != "EVOLUTION.md" {
		t.Fatalf("expected broadcast ConstitutionFound=true for EVOLUTION.md, got %+v", ap1)
	}

	// 2) Existing regular file MUST NEVER be overwritten; returns ErrAutopilotConstitutionExists and preserves content.
	customContent := "# 自定义内容，绝不可覆盖\n"
	if err := os.WriteFile(filepath.Join(wsDir, "EVOLUTION.md"), []byte(customContent), 0o600); err != nil {
		t.Fatalf("overwrite custom: %v", err)
	}
	if err := o.InitAutopilotConstitution(grp.ID, "EVOLUTION.md"); !errors.Is(err, ErrAutopilotConstitutionExists) {
		t.Fatalf("expected ErrAutopilotConstitutionExists, got %v", err)
	}
	after, _ := os.ReadFile(filepath.Join(wsDir, "EVOLUTION.md"))
	if string(after) != customContent {
		t.Fatalf("existing EVOLUTION.md was clobbered: %q", string(after))
	}

	// 3) Nested subdirectory template creation persists updated ConstitutionPath and broadcasts found=true.
	if err := o.InitAutopilotConstitution(grp.ID, "docs/rules/CONSTITUTION.md"); err != nil {
		t.Fatalf("subdir init failed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(wsDir, "docs", "rules", "CONSTITUTION.md")); err != nil {
		t.Fatalf("expected nested template created: %v", err)
	}
	mu.Lock()
	ap2 := lastAutopilot
	mu.Unlock()
	if ap2 == nil || !ap2.ConstitutionFound || ap2.Config.ConstitutionPath != "docs/rules/CONSTITUTION.md" {
		t.Fatalf("expected updated ConstitutionPath broadcast, got %+v", ap2)
	}

	// 4) Reject absolute, traversal, sensitive paths, existing symlink target, and parent-dir symlink escape.
	for _, bad := range []string{"/etc/EVOLUTION.md", "../escape.md", ".env", ".git/config", ".ssh/id_rsa", ".musedesk/data/EVOLUTION.md"} {
		if err := o.InitAutopilotConstitution(grp.ID, bad); err == nil {
			t.Fatalf("expected InitAutopilotConstitution(%q) rejected", bad)
		}
	}
	// Existing symlink target (even dangling) must not be overwritten.
	dangling := filepath.Join(wsDir, "DANGLING.md")
	if err := os.Symlink(filepath.Join(outsideDir, "never_create.md"), dangling); err == nil {
		if err := o.InitAutopilotConstitution(grp.ID, "DANGLING.md"); err == nil {
			t.Fatalf("expected dangling symlink target rejected")
		}
		if _, statErr := os.Stat(filepath.Join(outsideDir, "never_create.md")); !os.IsNotExist(statErr) {
			t.Fatalf("outside file must never be created via dangling symlink")
		}
	}
	// Parent directory symlink pointing outside workspace must be blocked before MkdirAll/write.
	escapedDir := filepath.Join(wsDir, "linked_out")
	if err := os.Symlink(outsideDir, escapedDir); err == nil {
		if err := o.InitAutopilotConstitution(grp.ID, "linked_out/sub/EVOLUTION.md"); err == nil {
			t.Fatalf("expected parent symlink escape rejected")
		}
		if _, statErr := os.Stat(filepath.Join(outsideDir, "sub", "EVOLUTION.md")); !os.IsNotExist(statErr) {
			t.Fatalf("outside file must never be created via parent symlink")
		}
	}

	// 5) Wire error triggers init_autopilot_constitution_failed AND broadcasts authoritative state.
	o.handleIncomingRuntime(context.Background(), protocol.Envelope{
		Type: protocol.EnvelopeTypeRuntimeInitAutopilotConstitution,
		Body: map[string]any{"threadId": grp.ID, "constitutionPath": "../evil.md"},
	})
	mu.Lock()
	gotCodes := append([]string(nil), errCodes...)
	mu.Unlock()
	if len(gotCodes) == 0 || gotCodes[len(gotCodes)-1] != "init_autopilot_constitution_failed" {
		t.Fatalf("expected init_autopilot_constitution_failed event, got %v", gotCodes)
	}
}

func TestAutopilotRecentWaves_RecordCapPersistRestartAndCloneRace(t *testing.T) {
	dataDir, wsDir := t.TempDir(), t.TempDir()
	baseTime := time.Date(2027, 1, 2, 12, 0, 0, 0, time.UTC)
	stepSec := int64(0)

	o1 := New("h_hist_14c", dataDir, wsDir, nil, nil, nil)
	o1.auto.autopilotNowFn = func() time.Time { return baseTime.Add(time.Duration(stepSec) * time.Second) }

	a1 := o1.CreateAgent("负责人", "Lead", protocol.EngineClaude, wsDir)
	a2 := o1.CreateAgent("研发", "Dev", protocol.EngineClaude, wsDir)
	grp := o1.CreateGroup("波次历史群", []string{a1.ID, a2.ID}, a1.ID, wsDir)
	scope := testThreadScope(o1, grp.ID)

	cfg := protocol.ThreadAutopilotConfig{MaxWavesPerDay: 20, MaxTurnsPerWave: 10, MaxConsecutiveFailures: 2, CooldownSec: 30}
	if err := o1.SetThreadAutopilot(grp.ID, true, &cfg); err != nil {
		t.Fatalf("SetThreadAutopilot: %v", err)
	}

	// Simulate 12 completed waves (exceeding cap 10) + 1 resource_guard halt.
	for i := 1; i <= 12; i++ {
		stepSec += 10
		o1.applyAutopilotContextMeta(grp.ID, "EVOLUTION.md", false, &i)
		_, _, _ = o1.RecordAutopilotTurnOutcome(context.Background(), grp.ID, ProgressSubstantive, false)
		_, _, waveReset := o1.RecordAutopilotTurnOutcome(context.Background(), grp.ID, ProgressSubstantive, true)
		if !waveReset {
			t.Fatalf("wave %d expected waveReset=true", i)
		}
	}
	stepSec += 10
	apNow, _ := o1.Store().GetThreadRunAutopilot(grp.ID, scope, o1.autopilotNow())
	o1.haltAutopilotRun(context.Background(), grp.ID, storage.RunStatusStalled, protocol.CodeAutopilotResourceGuard, "宿主机水位偏高", *apNow)

	// Verify newest-first order, cap=10, and deep-copy Clone() safety under concurrent goroutines (-race).
	o1.mu.Lock()
	snap := o1.threads[grp.ID].Autopilot.Clone()
	o1.mu.Unlock()
	if snap == nil || len(snap.RecentWaves) != protocol.MaxAutopilotRecentWaves {
		t.Fatalf("expected %d recent waves, got %+v", protocol.MaxAutopilotRecentWaves, snap)
	}
	if snap.RecentWaves[0].Outcome != protocol.AutopilotWaveOutcomeResourceGuard || !strings.Contains(snap.RecentWaves[0].Reason, "宿主机水位偏高") {
		t.Fatalf("expected newest record to be resource_guard, got %+v", snap.RecentWaves[0])
	}
	if snap.RecentWaves[1].Outcome != protocol.AutopilotWaveOutcomeCompleted || snap.RecentWaves[1].WaveIndex != 12 || snap.RecentWaves[1].Turns != 2 || snap.RecentWaves[1].SignalCount != 12 {
		t.Fatalf("expected second record to be completed wave 12 (turns=2, signals=12), got %+v", snap.RecentWaves[1])
	}
	// Mutating clone must not mutate orchestrator state; concurrent Clone() + writes must pass -race.
	var wg sync.WaitGroup
	for g := 0; g < 6; g++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			for k := 0; k < 20; k++ {
				c := snap.Clone()
				if len(c.RecentWaves) > 0 {
					c.RecentWaves[0].Reason = fmt.Sprintf("mut-%d-%d", id, k)
				}
			}
		}(g)
	}
	wg.Wait()
	if err := o1.Close(); err != nil {
		t.Fatalf("close o1: %v", err)
	}

	// Restart orchestrator and verify RecentWaves survived zero-DDL SQLite persistence.
	o2 := New("h_hist_14c", dataDir, wsDir, nil, nil, nil)
	defer func() { _ = o2.Close() }()
	o2.auto.autopilotNowFn = func() time.Time { return baseTime.Add(time.Duration(stepSec+20) * time.Second) }
	reloaded, err := o2.Store().GetThreadRunAutopilot(grp.ID, scope, o2.autopilotNow())
	if err != nil || reloaded == nil || len(reloaded.RecentWaves) != protocol.MaxAutopilotRecentWaves {
		t.Fatalf("expected 10 persisted recentWaves after restart, err=%v got=%+v", err, reloaded)
	}
	if reloaded.RecentWaves[0].Outcome != protocol.AutopilotWaveOutcomeResourceGuard || reloaded.RecentWaves[1].WaveIndex != 12 {
		t.Fatalf("unexpected persisted order after restart: %+v", reloaded.RecentWaves[:2])
	}
	// Toggling enabled preserves RecentWaves.
	if err := o2.SetThreadAutopilot(grp.ID, true, nil); err != nil {
		t.Fatalf("re-enable after restart: %v", err)
	}
	afterToggle, _ := o2.Store().GetThreadRunAutopilot(grp.ID, scope, o2.autopilotNow())
	if afterToggle == nil || len(afterToggle.RecentWaves) != protocol.MaxAutopilotRecentWaves {
		t.Fatalf("expected RecentWaves preserved across SetThreadAutopilot toggle, got %+v", afterToggle)
	}
}
