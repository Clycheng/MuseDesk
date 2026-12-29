package orchestrator

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

type AdminUpdateGroupInput struct {
	GroupID        string   `json:"groupId"`
	AddAgentIDs    []string `json:"addAgentIds,omitempty"`
	RemoveAgentIDs []string `json:"removeAgentIds,omitempty"`
	LeadAgentID    string   `json:"leadAgentId,omitempty"`
}

type AdminUpdatedGroupRef struct {
	ThreadID    string `json:"threadId"`
	Name        string `json:"name"`
	LeadAgentID string `json:"leadAgentId"`
	MemberCount int    `json:"memberCount"`
}

type AdminPlanUpdateGroupPreview struct {
	GroupID           string   `json:"groupId"`
	Name              string   `json:"name"`
	WorkspaceID       string   `json:"workspaceId"`
	WorkspaceName     string   `json:"workspaceName"`
	AddMemberNames    []string `json:"addMemberNames,omitempty"`
	RemoveMemberNames []string `json:"removeMemberNames,omitempty"`
	LeadAgentName     string   `json:"leadAgentName,omitempty"`
}

type AdminPlanExtendedPreview struct {
	protocol.AdminPlanPreview
	UpdateGroups    []AdminPlanUpdateGroupPreview    `json:"updateGroups,omitempty"`
	DeleteAgents    []AdminPlanDeleteItemPreview     `json:"deleteAgents,omitempty"`
	DeleteGroups    []AdminPlanDeleteItemPreview     `json:"deleteGroups,omitempty"`
	UpsertSchedules []AdminPlanUpsertSchedulePreview `json:"upsertSchedules,omitempty"`
	ToggleSchedules []AdminPlanToggleSchedulePreview `json:"toggleSchedules,omitempty"`
}

type preparedUpdateGroup struct {
	Preview        AdminPlanUpdateGroupPreview
	AddAgentRefs   []string
	RemoveAgentIDs []string
	LeadAgentRef   string
}

