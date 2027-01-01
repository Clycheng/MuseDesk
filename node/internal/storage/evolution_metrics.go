package storage

import (
	"database/sql"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	EvolutionKindEngineTurn = "engine_turn"
	EvolutionKindAgentStep  = "agent_step"
	EvolutionKindSkillRead  = "skill_read"
)

// EvolutionTelemetryEvent is one compact, content-free operational telemetry record.
type EvolutionTelemetryEvent struct {
	WorkspaceID string
	Kind        string
	SubjectID   string
	Outcome     string
	DurationMs  int64
	ErrorCode   string
	CreatedAt   int64
}

// EvolutionAggregateRow summarizes counters for a single (kind, subject_id) within a workspace window.
type EvolutionAggregateRow struct {
	Kind            string
	SubjectID       string
	Total           int
	OKCount         int
	ErrorCount      int
	RateLimitCount  int
	TimeoutCount    int
	FirstPassCount  int
	ReworkPassCount int
	RejectedCount   int
	TotalDurationMs int64
	LastAt          int64
}

// EngineWindowStats summarizes recent engine turn health over a short sliding window.
type EngineWindowStats struct {
	Total         int
	Failures      int
	RateLimits    int
	Timeouts      int
	LastErrorCode string
	LastAt        int64
}

func (s *Store) initEvolutionMetricsTable() error {
	const ddl = `
CREATE TABLE IF NOT EXISTS evolution_telemetry (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  outcome TEXT NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  error_code TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_evolution_telemetry_ws_kind_ts
  ON evolution_telemetry(workspace_id, kind, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_evolution_telemetry_kind_subj_ts
  ON evolution_telemetry(kind, subject_id, created_at DESC);
`
	_, err := s.db.Exec(ddl)
	return err
}

func sanitizeEvolutionErrorCode(raw string) string {
	clean := strings.Join(strings.Fields(strings.TrimSpace(raw)), " ")
	if clean == "" {
		return ""
	}
	if utf8.RuneCountInString(clean) <= 64 {
		return clean
	}
	runes := []rune(clean)
	return string(runes[:64])
}

// RecordEvolutionTelemetry inserts one lightweight counter event scoped to workspace_id.
// It strictly stores structured metadata and never stores raw conversation text.
func (s *Store) RecordEvolutionTelemetry(ev EvolutionTelemetryEvent) error {
	if s == nil || s.db == nil {
		return nil
	}
	kind := strings.TrimSpace(ev.Kind)
	subj := strings.TrimSpace(ev.SubjectID)
	outcome := strings.TrimSpace(ev.Outcome)
	if kind == "" || subj == "" || outcome == "" {
		return nil
	}
	wsID := NormalizeWorkspaceScope(ev.WorkspaceID)
	if wsID == "" {
		wsID = GeneralWorkspaceID
	}
	dur := ev.DurationMs
	if dur < 0 {
		dur = 0
	}
	ts := ev.CreatedAt
	if ts <= 0 {
		ts = time.Now().UnixMilli()
	}
	_, err := s.db.Exec(
		`INSERT INTO evolution_telemetry (workspace_id, kind, subject_id, outcome, duration_ms, error_code, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?)`,
		wsID, kind, subj, outcome, dur, sanitizeEvolutionErrorCode(ev.ErrorCode), ts,
	)
	return err
}

