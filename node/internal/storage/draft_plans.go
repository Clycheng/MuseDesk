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
	ThreadRuns     []ThreadRunRow
	Messages       []MessageRow
	TaskRuns       []TaskRunRow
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

// ListAllPendingDraftPlans returns pending draft plans across all workspaces on this local node
// so host.state can hydrate approval cards across page reloads without dropping workspace scopes.
func (s *Store) ListAllPendingDraftPlans(limit int) ([]DraftPlanRow, error) {
	out := make([]DraftPlanRow, 0)
	if s == nil || s.db == nil {
		return out, nil
	}
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := s.db.Query(`
SELECT id, workspace_id, source_thread_id, eval_run_id, title, payload_json, payload_hash,
       kickoff_prompt, status, owner_note, kickoff_dispatched, created_group_id, created_at, decided_at
FROM draft_plans WHERE status=? ORDER BY created_at DESC LIMIT ?`, DraftStatusPending, limit)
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
// creates all agents, threads, execution thread_runs, messages, initial task_runs,
// and marks the draft approved in ONE SQLite transaction.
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
	for _, tr := range in.ThreadRuns {
		if err := upsertThreadRunTx(ctx, tx, tr, now); err != nil {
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

func upsertThreadRunTx(ctx context.Context, tx *sql.Tx, row ThreadRunRow, now int64) error {
	row.ThreadID = strings.TrimSpace(row.ThreadID)
	if row.ThreadID == "" {
		return fmt.Errorf("thread_runs.thread_id required")
	}
	row.WorkspaceID = NormalizeWorkspaceScope(row.WorkspaceID)
	row.RunMode = NormalizeRunMode(row.RunMode)
	row.Status = NormalizeRunStatus(row.Status)
	if row.StallTimeoutSec <= 0 {
		row.StallTimeoutSec = DefaultStallTimeoutSec
	}
	if row.UpdatedAt == 0 {
		row.UpdatedAt = now
	}
	_, err := tx.ExecContext(ctx, `
INSERT INTO thread_runs(
  thread_id, workspace_id, run_mode, status, active_agent_id, active_turn_id,
  has_side_effect, no_progress_turns, stall_timeout_sec, last_progress_at,
  last_nudge_at, paused_reason, updated_at
) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(thread_id) DO UPDATE SET
  workspace_id=excluded.workspace_id,
  run_mode=excluded.run_mode,
  status=excluded.status,
  stall_timeout_sec=excluded.stall_timeout_sec,
  updated_at=excluded.updated_at`,
		row.ThreadID, row.WorkspaceID, row.RunMode, row.Status, row.ActiveAgentID, row.ActiveTurnID,
		boolToInt(row.HasSideEffect), row.NoProgressTurns, row.StallTimeoutSec, row.LastProgressAt,
		row.LastNudgeAt, row.PausedReason, row.UpdatedAt,
	)
	return err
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

// ResetDraftKickoffDispatch rolls back kickoff_dispatched to 0 if async dispatch failed to spawn.
func (s *Store) ResetDraftKickoffDispatch(draftID, workspaceID string) error {
	if s == nil || s.db == nil {
		return nil
	}
	ws := NormalizeWorkspaceScope(workspaceID)
	_, err := s.db.Exec(`UPDATE draft_plans SET kickoff_dispatched=0 WHERE id=? AND workspace_id=? AND status='approved'`, draftID, ws)
	return err
}
