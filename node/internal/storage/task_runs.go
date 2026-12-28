package storage

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

var (
	ErrTaskNotFound               = errors.New("task run not found")
	ErrTaskCrossWorkspaceConflict = errors.New("task run id belongs to another workspace")
)

const (
	TaskStatusQueued    = "queued"
	TaskStatusRunning   = "running"
	TaskStatusReview    = "review"
	TaskStatusBlocked   = "blocked"
	TaskStatusDone      = "done"
	TaskStatusCancelled = "cancelled"

	DefaultTaskMaxBounces = 3
)

// TaskRunRow persists a workspace-isolated tracked task unified across workflows and execution groups.
type TaskRunRow struct {
	ID           string `json:"id"`
	WorkspaceID  string `json:"workspaceId"`
	ThreadID     string `json:"threadId"`
	Title        string `json:"title"`
	Stage        string `json:"stage"`
	OwnerAgentID string `json:"ownerAgentId"`
	Status       string `json:"status"`
	QABounces    int    `json:"qaBounces"`
	MaxBounces   int    `json:"maxBounces"`
	ArtifactPath string `json:"artifactPath"`
	AnchorMsgID  string `json:"anchorMsgId"`
	Summary      string `json:"summary"`
	UpdatedAt    int64  `json:"updatedAt"`
	CreatedAt    int64  `json:"createdAt"`
}

// OrgRelayWhitelistRow persists a human-approved cross-thread relay edge within a workspace.
type OrgRelayWhitelistRow struct {
	WorkspaceID    string `json:"workspaceId"`
	SourceThreadID string `json:"sourceThreadId"`
	TargetThreadID string `json:"targetThreadId"`
	CreatedAt      int64  `json:"createdAt"`
}

// NormalizeTaskStatus returns a validated task_runs status value.
func NormalizeTaskStatus(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case TaskStatusRunning:
		return TaskStatusRunning
	case TaskStatusReview:
		return TaskStatusReview
	case TaskStatusBlocked:
		return TaskStatusBlocked
	case TaskStatusDone:
		return TaskStatusDone
	case TaskStatusCancelled:
		return TaskStatusCancelled
	default:
		return TaskStatusQueued
	}
}

func (s *Store) initTaskRunsAndOrgPolicyTables() error {
	if s == nil || s.db == nil {
		return nil
	}
	const ddl = `
CREATE TABLE IF NOT EXISTS task_runs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  title TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT '',
  owner_agent_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'queued',
  qa_bounces INTEGER NOT NULL DEFAULT 0,
  max_bounces INTEGER NOT NULL DEFAULT 3,
  artifact_path TEXT NOT NULL DEFAULT '',
  anchor_msg_id TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_task_runs_ws_status ON task_runs(workspace_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_task_runs_thread ON task_runs(thread_id, workspace_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS org_relay_whitelist (
  workspace_id TEXT NOT NULL,
  source_thread_id TEXT NOT NULL,
  target_thread_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, source_thread_id, target_thread_id)
);
CREATE INDEX IF NOT EXISTS idx_org_whitelist_ws ON org_relay_whitelist(workspace_id, source_thread_id);
`
	_, err := s.db.Exec(ddl)
	return err
}

func normalizeTaskRunRow(r TaskRunRow, now int64) TaskRunRow {
	r.WorkspaceID = NormalizeWorkspaceScope(r.WorkspaceID)
	r.Status = NormalizeTaskStatus(r.Status)
	if r.MaxBounces <= 0 {
		r.MaxBounces = DefaultTaskMaxBounces
	}
	if r.QABounces < 0 {
		r.QABounces = 0
	}
	if r.QABounces > r.MaxBounces && r.Status != TaskStatusDone && r.Status != TaskStatusCancelled {
		r.Status = TaskStatusBlocked
	}
	if r.CreatedAt == 0 {
		r.CreatedAt = now
	}
	if r.UpdatedAt == 0 {
		r.UpdatedAt = now
	}
	return r
}

