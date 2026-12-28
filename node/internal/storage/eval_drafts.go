package storage

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"encoding/json"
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

	DraftStatusPending  = "pending"
	DraftStatusApproved = "approved"
	DraftStatusRejected = "rejected"
	DraftStatusExpired  = "expired"
)

var (
	ErrDraftNotFound       = errors.New("draft plan not found")
	ErrDraftAlreadyDecided = errors.New("draft plan is no longer pending")
	ErrDraftHashMismatch   = errors.New("draft plan payload_hash mismatch")
	ErrDraftLimitReached   = errors.New("workspace pending draft limit reached")
)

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

// DraftPlanRow persists an immutable async draft plan awaiting owner sign-off.
type DraftPlanRow struct {
	ID                string `json:"id"`
	WorkspaceID       string `json:"workspaceId"`
	SourceThreadID    string `json:"sourceThreadId"`
	EvalRunID         string `json:"evalRunId"`
	Title             string `json:"title"`
	PayloadJSON       string `json:"payloadJson"`
	PayloadHash       string `json:"payloadHash"`
	KickoffPrompt     string `json:"kickoffPrompt"`
	Status            string `json:"status"`
	OwnerNote         string `json:"ownerNote"`
	KickoffDispatched bool   `json:"kickoffDispatched"`
	CreatedGroupID    string `json:"createdGroupId"`
	CreatedAt         int64  `json:"createdAt"`
	DecidedAt         int64  `json:"decidedAt"`
}

