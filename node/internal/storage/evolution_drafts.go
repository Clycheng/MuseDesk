package storage

import (
	"database/sql"
	"errors"
	"strings"
	"time"
)

const (
	EvolutionMaxPendingDrafts      = 5
	EvolutionDraftStatusPending    = "pending"
	EvolutionDraftStatusApproved   = "approved"
	EvolutionDraftStatusDismissed  = "dismissed"
	EvolutionDraftStatusRolledBack = "rolled_back"
	EvolutionSourceWorkflowReject  = "workflow_reject"
	EvolutionSourceOwnerCorrection = "owner_correction"
	EvolutionSourceRecurringFault  = "recurring_fault"
	EvolutionTargetKindSkill       = "skill"
	EvolutionTargetKindAgentsRule  = "agents_rule"
	EvolutionTargetScopeWorkspace  = "workspace"
	EvolutionTargetScopeGlobal     = "global"
	evolutionDraftCols             = `id, workspace_id, fingerprint, source_kind, hit_count, status, title, slug, target_kind, target_scope, trigger_cond, root_cause, correct_action, verify_cmd, applied_path, applied_hash, prev_existed, prev_content, prev_hash, applied_at, created_at, updated_at`
)

var (
	ErrEvolutionPendingLimit  = errors.New("pending evolution draft limit reached")
	ErrEvolutionDraftNotFound = errors.New("evolution draft not found")
	ErrEvolutionInvalidState  = errors.New("evolution draft state transition rejected")
)

type EvolutionFeedbackHit struct {
	WorkspaceID, Fingerprint, SourceKind, Title, TriggerCond, RootCause, CorrectAction, VerifyCmd string
	NowMs                                                                                         int64
}

type EvolutionDraftRow struct {
	ID            string `json:"id"`
	WorkspaceID   string `json:"workspaceId"`
	Fingerprint   string `json:"fingerprint"`
	SourceKind    string `json:"sourceKind"`
	HitCount      int    `json:"hitCount"`
	Status        string `json:"status"`
	Title         string `json:"title"`
	Slug          string `json:"slug"`
	TargetKind    string `json:"targetKind"`
	TargetScope   string `json:"targetScope"`
	TriggerCond   string `json:"triggerCond"`
	RootCause     string `json:"rootCause"`
	CorrectAction string `json:"correctAction"`
	VerifyCmd     string `json:"verifyCmd"`
	AppliedPath   string `json:"appliedPath"`
	AppliedHash   string `json:"-"`
	PrevContent   string `json:"-"`
	PrevHash      string `json:"-"`
	PrevExisted   bool   `json:"-"`
	AppliedAt     int64  `json:"appliedAt"`
	CreatedAt     int64  `json:"createdAt"`
	UpdatedAt     int64  `json:"updatedAt"`
}

func (s *Store) initEvolutionDraftsTable() error {
	_, err := s.db.Exec(
		`CREATE TABLE IF NOT EXISTS evolution_feedback_hits (workspace_id TEXT NOT NULL, fingerprint TEXT NOT NULL, source_kind TEXT NOT NULL, hit_count INTEGER NOT NULL DEFAULT 1, last_title TEXT NOT NULL DEFAULT '', last_trigger TEXT NOT NULL DEFAULT '', last_root_cause TEXT NOT NULL DEFAULT '', last_action TEXT NOT NULL DEFAULT '', last_verify TEXT NOT NULL DEFAULT '', first_seen_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, PRIMARY KEY (workspace_id, fingerprint));
CREATE TABLE IF NOT EXISTS evolution_drafts (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, fingerprint TEXT NOT NULL, source_kind TEXT NOT NULL, hit_count INTEGER NOT NULL DEFAULT 2, status TEXT NOT NULL DEFAULT 'pending', title TEXT NOT NULL, slug TEXT NOT NULL, target_kind TEXT NOT NULL DEFAULT 'skill', target_scope TEXT NOT NULL DEFAULT 'workspace', trigger_cond TEXT NOT NULL, root_cause TEXT NOT NULL, correct_action TEXT NOT NULL, verify_cmd TEXT NOT NULL DEFAULT '', applied_path TEXT NOT NULL DEFAULT '', applied_hash TEXT NOT NULL DEFAULT '', prev_existed INTEGER NOT NULL DEFAULT 0, prev_content TEXT NOT NULL DEFAULT '', prev_hash TEXT NOT NULL DEFAULT '', applied_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(workspace_id, fingerprint));
CREATE INDEX IF NOT EXISTS idx_evolution_drafts_ws_status ON evolution_drafts(workspace_id, status, updated_at DESC);`)
	return err
}

