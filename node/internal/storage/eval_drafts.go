package storage

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

const (
	EvalStatusRunning  = "running"
	EvalStatusDone     = "completed"
	EvalStatusTimedOut = "timed_out"
	EvalStatusFailed   = "failed"

	EvalStanceApprove     = "approve"
	EvalStanceConditional = "conditional"
	EvalStanceReject      = "reject"
	EvalStanceTimeout     = "timeout"
)

var ErrDailyEvalLimitReached = errors.New("daily workspace evaluation limit reached")

// EvalRunRow persists a workspace-isolated blind evaluation run.
type EvalRunRow struct {
	ID               string `json:"id"`
	WorkspaceID      string `json:"workspaceId"`
	ThreadID         string `json:"threadId"`
	Topic            string `json:"topic"`
	Status           string `json:"status"`
	RoundCount       int    `json:"roundCount"`
	ParticipantsJSON string `json:"participantsJson"`
	Summary          string `json:"summary"`
	CreatedAt        int64  `json:"createdAt"`
	UpdatedAt        int64  `json:"updatedAt"`
}

// EvalOpinionRow persists an immutable per-lane opinion record.
type EvalOpinionRow struct {
	ID            string `json:"id"`
	EvalRunID     string `json:"evalRunId"`
	WorkspaceID   string `json:"workspaceId"`
	Round         int    `json:"round"`
	ParticipantID string `json:"participantId"`
	RoleName      string `json:"roleName"`
	Lens          string `json:"lens"`
	Stance        string `json:"stance"`
	Content       string `json:"content"`
	CreatedAt     int64  `json:"createdAt"`
}

func (s *Store) initEvalAndDraftTables() error {
	if s == nil || s.db == nil {
		return nil
	}
	const ddl = `
CREATE TABLE IF NOT EXISTS eval_runs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  thread_id TEXT NOT NULL DEFAULT '',
  topic TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',
  round_count INTEGER NOT NULL DEFAULT 0,
  participants_json TEXT NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_eval_runs_ws ON eval_runs(workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS eval_opinions (
  id TEXT PRIMARY KEY,
  eval_run_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  round INTEGER NOT NULL,
  participant_id TEXT NOT NULL,
  role_name TEXT NOT NULL DEFAULT '',
  lens TEXT NOT NULL DEFAULT '',
  stance TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE(eval_run_id, round, participant_id)
);
CREATE INDEX IF NOT EXISTS idx_eval_opinions_run ON eval_opinions(eval_run_id, workspace_id, round, created_at ASC);

CREATE TABLE IF NOT EXISTS draft_plans (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  source_thread_id TEXT NOT NULL DEFAULT '',
  eval_run_id TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  kickoff_prompt TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  owner_note TEXT NOT NULL DEFAULT '',
  kickoff_dispatched INTEGER NOT NULL DEFAULT 0,
  created_group_id TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  decided_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_draft_plans_ws_status ON draft_plans(workspace_id, status, created_at DESC);
`
	_, err := s.db.Exec(ddl)
	return err
}

