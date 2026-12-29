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

// ApproveDraftPlan verifies draft_id + payload_hash + status='pending' against authoritative workspace roots,
// commits agents, groups, execution thread_runs, initial task_runs, and draft approved status in ONE SQLite tx,
// then asynchronously dispatches kickoffPrompt at most once via CAS (kickoff_dispatched=1).
func (o *Orchestrator) ApproveDraftPlan(ctx context.Context, req ApproveDraftPlanRequest) (*ApproveDraftPlanResult, error) {
	if o.store == nil {
		return nil, fmt.Errorf("store unavailable")
	}
	draftID := strings.TrimSpace(req.DraftID)
	expectedHash := strings.TrimSpace(req.PayloadHash)
	if draftID == "" || expectedHash == "" {
		return nil, fmt.Errorf("draftId and payloadHash are required")
	}
	ownerNote := strings.TrimSpace(req.OwnerNote)
	if utf8.RuneCountInString(ownerNote) > DraftMaxOwnerNoteRunes {
		return nil, ErrOwnerNoteTooLong
	}

	draft, err := o.store.GetDraftPlanByID(draftID)
	if err != nil {
		return nil, err
	}
	if draft == nil {
		return nil, storage.ErrDraftNotFound
	}
	if strings.TrimSpace(req.WorkspaceID) != "" && storage.NormalizeWorkspaceScope(req.WorkspaceID) != draft.WorkspaceID {
		return nil, fmt.Errorf("draft belongs to another workspace")
	}
	if draft.Status != storage.DraftStatusPending {
		return nil, storage.ErrDraftAlreadyDecided
	}
	if subtle.ConstantTimeCompare([]byte(draft.PayloadHash), []byte(expectedHash)) != 1 ||
		subtle.ConstantTimeCompare([]byte(sha256HexString(draft.PayloadJSON)), []byte(draft.PayloadHash)) != 1 {
		return nil, storage.ErrDraftHashMismatch
	}

	var payload DraftPlanPayload
	if err := json.Unmarshal([]byte(draft.PayloadJSON), &payload); err != nil {
		return nil, fmt.Errorf("corrupt draft payload: %w", err)
	}
	// Authoritative workspace root check (never self-validate against payload.WorkspacePath).
	authRoot, allowedRoots := o.resolveAuthoritativeDraftRoots(draft.WorkspaceID)
	if err := o.validateDraftPayload(draft.WorkspaceID, authRoot, allowedRoots, &payload); err != nil {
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

func (o *Orchestrator) prepareExtendedDraftOps(draft *storage.DraftPlanRow, payload DraftPlanPayload) ([]preparedUpdateAgent, []preparedUpdateGroup, *preparedDeletePlan, *preparedSchedulePlan, error) {
	hasAgentUpdates := len(payload.UpdateAgents) > 0
	hasUpdates := len(payload.UpdateGroups) > 0
	hasDeletes := len(payload.DeleteAgentIDs) > 0 || len(payload.DeleteGroupIDs) > 0
	hasSchedules := len(payload.UpsertSchedules) > 0 || len(payload.ToggleSchedules) > 0
	if !hasAgentUpdates && !hasUpdates && !hasDeletes && !hasSchedules {
		return nil, nil, nil, nil, nil
	}
	_, wsByID, wsByPath := o.loadAdminWorkspaceMaps()
	var prepAgentUpdates []preparedUpdateAgent
	if hasAgentUpdates {
		var code int
		var status, detail string
		prepAgentUpdates, code, status, detail = o.validateAdminUpdateAgents("", draft.WorkspaceID, payload.UpdateAgents, payload.DeleteAgentIDs, wsByID, wsByPath)
		if code != 0 {
			o.appendAdminAudit("", "owner", draft.SourceThreadID, "approve_draft", draft.Title, status, nil, detail)
			return nil, nil, nil, nil, fmt.Errorf("%s: %s", status, detail)
		}
	}
	var prepDeletes *preparedDeletePlan
	if hasDeletes {
		var code int
		var status, detail string
		prepDeletes, code, status, detail = o.validateAdminDeletePlan("", draft.WorkspaceID, payload.DeleteAgentIDs, payload.DeleteGroupIDs, wsByID, wsByPath)
		if code != 0 {
			o.appendAdminAudit("", "owner", draft.SourceThreadID, "approve_draft", draft.Title, status, buildAdminDeleteAuditSummary(prepDeletes, false), detail)
			return nil, nil, nil, nil, fmt.Errorf("%s: %s", status, detail)
		}
	}
	var prepUpdates []preparedUpdateGroup
	if hasUpdates {
		newByRef := map[string]AdminCreateAgentInput{}
		for _, ag := range payload.CreateAgents {
			if ref := strings.TrimSpace(ag.ClientRef); ref != "" {
				newByRef[ref] = ag
			}
		}
		resolveMember := func(ref string) (string, bool, string, string, bool) {
			if na, ok := newByRef[ref]; ok {
				return na.Name, true, draft.WorkspaceID, payload.WorkspacePath, true
			}
			o.mu.Lock()
			ag := o.agents[ref]
			dm := o.threads["dm-"+ref]
			o.mu.Unlock()
			if ag == nil {
				return "", false, "", "", false
			}
			wsID := ""
			if dm != nil {
				wsID = strings.TrimSpace(dm.WorkspaceID)
			}
			return ag.Name, false, wsID, ag.WorkspacePath, true
		}
		var code int
		var status, detail string
		prepUpdates, code, status, detail = o.validateAdminUpdateGroups(payload.UpdateGroups, draft.WorkspaceID, resolveMember, payload.DeleteAgentIDs, payload.DeleteGroupIDs, wsByID, wsByPath)
		if code != 0 {
			o.appendAdminAudit("", "owner", draft.SourceThreadID, "approve_draft", draft.Title, status, nil, detail)
			return nil, nil, nil, nil, fmt.Errorf("%s: %s", status, detail)
		}
	}
	var prepScheds *preparedSchedulePlan
	if hasSchedules {
		var code int
		var status, detail string
		prepScheds, code, status, detail = o.validateAdminSchedulePlan(draft.WorkspaceID, payload.UpsertSchedules, payload.ToggleSchedules, payload.DeleteAgentIDs, payload.DeleteGroupIDs, wsByID, wsByPath)
		if code != 0 {
			o.appendAdminAudit("", "owner", draft.SourceThreadID, "approve_draft", draft.Title, status, nil, detail)
			return nil, nil, nil, nil, fmt.Errorf("%s: %s", status, detail)
		}
	}
	return prepAgentUpdates, prepUpdates, prepDeletes, prepScheds, nil
}

func (o *Orchestrator) executeApprovedDraftExtendedOps(
	ctx context.Context,
	draft *storage.DraftPlanRow,
	payload DraftPlanPayload,
	built *preparedDraftApproval,
	prepAgentUpdates []preparedUpdateAgent,
	prepUpdates []preparedUpdateGroup,
	prepDeletes *preparedDeletePlan,
	prepScheds *preparedSchedulePlan,
) ([]protocol.AdminUpdatedAgentRef, []AdminUpdatedGroupRef, []AdminDeletedEntityRef, []AdminDeletedEntityRef, []AdminScheduleActionRef, []AdminScheduleActionRef) {
	if len(prepAgentUpdates) == 0 && len(prepUpdates) == 0 && (prepDeletes == nil || (len(prepDeletes.Agents) == 0 && len(prepDeletes.Groups) == 0)) && !prepScheds.hasOps() {
		return nil, nil, nil, nil, nil, nil
	}
	refToID := map[string]string{}
	for _, ca := range built.createdAgents {
		if ca.ClientRef != "" && ca.AgentID != "" {
			refToID[ca.ClientRef] = ca.AgentID
		}
	}
	resolveFinal := func(ref string) (string, bool) {
		if id, ok := refToID[ref]; ok {
			return id, true
		}
		o.mu.Lock()
		_, ok := o.agents[ref]
		o.mu.Unlock()
		return ref, ok
	}
	var updatedAgents []protocol.AdminUpdatedAgentRef
	var updated []AdminUpdatedGroupRef
	var errs []string
	if len(prepAgentUpdates) > 0 {
		var auErrs []string
		updatedAgents, auErrs = o.executeAdminUpdateAgents(ctx, prepAgentUpdates)
		errs = append(errs, auErrs...)
	}
	if len(prepUpdates) > 0 {
		var uErrs []string
		updated, uErrs = o.executeAdminUpdateGroups(prepUpdates, resolveFinal)
		errs = append(errs, uErrs...)
	}
	var delAgents, delGroups []AdminDeletedEntityRef
	if prepDeletes != nil && (len(prepDeletes.Agents) > 0 || len(prepDeletes.Groups) > 0) {
		var dErrs []string
		delAgents, delGroups, dErrs = o.executeAdminDeletions(ctx, prepDeletes)
		errs = append(errs, dErrs...)
	}
	var upsertedScheds, toggledScheds []AdminScheduleActionRef
	if prepScheds.hasOps() {
		var sErrs []string
		upsertedScheds, toggledScheds, sErrs = o.executeAdminSchedules(prepScheds)
		errs = append(errs, sErrs...)
	}
	auditSummary := buildAdminDeleteAuditSummary(prepDeletes, false)
	if auditSummary == nil {
		auditSummary = map[string]any{}
	}
	for k, v := range buildAdminUpdateAgentsAuditSummary(updatedAgents, false) {
		auditSummary[k] = v
	}
	mergeAdminScheduleAuditSummary(auditSummary, upsertedScheds, toggledScheds)
	auditSummary["draftId"] = draft.ID
	auditSummary["updatedGroups"] = len(updated)
	decision, errDetail := "draft_approved", ""
	if len(errs) > 0 {
		decision = "partial_failed"
		errDetail = sanitizeWorkflowErrorMessage(strings.Join(errs, "；"))
	}
	_ = payload
	o.appendAdminAudit("", "owner", draft.SourceThreadID, "approve_draft", draft.Title, decision, auditSummary, errDetail)
	return updatedAgents, updated, delAgents, delGroups, upsertedScheds, toggledScheds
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

func (o *Orchestrator) snapshotDraftDefaults() (protocol.EngineID, map[string]string) {
	o.mu.Lock()
	defer o.mu.Unlock()
	defaultEng := o.pickBestReadyEngineLocked()
	if defaultEng == "" {
		if order := o.deterministicDriverOrderLocked(); len(order) > 0 {
			defaultEng = order[0]
		}
	}
	if defaultEng == "" {
		defaultEng = protocol.EngineAntigravity
	}
	existingNames := make(map[string]string, len(o.agents))
	for id, ag := range o.agents {
		if ag != nil {
			existingNames[id] = ag.Name
		}
	}
	return defaultEng, existingNames
}

func (o *Orchestrator) prepareDraftApprovalEntities(draft *storage.DraftPlanRow, payload DraftPlanPayload, ownerNote string) (*preparedDraftApproval, error) {
	now := time.Now().UnixMilli()
	out := &preparedDraftApproval{
		txInput: storage.DraftApprovalTxInput{
			DraftID:      draft.ID,
			WorkspaceID:  draft.WorkspaceID,
			ExpectedHash: draft.PayloadHash,
			OwnerNote:    ownerNote,
			DecidedAt:    now,
		},
	}
	defaultEng, existingNames := o.snapshotDraftDefaults()
	refToAgentID := o.prepareDraftAgents(out, draft, payload, defaultEng, existingNames, now)
	if err := o.prepareDraftGroups(out, draft, payload, refToAgentID, existingNames, now); err != nil {
		return nil, err
	}
	out.txInput.CreatedGroupID = out.createdGroupID
	return out, nil
}

func (o *Orchestrator) prepareDraftAgents(
	out *preparedDraftApproval,
	draft *storage.DraftPlanRow,
	payload DraftPlanPayload,
	defaultEng protocol.EngineID,
	existingNames map[string]string,
	now int64,
) map[string]string {
	refToAgentID := map[string]string{}
	for _, rawAg := range payload.CreateAgents {
		aid := fmt.Sprintf("a_%d_%d", now, o.seq.Add(1))
		eng := protocol.EngineID(strings.TrimSpace(rawAg.Engine))
		if eng == "" {
			eng = defaultEng
		}
		pm := normalizeAgentPerm(protocol.PermissionMode(rawAg.PermissionMode))
		wsPath := o.resolveWorkspacePath(firstNonEmpty(rawAg.WorkspacePath, payload.WorkspacePath))
		normProfile := protocol.NormalizeAgentProfile(rawAg.Profile)
		profJSON := ""
		if normProfile != nil {
			if b, err := json.Marshal(normProfile); err == nil {
				profJSON = string(b)
			}
		}
		ag := &AgentRecord{
			ID: aid, Name: rawAg.Name, Role: rawAg.Role, Engine: eng,
			WorkspacePath: wsPath, PermissionMode: pm, Status: "idle", Profile: normProfile,
		}
		welcomeText := fmt.Sprintf("你好，我是%s（%s）。已按拍板草案就位。", rawAg.Name, rawAg.Role)
		dmID := "dm-" + aid
		dmMsg := MessageRecord{From: aid, Engine: eng, Text: welcomeText, TS: now}
		dmThread := &ThreadRecord{
			ID: dmID, Type: "dm", Name: rawAg.Name, AgentID: aid,
			WorkspaceID: draft.WorkspaceID, WorkspacePath: wsPath,
			NativeRefs: map[string]string{}, SyncedCounts: map[string]int{},
			Messages: []MessageRecord{dmMsg},
		}
		out.memAgents = append(out.memAgents, ag)
		out.memThreads = append(out.memThreads, dmThread)
		out.txInput.Agents = append(out.txInput.Agents, storage.AgentRow{
			ID: aid, Name: ag.Name, Role: ag.Role, Engine: string(ag.Engine),
			WorkspacePath: ag.WorkspacePath, PermissionMode: string(ag.PermissionMode),
			Status: ag.Status, ProfileJSON: profJSON, TrustedRelayTargetsJSON: "[]",
		})
		out.txInput.Threads = append(out.txInput.Threads, storage.ThreadRow{
			ID: dmID, Type: "dm", Name: ag.Name, AgentID: aid,
			WorkspaceID: draft.WorkspaceID, WorkspacePath: wsPath,
			NativeRefs: map[string]string{}, SyncedCounts: map[string]int{},
		})
		out.txInput.Messages = append(out.txInput.Messages, storage.MessageRow{
			ThreadID: dmID, From: aid, Engine: string(eng), Text: welcomeText, TS: now,
		})
		out.createdAgents = append(out.createdAgents, protocol.AdminCreatedAgentRef{
			ClientRef: rawAg.ClientRef, AgentID: aid, ThreadID: dmID, Name: ag.Name, Role: ag.Role,
		})
		existingNames[aid] = ag.Name
		if ref := strings.TrimSpace(rawAg.ClientRef); ref != "" {
			refToAgentID[ref] = aid
		}
	}
	return refToAgentID
}

func (o *Orchestrator) prepareDraftGroups(
	out *preparedDraftApproval,
	draft *storage.DraftPlanRow,
	payload DraftPlanPayload,
	refToAgentID, existingNames map[string]string,
	now int64,
) error {
	resolveRef := func(ref string) string {
		ref = strings.TrimSpace(ref)
		if id, ok := refToAgentID[ref]; ok {
			return id
		}
		return ref
	}
	for _, rawGrp := range payload.CreateGroups {
		memberIDs := make([]string, 0, len(rawGrp.MemberRefs))
		seen := map[string]bool{}
		for _, r := range rawGrp.MemberRefs {
			id := resolveRef(r)
			if id != "" && !seen[id] {
				seen[id] = true
				memberIDs = append(memberIDs, id)
			}
		}
		if len(memberIDs) < 2 {
			return fmt.Errorf("group %q has fewer than 2 valid members", rawGrp.Name)
		}
		leadID := resolveRef(rawGrp.LeadRef)
		if leadID == "" || !seen[leadID] {
			leadID = memberIDs[0]
		}
		gWS := o.resolveWorkspacePath(firstNonEmpty(rawGrp.WorkspacePath, payload.WorkspacePath))
		runMode, rmErr := resolveCreateGroupRunMode(rawGrp)
		if rmErr != nil {
			return rmErr
		}
		gid := fmt.Sprintf("g_%d_%d", now, o.seq.Add(1))
		leadName := firstNonEmpty(existingNames[leadID], leadID)
		sysText := fmt.Sprintf("群聊已按拍板草案自动组建，%s 担任组长。", leadName)
		sysMsg := MessageRecord{From: "system", Text: sysText, TS: now}

		grpThread := &ThreadRecord{
			ID: gid, Type: "group", Name: rawGrp.Name, Members: memberIDs, LeadAgentID: leadID,
			WorkspaceID: draft.WorkspaceID, WorkspacePath: gWS,
			NativeRefs: map[string]string{}, SyncedCounts: map[string]int{},
			RunMode: runMode, RunStatus: storage.RunStatusIdle,
			Messages: []MessageRecord{sysMsg},
		}
		out.memThreads = append(out.memThreads, grpThread)
		out.txInput.Threads = append(out.txInput.Threads, storage.ThreadRow{
			ID: gid, Type: "group", Name: rawGrp.Name, Members: memberIDs, LeadAgentID: leadID,
			WorkspaceID: draft.WorkspaceID, WorkspacePath: gWS,
			NativeRefs: map[string]string{}, SyncedCounts: map[string]int{},
		})
		// Persist resolved run_mode in thread_runs inside the SAME atomic approval transaction.
		out.txInput.ThreadRuns = append(out.txInput.ThreadRuns, storage.ThreadRunRow{
			ThreadID:        gid,
			WorkspaceID:     draft.WorkspaceID,
			RunMode:         runMode,
			Status:          storage.RunStatusIdle,
			StallTimeoutSec: storage.DefaultStallTimeoutSec,
			UpdatedAt:       now,
		})
		out.txInput.Messages = append(out.txInput.Messages, storage.MessageRow{
			ThreadID: gid, From: "system", Text: sysText, TS: now,
		})
		taskID := fmt.Sprintf("task_%d_%d", now, o.seq.Add(1))
		out.txInput.TaskRuns = append(out.txInput.TaskRuns, storage.TaskRunRow{
			ID: taskID, WorkspaceID: draft.WorkspaceID, ThreadID: gid,
			Title: draft.Title, Stage: "kickoff", OwnerAgentID: leadID,
			Status: storage.TaskStatusQueued, MaxBounces: storage.DefaultTaskMaxBounces,
			Summary: payload.Summary, UpdatedAt: now, CreatedAt: now,
		})
		out.createdTaskIDs = append(out.createdTaskIDs, taskID)
		out.createdGroups = append(out.createdGroups, protocol.AdminCreatedGroupRef{
			ThreadID: gid, Name: rawGrp.Name, MemberCount: len(memberIDs),
		})
		if out.createdGroupID == "" {
			out.createdGroupID = gid
		}
	}
	return nil
}

func (o *Orchestrator) hydrateCommittedDraftEntities(built *preparedDraftApproval) {
	o.mu.Lock()
	for _, ag := range built.memAgents {
		o.agents[ag.ID] = ag
	}
	for _, th := range built.memThreads {
		o.threads[th.ID] = th
		o.cacheThreadWorkspaceKeyLocked(th)
	}
	o.mu.Unlock()

	for _, ag := range built.memAgents {
		if dm := o.getThread("dm-" + ag.ID); dm != nil {
			o.sendEnv("agent.created", dm.ID, ag.ID, map[string]any{"agent": ag, "thread": dm, "source": "draft_plan"})
		}
	}
	for _, th := range built.memThreads {
		if th.Type == "group" {
			o.sendEnv("group.created", th.ID, "", map[string]any{"thread": th, "source": "draft_plan"})
		}
	}
	for _, tr := range built.txInput.TaskRuns {
		o.sendEnv("task.updated", tr.ThreadID, tr.OwnerAgentID, map[string]any{"task": tr})
	}
	if updated, err := o.store.GetDraftPlan(built.txInput.DraftID, built.txInput.WorkspaceID); err == nil && updated != nil {
		o.sendEnv("draft.updated", updated.SourceThreadID, "", map[string]any{"draft": updated})
	}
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

func (o *Orchestrator) dispatchDraftKickoff(ctx context.Context, groupID, prompt string) {
	th := o.getThread(groupID)
	if th == nil {
		return
	}
	o.appendMessage(groupID, MessageRecord{
		From: "system",
		Text: prompt,
		TS:   time.Now().UnixMilli(),
	})
	o.sendEnv("agent.event", groupID, "", map[string]any{
		"kind":    "system.notice",
		"message": prompt,
	})
	recipients := o.ResolveRecipients(groupID, prompt)
	if len(recipients) == 0 {
		return
	}
	thMu := o.getThreadTurnMutex(groupID)
	thMu.Lock()
	defer thMu.Unlock()
	turnCtx, cancel := context.WithCancel(ctx)
	gen := o.setTurnCancel(groupID, cancel)
	defer func() {
		cancel()
		o.clearTurnCancelIfMatch(groupID, gen)
	}()
	o.dispatchChainWithMeta(turnCtx, groupID, prompt, recipients, 0, nil, nil, a2aTurnMeta{
		TriggerMode: TriggerModeSystem,
		HopCount:    1,
	})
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
