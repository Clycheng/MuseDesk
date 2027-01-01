package storage

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"strings"
	"time"
)

const (
	EvolutionMaxOpenDefects         = 10
	EvolutionSelfHealDailyLimit     = 1
	EvolutionDefectStatusOpen       = "open"
	EvolutionDefectStatusDismissed  = "dismissed"
	EvolutionDefectStatusCandidate  = "selfheal_candidate"
	SelfHealStageWorktreeReady      = "worktree_ready"
	SelfHealStageRedRecorded        = "red_test_recorded"
	SelfHealStageGreenVerified      = "green_verified"
	SelfHealStageAwaitingOwnerMerge = "awaiting_owner_merge"
	SelfHealStageFailed             = "failed"
	SelfHealStageCleanedUp          = "cleaned_up"
	evolutionDefectCols             = `id, workspace_id, signal_type, severity, fingerprint, title, evidence, hit_count, status, first_seen_at, last_seen_at`
)

type EvolutionDefectRow struct {
	ID          string `json:"id"`
	WorkspaceID string `json:"workspaceId"`
	SignalType  string `json:"signalType"`
	Severity    string `json:"severity"`
	Fingerprint string `json:"fingerprint"`
	Title       string `json:"title"`
	Evidence    string `json:"evidence"`
	HitCount    int    `json:"hitCount"`
	Status      string `json:"status"`
	FirstSeenAt int64  `json:"firstSeenAt"`
	LastSeenAt  int64  `json:"lastSeenAt"`
}

type EvolutionPatrolConfigRow struct {
	WorkspaceID     string
	SelfHealEnabled bool
	LastPatrolAt    int64
}

func EvolutionDefectID(workspaceID, fingerprint string) string {
	sum := sha256.Sum256([]byte(normalizeEvolutionWS(workspaceID) + "\n" + strings.TrimSpace(fingerprint)))
	return "def_" + hex.EncodeToString(sum[:])[:16]
}

func (s *Store) initEvolutionPatrolTables() error {
	_, err := s.db.Exec(
		`CREATE TABLE IF NOT EXISTS evolution_defects (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, signal_type TEXT NOT NULL, severity TEXT NOT NULL, fingerprint TEXT NOT NULL, title TEXT NOT NULL, evidence TEXT NOT NULL DEFAULT '', hit_count INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'open', first_seen_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, UNIQUE(workspace_id, fingerprint));
CREATE INDEX IF NOT EXISTS idx_evolution_defects_ws_status ON evolution_defects(workspace_id, status, last_seen_at DESC);
CREATE TABLE IF NOT EXISTS evolution_patrol_config (workspace_id TEXT PRIMARY KEY, self_heal_enabled INTEGER NOT NULL DEFAULT 0, last_patrol_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS evolution_selfheal_runs (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, defect_id TEXT NOT NULL, branch_name TEXT NOT NULL, worktree_path TEXT NOT NULL, stage TEXT NOT NULL, red_evidence TEXT NOT NULL DEFAULT '', green_evidence TEXT NOT NULL DEFAULT '', diff_stat TEXT NOT NULL DEFAULT '', error_msg TEXT NOT NULL DEFAULT '', started_at INTEGER NOT NULL, finished_at INTEGER NOT NULL DEFAULT 0, cleaned_at INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_evolution_selfheal_ws_ts ON evolution_selfheal_runs(workspace_id, started_at DESC);`)
	return err
}

func scanEvolutionDefect(sc interface{ Scan(...any) error }) (EvolutionDefectRow, error) {
	var d EvolutionDefectRow
	return d, sc.Scan(&d.ID, &d.WorkspaceID, &d.SignalType, &d.Severity, &d.Fingerprint, &d.Title, &d.Evidence, &d.HitCount, &d.Status, &d.FirstSeenAt, &d.LastSeenAt)
}