// CreateEvalRunAtomic atomically checks the workspace daily eval ceiling and inserts the run in ONE SQLite tx.
func (s *Store) CreateEvalRunAtomic(r EvalRunRow, dayStartMs int64, dailyLimit int) error {
	if s == nil || s.db == nil {
		return fmt.Errorf("store unavailable")
	}
	now := time.Now().UnixMilli()
	if r.CreatedAt == 0 {
		r.CreatedAt = now
	}
	if r.UpdatedAt == 0 {
		r.UpdatedAt = r.CreatedAt
	}
	r.WorkspaceID = NormalizeWorkspaceScope(r.WorkspaceID)
	if r.ParticipantsJSON == "" {
		r.ParticipantsJSON = "[]"
	}
	if r.Status == "" {
		r.Status = EvalStatusRunning
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if dailyLimit > 0 {
		var todayCnt int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM eval_runs WHERE workspace_id=? AND created_at >= ?`, r.WorkspaceID, dayStartMs).Scan(&todayCnt); err != nil {
			return err
		}
		if todayCnt >= dailyLimit {
			return ErrDailyEvalLimitReached
		}
	}
	_, err = tx.Exec(`
INSERT INTO eval_runs(id, workspace_id, thread_id, topic, status, round_count, participants_json, summary, created_at, updated_at)
VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		r.ID, r.WorkspaceID, r.ThreadID, r.Topic, r.Status, r.RoundCount, r.ParticipantsJSON, r.Summary, r.CreatedAt, r.UpdatedAt,
	)
	if err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) CreateEvalRun(r EvalRunRow) error {
	return s.CreateEvalRunAtomic(r, 0, 0)
}

func (s *Store) UpdateEvalRun(id, workspaceID, status string, roundCount int, participantsJSON, summary string) error {
	if s == nil || s.db == nil {
		return fmt.Errorf("store unavailable")
	}
	ws := NormalizeWorkspaceScope(workspaceID)
	now := time.Now().UnixMilli()
	if participantsJSON == "" {
		_, err := s.db.Exec(`
UPDATE eval_runs SET status=?, round_count=?, summary=?, updated_at=?
WHERE id=? AND workspace_id=?`,
			status, roundCount, summary, now, id, ws,
		)
		return err
	}
	_, err := s.db.Exec(`
UPDATE eval_runs SET status=?, round_count=?, participants_json=?, summary=?, updated_at=?
WHERE id=? AND workspace_id=?`,
		status, roundCount, participantsJSON, summary, now, id, ws,
	)
	return err
}

func (s *Store) GetEvalRun(id, workspaceID string) (*EvalRunRow, error) {
	if s == nil || s.db == nil || strings.TrimSpace(id) == "" {
		return nil, nil
	}
	ws := NormalizeWorkspaceScope(workspaceID)
	var r EvalRunRow
	err := s.db.QueryRow(`
SELECT id, workspace_id, thread_id, topic, status, round_count, participants_json, summary, created_at, updated_at
FROM eval_runs WHERE id=? AND workspace_id=?`, id, ws,
	).Scan(&r.ID, &r.WorkspaceID, &r.ThreadID, &r.Topic, &r.Status, &r.RoundCount, &r.ParticipantsJSON, &r.Summary, &r.CreatedAt, &r.UpdatedAt)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &r, nil
}

func (s *Store) ListEvalRuns(workspaceID string, limit int) ([]EvalRunRow, error) {
	out := make([]EvalRunRow, 0)
	if s == nil || s.db == nil {
		return out, nil
	}
	ws := NormalizeWorkspaceScope(workspaceID)
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := s.db.Query(`
SELECT id, workspace_id, thread_id, topic, status, round_count, participants_json, summary, created_at, updated_at
FROM eval_runs WHERE workspace_id=? ORDER BY created_at DESC LIMIT ?`, ws, limit)
	if err != nil {
		return out, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var r EvalRunRow
		if err := rows.Scan(&r.ID, &r.WorkspaceID, &r.ThreadID, &r.Topic, &r.Status, &r.RoundCount, &r.ParticipantsJSON, &r.Summary, &r.CreatedAt, &r.UpdatedAt); err == nil {
			out = append(out, r)
		}
	}
	return out, nil
}

func (s *Store) CountTodayEvalRuns(workspaceID string, dayStartMs int64) (int, error) {
	if s == nil || s.db == nil {
		return 0, nil
	}
	ws := NormalizeWorkspaceScope(workspaceID)
	var cnt int
	err := s.db.QueryRow(`SELECT COUNT(*) FROM eval_runs WHERE workspace_id=? AND created_at >= ?`, ws, dayStartMs).Scan(&cnt)
	return cnt, err
}

// InsertEvalOpinion appends an immutable participant opinion record. Existing records can never be overwritten.
func (s *Store) InsertEvalOpinion(r EvalOpinionRow) error {
	if s == nil || s.db == nil {
		return fmt.Errorf("store unavailable")
	}
	if r.CreatedAt == 0 {
		r.CreatedAt = time.Now().UnixMilli()
	}
	r.WorkspaceID = NormalizeWorkspaceScope(r.WorkspaceID)
	_, err := s.db.Exec(`
INSERT INTO eval_opinions(id, eval_run_id, workspace_id, round, participant_id, role_name, lens, stance, content, created_at)
VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		r.ID, r.EvalRunID, r.WorkspaceID, r.Round, r.ParticipantID, r.RoleName, r.Lens, r.Stance, r.Content, r.CreatedAt,
	)
	return err
}

func (s *Store) ListEvalOpinions(evalRunID, workspaceID string) ([]EvalOpinionRow, error) {
	out := make([]EvalOpinionRow, 0)
	if s == nil || s.db == nil || strings.TrimSpace(evalRunID) == "" {
		return out, nil
	}
	ws := NormalizeWorkspaceScope(workspaceID)
	rows, err := s.db.Query(`
SELECT id, eval_run_id, workspace_id, round, participant_id, role_name, lens, stance, content, created_at
FROM eval_opinions WHERE eval_run_id=? AND workspace_id=? ORDER BY round ASC, created_at ASC, id ASC`, evalRunID, ws)
	if err != nil {
		return out, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var r EvalOpinionRow
		if err := rows.Scan(&r.ID, &r.EvalRunID, &r.WorkspaceID, &r.Round, &r.ParticipantID, &r.RoleName, &r.Lens, &r.Stance, &r.Content, &r.CreatedAt); err == nil {
			out = append(out, r)
		}
	}
	return out, nil
}
