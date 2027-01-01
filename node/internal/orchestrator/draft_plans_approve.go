package orchestrator

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

type preparedDraftApproval struct {
	txInput        storage.DraftApprovalTxInput
	memAgents      []*AgentRecord
	memThreads     []*ThreadRecord
	createdGroupID string
	createdAgents  []protocol.AdminCreatedAgentRef
	createdGroups  []protocol.AdminCreatedGroupRef
	createdTaskIDs []string
}

func (o *Orchestrator) loadAndVerifyPendingDraft(req ApproveDraftPlanRequest) (*storage.DraftPlanRow, DraftPlanPayload, string, error) {
	if o.store == nil {
		return nil, DraftPlanPayload{}, "", fmt.Errorf("store unavailable")
	}
	draftID := strings.TrimSpace(req.DraftID)
	expectedHash := strings.TrimSpace(req.PayloadHash)
	if draftID == "" || expectedHash == "" {
		return nil, DraftPlanPayload{}, "", fmt.Errorf("draftId and payloadHash are required")
	}
	ownerNote := strings.TrimSpace(req.OwnerNote)
	if utf8.RuneCountInString(ownerNote) > DraftMaxOwnerNoteRunes {
		return nil, DraftPlanPayload{}, "", ErrOwnerNoteTooLong
	}

	draft, err := o.store.GetDraftPlanByID(draftID)
	if err != nil {
		return nil, DraftPlanPayload{}, "", err
	}
	if draft == nil {
		return nil, DraftPlanPayload{}, "", storage.ErrDraftNotFound
	}
	if strings.TrimSpace(req.WorkspaceID) != "" && storage.NormalizeWorkspaceScope(req.WorkspaceID) != draft.WorkspaceID {
		return nil, DraftPlanPayload{}, "", fmt.Errorf("draft belongs to another workspace")
	}
	if draft.Status != storage.DraftStatusPending {
		return nil, DraftPlanPayload{}, "", storage.ErrDraftAlreadyDecided
	}
	if subtle.ConstantTimeCompare([]byte(draft.PayloadHash), []byte(expectedHash)) != 1 ||
		subtle.ConstantTimeCompare([]byte(sha256HexString(draft.PayloadJSON)), []byte(draft.PayloadHash)) != 1 {
		return nil, DraftPlanPayload{}, "", storage.ErrDraftHashMismatch
	}

	var payload DraftPlanPayload
	if err := json.Unmarshal([]byte(draft.PayloadJSON), &payload); err != nil {
		return nil, DraftPlanPayload{}, "", fmt.Errorf("corrupt draft payload: %w", err)
	}
	// Authoritative workspace root check (never self-validate against payload.WorkspacePath).
	authRoot, allowedRoots := o.resolveAuthoritativeDraftRoots(draft.WorkspaceID)
	if err := o.validateDraftPayload(draft.WorkspaceID, authRoot, allowedRoots, &payload); err != nil {
		return nil, DraftPlanPayload{}, "", err
	}
	return draft, payload, ownerNote, nil
}

