package orchestrator

import (
	"context"
	"fmt"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) resolveExtendedGroupMember(
	newByRef map[string]AdminCreateAgentInput,
	draftWorkspaceID, payloadWorkspacePath, ref string,
) (string, bool, string, string, bool) {
	if na, ok := newByRef[ref]; ok {
		return na.Name, true, draftWorkspaceID, payloadWorkspacePath, true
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
			return o.resolveExtendedGroupMember(newByRef, draft.WorkspaceID, payload.WorkspacePath, ref)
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
	hasPrepDeletes := prepDeletes != nil && (len(prepDeletes.Agents) > 0 || len(prepDeletes.Groups) > 0)
	if len(prepAgentUpdates) == 0 && len(prepUpdates) == 0 && !hasPrepDeletes && !prepScheds.hasOps() {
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
	if hasPrepDeletes {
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