func upsertTaskRunTx(ctx context.Context, tx *sql.Tx, r TaskRunRow, now int64) error {
	r = normalizeTaskRunRow(r, now)
	_, err := tx.ExecContext(ctx, `
INSERT INTO task_runs(
  id, workspace_id, thread_id, title, stage, owner_agent_id, status,
  qa_bounces, max_bounces, artifact_path, anchor_msg_id, summary, updated_at, created_at
) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  title=excluded.title,
  stage=excluded.stage,
  owner_agent_id=excluded.owner_agent_id,
  status=excluded.status,
  qa_bounces=excluded.qa_bounces,
  max_bounces=excluded.max_bounces,
  artifact_path=excluded.artifact_path,
  anchor_msg_id=excluded.anchor_msg_id,
  summary=excluded.summary,
  updated_at=excluded.updated_at
WHERE task_runs.workspace_id = excluded.workspace_id`,
		r.ID, r.WorkspaceID, r.ThreadID, r.Title, r.Stage, r.OwnerAgentID, r.Status,
		r.QABounces, r.MaxBounces, r.ArtifactPath, r.AnchorMsgID, r.Summary, r.UpdatedAt, r.CreatedAt,
	)
	return err
}

func (s *Store) UpsertTaskRun(r TaskRunRow) error {
	if s == nil || s.db == nil {
		return fmt.Errorf("store unavailable")
	}
	now := time.Now().UnixMilli()
	r = normalizeTaskRunRow(r, now)
	r.UpdatedAt = now
	res, err := s.db.Exec(`
INSERT INTO task_runs(
  id, workspace_id, thread_id, title, stage, owner_agent_id, status,
  qa_bounces, max_bounces, artifact_path, anchor_msg_id, summary, updated_at, created_at
) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  title=excluded.title,
  stage=excluded.stage,
  owner_agent_id=excluded.owner_agent_id,
  status=excluded.status,
  qa_bounces=excluded.qa_bounces,
  max_bounces=excluded.max_bounces,
  artifact_path=excluded.artifact_path,
  anchor_msg_id=excluded.anchor_msg_id,
  summary=excluded.summary,
  updated_at=excluded.updated_at
WHERE task_runs.workspace_id = excluded.workspace_id`,
		r.ID, r.WorkspaceID, r.ThreadID, r.Title, r.Stage, r.OwnerAgentID, r.Status,
		r.QABounces, r.MaxBounces, r.ArtifactPath, r.AnchorMsgID, r.Summary, r.UpdatedAt, r.CreatedAt,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrTaskCrossWorkspaceConflict
	}
	return nil
}

// IncrementTaskQABounceAtomic atomically increments qa_bounces inside one SQLite transaction
// and enforces status='blocked' when qa_bounces exceeds max_bounces.
func (s *Store) IncrementTaskQABounceAtomic(taskID, workspaceID, reason string) (*TaskRunRow, bool, error) {
	if s == nil || s.db == nil {
		return nil, false, fmt.Errorf("store unavailable")
	}
	ws := NormalizeWorkspaceScope(workspaceID)
	tid := strings.TrimSpace(taskID)
	tx, err := s.db.Begin()
	if err != nil {
		return nil, false, err
	}
	defer func() { _ = tx.Rollback() }()

	row := tx.QueryRow(`
SELECT id, workspace_id, thread_id, title, stage, owner_agent_id, status,
       qa_bounces, max_bounces, artifact_path, anchor_msg_id, summary, updated_at, created_at
FROM task_runs WHERE id=? AND workspace_id=?`, tid, ws)
	cur, err := scanTaskRunRow(row)
	if err == sql.ErrNoRows {
		return nil, false, ErrTaskNotFound
	}
	if err != nil {
		return nil, false, err
	}
	cur.QABounces++
	if cur.MaxBounces <= 0 {
		cur.MaxBounces = DefaultTaskMaxBounces
	}
	if strings.TrimSpace(reason) != "" {
		cur.Summary = strings.TrimSpace(reason)
	}
	blockedNow := false
	if cur.QABounces > cur.MaxBounces && cur.Status != TaskStatusDone && cur.Status != TaskStatusCancelled {
		cur.Status = TaskStatusBlocked
		blockedNow = true
	}
	cur.UpdatedAt = time.Now().UnixMilli()
	if _, err := tx.Exec(`
UPDATE task_runs SET qa_bounces=?, max_bounces=?, status=?, summary=?, updated_at=?
WHERE id=? AND workspace_id=?`,
		cur.QABounces, cur.MaxBounces, cur.Status, cur.Summary, cur.UpdatedAt, cur.ID, ws,
	); err != nil {
		return nil, false, err
	}
	if err := tx.Commit(); err != nil {
		return nil, false, err
	}
	return &cur, blockedNow, nil
}

