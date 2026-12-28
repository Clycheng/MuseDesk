package storage

import (
	"database/sql"
	"time"
)

type ScheduleRow struct {
	ID                   string `json:"id"`
	Name                 string `json:"name"`
	ThreadID             string `json:"threadId"`
	Prompt               string `json:"prompt"`
	Kind                 string `json:"kind"` // "cron" | "once"
	CronExpr             string `json:"cronExpr"`
	RunAtMs              int64  `json:"runAtMs"`
	Enabled              bool   `json:"enabled"`
	FallbackEngine       bool   `json:"fallbackEngine"`
	NotifyChannels       bool   `json:"notifyChannels"`
	ProbeType            string `json:"probeType,omitempty"`       // "" | "stalled_task" | "git_changed" | "diag_error"
	ProbeConfigJSON      string `json:"probeConfigJson,omitempty"` // JSON object for probe parameters
	LastCheckedAt        int64  `json:"lastCheckedAt,omitempty"`
	LastProbeFingerprint string `json:"lastProbeFingerprint,omitempty"`
	NextRunMs            int64  `json:"nextRunMs"`
	LastRunMs            int64  `json:"lastRunMs"`
	LastStatus           string `json:"lastStatus"` // "" | "running" | "ok" | "error" | "skipped"
	LastSummary          string `json:"lastSummary"`
	RunCount             int    `json:"runCount"`
	CreatedAt            int64  `json:"createdAt"`
	UpdatedAt            int64  `json:"updatedAt"`
}

func (s *Store) initScheduleProbeColumns() error {
	if s == nil || s.db == nil {
		return nil
	}
	for _, ddl := range []string{
		`ALTER TABLE schedules ADD COLUMN probe_type TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE schedules ADD COLUMN probe_config_json TEXT NOT NULL DEFAULT '{}'`,
		`ALTER TABLE schedules ADD COLUMN last_checked_at INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE schedules ADD COLUMN last_probe_fingerprint TEXT NOT NULL DEFAULT ''`,
	} {
		_, _ = s.db.Exec(ddl)
	}
	return nil
}

func boolToInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

func (s *Store) UpsertSchedule(r ScheduleRow) error {
	if s == nil {
		return nil
	}
	now := time.Now().UnixMilli()
	if r.CreatedAt == 0 {
		r.CreatedAt = now
	}
	r.UpdatedAt = now
	if r.Kind != "once" {
		r.Kind = "cron"
	}
	if r.ProbeConfigJSON == "" {
		r.ProbeConfigJSON = "{}"
	}
	_, err := s.db.Exec(`
INSERT INTO schedules(
  id, name, thread_id, prompt, kind, cron_expr, run_at_ms,
  enabled, fallback_engine, notify_channels,
  probe_type, probe_config_json, last_checked_at, last_probe_fingerprint,
  next_run_ms, last_run_ms, last_status, last_summary, run_count,
  created_at, updated_at
) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  name=excluded.name,
  thread_id=excluded.thread_id,
  prompt=excluded.prompt,
  kind=excluded.kind,
  cron_expr=excluded.cron_expr,
  run_at_ms=excluded.run_at_ms,
  enabled=excluded.enabled,
  fallback_engine=excluded.fallback_engine,
  notify_channels=excluded.notify_channels,
  probe_type=excluded.probe_type,
  probe_config_json=excluded.probe_config_json,
  last_checked_at=excluded.last_checked_at,
  last_probe_fingerprint=excluded.last_probe_fingerprint,
  next_run_ms=excluded.next_run_ms,
  last_run_ms=excluded.last_run_ms,
  last_status=excluded.last_status,
  last_summary=excluded.last_summary,
  run_count=excluded.run_count,
  updated_at=excluded.updated_at`,
		r.ID, r.Name, r.ThreadID, r.Prompt, r.Kind, r.CronExpr, r.RunAtMs,
		boolToInt(r.Enabled), boolToInt(r.FallbackEngine), boolToInt(r.NotifyChannels),
		r.ProbeType, r.ProbeConfigJSON, r.LastCheckedAt, r.LastProbeFingerprint,
		r.NextRunMs, r.LastRunMs, r.LastStatus, r.LastSummary, r.RunCount,
		r.CreatedAt, r.UpdatedAt,
	)
	return err
}

func scanScheduleRow(scanner interface{ Scan(dest ...any) error }) (ScheduleRow, error) {
	var r ScheduleRow
	var enabled, fallback, notify int
	err := scanner.Scan(
		&r.ID, &r.Name, &r.ThreadID, &r.Prompt, &r.Kind, &r.CronExpr, &r.RunAtMs,
		&enabled, &fallback, &notify,
		&r.ProbeType, &r.ProbeConfigJSON, &r.LastCheckedAt, &r.LastProbeFingerprint,
		&r.NextRunMs, &r.LastRunMs, &r.LastStatus, &r.LastSummary, &r.RunCount,
		&r.CreatedAt, &r.UpdatedAt,
	)
	if err != nil {
		return r, err
	}
	r.Enabled = enabled != 0
	r.FallbackEngine = fallback != 0
	r.NotifyChannels = notify != 0
	return r, nil
}

func (s *Store) ListSchedules() ([]ScheduleRow, error) {
	if s == nil {
		return nil, nil
	}
	rows, err := s.db.Query(`
SELECT id, name, thread_id, prompt, kind, cron_expr, run_at_ms,
       enabled, fallback_engine, notify_channels,
       COALESCE(probe_type, ''), COALESCE(probe_config_json, '{}'), COALESCE(last_checked_at, 0), COALESCE(last_probe_fingerprint, ''),
       next_run_ms, last_run_ms, last_status, last_summary, run_count,
       created_at, updated_at
FROM schedules
ORDER BY enabled DESC, created_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]ScheduleRow, 0)
	for rows.Next() {
		r, err := scanScheduleRow(rows)
		if err == nil {
			out = append(out, r)
		}
	}
	return out, nil
}

func (s *Store) GetSchedule(id string) (*ScheduleRow, error) {
	if s == nil || id == "" {
		return nil, nil
	}
	row := s.db.QueryRow(`
SELECT id, name, thread_id, prompt, kind, cron_expr, run_at_ms,
       enabled, fallback_engine, notify_channels,
       COALESCE(probe_type, ''), COALESCE(probe_config_json, '{}'), COALESCE(last_checked_at, 0), COALESCE(last_probe_fingerprint, ''),
       next_run_ms, last_run_ms, last_status, last_summary, run_count,
       created_at, updated_at
FROM schedules WHERE id = ?`, id)
	r, err := scanScheduleRow(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &r, nil
}

// UpdateScheduleProbeCheck records a 0-Token probe check timestamp and observed fingerprint without triggering a run.
func (s *Store) UpdateScheduleProbeCheck(id string, checkedAt int64, fingerprint string) error {
	if s == nil || s.db == nil || id == "" {
		return nil
	}
	if checkedAt == 0 {
		checkedAt = time.Now().UnixMilli()
	}
	_, err := s.db.Exec(
		`UPDATE schedules SET last_checked_at=?, last_probe_fingerprint=?, updated_at=? WHERE id=?`,
		checkedAt, fingerprint, checkedAt, id,
	)
	return err
}

func (s *Store) DeleteSchedule(id string) error {
	if s == nil || id == "" {
		return nil
	}
	_, err := s.db.Exec(`DELETE FROM schedules WHERE id = ?`, id)
	return err
}
