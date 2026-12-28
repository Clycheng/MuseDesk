package storage

import (
	"database/sql"
	"fmt"
	"strings"
	"time"
)

const (
	RunModeExecution  = "execution"
	RunModeDiscussion = "discussion"

	RunStatusIdle             = "idle"
	RunStatusRunning          = "running"
	RunStatusAwaitingApproval = "awaiting_approval"
	RunStatusStalled          = "stalled"
	RunStatusUserStopped      = "user_stopped"
	RunStatusCompleted        = "completed"

	DefaultStallTimeoutSec = 900
)

// ThreadRunRow persists durable execution state for a thread across node restarts.
type ThreadRunRow struct {
	ThreadID        string `json:"threadId"`
	WorkspaceID     string `json:"workspaceId"`
	RunMode         string `json:"runMode"`
	Status          string `json:"status"`
	ActiveAgentID   string `json:"activeAgentId"`
	ActiveTurnID    string `json:"activeTurnId"`
	HasSideEffect   bool   `json:"hasSideEffect"`
	NoProgressTurns int    `json:"noProgressTurns"`
	StallTimeoutSec int    `json:"stallTimeoutSec"`
	LastProgressAt  int64  `json:"lastProgressAt"`
	LastNudgeAt     int64  `json:"lastNudgeAt"`
	PausedReason    string `json:"pausedReason"`
	UpdatedAt       int64  `json:"updatedAt"`
}

// PendingQueueRow persists queued messages in strict FIFO order across restarts.
type PendingQueueRow struct {
	ID          string `json:"id"`
	ThreadID    string `json:"threadId"`
	WorkspaceID string `json:"workspaceId"`
	ClientMsgID string `json:"clientMsgId"`
	PayloadJSON string `json:"payloadJson"`
	TriggerMode string `json:"triggerMode"`
	CreatedAt   int64  `json:"createdAt"`
}

// NormalizeRunMode returns a validated run_mode ("execution" or "discussion").
func NormalizeRunMode(raw string) string {
	if strings.EqualFold(strings.TrimSpace(raw), RunModeExecution) {
		return RunModeExecution
	}
	return RunModeDiscussion
}

// NormalizeRunStatus returns a validated thread_runs status.
func NormalizeRunStatus(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case RunStatusRunning:
		return RunStatusRunning
	case RunStatusAwaitingApproval:
		return RunStatusAwaitingApproval
	case RunStatusStalled:
		return RunStatusStalled
	case RunStatusUserStopped:
		return RunStatusUserStopped
	case RunStatusCompleted:
		return RunStatusCompleted
	default:
		return RunStatusIdle
	}
}

func (s *Store) initExtraTables() error {
	if err := s.initMemoryTables(); err != nil {
		return err
	}
	if err := s.initAutonomousTables(); err != nil {
		return err
	}
	if err := s.initEvalAndDraftTables(); err != nil {
		return err
	}
	if err := s.initTaskRunsAndOrgPolicyTables(); err != nil {
		return err
	}
	return s.initScheduleProbeColumns()
}

func (s *Store) initAutonomousTables() error {
	if s == nil || s.db == nil {
		return nil
	}
	const ddl = `
CREATE TABLE IF NOT EXISTS thread_runs (
  thread_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT '',
  run_mode TEXT NOT NULL DEFAULT 'discussion',
  status TEXT NOT NULL DEFAULT 'idle',
  active_agent_id TEXT NOT NULL DEFAULT '',
  active_turn_id TEXT NOT NULL DEFAULT '',
  has_side_effect INTEGER NOT NULL DEFAULT 0,
  no_progress_turns INTEGER NOT NULL DEFAULT 0,
  stall_timeout_sec INTEGER NOT NULL DEFAULT 900,
  last_progress_at INTEGER NOT NULL DEFAULT 0,
  last_nudge_at INTEGER NOT NULL DEFAULT 0,
  paused_reason TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_thread_runs_status ON thread_runs(status, workspace_id);

CREATE TABLE IF NOT EXISTS pending_queue (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL DEFAULT '',
  client_msg_id TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL,
  trigger_mode TEXT NOT NULL DEFAULT 'user',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pending_queue_thread ON pending_queue(thread_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_pending_queue_ws ON pending_queue(workspace_id, thread_id, created_at ASC);
UPDATE thread_runs SET workspace_id = '__general__' WHERE workspace_id = '' OR workspace_id = 'ws_shared';
UPDATE pending_queue SET workspace_id = '__general__' WHERE workspace_id = '' OR workspace_id = 'ws_shared';
`
	_, err := s.db.Exec(ddl)
	return err
}