func normalizeEvolutionWS(raw string) string {
	if wsID := NormalizeWorkspaceScope(strings.TrimSpace(raw)); wsID != "" {
		return wsID
	}
	return GeneralWorkspaceID
}

func checkEvolutionRowsAffected(res sql.Result, err error) error {
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrEvolutionInvalidState
	}
	return nil
}

func (s *Store) RecordEvolutionFeedbackHit(hit EvolutionFeedbackHit) (int, error) {
	if s == nil || s.db == nil || strings.TrimSpace(hit.Fingerprint) == "" {
		return 0, nil
	}
	wsID, fp, now := normalizeEvolutionWS(hit.WorkspaceID), strings.TrimSpace(hit.Fingerprint), hit.NowMs
	if now <= 0 {
		now = time.Now().UnixMilli()
	}
	_, err := s.db.Exec(`INSERT INTO evolution_feedback_hits (workspace_id, fingerprint, source_kind, hit_count, last_title, last_trigger, last_root_cause, last_action, last_verify, first_seen_at, last_seen_at) VALUES (?,?,?,1,?,?,?,?,?,?,?) ON CONFLICT(workspace_id, fingerprint) DO UPDATE SET hit_count=hit_count+1, last_title=excluded.last_title, last_trigger=excluded.last_trigger, last_root_cause=excluded.last_root_cause, last_action=excluded.last_action, last_verify=excluded.last_verify, last_seen_at=excluded.last_seen_at`,
		wsID, fp, hit.SourceKind, hit.Title, hit.TriggerCond, hit.RootCause, hit.CorrectAction, hit.VerifyCmd, now, now)
	if err != nil {
		return 0, err
	}
	var count int
	return count, s.db.QueryRow(`SELECT hit_count FROM evolution_feedback_hits WHERE workspace_id=? AND fingerprint=?`, wsID, fp).Scan(&count)
}

func scanEvolutionDraft(sc interface{ Scan(...any) error }) (EvolutionDraftRow, error) {
	var d EvolutionDraftRow
	var prevExisted int
	err := sc.Scan(&d.ID, &d.WorkspaceID, &d.Fingerprint, &d.SourceKind, &d.HitCount, &d.Status, &d.Title, &d.Slug, &d.TargetKind, &d.TargetScope,
		&d.TriggerCond, &d.RootCause, &d.CorrectAction, &d.VerifyCmd, &d.AppliedPath, &d.AppliedHash, &prevExisted, &d.PrevContent, &d.PrevHash, &d.AppliedAt, &d.CreatedAt, &d.UpdatedAt)
	d.PrevExisted = prevExisted != 0
	return d, err
}

