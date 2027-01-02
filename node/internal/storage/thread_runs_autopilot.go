package storage

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

// ThreadRunAutopilotRow stores workspace-scoped Wave Autopilot state on thread_runs.
type ThreadRunAutopilotRow struct {
	ThreadID            string
	WorkspaceID         string
	Enabled             bool
	Config              protocol.ThreadAutopilotConfig
	WaveIndex           int
	WavesToday          int
	WavesDayKey         string
	WaveTurns           int
	ConsecutiveFailures int
	HandoffStreak       int
	CooldownUntilMs     int64
	LastStopReason      string
	RecentWaves         []protocol.ThreadAutopilotWaveRecord
	UpdatedAt           int64
}

// ToProtocol converts a stored row into a wire-safe ThreadAutopilotState.
func (r ThreadRunAutopilotRow) ToProtocol() *protocol.ThreadAutopilotState {
	return &protocol.ThreadAutopilotState{
		Enabled:             r.Enabled,
		Config:              protocol.NormalizeAutopilotConfig(r.Config),
		WaveIndex:           r.WaveIndex,
		WavesToday:          r.WavesToday,
		WavesDayKey:         r.WavesDayKey,
		WaveTurns:           r.WaveTurns,
		ConsecutiveFailures: r.ConsecutiveFailures,
		HandoffStreak:       r.HandoffStreak,
		CooldownUntilMs:     r.CooldownUntilMs,
		LastStopReason:      r.LastStopReason,
		RecentWaves:         protocol.NormalizeAutopilotRecentWaves(r.RecentWaves),
	}
}

type autopilotPersistedBlob struct {
	protocol.ThreadAutopilotConfig
	RecentWaves []protocol.ThreadAutopilotWaveRecord `json:"recentWaves,omitempty"`
}

func autopilotDayKey(now time.Time) string {
	if now.IsZero() {
		now = time.Now()
	}
	return now.Local().Format("2006-01-02")
}

func decodeAutopilotBlobJSON(raw string) (protocol.ThreadAutopilotConfig, []protocol.ThreadAutopilotWaveRecord) {
	blob := autopilotPersistedBlob{ThreadAutopilotConfig: protocol.DefaultAutopilotConfig()}
	if strings.TrimSpace(raw) == "" {
		return blob.ThreadAutopilotConfig, nil
	}
	_ = json.Unmarshal([]byte(raw), &blob)
	return protocol.NormalizeAutopilotConfig(blob.ThreadAutopilotConfig), protocol.NormalizeAutopilotRecentWaves(blob.RecentWaves)
}

func encodeAutopilotBlobJSON(cfg protocol.ThreadAutopilotConfig, waves []protocol.ThreadAutopilotWaveRecord) string {
	blob := autopilotPersistedBlob{
		ThreadAutopilotConfig: protocol.NormalizeAutopilotConfig(cfg),
		RecentWaves:           protocol.NormalizeAutopilotRecentWaves(waves),
	}
	b, err := json.Marshal(blob)
	if err != nil {
		return "{}"
	}
	return string(b)
}

func (s *Store) initThreadRunsAutopilotColumns() error {
	if s == nil || s.db == nil {
		return nil
	}
	for _, ddl := range []string{
		`ALTER TABLE thread_runs ADD COLUMN autopilot_enabled INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE thread_runs ADD COLUMN autopilot_config_json TEXT NOT NULL DEFAULT '{}'`,
		`ALTER TABLE thread_runs ADD COLUMN wave_index INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE thread_runs ADD COLUMN waves_today INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE thread_runs ADD COLUMN waves_day_key TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE thread_runs ADD COLUMN wave_turns INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE thread_runs ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE thread_runs ADD COLUMN handoff_streak INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE thread_runs ADD COLUMN cooldown_until_ms INTEGER NOT NULL DEFAULT 0`,
	} {
		_, _ = s.db.Exec(ddl)
	}
	return nil
}

func applyAutopilotDayRollover(row *ThreadRunAutopilotRow, now time.Time) {
	today := autopilotDayKey(now)
	if row.WavesDayKey != today {
		row.WavesDayKey = today
		row.WavesToday = 0
	}
}

// GetThreadRunAutopilot loads workspace-scoped Wave Autopilot state with automatic day rollover.
func (s *Store) GetThreadRunAutopilot(threadID, workspaceID string, now time.Time) (*ThreadRunAutopilotRow, error) {
	if s == nil || s.db == nil {
		return nil, nil
	}
	tid := strings.TrimSpace(threadID)
	ws := NormalizeWorkspaceScope(workspaceID)
	if tid == "" {
		return nil, nil
	}
	var enabledInt int
	var cfgJSON, dayKey, pausedReason string
	var row ThreadRunAutopilotRow
	err := s.db.QueryRow(`SELECT thread_id, workspace_id, autopilot_enabled, autopilot_config_json,
		wave_index, waves_today, waves_day_key, wave_turns, consecutive_failures, handoff_streak,
		cooldown_until_ms, paused_reason, updated_at
		FROM thread_runs WHERE thread_id=? AND workspace_id=?`, tid, ws).Scan(
		&row.ThreadID, &row.WorkspaceID, &enabledInt, &cfgJSON,
		&row.WaveIndex, &row.WavesToday, &dayKey, &row.WaveTurns,
		&row.ConsecutiveFailures, &row.HandoffStreak, &row.CooldownUntilMs, &pausedReason, &row.UpdatedAt,
	)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	row.Enabled = enabledInt != 0
	row.Config, row.RecentWaves = decodeAutopilotBlobJSON(cfgJSON)
	row.WavesDayKey = strings.TrimSpace(dayKey)
	row.LastStopReason = strings.TrimSpace(pausedReason)
	applyAutopilotDayRollover(&row, now)
	return &row, nil
}