// QueryEvolutionAggregates returns workspace-isolated aggregates for events at or after sinceMs.
func (s *Store) QueryEvolutionAggregates(workspaceID string, sinceMs int64) ([]EvolutionAggregateRow, error) {
	if s == nil || s.db == nil {
		return nil, nil
	}
	wsID := NormalizeWorkspaceScope(workspaceID)
	if wsID == "" {
		wsID = GeneralWorkspaceID
	}
	rows, err := s.db.Query(`
		SELECT kind, subject_id,
			COUNT(*) AS total,
			SUM(CASE WHEN outcome = 'ok' THEN 1 ELSE 0 END) AS ok_cnt,
			SUM(CASE WHEN outcome = 'error' THEN 1 ELSE 0 END) AS err_cnt,
			SUM(CASE WHEN outcome = 'rate_limit' THEN 1 ELSE 0 END) AS rl_cnt,
			SUM(CASE WHEN outcome = 'timeout' THEN 1 ELSE 0 END) AS to_cnt,
			SUM(CASE WHEN outcome = 'first_pass' THEN 1 ELSE 0 END) AS fp_cnt,
			SUM(CASE WHEN outcome = 'rework_pass' THEN 1 ELSE 0 END) AS rw_cnt,
			SUM(CASE WHEN outcome = 'rejected' THEN 1 ELSE 0 END) AS rej_cnt,
			COALESCE(SUM(duration_ms), 0) AS total_dur,
			COALESCE(MAX(created_at), 0) AS last_at
		FROM evolution_telemetry
		WHERE workspace_id = ? AND created_at >= ?
		GROUP BY kind, subject_id
		ORDER BY kind ASC, total DESC, subject_id ASC
	`, wsID, sinceMs)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	var out []EvolutionAggregateRow
	for rows.Next() {
		var r EvolutionAggregateRow
		if scanErr := rows.Scan(
			&r.Kind, &r.SubjectID, &r.Total,
			&r.OKCount, &r.ErrorCount, &r.RateLimitCount, &r.TimeoutCount,
			&r.FirstPassCount, &r.ReworkPassCount, &r.RejectedCount,
			&r.TotalDurationMs, &r.LastAt,
		); scanErr != nil {
			return nil, scanErr
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// QueryRecentEngineWindow summarizes recent engine turns for sliding-window cooldown detection.
func (s *Store) QueryRecentEngineWindow(engineID string, sinceMs int64) (EngineWindowStats, error) {
	var stats EngineWindowStats
	if s == nil || s.db == nil || strings.TrimSpace(engineID) == "" {
		return stats, nil
	}
	row := s.db.QueryRow(`
		SELECT
			COUNT(*) AS total,
			SUM(CASE WHEN outcome IN ('error', 'rate_limit', 'timeout') THEN 1 ELSE 0 END) AS failures,
			SUM(CASE WHEN outcome = 'rate_limit' THEN 1 ELSE 0 END) AS rl_cnt,
			SUM(CASE WHEN outcome = 'timeout' THEN 1 ELSE 0 END) AS to_cnt,
			COALESCE(MAX(created_at), 0) AS last_at
		FROM evolution_telemetry
		WHERE kind = ? AND subject_id = ? AND created_at >= ?
	`, EvolutionKindEngineTurn, strings.TrimSpace(engineID), sinceMs)
	var failures, rl, to sql.NullInt64
	if err := row.Scan(&stats.Total, &failures, &rl, &to, &stats.LastAt); err != nil {
		return stats, err
	}
	stats.Failures = int(failures.Int64)
	stats.RateLimits = int(rl.Int64)
	stats.Timeouts = int(to.Int64)
	if stats.Failures > 0 {
		_ = s.db.QueryRow(`
			SELECT error_code FROM evolution_telemetry
			WHERE kind = ? AND subject_id = ? AND created_at >= ? AND error_code != ''
			ORDER BY created_at DESC, id DESC LIMIT 1
		`, EvolutionKindEngineTurn, strings.TrimSpace(engineID), sinceMs).Scan(&stats.LastErrorCode)
	}
	return stats, nil
}

// PruneOldEvolutionTelemetry deletes telemetry rows older than beforeMs.
func (s *Store) PruneOldEvolutionTelemetry(beforeMs int64) (int64, error) {
	if s == nil || s.db == nil {
		return 0, nil
	}
	res, err := s.db.Exec(`DELETE FROM evolution_telemetry WHERE created_at < ?`, beforeMs)
	if err != nil {
		return 0, err
	}
	n, _ := res.RowsAffected()
	return n, nil
}
