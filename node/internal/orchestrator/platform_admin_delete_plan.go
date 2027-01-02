package orchestrator

import (
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) validateAdminDeletePlan(
	callerAgentID, callerScopeID string,
	delAgentIDs, delGroupIDs []string,
	wsByID, wsByPath map[string]storage.WorkspaceRow,
) (*preparedDeletePlan, int, string, string) {
	plan := &preparedDeletePlan{}
	if len(delAgentIDs) == 0 && len(delGroupIDs) == 0 {
		return plan, 0, "", ""
	}
	now := o.adminNow()
	var runningRuns []storage.ThreadRunRow
	if o.store != nil {
		runningRuns, _ = o.store.ListRunningThreadRuns()
	}
	for _, id := range delAgentIDs {
		target, code, status, detail := o.validateSingleDeleteAgent(callerAgentID, callerScopeID, id, wsByID, wsByPath, runningRuns, now)
		if target.ID != "" {
			plan.Agents = append(plan.Agents, target)
		}
		if code != 0 {
			return plan, code, status, detail
		}
	}
	for _, gid := range delGroupIDs {
		target, code, status, detail := o.validateSingleDeleteGroup(callerScopeID, gid, wsByID, wsByPath, runningRuns, now)
		if target.ID != "" {
			plan.Groups = append(plan.Groups, target)
		}
		if code != 0 {
			return plan, code, status, detail
		}
	}
	return plan, 0, "", ""
}

func (o *Orchestrator) validateSingleDeleteAgent(
	callerAgentID, callerScopeID, targetID string,
	wsByID, wsByPath map[string]storage.WorkspaceRow,
	runningRuns []storage.ThreadRunRow,
	now time.Time,
) (preparedDeleteTarget, int, string, string) {
	o.mu.Lock()
	ag, dm := o.agents[targetID], o.threads["dm-"+targetID]
	active := o.isAgentActiveForDeleteLocked(targetID, runningRuns)
	var agName, agWSID, agWSPath string
	var isAdmin bool
	var memMsgs int
	if ag != nil {
		agName, agWSPath, isAdmin = ag.Name, ag.WorkspacePath, ag.IsPlatformAdmin
	}
	if dm != nil {
		agWSID, memMsgs = strings.TrimSpace(dm.WorkspaceID), len(dm.Messages)
		if strings.TrimSpace(agWSPath) == "" {
			agWSPath = dm.WorkspacePath
		}
	}
	o.mu.Unlock()

	if o.store != nil && !isAdmin {
		if persistedAdmin, err := o.store.IsAgentPlatformAdmin(targetID); err == nil && persistedAdmin {
			isAdmin = true
		}
	}
	scopeID, wsLabel, _ := o.workspaceDisplayInfo(agWSID, agWSPath, wsByID, wsByPath)
	target := o.buildDeleteTargetInfo(targetID, agName, scopeID, wsLabel, "dm-"+targetID, true, memMsgs, now)
	if targetID == callerAgentID || isAdmin {
		return target, http.StatusForbidden, "blocked_protected_agent", fmt.Sprintf("cannot delete protected platform admin agent %q", targetID)
	}
	if ag == nil {
		return target, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("deleteAgentIds target %q not found", targetID)
	}
	if scopeID == "" || scopeID != callerScopeID {
		return target, http.StatusForbidden, "blocked_cross_workspace", fmt.Sprintf("cannot delete cross-workspace agent %q (%s != %s)", targetID, scopeID, callerScopeID)
	}
	if active {
		return target, http.StatusConflict, "blocked_active_turn", fmt.Sprintf("cannot delete agent %q while it has an active turn, workflow, or lease", targetID)
	}
	return target, 0, "", ""
}

