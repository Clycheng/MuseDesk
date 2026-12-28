package storage

import (
	"database/sql"
	"strings"
	"time"
)

func (s *Store) ensureProbeMetaTables() error {
	if s == nil || s.db == nil {
		return nil
	}
	const ddl = `
CREATE TABLE IF NOT EXISTS probe_daily_wakes (
	workspace_id TEXT NOT NULL, utc_day TEXT NOT NULL,
	wake_count INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL,
	PRIMARY KEY (workspace_id, utc_day)
);
CREATE TABLE IF NOT EXISTS probe_snapshots (
	schedule_id TEXT PRIMARY KEY, snapshot_json TEXT NOT NULL, updated_at INTEGER NOT NULL
);`
	_, err := s.db.Exec(ddl)
	return err
}

// CountPendingDraftPlans returns the exact count of pending draft plans in the given workspace scope.
func (s *Store) CountPendingDraftPlans(workspaceID string) (int, error) {
	if s == nil || s.db == nil {
		return 0, nil
	}
	var cnt int
	err := s.db.QueryRow(
		`SELECT COUNT(*) FROM draft_plans WHERE workspace_id=? AND status=?`,
		NormalizeWorkspaceScope(workspaceID), DraftStatusPending,
	).Scan(&cnt)
	return cnt, err
}

// GetProbeDailyWakeCount returns the recorded autonomous probe wake count for a workspace on a UTC day (YYYY-MM-DD).
func (s *Store) GetProbeDailyWakeCount(workspaceID, utcDay string) (int, error) {
	if s == nil || s.db == nil {
		return 0, nil
	}
	if err := s.ensureProbeMetaTables(); err != nil {
		return 0, err
	}
	var cnt int
	err := s.db.QueryRow(
		`SELECT wake_count FROM probe_daily_wakes WHERE workspace_id=? AND utc_day=?`,
		NormalizeWorkspaceScope(workspaceID), strings.TrimSpace(utcDay),
	).Scan(&cnt)
	if err == sql.ErrNoRows {
		return 0, nil
	}
	return cnt, err
}

// TryConsumeProbeDailyWake atomically checks whether the workspace is below its daily UTC wake limit
// and increments the counter inside a single SQLite transaction.
func (s *Store) TryConsumeProbeDailyWake(workspaceID, utcDay string, limit int, nowMs int64) (bool, int, error) {
	if s == nil || s.db == nil {
		return true, 0, nil
	}
	if limit <= 0 {
		return false, 0, nil
	}
	if err := s.ensureProbeMetaTables(); err != nil {
		return false, 0, err
	}
	if nowMs <= 0 {
		nowMs = time.Now().UnixMilli()
	}
	ws, day := NormalizeWorkspaceScope(workspaceID), strings.TrimSpace(utcDay)

	tx, err := s.db.Begin()
	if err != nil {
		return false, 0, err
	}
	defer func() { _ = tx.Rollback() }()

	var cur int
	err = tx.QueryRow(`SELECT wake_count FROM probe_daily_wakes WHERE workspace_id=? AND utc_day=?`, ws, day).Scan(&cur)
	if err != nil && err != sql.ErrNoRows {
		return false, 0, err
	}
	if cur >= limit {
		return false, cur, nil
	}

	next := cur + 1
	_, err = tx.Exec(
		`INSERT INTO probe_daily_wakes(workspace_id, utc_day, wake_count, updated_at) VALUES(?, ?, ?, ?)
		 ON CONFLICT(workspace_id, utc_day) DO UPDATE SET wake_count=excluded.wake_count, updated_at=excluded.updated_at`,
		ws, day, next, nowMs,
	)
	if err != nil {
		return false, cur, err
	}
	if parsed, perr := time.Parse("2006-01-02", day); perr == nil {
		_, _ = tx.Exec(`DELETE FROM probe_daily_wakes WHERE utc_day < ?`, parsed.AddDate(0, 0, -7).Format("2006-01-02"))
	}
	if err := tx.Commit(); err != nil {
		return false, cur, err
	}
	return true, next, nil
}

// GetProbeSnapshot loads the last persisted file snapshot JSON for a schedule probe.
func (s *Store) GetProbeSnapshot(scheduleID string) (string, error) {
	id := strings.TrimSpace(scheduleID)
	if s == nil || s.db == nil || id == "" {
		return "", nil
	}
	if err := s.ensureProbeMetaTables(); err != nil {
		return "", err
	}
	var raw string
	err := s.db.QueryRow(`SELECT snapshot_json FROM probe_snapshots WHERE schedule_id=?`, id).Scan(&raw)
	if err == sql.ErrNoRows {
		return "", nil
	}
	return raw, err
}

// SaveProbeSnapshot upserts the serialized file snapshot JSON for a schedule probe.
func (s *Store) SaveProbeSnapshot(scheduleID, snapshotJSON string, updatedAt int64) error {
	id := strings.TrimSpace(scheduleID)
	if s == nil || s.db == nil || id == "" {
		return nil
	}
	if err := s.ensureProbeMetaTables(); err != nil {
		return err
	}
	if updatedAt <= 0 {
		updatedAt = time.Now().UnixMilli()
	}
	_, err := s.db.Exec(
		`INSERT INTO probe_snapshots(schedule_id, snapshot_json, updated_at) VALUES(?, ?, ?)
		 ON CONFLICT(schedule_id) DO UPDATE SET snapshot_json=excluded.snapshot_json, updated_at=excluded.updated_at`,
		id, snapshotJSON, updatedAt,
	)
	return err
}