func scanTaskRunRow(scanner interface{ Scan(dest ...any) error }) (TaskRunRow, error) {
	var r TaskRunRow
	err := scanner.Scan(
		&r.ID, &r.WorkspaceID, &r.ThreadID, &r.Title, &r.Stage, &r.OwnerAgentID, &r.Status,
		&r.QABounces, &r.MaxBounces, &r.ArtifactPath, &r.AnchorMsgID, &r.Summary, &r.UpdatedAt, &r.CreatedAt,
	)
	return r, err
}

func (s *Store) GetTaskRun(id, workspaceID string) (*TaskRunRow, error) {
	if s == nil || s.db == nil || strings.TrimSpace(id) == "" {
		return nil, nil
	}
	ws := NormalizeWorkspaceScope(workspaceID)
	row := s.db.QueryRow(`
SELECT id, workspace_id, thread_id, title, stage, owner_agent_id, status,
       qa_bounces, max_bounces, artifact_path, anchor_msg_id, summary, updated_at, created_at
FROM task_runs WHERE id=? AND workspace_id=?`, id, ws)
	r, err := scanTaskRunRow(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &r, nil
}

func (s *Store) GetLatestTaskRunByThread(threadID, workspaceID string) (*TaskRunRow, error) {
	if s == nil || s.db == nil || strings.TrimSpace(threadID) == "" {
		return nil, nil
	}
	ws := NormalizeWorkspaceScope(workspaceID)
	row := s.db.QueryRow(`
SELECT id, workspace_id, thread_id, title, stage, owner_agent_id, status,
       qa_bounces, max_bounces, artifact_path, anchor_msg_id, summary, updated_at, created_at
FROM task_runs WHERE thread_id=? AND workspace_id=? ORDER BY updated_at DESC, created_at DESC LIMIT 1`, threadID, ws)
	r, err := scanTaskRunRow(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &r, nil
}

func (s *Store) ListTaskRuns(workspaceID, status string, limit int) ([]TaskRunRow, error) {
	out := make([]TaskRunRow, 0)
	if s == nil || s.db == nil {
		return out, nil
	}
	ws := NormalizeWorkspaceScope(workspaceID)
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	st := strings.TrimSpace(status)
	var rows *sql.Rows
	var err error
	if st != "" && st != "all" {
		rows, err = s.db.Query(`
SELECT id, workspace_id, thread_id, title, stage, owner_agent_id, status,
       qa_bounces, max_bounces, artifact_path, anchor_msg_id, summary, updated_at, created_at
FROM task_runs WHERE workspace_id=? AND status=? ORDER BY updated_at DESC LIMIT ?`, ws, st, limit)
	} else {
		rows, err = s.db.Query(`
SELECT id, workspace_id, thread_id, title, stage, owner_agent_id, status,
       qa_bounces, max_bounces, artifact_path, anchor_msg_id, summary, updated_at, created_at
FROM task_runs WHERE workspace_id=? ORDER BY updated_at DESC LIMIT ?`, ws, limit)
	}
	if err != nil {
		return out, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		if r, serr := scanTaskRunRow(rows); serr == nil {
			out = append(out, r)
		}
	}
	return out, nil
}

// ListStalledTaskRuns finds workspace tasks that are blocked or running without updates since cutoffMs.
func (s *Store) ListStalledTaskRuns(workspaceID string, cutoffMs int64) ([]TaskRunRow, error) {
	out := make([]TaskRunRow, 0)
	if s == nil || s.db == nil {
		return out, nil
	}
	ws := NormalizeWorkspaceScope(workspaceID)
	rows, err := s.db.Query(`
SELECT id, workspace_id, thread_id, title, stage, owner_agent_id, status,
       qa_bounces, max_bounces, artifact_path, anchor_msg_id, summary, updated_at, created_at
FROM task_runs
WHERE workspace_id=? AND (status='blocked' OR (status IN ('running','review') AND updated_at > 0 AND updated_at <= ?))
ORDER BY updated_at ASC`, ws, cutoffMs)
	if err != nil {
		return out, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		if r, serr := scanTaskRunRow(rows); serr == nil {
			out = append(out, r)
		}
	}
	return out, nil
}

// SetOrgRelayWhitelist adds or removes a human-approved cross-thread relay rule within a workspace.
func (s *Store) SetOrgRelayWhitelist(workspaceID, sourceThreadID, targetThreadID string, allow bool) error {
	if s == nil || s.db == nil {
		return fmt.Errorf("store unavailable")
	}
	ws := NormalizeWorkspaceScope(workspaceID)
	src := strings.TrimSpace(sourceThreadID)
	dst := strings.TrimSpace(targetThreadID)
	if src == "" || dst == "" || src == dst {
		return fmt.Errorf("distinct sourceThreadId and targetThreadId are required")
	}
	if !allow {
		_, err := s.db.Exec(`DELETE FROM org_relay_whitelist WHERE workspace_id=? AND source_thread_id=? AND target_thread_id=?`, ws, src, dst)
		return err
	}
	_, err := s.db.Exec(`
INSERT INTO org_relay_whitelist(workspace_id, source_thread_id, target_thread_id, created_at)
VALUES(?, ?, ?, ?)
ON CONFLICT(workspace_id, source_thread_id, target_thread_id) DO NOTHING`,
		ws, src, dst, time.Now().UnixMilli(),
	)
	return err
}

func (s *Store) IsOrgRelayWhitelisted(workspaceID, sourceThreadID, targetThreadID string) (bool, error) {
	if s == nil || s.db == nil {
		return false, nil
	}
	ws := NormalizeWorkspaceScope(workspaceID)
	var cnt int
	err := s.db.QueryRow(`
SELECT COUNT(*) FROM org_relay_whitelist
WHERE workspace_id=? AND source_thread_id=? AND target_thread_id=?`,
		ws, strings.TrimSpace(sourceThreadID), strings.TrimSpace(targetThreadID),
	).Scan(&cnt)
	if err != nil {
		return false, err
	}
	return cnt > 0, nil
}

func (s *Store) ListOrgRelayWhitelist(workspaceID string) ([]OrgRelayWhitelistRow, error) {
	out := make([]OrgRelayWhitelistRow, 0)
	if s == nil || s.db == nil {
		return out, nil
	}
	ws := NormalizeWorkspaceScope(workspaceID)
	rows, err := s.db.Query(`
SELECT workspace_id, source_thread_id, target_thread_id, created_at
FROM org_relay_whitelist WHERE workspace_id=? ORDER BY created_at DESC`, ws)
	if err != nil {
		return out, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var r OrgRelayWhitelistRow
		if err := rows.Scan(&r.WorkspaceID, &r.SourceThreadID, &r.TargetThreadID, &r.CreatedAt); err == nil {
			out = append(out, r)
		}
	}
	return out, nil
}