func (o *Orchestrator) validateSingleDeleteGroup(
	callerScopeID, groupID string,
	wsByID, wsByPath map[string]storage.WorkspaceRow,
	runningRuns []storage.ThreadRunRow,
	now time.Time,
) (preparedDeleteTarget, int, string, string) {
	o.mu.Lock()
	th := o.threads[groupID]
	active := o.isGroupActiveForDeleteLocked(groupID, runningRuns)
	var name, wsID, wsPath, thType string
	var memMsgs int
	if th != nil {
		name, wsID, wsPath, thType, memMsgs = th.Name, strings.TrimSpace(th.WorkspaceID), th.WorkspacePath, th.Type, len(th.Messages)
	}
	o.mu.Unlock()

	scopeID, wsLabel, _ := o.workspaceDisplayInfo(wsID, wsPath, wsByID, wsByPath)
	target := o.buildDeleteTargetInfo(groupID, name, scopeID, wsLabel, groupID, false, memMsgs, now)
	if th == nil || thType != "group" {
		return target, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("deleteGroupIds target %q not found", groupID)
	}
	if scopeID == "" || scopeID != callerScopeID {
		return target, http.StatusForbidden, "blocked_cross_workspace", fmt.Sprintf("cannot delete cross-workspace group %q (%s != %s)", groupID, scopeID, callerScopeID)
	}
	if active {
		return target, http.StatusConflict, "blocked_active_turn", fmt.Sprintf("cannot delete group %q while it has an active turn or running workflow", groupID)
	}
	return target, 0, "", ""
}

func (o *Orchestrator) reverifyAdminDeleteGuardrails(callerAgentID, callerScopeID string, prepDeletes *preparedDeletePlan, wsByID, wsByPath map[string]storage.WorkspaceRow) (int, string, string) {
	if prepDeletes == nil || (len(prepDeletes.Agents) == 0 && len(prepDeletes.Groups) == 0) {
		return 0, "", ""
	}
	aIDs, gIDs := make([]string, 0, len(prepDeletes.Agents)), make([]string, 0, len(prepDeletes.Groups))
	for _, a := range prepDeletes.Agents {
		aIDs = append(aIDs, a.ID)
	}
	for _, g := range prepDeletes.Groups {
		gIDs = append(gIDs, g.ID)
	}
	_, code, status, detail := o.validateAdminDeletePlan(callerAgentID, callerScopeID, aIDs, gIDs, wsByID, wsByPath)
	return code, status, detail
}

func isEligibleForAdminFreeDelete(req AdminApplyPlanRequest, nonUserTurn bool, prepDeletes *preparedDeletePlan) bool {
	if nonUserTurn || prepDeletes == nil || len(req.CreateAgents) > 0 || len(req.UpdateAgents) > 0 || len(req.CreateGroups) > 0 || len(req.UpdateGroups) > 0 || hasAdminScheduleOps(req) {
		return false
	}
	if len(prepDeletes.Agents) == 0 && len(prepDeletes.Groups) == 0 {
		return false
	}
	for _, list := range [][]preparedDeleteTarget{prepDeletes.Agents, prepDeletes.Groups} {
		for _, t := range list {
			if t.CreatedAtMs <= 0 || t.Age < 0 || t.Age > AdminFreeDeleteWindow {
				return false
			}
		}
	}
	return true
}

func buildAdminDeletePreviewItems(list []preparedDeleteTarget) []AdminPlanDeleteItemPreview {
	if len(list) == 0 {
		return nil
	}
	out := make([]AdminPlanDeleteItemPreview, 0, len(list))
	for _, item := range list {
		out = append(out, item.AdminPlanDeleteItemPreview)
	}
	return out
}

func buildAdminDeleteAuditSummary(prepDeletes *preparedDeletePlan, freeDelete bool) map[string]any {
	if prepDeletes == nil || (len(prepDeletes.Agents) == 0 && len(prepDeletes.Groups) == 0) {
		return nil
	}
	res := map[string]any{"freeDelete": freeDelete}
	if len(prepDeletes.Agents) > 0 {
		res["deleteAgents"] = buildAdminDeletePreviewItems(prepDeletes.Agents)
	}
	if len(prepDeletes.Groups) > 0 {
		res["deleteGroups"] = buildAdminDeletePreviewItems(prepDeletes.Groups)
	}
	return res
}