// SaveThreadRunAutopilot persists Wave Autopilot fields strictly scoped to workspace_id.
func (s *Store) SaveThreadRunAutopilot(row ThreadRunAutopilotRow, now time.Time) (ThreadRunAutopilotRow, error) {
	row.ThreadID = strings.TrimSpace(row.ThreadID)
	if row.ThreadID == "" {
		return row, fmt.Errorf("thread_id required")
	}
	row.WorkspaceID = NormalizeWorkspaceScope(row.WorkspaceID)
	row.Config = protocol.NormalizeAutopilotConfig(row.Config)
	row.RecentWaves = protocol.NormalizeAutopilotRecentWaves(row.RecentWaves)
	applyAutopilotDayRollover(&row, now)
	if now.IsZero() {
		now = time.Now()
	}
	row.UpdatedAt = now.UnixMilli()
	if s == nil || s.db == nil {
		return row, nil
	}
	if _, err := s.db.Exec(`INSERT OR IGNORE INTO thread_runs(
		thread_id, workspace_id, run_mode, status, stall_timeout_sec, updated_at
	) VALUES(?, ?, ?, ?, ?, ?)`,
		row.ThreadID, row.WorkspaceID, RunModeDiscussion, RunStatusIdle, DefaultStallTimeoutSec, row.UpdatedAt,
	); err != nil {
		return row, err
	}
	res, err := s.db.Exec(`UPDATE thread_runs SET
		autopilot_enabled=?, autopilot_config_json=?, wave_index=?, waves_today=?, waves_day_key=?,
		wave_turns=?, consecutive_failures=?, handoff_streak=?, cooldown_until_ms=?, updated_at=?
		WHERE thread_id=? AND workspace_id=?`,
		boolToInt(row.Enabled), encodeAutopilotBlobJSON(row.Config, row.RecentWaves),
		row.WaveIndex, row.WavesToday, row.WavesDayKey,
		row.WaveTurns, row.ConsecutiveFailures, row.HandoffStreak, row.CooldownUntilMs,
		row.UpdatedAt, row.ThreadID, row.WorkspaceID,
	)
	if err != nil {
		return row, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return row, fmt.Errorf("thread_run scope mismatch for thread %s", row.ThreadID)
	}
	return row, nil
}

// SetThreadRunAutopilotEnabled toggles Wave Autopilot on a workspace-scoped thread_runs row.
func (s *Store) SetThreadRunAutopilotEnabled(
	threadID, workspaceID string, enabled bool, cfg *protocol.ThreadAutopilotConfig, now time.Time,
) (ThreadRunAutopilotRow, error) {
	tid, ws := strings.TrimSpace(threadID), NormalizeWorkspaceScope(workspaceID)
	if tid == "" {
		return ThreadRunAutopilotRow{}, fmt.Errorf("thread_id required")
	}
	if now.IsZero() {
		now = time.Now()
	}
	cur, err := s.GetThreadRunAutopilot(tid, ws, now)
	if err != nil {
		return ThreadRunAutopilotRow{}, err
	}
	next := ThreadRunAutopilotRow{ThreadID: tid, WorkspaceID: ws, Config: protocol.DefaultAutopilotConfig(), WavesDayKey: autopilotDayKey(now)}
	if cur != nil {
		next = *cur
	}
	if cfg != nil {
		next.Config = protocol.NormalizeAutopilotConfig(*cfg)
	}
	next.Enabled = enabled
	if enabled {
		next.ConsecutiveFailures, next.HandoffStreak, next.LastStopReason = 0, 0, ""
		if next.WaveIndex == 0 {
			next.WaveIndex = 1
		}
	} else {
		next.CooldownUntilMs = 0
	}
	saved, err := s.SaveThreadRunAutopilot(next, now)
	if err != nil || s == nil || s.db == nil {
		return saved, err
	}
	if enabled {
		_, err = s.db.Exec(`UPDATE thread_runs SET run_mode=?, no_progress_turns=0, paused_reason='',
			status=CASE WHEN status IN (?, ?) THEN ? ELSE status END, updated_at=?
			WHERE thread_id=? AND workspace_id=?`,
			RunModeExecution, RunStatusStalled, RunStatusUserStopped, RunStatusIdle, saved.UpdatedAt, tid, ws,
		)
	}
	return saved, err
}