func dedupeTrimmedStrings(in []string) []string {
	if len(in) == 0 {
		return nil
	}
	seen, out := make(map[string]bool, len(in)), make([]string, 0, len(in))
	for _, raw := range in {
		if s := strings.TrimSpace(raw); s != "" && !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	return out
}

func toStringSet(in []string) map[string]bool {
	out := make(map[string]bool, len(in))
	for _, s := range in {
		if t := strings.TrimSpace(s); t != "" {
			out[t] = true
		}
	}
	return out
}

func checkAdminTurnOrigin(turn *activeTurnState, req AdminApplyPlanRequest) (int, string, string) {
	if hasAdminScheduleOps(req) && (turn.VoiceOrigin || turn.MemberOrigin) {
		return http.StatusForbidden, "forbidden_schedule_origin", "schedule changes are strictly forbidden on voice-originated or collaborator turns"
	}
	if turn.MemberOrigin {
		return http.StatusForbidden, "blocked_member_origin", "platform secretary admin plans are strictly forbidden on team collaborator turns"
	}
	return 0, "", ""
}

func checkAdminPlanBatchBounds(req AdminApplyPlanRequest, delAgentIDs, delGroupIDs []string) (int, string, string) {
	schedOps := len(req.UpsertSchedules) + len(req.ToggleSchedules)
	if len(req.CreateAgents) == 0 && len(req.UpdateAgents) == 0 && len(req.CreateGroups) == 0 &&
		len(req.UpdateGroups) == 0 && len(delAgentIDs) == 0 && len(delGroupIDs) == 0 && schedOps == 0 {
		return http.StatusBadRequest, "invalid_plan", "plan must include at least one create, update, delete, or schedule action"
	}
	if len(req.CreateAgents) > AdminMaxCreateAgents || len(req.UpdateAgents) > AdminMaxUpdateAgents || len(req.CreateGroups) > AdminMaxCreateGroups ||
		len(req.UpdateGroups) > AdminMaxUpdateGroups || len(delAgentIDs) > AdminMaxDeleteAgents || len(delGroupIDs) > AdminMaxDeleteGroups ||
		schedOps > AdminMaxSchedulesPerPlan {
		return http.StatusBadRequest, "blocked_plan_limit", fmt.Sprintf("plan exceeds batch limits (max create %d/%d, update %d/%d, delete %d/%d, schedules %d)",
			AdminMaxCreateAgents, AdminMaxCreateGroups, AdminMaxUpdateAgents, AdminMaxUpdateGroups, AdminMaxDeleteAgents, AdminMaxDeleteGroups, AdminMaxSchedulesPerPlan)
	}
	return 0, "", ""
}

func buildAdminPlanPreviewPayload(base *protocol.AdminPlanPreview, updates []preparedUpdateGroup, deletes *preparedDeletePlan, schedules *preparedSchedulePlan) any {
	hasDeletes := deletes != nil && (len(deletes.Agents) > 0 || len(deletes.Groups) > 0)
	hasSchedules := schedules.hasOps()
	if len(updates) == 0 && !hasDeletes && !hasSchedules {
		return base
	}
	ext := &AdminPlanExtendedPreview{AdminPlanPreview: *base}
	for _, u := range updates {
		ext.UpdateGroups = append(ext.UpdateGroups, u.Preview)
	}
	if deletes != nil {
		ext.DeleteAgents = buildAdminDeletePreviewItems(deletes.Agents)
		ext.DeleteGroups = buildAdminDeletePreviewItems(deletes.Groups)
	}
	if hasSchedules {
		for _, s := range schedules.Upserts {
			ext.UpsertSchedules = append(ext.UpsertSchedules, s.Preview)
		}
		for _, t := range schedules.Toggles {
			ext.ToggleSchedules = append(ext.ToggleSchedules, t.Preview)
		}
	}
	return ext
}

func mergeGroupMemberIDs(cur, addIDs []string, remSet, delSet map[string]bool) ([]string, map[string]bool) {
	finalSet := map[string]bool{}
	finalMembers := make([]string, 0, len(cur)+len(addIDs))
	for _, m := range cur {
		if !remSet[m] && !delSet[m] && !finalSet[m] {
			finalSet[m] = true
			finalMembers = append(finalMembers, m)
		}
	}
	for _, id := range addIDs {
		if !finalSet[id] {
			finalSet[id] = true
			finalMembers = append(finalMembers, id)
		}
	}
	return finalMembers, finalSet
}

func (o *Orchestrator) validateAdminUpdateGroups(
	updates []AdminUpdateGroupInput,
	callerScopeID string,
	resolveMember func(ref string) (name string, isNew bool, wsID string, wsPath string, ok bool),
	delAgentIDs, delGroupIDs []string,
	wsByID, wsByPath map[string]storage.WorkspaceRow,
) ([]preparedUpdateGroup, int, string, string) {
	if len(updates) == 0 {
		return nil, 0, "", ""
	}
	delAgentSet, delGroupSet, seenGroups := toStringSet(delAgentIDs), toStringSet(delGroupIDs), map[string]bool{}
	out := make([]preparedUpdateGroup, 0, len(updates))
	for i, raw := range updates {
		item, code, status, detail := o.validateSingleUpdateGroup(i, raw, callerScopeID, resolveMember, delAgentSet, delGroupSet, seenGroups, wsByID, wsByPath)
		if code != 0 {
			return nil, code, status, detail
		}
		out = append(out, item)
	}
	return out, 0, "", ""
}

func workflowStateGuardLocked(th *ThreadRecord) (active bool, bound map[string]bool) {
	if th == nil || th.Workflow == nil {
		return false, nil
	}
	active = th.Workflow.Status == protocol.WorkflowStatusRunning || th.Workflow.Status == protocol.WorkflowStatusWaitingApproval
	bound = make(map[string]bool, len(th.Workflow.Steps))
	for _, st := range th.Workflow.Steps {
		if sid := strings.TrimSpace(st.AgentID); sid != "" {
			bound[sid] = true
		}
	}
	return active, bound
}

func checkWorkflowMemberRemoval(idx int, remIDs []string, delAgentSet, wfBound map[string]bool) (int, string, string) {
	if len(wfBound) == 0 {
		return 0, "", ""
	}
	for _, rid := range remIDs {
		if wfBound[rid] {
			return http.StatusConflict, "blocked_workflow_member", fmt.Sprintf("updateGroups[%d] cannot remove agent %q bound to an automated workflow step", idx, rid)
		}
	}
	for delID := range delAgentSet {
		if wfBound[delID] {
			return http.StatusConflict, "blocked_workflow_member", fmt.Sprintf("updateGroups[%d] references workflow-bound agent %q also scheduled for deletion", idx, delID)
		}
	}
	return 0, "", ""
}

func (o *Orchestrator) validateSingleUpdateGroup(
	idx int,
	raw AdminUpdateGroupInput,
	callerScopeID string,
	resolveMember func(ref string) (name string, isNew bool, wsID string, wsPath string, ok bool),
	delAgentSet, delGroupSet, seenGroups map[string]bool,
	wsByID, wsByPath map[string]storage.WorkspaceRow,
) (preparedUpdateGroup, int, string, string) {
	gid := strings.TrimSpace(raw.GroupID)
	if gid == "" || seenGroups[gid] || delGroupSet[gid] {
		return preparedUpdateGroup{}, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("updateGroups[%d].groupId %q is invalid, duplicated, or scheduled for deletion", idx, gid)
	}
	seenGroups[gid] = true
	o.mu.Lock()
	th := o.threads[gid]
	var gName, gWSID, gWSPath, gLead, gType string
	var curMembers []string
	wfActive, wfBoundAgents := workflowStateGuardLocked(th)
	if th != nil {
		gName, gWSID, gWSPath, gLead, gType = th.Name, strings.TrimSpace(th.WorkspaceID), th.WorkspacePath, th.LeadAgentID, th.Type
		curMembers = append([]string(nil), th.Members...)
	}
	o.mu.Unlock()
	if th == nil || gType != "group" {
		return preparedUpdateGroup{}, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("updateGroups[%d].groupId %q not found", idx, gid)
	}
	if wfActive {
		return preparedUpdateGroup{}, http.StatusConflict, "blocked_active_turn", fmt.Sprintf("updateGroups[%d].groupId %q has an active workflow and cannot change members right now", idx, gid)
	}
	grpScopeID, grpWSName, _ := o.workspaceDisplayInfo(gWSID, gWSPath, wsByID, wsByPath)
	if grpScopeID == "" || grpScopeID != callerScopeID {
		return preparedUpdateGroup{}, http.StatusForbidden, "blocked_cross_workspace", fmt.Sprintf("updateGroups[%d].groupId %q belongs to another workspace (%s)", idx, gid, grpScopeID)
	}
	addRefs, remIDs, leadRef := dedupeTrimmedStrings(raw.AddAgentIDs), dedupeTrimmedStrings(raw.RemoveAgentIDs), strings.TrimSpace(raw.LeadAgentID)
	if len(addRefs) == 0 && len(remIDs) == 0 && leadRef == "" {
		return preparedUpdateGroup{}, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("updateGroups[%d] must specify addAgentIds, removeAgentIds, or leadAgentId", idx)
	}
	if code, status, detail := checkWorkflowMemberRemoval(idx, remIDs, delAgentSet, wfBoundAgents); code != 0 {
		return preparedUpdateGroup{}, code, status, detail
	}
	remSet := toStringSet(remIDs)
	addNames, code, status, detail := o.validateUpdateGroupAdds(idx, addRefs, callerScopeID, resolveMember, remSet, delAgentSet, wsByID, wsByPath)
	if code != 0 {
		return preparedUpdateGroup{}, code, status, detail
	}
	finalMembers, finalSet := mergeGroupMemberIDs(curMembers, addRefs, remSet, delAgentSet)
	if len(finalMembers) == 0 || len(finalMembers) > AdminMaxGroupMembers {
		return preparedUpdateGroup{}, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("updateGroups[%d] final member count %d must be between 1 and %d", idx, len(finalMembers), AdminMaxGroupMembers)
	}
	leadName, errMsg := validateUpdatedGroupLead(idx, leadRef, gLead, finalSet, resolveMember)
	if errMsg != "" {
		return preparedUpdateGroup{}, http.StatusBadRequest, "invalid_plan", errMsg
	}
	remNames := make([]string, 0, len(remIDs))
	for _, rid := range remIDs {
		if n, _, _, _, ok := resolveMember(rid); ok {
			remNames = append(remNames, n)
		} else {
			remNames = append(remNames, rid)
		}
	}
	return preparedUpdateGroup{
		Preview: AdminPlanUpdateGroupPreview{
			GroupID: gid, Name: gName, WorkspaceID: grpScopeID, WorkspaceName: grpWSName,
			AddMemberNames: addNames, RemoveMemberNames: remNames, LeadAgentName: leadName,
		},
		AddAgentRefs: addRefs, RemoveAgentIDs: remIDs, LeadAgentRef: leadRef,
	}, 0, "", ""
}

func validateUpdatedGroupLead(idx int, leadRef, curLead string, finalSet map[string]bool, resolveMember func(string) (string, bool, string, string, bool)) (string, string) {
	if leadRef != "" {
		if !finalSet[leadRef] {
			return "", fmt.Sprintf("updateGroups[%d].leadAgentId %q must be in final group members", idx, leadRef)
		}
		if n, _, _, _, ok := resolveMember(leadRef); ok {
			return n, ""
		}
		return leadRef, ""
	}
	if curLead != "" && !finalSet[curLead] {
		return "", fmt.Sprintf("updateGroups[%d] removes current lead %q without assigning a new leadAgentId", idx, curLead)
	}
	return "", ""
}

func (o *Orchestrator) validateUpdateGroupAdds(
	idx int, addRefs []string, callerScopeID string,
	resolveMember func(ref string) (name string, isNew bool, wsID string, wsPath string, ok bool),
	remSet, delAgentSet map[string]bool, wsByID, wsByPath map[string]storage.WorkspaceRow,
) ([]string, int, string, string) {
	names := make([]string, 0, len(addRefs))
	for _, ref := range addRefs {
		if remSet[ref] || delAgentSet[ref] {
			return nil, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("updateGroups[%d] cannot add agent %q that is also removed or deleted", idx, ref)
		}
		mName, isNew, mWSID, mWSPath, ok := resolveMember(ref)
		if !ok {
			return nil, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("updateGroups[%d] addAgentId %q not found", idx, ref)
		}
		if !isNew {
			if mScopeID, _, _ := o.workspaceDisplayInfo(mWSID, mWSPath, wsByID, wsByPath); mScopeID == "" || mScopeID != callerScopeID {
				return nil, http.StatusForbidden, "blocked_cross_workspace", fmt.Sprintf("updateGroups[%d] addAgentId %q belongs to another workspace (%s)", idx, ref, mScopeID)
			}
		}
		names = append(names, mName)
	}
	return names, 0, "", ""
}

func (o *Orchestrator) executeAdminUpdateGroups(updates []preparedUpdateGroup, resolveFinalAgentID func(ref string) (string, bool)) ([]AdminUpdatedGroupRef, []string) {
	var updated []AdminUpdatedGroupRef
	var errs []string
	for _, u := range updates {
		ref, errMsg := o.applySingleAdminUpdateGroup(u, resolveFinalAgentID)
		if errMsg != "" {
			errs = append(errs, errMsg)
			continue
		}
		updated = append(updated, ref)
	}
	return updated, errs
}

func validateApplyUpdateGroupLocked(th *ThreadRecord, groupName string, finalMembers []string, finalSet map[string]bool, newLeadID string) string {
	if th == nil || th.Type != "group" {
		return fmt.Sprintf("更新群聊「%s」失败：群聊不存在", groupName)
	}
	wfActive, wfBound := workflowStateGuardLocked(th)
	if wfActive {
		return fmt.Sprintf("更新群聊「%s」失败：群内自动化流水线正在运行", groupName)
	}
	if len(finalMembers) == 0 || len(finalMembers) > AdminMaxGroupMembers || (newLeadID != "" && !finalSet[newLeadID]) || (newLeadID == "" && th.LeadAgentID != "" && !finalSet[th.LeadAgentID]) {
		return fmt.Sprintf("更新群聊「%s」失败：成员或组长配置非法", groupName)
	}
	for sid := range wfBound {
		if !finalSet[sid] {
			return fmt.Sprintf("更新群聊「%s」失败：不可移除已绑定工作流步骤的成员", groupName)
		}
	}
	return ""
}

func (o *Orchestrator) applySingleAdminUpdateGroup(u preparedUpdateGroup, resolveFinalAgentID func(ref string) (string, bool)) (AdminUpdatedGroupRef, string) {
	addIDs := make([]string, 0, len(u.AddAgentRefs))
	for _, ref := range u.AddAgentRefs {
		id, ok := resolveFinalAgentID(ref)
		if !ok {
			return AdminUpdatedGroupRef{}, fmt.Sprintf("更新群聊「%s」失败：成员 %s 不可用", u.Preview.Name, ref)
		}
		addIDs = append(addIDs, id)
	}
	newLeadID := ""
	if u.LeadAgentRef != "" {
		id, ok := resolveFinalAgentID(u.LeadAgentRef)
		if !ok {
			return AdminUpdatedGroupRef{}, fmt.Sprintf("更新群聊「%s」失败：新组长不可用", u.Preview.Name)
		}
		newLeadID = id
	}
	remSet := toStringSet(u.RemoveAgentIDs)
	o.mu.Lock()
	th := o.threads[u.Preview.GroupID]
	var finalMembers []string
	var finalSet map[string]bool
	if th != nil {
		finalMembers, finalSet = mergeGroupMemberIDs(th.Members, addIDs, remSet, nil)
	}
	if errMsg := validateApplyUpdateGroupLocked(th, u.Preview.Name, finalMembers, finalSet, newLeadID); errMsg != "" {
		o.mu.Unlock()
		return AdminUpdatedGroupRef{}, errMsg
	}
	for rid := range remSet {
		delete(o.agentHealth, u.Preview.GroupID+":"+rid)
		delete(o.needsRescue, u.Preview.GroupID+":"+rid)
	}
	if newLeadID != "" {
		th.LeadAgentID = newLeadID
	}
	th.Members = finalMembers
	sysMsg := MessageRecord{From: "system", Text: "群成员与组长配置已由平台秘书更新（历史消息与自动化配置已完整保留）。", TS: o.adminNow().UnixMilli()}
	if id, err := o.store.AppendMessageWithID(storage.MessageRow{ThreadID: th.ID, From: sysMsg.From, Text: sysMsg.Text, TS: sysMsg.TS}); err == nil && id > 0 {
		sysMsg.ID = id
	}
	th.Messages = append(th.Messages, sysMsg)
	o.persistThreadLocked(th)
	out := AdminUpdatedGroupRef{ThreadID: th.ID, Name: th.Name, LeadAgentID: th.LeadAgentID, MemberCount: len(th.Members)}
	o.mu.Unlock()
	o.sendEnv("group.updated", u.Preview.GroupID, "", map[string]any{"threadId": u.Preview.GroupID})
	return out, ""
}

func (o *Orchestrator) finalizeExtendedAdminPlanAsDraft(
	aid, callerName, tid, callerScopeID, callerWSPath string,
	req AdminApplyPlanRequest, prepDeletes *preparedDeletePlan,
) (int, AdminApplyPlanResult) {
	if o.store == nil {
		return o.failAdminPlan(http.StatusInternalServerError, aid, callerName, tid, req.Summary, "invalid_plan", buildAdminDeleteAuditSummary(prepDeletes, false), "store unavailable")
	}
	wsScope := storage.NormalizeWorkspaceScope(callerScopeID)
	authRoot, _ := o.resolveAuthoritativeDraftRoots(wsScope)
	wsPath := authRoot
	if wsScope != storage.GeneralWorkspaceID && strings.TrimSpace(callerWSPath) != "" {
		wsPath = callerWSPath
	}
	payloadObj := map[string]any{"workspaceId": wsScope, "workspacePath": wsPath, "title": req.Summary, "summary": req.Summary}
	if len(req.CreateAgents) > 0 {
		payloadObj["createAgents"] = req.CreateAgents
	}
	if len(req.UpdateAgents) > 0 {
		payloadObj["updateAgents"] = req.UpdateAgents
	}
	if len(req.CreateGroups) > 0 {
		payloadObj["createGroups"] = req.CreateGroups
	}
	if len(req.UpdateGroups) > 0 {
		payloadObj["updateGroups"] = req.UpdateGroups
	}
	if ids := dedupeTrimmedStrings(req.DeleteAgentIDs); len(ids) > 0 {
		payloadObj["deleteAgentIds"] = ids
	}
	if ids := dedupeTrimmedStrings(req.DeleteGroupIDs); len(ids) > 0 {
		payloadObj["deleteGroupIds"] = ids
	}
	if len(req.UpsertSchedules) > 0 {
		payloadObj["upsertSchedules"] = req.UpsertSchedules
	}
	if len(req.ToggleSchedules) > 0 {
		payloadObj["toggleSchedules"] = req.ToggleSchedules
	}
	if prepDeletes != nil {
		if items := buildAdminDeletePreviewItems(prepDeletes.Agents); len(items) > 0 {
			payloadObj["deleteAgents"] = items
		}
		if items := buildAdminDeletePreviewItems(prepDeletes.Groups); len(items) > 0 {
			payloadObj["deleteGroups"] = items
		}
	}
	canonicalBytes, err := json.Marshal(payloadObj)
	if err != nil {
		return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, req.Summary, "invalid_plan", buildAdminDeleteAuditSummary(prepDeletes, false), err.Error())
	}
	canonicalJSON, nowMs := string(canonicalBytes), o.adminNow().UnixMilli()
	row := storage.DraftPlanRow{
		ID: fmt.Sprintf("draft_%d_%d", nowMs, o.seq.Add(1)), WorkspaceID: wsScope, SourceThreadID: tid,
		Title: req.Summary, PayloadJSON: canonicalJSON, PayloadHash: sha256HexString(canonicalJSON),
		KickoffPrompt: req.Summary, Status: storage.DraftStatusPending, CreatedAt: nowMs,
	}
	if err := o.store.CreateDraftPlanAtomic(row, EvalMaxPendingDraftsPerSpace); err != nil {
		code, status := http.StatusBadRequest, "invalid_plan"
		if errors.Is(err, storage.ErrDraftLimitReached) {
			code, status = http.StatusTooManyRequests, "blocked_plan_limit"
		}
		return o.failAdminPlan(code, aid, callerName, tid, req.Summary, status, buildAdminDeleteAuditSummary(prepDeletes, false), err.Error())
	}
	o.sendEnv("draft.created", row.SourceThreadID, "", map[string]any{"draft": row})
	auditSummary := buildAdminDeleteAuditSummary(prepDeletes, false)
	if auditSummary == nil {
		auditSummary = map[string]any{}
	}
	auditSummary["draftId"], auditSummary["payloadHash"] = row.ID, row.PayloadHash
	auditID := o.appendAdminAudit(aid, callerName, tid, "apply_plan", req.Summary, "draft_created", auditSummary, "")
	return http.StatusOK, AdminApplyPlanResult{
		OK: true, Status: "draft_created", AuditID: auditID, DraftID: row.ID, PayloadHash: row.PayloadHash,
		Message: fmt.Sprintf("Non-user turn routed to immutable draft plan %s awaiting owner approval.", row.ID),
	}
}
