package storage

import (
	"path/filepath"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestThreadRunsAutopilot_IdempotentMigrationWorkspaceScopeAndDayRollover(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "state.db")
	st, err := Open(dbPath)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer func() { _ = st.Close() }()

	// Idempotent second call must succeed cleanly.
	if err := st.initThreadRunsAutopilotColumns(); err != nil {
		t.Fatalf("second initThreadRunsAutopilotColumns: %v", err)
	}

	day1 := time.Date(2027, 1, 2, 10, 0, 0, 0, time.Local)
	day2 := day1.Add(24 * time.Hour)

	cfg := protocol.ThreadAutopilotConfig{
		MaxWavesPerDay:         99, // clamped to 20
		MaxTurnsPerWave:        2,  // clamped to 5
		MaxConsecutiveFailures: 9,  // clamped to 5
		CooldownSec:            3,  // clamped to 10
	}
	saved, err := st.SetThreadRunAutopilotEnabled("g_auto", "ws_alpha", true, &cfg, day1)
	if err != nil {
		t.Fatalf("SetThreadRunAutopilotEnabled: %v", err)
	}
	if !saved.Enabled || saved.WaveIndex != 1 {
		t.Fatalf("expected enabled=true waveIndex=1, got %+v", saved)
	}
	if saved.Config.MaxWavesPerDay != 20 || saved.Config.MaxTurnsPerWave != 5 ||
		saved.Config.MaxConsecutiveFailures != 5 || saved.Config.CooldownSec != 10 {
		t.Fatalf("unexpected clamped config: %+v", saved.Config)
	}

	// Verify run_mode auto-switched to execution.
	runRow, err := st.GetThreadRun("g_auto", "ws_alpha")
	if err != nil || runRow == nil || runRow.RunMode != RunModeExecution {
		t.Fatalf("expected execution runMode after enabling autopilot, got %+v err=%v", runRow, err)
	}

	// Strict workspace isolation: ws_beta cannot read or overwrite ws_alpha row.
	if other, err := st.GetThreadRunAutopilot("g_auto", "ws_beta", day1); err != nil || other != nil {
		t.Fatalf("expected nil autopilot row for foreign workspace, got %+v err=%v", other, err)
	}
	saved.WorkspaceID = "ws_beta"
	if _, err := st.SaveThreadRunAutopilot(saved, day1); err == nil {
		t.Fatalf("expected scope mismatch error when saving under wrong workspace")
	}

	// Record waves_today & cooldown_until_ms on day1 and verify automatic rollover on day2.
	saved.WorkspaceID = "ws_alpha"
	saved.WavesToday = 4
	saved.WaveTurns = 7
	saved.HandoffStreak = 2
	saved.CooldownUntilMs = day1.Add(45 * time.Second).UnixMilli()
	if _, err := st.SaveThreadRunAutopilot(saved, day1); err != nil {
		t.Fatalf("SaveThreadRunAutopilot: %v", err)
	}
	gotDay1, err := st.GetThreadRunAutopilot("g_auto", "ws_alpha", day1)
	if err != nil || gotDay1 == nil || gotDay1.WavesToday != 4 || gotDay1.WaveTurns != 7 || gotDay1.CooldownUntilMs != saved.CooldownUntilMs {
		t.Fatalf("unexpected day1 row: %+v err=%v", gotDay1, err)
	}
	gotDay2, err := st.GetThreadRunAutopilot("g_auto", "ws_alpha", day2)
	if err != nil || gotDay2 == nil || gotDay2.WavesToday != 0 || gotDay2.WavesDayKey != day2.Format("2006-01-02") {
		t.Fatalf("expected day2 waves_today rollover to 0, got %+v err=%v", gotDay2, err)
	}

	// Disable autopilot preserves counters while clearing enabled & cooldown_until_ms.
	disabled, err := st.SetThreadRunAutopilotEnabled("g_auto", "ws_alpha", false, nil, day1)
	if err != nil || disabled.Enabled || disabled.CooldownUntilMs != 0 {
		t.Fatalf("expected disabled autopilot with cooldown_until_ms=0, got %+v err=%v", disabled, err)
	}
}