// DraftApprovalTxInput carries pre-validated rows to commit atomically on draft approval.
type DraftApprovalTxInput struct {
	DraftID        string
	WorkspaceID    string
	ExpectedHash   string
	OwnerNote      string
	DecidedAt      int64
	CreatedGroupID string
	Agents         []AgentRow
	Threads        []ThreadRow
	Messages       []MessageRow
	TaskRuns       []TaskRunRow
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

func (s *Store) CreateEvalRun(r EvalRunRow) error {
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
	_, err := s.db.Exec(`
INSERT INTO eval_runs(id, workspace_id, thread_id, topic, status, round_count, participants_json, summary, created_at, updated_at)
VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		r.ID, r.WorkspaceID, r.ThreadID, r.Topic, r.Status, r.RoundCount, r.ParticipantsJSON, r.Summary, r.CreatedAt, r.UpdatedAt,
	)
	return err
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

// CreateDraftPlanAtomic enforces the per-workspace pending draft ceiling inside a single SQLite transaction.
func (s *Store) CreateDraftPlanAtomic(r DraftPlanRow, maxPending int) error {
	if s == nil || s.db == nil {
		return fmt.Errorf("store unavailable")
	}
	r.WorkspaceID = NormalizeWorkspaceScope(r.WorkspaceID)
	if r.CreatedAt == 0 {
		r.CreatedAt = time.Now().UnixMilli()
	}
	if r.Status == "" {
		r.Status = DraftStatusPending
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if maxPending > 0 {
		var pendingCnt int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM draft_plans WHERE workspace_id=? AND status='pending'`, r.WorkspaceID).Scan(&pendingCnt); err != nil {
			return err
		}
		if pendingCnt >= maxPending {
			return ErrDraftLimitReached
		}
	}
	_, err = tx.Exec(`
INSERT INTO draft_plans(
  id, workspace_id, source_thread_id, eval_run_id, title, payload_json, payload_hash,
  kickoff_prompt, status, owner_note, kickoff_dispatched, created_group_id, created_at, decided_at
) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		r.ID, r.WorkspaceID, r.SourceThreadID, r.EvalRunID, r.Title, r.PayloadJSON, r.PayloadHash,
		r.KickoffPrompt, r.Status, r.OwnerNote, boolToInt(r.KickoffDispatched), r.CreatedGroupID, r.CreatedAt, r.DecidedAt,
	)
	if err != nil {
		return err
	}
	return tx.Commit()
}

func scanDraftPlanRow(scanner interface{ Scan(dest ...any) error }) (DraftPlanRow, error) {
	var r DraftPlanRow
	var dispatched int
	err := scanner.Scan(
		&r.ID, &r.WorkspaceID, &r.SourceThreadID, &r.EvalRunID, &r.Title, &r.PayloadJSON, &r.PayloadHash,
		&r.KickoffPrompt, &r.Status, &r.OwnerNote, &dispatched, &r.CreatedGroupID, &r.CreatedAt, &r.DecidedAt,
	)
	if err != nil {
		return r, err
	}
	r.KickoffDispatched = dispatched != 0
	return r, nil
}

func (s *Store) GetDraftPlan(id, workspaceID string) (*DraftPlanRow, error) {
	if s == nil || s.db == nil || strings.TrimSpace(id) == "" {
		return nil, nil
	}
	ws := NormalizeWorkspaceScope(workspaceID)
	row := s.db.QueryRow(`
SELECT id, workspace_id, source_thread_id, eval_run_id, title, payload_json, payload_hash,
       kickoff_prompt, status, owner_note, kickoff_dispatched, created_group_id, created_at, decided_at
FROM draft_plans WHERE id=? AND workspace_id=?`, id, ws)
	r, err := scanDraftPlanRow(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &r, nil
}

func (s *Store) GetDraftPlanByID(id string) (*DraftPlanRow, error) {
	if s == nil || s.db == nil || strings.TrimSpace(id) == "" {
		return nil, nil
	}
	row := s.db.QueryRow(`
SELECT id, workspace_id, source_thread_id, eval_run_id, title, payload_json, payload_hash,
       kickoff_prompt, status, owner_note, kickoff_dispatched, created_group_id, created_at, decided_at
FROM draft_plans WHERE id=?`, strings.TrimSpace(id))
	r, err := scanDraftPlanRow(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &r, nil
}

func (s *Store) ListDraftPlans(workspaceID, status string, limit int) ([]DraftPlanRow, error) {
	out := make([]DraftPlanRow, 0)
	if s == nil || s.db == nil {
		return out, nil
	}
	ws := NormalizeWorkspaceScope(workspaceID)
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	var rows *sql.Rows
	var err error
	st := strings.TrimSpace(status)
	if st != "" && st != "all" {
		rows, err = s.db.Query(`
SELECT id, workspace_id, source_thread_id, eval_run_id, title, payload_json, payload_hash,
       kickoff_prompt, status, owner_note, kickoff_dispatched, created_group_id, created_at, decided_at
FROM draft_plans WHERE workspace_id=? AND status=? ORDER BY created_at DESC LIMIT ?`, ws, st, limit)
	} else {
		rows, err = s.db.Query(`
SELECT id, workspace_id, source_thread_id, eval_run_id, title, payload_json, payload_hash,
       kickoff_prompt, status, owner_note, kickoff_dispatched, created_group_id, created_at, decided_at
FROM draft_plans WHERE workspace_id=? ORDER BY created_at DESC LIMIT ?`, ws, limit)
	}
	if err != nil {
		return out, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		if r, serr := scanDraftPlanRow(rows); serr == nil {
			out = append(out, r)
		}
	}
	return out, nil
}

func (s *Store) RejectDraftPlan(id, workspaceID, ownerNote string, decidedAt int64) (bool, error) {
	if s == nil || s.db == nil {
		return false, fmt.Errorf("store unavailable")
	}
	ws := NormalizeWorkspaceScope(workspaceID)
	if decidedAt == 0 {
		decidedAt = time.Now().UnixMilli()
	}
	res, err := s.db.Exec(`
UPDATE draft_plans SET status='rejected', owner_note=?, decided_at=?
WHERE id=? AND workspace_id=? AND status='pending'`,
		ownerNote, decidedAt, id, ws,
	)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

// CommitDraftPlanApprovalTx atomically verifies draft_id + payload_hash + status='pending',
// creates all agents, threads, initial messages, initial task_runs, and marks draft approved in ONE SQLite tx.
func (s *Store) CommitDraftPlanApprovalTx(ctx context.Context, in DraftApprovalTxInput) error {
	if s == nil || s.db == nil {
		return fmt.Errorf("store unavailable")
	}
	ws := NormalizeWorkspaceScope(in.WorkspaceID)
	now := in.DecidedAt
	if now == 0 {
		now = time.Now().UnixMilli()
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	var curStatus, curHash string
	err = tx.QueryRowContext(ctx, `SELECT status, payload_hash FROM draft_plans WHERE id=? AND workspace_id=?`, in.DraftID, ws).Scan(&curStatus, &curHash)
	if err == sql.ErrNoRows {
		return ErrDraftNotFound
	}
	if err != nil {
		return err
	}
	if curStatus != DraftStatusPending {
		return ErrDraftAlreadyDecided
	}
	if len(curHash) == 0 || len(in.ExpectedHash) == 0 || subtle.ConstantTimeCompare([]byte(curHash), []byte(in.ExpectedHash)) != 1 {
		return ErrDraftHashMismatch
	}

	if err := insertDraftEntitiesTx(ctx, tx, in, now); err != nil {
		return err
	}

	res, err := tx.ExecContext(ctx, `
UPDATE draft_plans SET status='approved', owner_note=?, created_group_id=?, decided_at=?
WHERE id=? AND workspace_id=? AND status='pending' AND payload_hash=?`,
		in.OwnerNote, in.CreatedGroupID, now, in.DraftID, ws, in.ExpectedHash,
	)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n != 1 {
		return ErrDraftAlreadyDecided
	}
	return tx.Commit()
}

func insertDraftEntitiesTx(ctx context.Context, tx *sql.Tx, in DraftApprovalTxInput, now int64) error {
	for _, a := range in.Agents {
		pm := a.PermissionMode
		if pm == "" {
			pm = "auto"
		}
		trustedJSON := strings.TrimSpace(a.TrustedRelayTargetsJSON)
		if trustedJSON == "" {
			trustedJSON = "[]"
		}
		if _, err := tx.ExecContext(ctx, `
INSERT INTO agents(id, name, role, engine, workspace_path, permission_mode, status, profile_json, trusted_relay_targets_json, is_platform_admin, created_at)
VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
			a.ID, a.Name, a.Role, a.Engine, a.WorkspacePath, pm, a.Status, a.ProfileJSON, trustedJSON, now,
		); err != nil {
			return err
		}
	}
	for _, t := range in.Threads {
		memJSON, _ := json.Marshal(t.Members)
		if t.Members == nil {
			memJSON = []byte("[]")
		}
		refsJSON := "{}"
		if len(t.NativeRefs) > 0 {
			if b, err := json.Marshal(t.NativeRefs); err == nil {
				refsJSON = string(b)
			}
		}
		syncedJSON := "{}"
		if len(t.SyncedCounts) > 0 {
			if b, err := json.Marshal(t.SyncedCounts); err == nil {
				syncedJSON = string(b)
			}
		}
		if _, err := tx.ExecContext(ctx, `
INSERT INTO threads(id, type, name, agent_id, members_json, lead_agent_id, workspace_id, workspace_path, native_refs_json, synced_counts_json, source_session_id, workflow_json, relay_max_turns, relay_checkpoint_json, created_at)
VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			t.ID, t.Type, t.Name, t.AgentID, string(memJSON), t.LeadAgentID, t.WorkspaceID, t.WorkspacePath, refsJSON, syncedJSON, t.SourceSessionID, t.WorkflowJSON, t.RelayMaxTurns, t.RelayCheckpointJSON, now,
		); err != nil {
			return err
		}
	}
	for _, m := range in.Messages {
		if _, err := tx.ExecContext(ctx, `
INSERT INTO messages(thread_id, sender, engine, text, steps, attachments_json, citations_json, relay_meta_json, relay_receipts_json, admin_receipts_json, workflow_meta_json, ts)
VALUES(?, ?, ?, ?, ?, '[]', '[]', '', '[]', '[]', '', ?)`,
			m.ThreadID, m.From, m.Engine, m.Text, m.Steps, m.TS,
		); err != nil {
			return err
		}
	}
	for _, tr := range in.TaskRuns {
		if err := upsertTaskRunTx(ctx, tx, tr, now); err != nil {
			return err
		}
	}
	return nil
}

// ClaimDraftKickoffDispatch performs an atomic CAS from kickoff_dispatched=0 to 1 on an approved draft.
func (s *Store) ClaimDraftKickoffDispatch(draftID, workspaceID string) (bool, error) {
	if s == nil || s.db == nil {
		return false, fmt.Errorf("store unavailable")
	}
	ws := NormalizeWorkspaceScope(workspaceID)
	res, err := s.db.Exec(`
UPDATE draft_plans SET kickoff_dispatched=1
WHERE id=? AND workspace_id=? AND status='approved' AND kickoff_dispatched=0`,
		draftID, ws,
	)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n == 1, nil
}