func (s *Store) UpsertThreadRun(row ThreadRunRow) error {
	if s == nil || s.db == nil {
		return nil
	}
	row.ThreadID = strings.TrimSpace(row.ThreadID)
	if row.ThreadID == "" {
		return fmt.Errorf("thread_id required")
	}
	row.WorkspaceID = NormalizeWorkspaceScope(row.WorkspaceID)
	row.RunMode = NormalizeRunMode(row.RunMode)
	row.Status = NormalizeRunStatus(row.Status)
	if row.StallTimeoutSec < 0 {
		row.StallTimeoutSec = DefaultStallTimeoutSec
	}
	if row.UpdatedAt == 0 {
		row.UpdatedAt = time.Now().UnixMilli()
	}
	hasSE := 0
	if row.HasSideEffect {
		hasSE = 1
	}
	_, err := s.db.Exec(`INSERT INTO thread_runs(
		thread_id, workspace_id, run_mode, status, active_agent_id, active_turn_id,
		has_side_effect, no_progress_turns, stall_timeout_sec, last_progress_at,
		last_nudge_at, paused_reason, updated_at
	) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
	ON CONFLICT(thread_id) DO UPDATE SET
		workspace_id=excluded.workspace_id,
		run_mode=excluded.run_mode,
		status=excluded.status,
		active_agent_id=excluded.active_agent_id,
		active_turn_id=excluded.active_turn_id,
		has_side_effect=excluded.has_side_effect,
		no_progress_turns=excluded.no_progress_turns,
		stall_timeout_sec=excluded.stall_timeout_sec,
		last_progress_at=excluded.last_progress_at,
		last_nudge_at=excluded.last_nudge_at,
		paused_reason=excluded.paused_reason,
		updated_at=excluded.updated_at`,
		row.ThreadID, row.WorkspaceID, row.RunMode, row.Status, row.ActiveAgentID, row.ActiveTurnID,
		hasSE, row.NoProgressTurns, row.StallTimeoutSec, row.LastProgressAt,
		row.LastNudgeAt, row.PausedReason, row.UpdatedAt,
	)
	return err
}

func scanThreadRun(scanner interface{ Scan(...any) error }) (*ThreadRunRow, error) {
	var r ThreadRunRow
	var hasSE int
	if err := scanner.Scan(
		&r.ThreadID, &r.WorkspaceID, &r.RunMode, &r.Status,
		&r.ActiveAgentID, &r.ActiveTurnID, &hasSE, &r.NoProgressTurns,
		&r.StallTimeoutSec, &r.LastProgressAt, &r.LastNudgeAt,
		&r.PausedReason, &r.UpdatedAt,
	); err != nil {
		return nil, err
	}
	r.HasSideEffect = hasSE != 0
	return &r, nil
}

// GetThreadRun retrieves a thread_runs row strictly scoped to normalized workspaceID.
func (s *Store) GetThreadRun(threadID, workspaceID string) (*ThreadRunRow, error) {
	if s == nil || s.db == nil {
		return nil, nil
	}
	threadID = strings.TrimSpace(threadID)
	if threadID == "" {
		return nil, nil
	}
	workspaceID = NormalizeWorkspaceScope(workspaceID)
	const q = `SELECT thread_id, workspace_id, run_mode, status, active_agent_id, active_turn_id,
		has_side_effect, no_progress_turns, stall_timeout_sec, last_progress_at,
		last_nudge_at, paused_reason, updated_at
		FROM thread_runs WHERE thread_id=? AND workspace_id=?`
	row, err := scanThreadRun(s.db.QueryRow(q, threadID, workspaceID))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return row, err
}