func (s *Store) UpsertEvolutionDefect(d EvolutionDefectRow) (bool, error) {
	if s == nil || s.db == nil || strings.TrimSpace(d.Fingerprint) == "" {
		return false, nil
	}
	wsID, fp, now := normalizeEvolutionWS(d.WorkspaceID), strings.TrimSpace(d.Fingerprint), d.LastSeenAt
	if now <= 0 {
		now = time.Now().UnixMilli()
	}
	res, err := s.db.Exec(`UPDATE evolution_defects SET hit_count=hit_count+1, severity=?, title=?, evidence=?, last_seen_at=? WHERE workspace_id=? AND fingerprint=?`, d.Severity, d.Title, d.Evidence, now, wsID, fp)
	if err != nil {
		return false, err
	}
	if n, _ := res.RowsAffected(); n > 0 {
		return false, nil
	}
	if _, err := s.db.Exec(`INSERT INTO evolution_defects (`+evolutionDefectCols+`) VALUES (?,?,?,?,?,?,?,1,?,?,?)`, EvolutionDefectID(wsID, fp), wsID, d.SignalType, d.Severity, fp, d.Title, d.Evidence, EvolutionDefectStatusOpen, now, now); err != nil {
		return false, err
	}
	_, _ = s.db.Exec(`DELETE FROM evolution_defects WHERE workspace_id=? AND status=? AND id NOT IN (SELECT id FROM evolution_defects WHERE workspace_id=? AND status=? ORDER BY CASE WHEN severity='critical' THEN 0 ELSE 1 END, last_seen_at DESC LIMIT ?)`, wsID, EvolutionDefectStatusOpen, wsID, EvolutionDefectStatusOpen, EvolutionMaxOpenDefects)
	return true, nil
}

func (s *Store) ListEvolutionDefects(workspaceID string) ([]EvolutionDefectRow, error) {
	if s == nil || s.db == nil {
		return []EvolutionDefectRow{}, nil
	}
	rows, err := s.db.Query(`SELECT `+evolutionDefectCols+` FROM evolution_defects WHERE workspace_id=? ORDER BY CASE WHEN status='open' THEN 0 WHEN status='selfheal_candidate' THEN 1 ELSE 2 END, CASE WHEN severity='critical' THEN 0 ELSE 1 END, last_seen_at DESC LIMIT 30`, normalizeEvolutionWS(workspaceID))
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]EvolutionDefectRow, 0)
	for rows.Next() {
		d, sErr := scanEvolutionDefect(rows)
		if sErr != nil {
			return nil, sErr
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

func (s *Store) GetEvolutionDefect(workspaceID, defectID string) (*EvolutionDefectRow, error) {
	if s == nil || s.db == nil {
		return nil, ErrEvolutionDraftNotFound
	}
	d, err := scanEvolutionDefect(s.db.QueryRow(`SELECT `+evolutionDefectCols+` FROM evolution_defects WHERE workspace_id=? AND id=?`, normalizeEvolutionWS(workspaceID), strings.TrimSpace(defectID)))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrEvolutionDraftNotFound
	}
	return &d, err
}

func (s *Store) UpdateEvolutionDefectStatus(workspaceID, defectID, fromStatus, toStatus string, nowMs int64) error {
	if s == nil || s.db == nil {
		return ErrEvolutionDraftNotFound
	}
	res, err := s.db.Exec(`UPDATE evolution_defects SET status=?, last_seen_at=? WHERE workspace_id=? AND id=? AND status=?`, toStatus, nowMs, normalizeEvolutionWS(workspaceID), strings.TrimSpace(defectID), fromStatus)
	return checkEvolutionRowsAffected(res, err)
}

func (s *Store) GetEvolutionPatrolConfig(workspaceID string) (EvolutionPatrolConfigRow, error) {
	wsID := normalizeEvolutionWS(workspaceID)
	cfg := EvolutionPatrolConfigRow{WorkspaceID: wsID}
	if s == nil || s.db == nil {
		return cfg, nil
	}
	var enabled int
	if err := s.db.QueryRow(`SELECT self_heal_enabled, last_patrol_at FROM evolution_patrol_config WHERE workspace_id=?`, wsID).Scan(&enabled, &cfg.LastPatrolAt); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return cfg, nil
		}
		return cfg, err
	}
	cfg.SelfHealEnabled = enabled != 0
	return cfg, nil
}

func (s *Store) SetEvolutionSelfHealEnabled(workspaceID string, enabled bool) error {
	if s == nil || s.db == nil {
		return nil
	}
	flag := 0
	if enabled {
		flag = 1
	}
	_, err := s.db.Exec(`INSERT INTO evolution_patrol_config (workspace_id, self_heal_enabled, last_patrol_at) VALUES (?, ?, 0) ON CONFLICT(workspace_id) DO UPDATE SET self_heal_enabled = excluded.self_heal_enabled`, normalizeEvolutionWS(workspaceID), flag)
	return err
}

func (s *Store) TouchEvolutionPatrolTime(workspaceID string, nowMs int64) error {
	if s == nil || s.db == nil {
		return nil
	}
	_, err := s.db.Exec(`INSERT INTO evolution_patrol_config (workspace_id, self_heal_enabled, last_patrol_at) VALUES (?, 0, ?) ON CONFLICT(workspace_id) DO UPDATE SET last_patrol_at = excluded.last_patrol_at`, normalizeEvolutionWS(workspaceID), nowMs)
	return err
}