func (s *Store) UpsertEvolutionDraft(draft EvolutionDraftRow) (EvolutionDraftRow, bool, error) {
	if s == nil || s.db == nil {
		return EvolutionDraftRow{}, false, nil
	}
	wsID, now := normalizeEvolutionWS(draft.WorkspaceID), draft.UpdatedAt
	if now <= 0 {
		now = time.Now().UnixMilli()
	}
	existing, err := scanEvolutionDraft(s.db.QueryRow(`SELECT `+evolutionDraftCols+` FROM evolution_drafts WHERE workspace_id=? AND fingerprint=?`, wsID, draft.Fingerprint))
	if err == nil {
		if existing.Status == EvolutionDraftStatusPending {
			_, err = s.db.Exec(`UPDATE evolution_drafts SET hit_count=?, title=?, trigger_cond=?, root_cause=?, correct_action=?, verify_cmd=?, updated_at=? WHERE workspace_id=? AND id=?`,
				draft.HitCount, draft.Title, draft.TriggerCond, draft.RootCause, draft.CorrectAction, draft.VerifyCmd, now, wsID, existing.ID)
		} else {
			_, err = s.db.Exec(`UPDATE evolution_drafts SET hit_count=?, updated_at=? WHERE workspace_id=? AND id=?`, draft.HitCount, now, wsID, existing.ID)
		}
		if err != nil {
			return EvolutionDraftRow{}, false, err
		}
		refreshed, gErr := s.GetEvolutionDraft(wsID, existing.ID)
		if gErr != nil {
			return EvolutionDraftRow{}, false, gErr
		}
		return *refreshed, false, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return EvolutionDraftRow{}, false, err
	}
	var pending int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM evolution_drafts WHERE workspace_id=? AND status=?`, wsID, EvolutionDraftStatusPending).Scan(&pending); err != nil {
		return EvolutionDraftRow{}, false, err
	}
	if pending >= EvolutionMaxPendingDrafts {
		return EvolutionDraftRow{}, false, ErrEvolutionPendingLimit
	}
	draft.WorkspaceID, draft.Status, draft.TargetScope, draft.CreatedAt, draft.UpdatedAt = wsID, EvolutionDraftStatusPending, EvolutionTargetScopeWorkspace, now, now
	_, err = s.db.Exec(`INSERT INTO evolution_drafts (`+evolutionDraftCols+`) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'',0,'','',0,?,?)`,
		draft.ID, draft.WorkspaceID, draft.Fingerprint, draft.SourceKind, draft.HitCount, draft.Status, draft.Title, draft.Slug,
		draft.TargetKind, draft.TargetScope, draft.TriggerCond, draft.RootCause, draft.CorrectAction, draft.VerifyCmd, "", draft.CreatedAt, draft.UpdatedAt)
	return draft, err == nil, err
}

func (s *Store) ListEvolutionDrafts(workspaceID string) ([]EvolutionDraftRow, int, error) {
	if s == nil || s.db == nil {
		return []EvolutionDraftRow{}, 0, nil
	}
	rows, err := s.db.Query(`SELECT `+evolutionDraftCols+` FROM evolution_drafts WHERE workspace_id=? ORDER BY CASE WHEN status='pending' THEN 0 ELSE 1 END, updated_at DESC LIMIT 50`, normalizeEvolutionWS(workspaceID))
	if err != nil {
		return nil, 0, err
	}
	defer func() { _ = rows.Close() }()
	out, pending := make([]EvolutionDraftRow, 0), 0
	for rows.Next() {
		d, sErr := scanEvolutionDraft(rows)
		if sErr != nil {
			return nil, 0, sErr
		}
		if d.Status == EvolutionDraftStatusPending {
			pending++
		}
		out = append(out, d)
	}
	return out, pending, rows.Err()
}

func (s *Store) GetEvolutionDraft(workspaceID, draftID string) (*EvolutionDraftRow, error) {
	if s == nil || s.db == nil {
		return nil, ErrEvolutionDraftNotFound
	}
	d, err := scanEvolutionDraft(s.db.QueryRow(`SELECT `+evolutionDraftCols+` FROM evolution_drafts WHERE workspace_id=? AND id=?`, normalizeEvolutionWS(workspaceID), strings.TrimSpace(draftID)))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrEvolutionDraftNotFound
	}
	return &d, err
}

func (s *Store) UpdateEvolutionDraftApplied(workspaceID, draftID, targetKind, targetScope, slug, appliedPath, appliedHash string, prevExisted bool, prevContent, prevHash string, nowMs int64) error {
	if s == nil || s.db == nil {
		return ErrEvolutionDraftNotFound
	}
	prevFlag := 0
	if prevExisted {
		prevFlag = 1
	}
	res, err := s.db.Exec(`UPDATE evolution_drafts SET status=?, target_kind=?, target_scope=?, slug=?, applied_path=?, applied_hash=?, prev_existed=?, prev_content=?, prev_hash=?, applied_at=?, updated_at=? WHERE workspace_id=? AND id=? AND status=?`,
		EvolutionDraftStatusApproved, targetKind, targetScope, slug, appliedPath, appliedHash, prevFlag, prevContent, prevHash, nowMs, nowMs, normalizeEvolutionWS(workspaceID), strings.TrimSpace(draftID), EvolutionDraftStatusPending)
	return checkEvolutionRowsAffected(res, err)
}

func (s *Store) UpdateEvolutionDraftStatus(workspaceID, draftID, fromStatus, toStatus string, nowMs int64) error {
	if s == nil || s.db == nil {
		return ErrEvolutionDraftNotFound
	}
	res, err := s.db.Exec(`UPDATE evolution_drafts SET status=?, updated_at=? WHERE workspace_id=? AND id=? AND status=?`,
		toStatus, nowMs, normalizeEvolutionWS(workspaceID), strings.TrimSpace(draftID), fromStatus)
	return checkEvolutionRowsAffected(res, err)
}