// UpdateThreadRunIfStatus atomically updates thread_runs only when the current DB status matches expectedStatus.
func (s *Store) UpdateThreadRunIfStatus(row ThreadRunRow, expectedStatus string) (bool, error) {
	if s == nil || s.db == nil {
		return false, nil
	}
	row.ThreadID = strings.TrimSpace(row.ThreadID)
	if row.ThreadID == "" {
		return false, fmt.Errorf("thread_id required")
	}
	row.WorkspaceID = NormalizeWorkspaceScope(row.WorkspaceID)
	row.RunMode = NormalizeRunMode(row.RunMode)
	row.Status = NormalizeRunStatus(row.Status)
	expectedStatus = NormalizeRunStatus(expectedStatus)
	if row.StallTimeoutSec < 0 {
		row.StallTimeoutSec = DefaultStallTimeoutSec
	}
	if row.UpdatedAt == 0 {
		row.UpdatedAt = time.Now().UnixMilli()
	}
	hasSE := 0
	if row.HasSideEffect {
		hasSE = 1
	}
	res, err := s.db.Exec(`UPDATE thread_runs SET
		run_mode=?, status=?, active_agent_id=?, active_turn_id=?,
		has_side_effect=?, no_progress_turns=?, stall_timeout_sec=?,
		last_progress_at=?, last_nudge_at=?, paused_reason=?, updated_at=?
		WHERE thread_id=? AND workspace_id=? AND status=?`,
		row.RunMode, row.Status, row.ActiveAgentID, row.ActiveTurnID,
		hasSE, row.NoProgressTurns, row.StallTimeoutSec,
		row.LastProgressAt, row.LastNudgeAt, row.PausedReason, row.UpdatedAt,
		row.ThreadID, row.WorkspaceID, expectedStatus,
	)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

// ListThreadRuns lists thread_runs rows, strictly filtered by workspace_id when non-empty.
func (s *Store) ListThreadRuns(workspaceID string) ([]ThreadRunRow, error) {
	if s == nil || s.db == nil {
		return nil, nil
	}
	workspaceID = strings.TrimSpace(workspaceID)
	var rows *sql.Rows
	var err error
	if workspaceID != "" {
		workspaceID = NormalizeWorkspaceScope(workspaceID)
		rows, err = s.db.Query(`SELECT thread_id, workspace_id, run_mode, status, active_agent_id, active_turn_id,
			has_side_effect, no_progress_turns, stall_timeout_sec, last_progress_at,
			last_nudge_at, paused_reason, updated_at
			FROM thread_runs WHERE workspace_id=? ORDER BY updated_at DESC`, workspaceID)
	} else {
		rows, err = s.db.Query(`SELECT thread_id, workspace_id, run_mode, status, active_agent_id, active_turn_id,
			has_side_effect, no_progress_turns, stall_timeout_sec, last_progress_at,
			last_nudge_at, paused_reason, updated_at
			FROM thread_runs ORDER BY updated_at DESC`)
	}
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []ThreadRunRow
	for rows.Next() {
		r, serr := scanThreadRun(rows)
		if serr != nil {
			continue
		}
		out = append(out, *r)
	}
	return out, rows.Err()
}

// ListRunningThreadRuns returns all thread_runs currently in status='running'.
func (s *Store) ListRunningThreadRuns() ([]ThreadRunRow, error) {
	if s == nil || s.db == nil {
		return nil, nil
	}
	rows, err := s.db.Query(`SELECT thread_id, workspace_id, run_mode, status, active_agent_id, active_turn_id,
		has_side_effect, no_progress_turns, stall_timeout_sec, last_progress_at,
		last_nudge_at, paused_reason, updated_at
		FROM thread_runs WHERE status=? ORDER BY updated_at ASC`, RunStatusRunning)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []ThreadRunRow
	for rows.Next() {
		r, serr := scanThreadRun(rows)
		if serr != nil {
			continue
		}
		out = append(out, *r)
	}
	return out, rows.Err()
}

// MarkThreadRunSideEffect atomically persists has_side_effect=1 for an active turn, strictly scoped by workspaceID.
func (s *Store) MarkThreadRunSideEffect(threadID, workspaceID string) error {
	if s == nil || s.db == nil {
		return nil
	}
	threadID = strings.TrimSpace(threadID)
	if threadID == "" {
		return nil
	}
	workspaceID = NormalizeWorkspaceScope(workspaceID)
	now := time.Now().UnixMilli()
	_, err := s.db.Exec(
		`UPDATE thread_runs SET has_side_effect=1, last_progress_at=?, updated_at=? WHERE thread_id=? AND workspace_id=?`,
		now, now, threadID, workspaceID,
	)
	return err
}

func (s *Store) DeleteThreadRun(threadID string) error {
	if s == nil || s.db == nil {
		return nil
	}
	_, err := s.db.Exec(`DELETE FROM thread_runs WHERE thread_id=?`, strings.TrimSpace(threadID))
	return err
}

func (s *Store) EnqueuePendingMessage(row PendingQueueRow) error {
	if s == nil || s.db == nil {
		return nil
	}
	row.ID = strings.TrimSpace(row.ID)
	row.ThreadID = strings.TrimSpace(row.ThreadID)
	row.WorkspaceID = NormalizeWorkspaceScope(row.WorkspaceID)
	if row.ID == "" || row.ThreadID == "" {
		return fmt.Errorf("id and thread_id required")
	}
	if strings.TrimSpace(row.TriggerMode) == "" {
		row.TriggerMode = "user"
	}
	if row.CreatedAt == 0 {
		row.CreatedAt = time.Now().UnixMilli()
	}
	if strings.TrimSpace(row.PayloadJSON) == "" {
		row.PayloadJSON = "{}"
	}
	_, err := s.db.Exec(`INSERT OR REPLACE INTO pending_queue(
		id, thread_id, workspace_id, client_msg_id, payload_json, trigger_mode, created_at
	) VALUES(?,?,?,?,?,?,?)`,
		row.ID, row.ThreadID, row.WorkspaceID, row.ClientMsgID, row.PayloadJSON, row.TriggerMode, row.CreatedAt,
	)
	return err
}

func scanPendingQueueRows(rows *sql.Rows) ([]PendingQueueRow, error) {
	defer func() { _ = rows.Close() }()
	var out []PendingQueueRow
	for rows.Next() {
		var r PendingQueueRow
		if err := rows.Scan(&r.ID, &r.ThreadID, &r.WorkspaceID, &r.ClientMsgID, &r.PayloadJSON, &r.TriggerMode, &r.CreatedAt); err != nil {
			continue
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// UpdatePendingMessagePayload updates payload_json for a queued row (used to mark idempotent commit state).
func (s *Store) UpdatePendingMessagePayload(threadID, workspaceID, id, payloadJSON string) error {
	if s == nil || s.db == nil {
		return nil
	}
	threadID = strings.TrimSpace(threadID)
	id = strings.TrimSpace(id)
	if threadID == "" || id == "" {
		return nil
	}
	workspaceID = NormalizeWorkspaceScope(workspaceID)
	_, err := s.db.Exec(
		`UPDATE pending_queue SET payload_json=? WHERE thread_id=? AND workspace_id=? AND id=?`,
		payloadJSON, threadID, workspaceID, id,
	)
	return err
}

// ListPendingQueue returns queued items for threadID in strict FIFO order, strictly scoped by normalized workspaceID.
func (s *Store) ListPendingQueue(threadID, workspaceID string) ([]PendingQueueRow, error) {
	if s == nil || s.db == nil {
		return nil, nil
	}
	threadID = strings.TrimSpace(threadID)
	if threadID == "" {
		return nil, nil
	}
	workspaceID = NormalizeWorkspaceScope(workspaceID)
	rows, err := s.db.Query(`SELECT id, thread_id, workspace_id, client_msg_id, payload_json, trigger_mode, created_at
		FROM pending_queue WHERE thread_id=? AND workspace_id=? ORDER BY created_at ASC, rowid ASC`, threadID, workspaceID)
	if err != nil {
		return nil, err
	}
	return scanPendingQueueRows(rows)
}

// ListAllPendingQueues returns all pending_queue rows in strict FIFO order.
func (s *Store) ListAllPendingQueues() ([]PendingQueueRow, error) {
	if s == nil || s.db == nil {
		return nil, nil
	}
	rows, err := s.db.Query(`SELECT id, thread_id, workspace_id, client_msg_id, payload_json, trigger_mode, created_at
		FROM pending_queue ORDER BY created_at ASC, rowid ASC`)
	if err != nil {
		return nil, err
	}
	return scanPendingQueueRows(rows)
}

// DeletePendingMessages deletes specific consumed queue items by id, strictly scoped to threadID and normalized workspaceID.
func (s *Store) DeletePendingMessages(threadID, workspaceID string, ids []string) error {
	if s == nil || s.db == nil || len(ids) == 0 {
		return nil
	}
	threadID = strings.TrimSpace(threadID)
	workspaceID = NormalizeWorkspaceScope(workspaceID)
	placeholders := make([]string, 0, len(ids))
	args := make([]any, 0, len(ids)+2)
	args = append(args, threadID, workspaceID)
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" {
			continue
		}
		placeholders = append(placeholders, "?")
		args = append(args, id)
	}
	if len(placeholders) == 0 {
		return nil
	}
	q := `DELETE FROM pending_queue WHERE thread_id=? AND workspace_id=? AND id IN (` + strings.Join(placeholders, ",") + `)`
	_, err := s.db.Exec(q, args...)
	return err
}

// ClearPendingQueue deletes all queued rows for threadID, strictly scoped to normalized workspaceID.
func (s *Store) ClearPendingQueue(threadID, workspaceID string) error {
	if s == nil || s.db == nil {
		return nil
	}
	threadID = strings.TrimSpace(threadID)
	if threadID == "" {
		return nil
	}
	workspaceID = NormalizeWorkspaceScope(workspaceID)
	_, err := s.db.Exec(`DELETE FROM pending_queue WHERE thread_id=? AND workspace_id=?`, threadID, workspaceID)
	return err
}