// ApproveDraftPlan verifies draft_id + payload_hash + status='pending' against authoritative workspace roots,
// commits agents, groups, execution thread_runs, initial task_runs, and draft approved status in ONE SQLite tx,
// then asynchronously dispatches kickoffPrompt at most once via CAS (kickoff_dispatched=1).
func (o *Orchestrator) ApproveDraftPlan(ctx context.Context, req ApproveDraftPlanRequest) (*ApproveDraftPlanResult, error) {
	draft, payload, ownerNote, err := o.loadAndVerifyPendingDraft(req)
	if err != nil {
		return nil, err
	}

	// TOCTOU re-verification for extended draft operations (updateAgents / updateGroups / deleteAgentIds / deleteGroupIds / schedules).
	prepAgentUpdates, prepUpdates, prepDeletes, prepScheds, err := o.prepareExtendedDraftOps(draft, payload)
	if err != nil {
		return nil, err
	}

	built, err := o.prepareDraftApprovalEntities(draft, payload, ownerNote)
	if err != nil {
		return nil, err
	}

	// Step 1: Atomic single SQLite transaction (agents + threads + execution thread_runs + messages + task_runs + draft approved).
	if err := o.store.CommitDraftPlanApprovalTx(ctx, built.txInput); err != nil {
		return nil, err
	}
	// Step 2: Hydrate committed records into Orchestrator memory & emit state events.
	o.hydrateCommittedDraftEntities(built)
	// Step 2b: Apply approved updateAgents, updateGroups, controlled deletions & schedules with immutable audit.
	updatedAgents, updatedGroups, deletedAgents, deletedGroups, upsertedScheds, toggledScheds := o.executeApprovedDraftExtendedOps(ctx, draft, payload, built, prepAgentUpdates, prepUpdates, prepDeletes, prepScheds)
	// Step 3: Post-commit idempotent CAS dispatch of kickoffPrompt (only when non-empty and spawn succeeds).
	kickoffDispatched := o.triggerApprovedDraftKickoff(ctx, draft, built.createdGroupID, ownerNote)
	o.MarkSyncDirty()
	return &ApproveDraftPlanResult{
		DraftID:           draft.ID,
		WorkspaceID:       draft.WorkspaceID,
		CreatedGroupID:    built.createdGroupID,
		CreatedAgents:     built.createdAgents,
		UpdatedAgents:     updatedAgents,
		CreatedGroups:     built.createdGroups,
		UpdatedGroups:     updatedGroups,
		DeletedAgents:     deletedAgents,
		DeletedGroups:     deletedGroups,
		UpsertedSchedules: upsertedScheds,
		ToggledSchedules:  toggledScheds,
		CreatedTaskIDs:    built.createdTaskIDs,
		KickoffDispatched: kickoffDispatched,
	}, nil
}

func (o *Orchestrator) triggerApprovedDraftKickoff(ctx context.Context, draft *storage.DraftPlanRow, createdGroupID, ownerNote string) bool {
	finalKickoff := buildDraftKickoffText(draft.KickoffPrompt, ownerNote)
	if createdGroupID == "" || finalKickoff == "" {
		return false
	}
	claimed, err := o.store.ClaimDraftKickoffDispatch(draft.ID, draft.WorkspaceID)
	if err != nil || !claimed {
		return false
	}
	if o.spawnBG(func() {
		runCtx, cancel := o.withBaseContext(ctx)
		defer cancel()
		o.dispatchDraftKickoff(runCtx, createdGroupID, finalKickoff)
	}) {
		return true
	}
	_ = o.store.ResetDraftKickoffDispatch(draft.ID, draft.WorkspaceID)
	return false
}

func buildDraftKickoffText(kickoffPrompt, ownerNote string) string {
	base := strings.TrimSpace(kickoffPrompt)
	note := strings.TrimSpace(ownerNote)
	if base == "" && note == "" {
		return ""
	}
	if note == "" {
		return base
	}
	if base == "" {
		return "【老板开工指示】\n" + note
	}
	return base + "\n\n【老板补充说明】\n" + note
}

// RejectDraftPlan marks a pending draft plan as rejected.
func (o *Orchestrator) RejectDraftPlan(draftID, workspaceID, ownerNote string) error {
	if o.store == nil {
		return fmt.Errorf("store unavailable")
	}
	draftID = strings.TrimSpace(draftID)
	if draftID == "" {
		return fmt.Errorf("draftId is required")
	}
	note := strings.TrimSpace(ownerNote)
	if utf8.RuneCountInString(note) > DraftMaxOwnerNoteRunes {
		return ErrOwnerNoteTooLong
	}
	draft, err := o.store.GetDraftPlanByID(draftID)
	if err != nil {
		return err
	}
	if draft == nil {
		return storage.ErrDraftNotFound
	}
	if strings.TrimSpace(workspaceID) != "" && storage.NormalizeWorkspaceScope(workspaceID) != draft.WorkspaceID {
		return fmt.Errorf("draft belongs to another workspace")
	}
	ok, err := o.store.RejectDraftPlan(draftID, draft.WorkspaceID, note, time.Now().UnixMilli())
	if err != nil {
		return err
	}
	if !ok {
		return storage.ErrDraftAlreadyDecided
	}
	if updated, err := o.store.GetDraftPlan(draftID, draft.WorkspaceID); err == nil && updated != nil {
		o.sendEnv("draft.updated", updated.SourceThreadID, "", map[string]any{"draft": updated})
	}
	return nil
}
