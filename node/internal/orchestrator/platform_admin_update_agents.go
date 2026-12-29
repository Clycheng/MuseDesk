package orchestrator

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/genesis"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	AdminMaxUpdateAgents         = 20
	AdminMaxUpdateAgentNameRunes = 40
	AdminMaxUpdateAgentRoleRunes = 60
)

type preparedUpdateAgent struct {
	AgentID, Name, Role, OldName, OldRole string
	Grad, OldGrad                         *int
	CreatedAtMs                           int64
	Preview                               protocol.AdminPlanUpdateAgentPreview
}

func scanRawAdminUpdateAgentsForbiddenFields(rawObj map[string]any) (string, string) {
	rawList, ok := rawObj["updateAgents"].([]any)
	if !ok || len(rawList) == 0 {
		return "", ""
	}
	for i, item := range rawList {
		obj, isMap := item.(map[string]any)
		if !isMap || obj == nil {
			continue
		}
		for k, val := range obj {
			switch strings.ToLower(strings.TrimSpace(k)) {
			case "permissionmode", "permission_mode", "engine", "workspacepath", "workspace_path", "workspaceid", "workspace_id", "isplatformadmin", "is_platform_admin":
				if !isEmptyJSONValue(val) {
					return "blocked_privilege_escalation", fmt.Sprintf("updateAgents[%d].%s cannot be modified by control-plane plans", i, k)
				}
			}
		}
	}
	return "", ""
}

func sanitizeAdminAgentField(s string) string {
	return strings.TrimSpace(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, s))
}

func cloneAdminIntPtr(in *int) *int {
	if in == nil {
		return nil
	}
	v := *in
	return &v
}

func clampAdminAgentGrad(in *int) *int {
	if in == nil {
		return nil
	}
	v := max(0, min(*in, protocol.MaxProfileGrad))
	return &v
}

func collectOtherAgentNames(nameByID map[string]string, excludeID string) []string {
	out := make([]string, 0, len(nameByID))
	for id, n := range nameByID {
		if id != excludeID && strings.TrimSpace(n) != "" {
			out = append(out, n)
		}
	}
	return out
}

func (o *Orchestrator) snapshotAgentNamesLocked() map[string]string {
	nameByID := make(map[string]string, len(o.agents))
	for id, ag := range o.agents {
		if ag != nil {
			nameByID[id] = ag.Name
		}
	}
	return nameByID
}

func (o *Orchestrator) validateAdminUpdateAgents(
	callerAgentID, callerScopeID string, specs []protocol.AdminUpdateAgentSpec,
	delAgentIDs []string, wsByID, wsByPath map[string]storage.WorkspaceRow,
) ([]preparedUpdateAgent, int, string, string) {
	if len(specs) == 0 {
		return nil, 0, "", ""
	}
	if len(specs) > AdminMaxUpdateAgents {
		return nil, http.StatusBadRequest, "blocked_plan_limit", fmt.Sprintf("updateAgents exceeds max limit of %d", AdminMaxUpdateAgents)
	}
	delSet, seen := toStringSet(delAgentIDs), make(map[string]bool, len(specs))
	o.mu.Lock()
	nameByID := o.snapshotAgentNamesLocked()
	o.mu.Unlock()

	out := make([]preparedUpdateAgent, 0, len(specs))
	for i, raw := range specs {
		targetID := strings.TrimSpace(raw.AgentID)
		if targetID == "" || seen[targetID] || delSet[targetID] {
			return nil, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("updateAgents[%d].agentId %q is invalid, duplicated, or scheduled for deletion", i, targetID)
		}
		seen[targetID] = true
		newName, newRole, newGrad := sanitizeAdminAgentField(raw.Name), sanitizeAdminAgentField(raw.Role), clampAdminAgentGrad(raw.Grad)
		if newName == "" && newRole == "" && newGrad == nil {
			return nil, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("updateAgents[%d] must specify at least one mutable field (name, role, or grad)", i)
		}
		if utf8.RuneCountInString(newName) > AdminMaxUpdateAgentNameRunes {
			return nil, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("updateAgents[%d].name must be at most %d characters", i, AdminMaxUpdateAgentNameRunes)
		}
		if utf8.RuneCountInString(newRole) > AdminMaxUpdateAgentRoleRunes {
			return nil, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("updateAgents[%d].role must be at most %d characters", i, AdminMaxUpdateAgentRoleRunes)
		}
		item, code, status, detail := o.validateSingleUpdateAgent(i, callerAgentID, callerScopeID, targetID, newName, newRole, newGrad, nameByID, wsByID, wsByPath)
		if code != 0 {
			return nil, code, status, detail
		}
		out = append(out, item)
	}
	return out, 0, "", ""
}

func (o *Orchestrator) validateSingleUpdateAgent(
	idx int, callerAgentID, callerScopeID, targetID, newName, newRole string, newGrad *int,
	nameByID map[string]string, wsByID, wsByPath map[string]storage.WorkspaceRow,
) (preparedUpdateAgent, int, string, string) {
	o.mu.Lock()
	ag, dm := o.agents[targetID], o.threads["dm-"+targetID]
	var curName, curRole, agWSID, agWSPath string
	var curGrad *int
	var isAdmin bool
	if ag != nil {
		curName, curRole, agWSPath, isAdmin = ag.Name, ag.Role, ag.WorkspacePath, ag.IsPlatformAdmin
		if ag.Profile != nil {
			curGrad = cloneAdminIntPtr(ag.Profile.Grad)
		}
	}
	if dm != nil {
		agWSID = strings.TrimSpace(dm.WorkspaceID)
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
	if (callerAgentID != "" && targetID == callerAgentID) || isAdmin {
		return preparedUpdateAgent{}, http.StatusForbidden, "blocked_protected_agent", fmt.Sprintf("cannot modify protected platform admin agent %q", targetID)
	}
	if ag == nil {
		return preparedUpdateAgent{}, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("updateAgents[%d].agentId %q not found", idx, targetID)
	}
	scopeID, wsName, _ := o.workspaceDisplayInfo(agWSID, agWSPath, wsByID, wsByPath)
	if scopeID == "" || scopeID != callerScopeID {
		return preparedUpdateAgent{}, http.StatusForbidden, "blocked_cross_workspace", fmt.Sprintf("cannot modify cross-workspace agent %q (%s != %s)", targetID, scopeID, callerScopeID)
	}

	resolvedName := newName
	if resolvedName != "" {
		resolvedName = genesis.ResolveUniqueName(resolvedName, collectOtherAgentNames(nameByID, targetID))
		nameByID[targetID] = resolvedName
	}
	createdAtMs, _, _ := o.queryAdminEntityDeleteMeta(targetID, "dm-"+targetID, true, 0)
	return preparedUpdateAgent{
		AgentID: targetID, Name: resolvedName, Role: newRole, Grad: cloneAdminIntPtr(newGrad),
		OldName: curName, OldRole: curRole, OldGrad: curGrad, CreatedAtMs: createdAtMs,
		Preview: protocol.AdminPlanUpdateAgentPreview{
			AgentID: targetID, CurrentName: curName, NewName: resolvedName, CurrentRole: curRole, NewRole: newRole,
			CurrentGrad: cloneAdminIntPtr(curGrad), NewGrad: cloneAdminIntPtr(newGrad), WorkspaceID: scopeID, WorkspaceName: wsName,
		},
	}, 0, "", ""
}

func (o *Orchestrator) reverifyAdminUpdateAgentsGuardrails(callerAgentID, callerScopeID string, prep []preparedUpdateAgent, wsByID, wsByPath map[string]storage.WorkspaceRow) (int, string, string) {
	if len(prep) == 0 {
		return 0, "", ""
	}
	specs := make([]protocol.AdminUpdateAgentSpec, 0, len(prep))
	for _, u := range prep {
		specs = append(specs, protocol.AdminUpdateAgentSpec{AgentID: u.AgentID, Name: u.Name, Role: u.Role, Grad: cloneAdminIntPtr(u.Grad)})
	}
	_, code, status, detail := o.validateAdminUpdateAgents(callerAgentID, callerScopeID, specs, nil, wsByID, wsByPath)
	return code, status, detail
}

func buildAdminUpdateAgentPreviews(prep []preparedUpdateAgent) []protocol.AdminPlanUpdateAgentPreview {
	if len(prep) == 0 {
		return nil
	}
	out := make([]protocol.AdminPlanUpdateAgentPreview, 0, len(prep))
	for _, u := range prep {
		out = append(out, u.Preview)
	}
	return out
}

func isEligibleForAdminDirectUpdateAgents(req AdminApplyPlanRequest, nonUserTurn bool, prep []preparedUpdateAgent, delAgentIDs, delGroupIDs []string) bool {
	return !nonUserTurn && len(prep) > 0 && len(req.CreateAgents) == 0 && len(req.CreateGroups) == 0 &&
		len(req.UpdateGroups) == 0 && len(delAgentIDs) == 0 && len(delGroupIDs) == 0 && !hasAdminScheduleOps(req)
}

func buildAdminUpdateAgentsAuditSummary(updated []protocol.AdminUpdatedAgentRef, direct bool) map[string]any {
	if len(updated) == 0 {
		return nil
	}
	return map[string]any{"directUpdate": direct, "updatedAgentCount": len(updated), "updatedAgents": updated}
}

func (o *Orchestrator) executeAdminUpdateAgents(ctx context.Context, prep []preparedUpdateAgent) ([]protocol.AdminUpdatedAgentRef, []string) {
	if len(prep) == 0 {
		return nil, nil
	}
	updated := make([]protocol.AdminUpdatedAgentRef, 0, len(prep))
	var errs []string
	for _, u := range prep {
		if ref, errMsg := o.applySingleAdminUpdateAgent(u); errMsg != "" {
			errs = append(errs, errMsg)
		} else {
			updated = append(updated, ref)
		}
	}
	if len(updated) > 0 {
		o.handleSync(ctx)
	}
	return updated, errs
}

func (o *Orchestrator) applySingleAdminUpdateAgent(u preparedUpdateAgent) (protocol.AdminUpdatedAgentRef, string) {
	o.mu.Lock()
	ag := o.agents[u.AgentID]
	if ag == nil {
		o.mu.Unlock()
		return protocol.AdminUpdatedAgentRef{}, fmt.Sprintf("更新员工「%s」失败：员工不存在", firstNonEmpty(u.OldName, u.AgentID))
	}
	if ag.IsPlatformAdmin {
		o.mu.Unlock()
		return protocol.AdminUpdatedAgentRef{}, fmt.Sprintf("更新员工「%s」失败：不可修改平台秘书", ag.Name)
	}
	oldName, oldRole := ag.Name, ag.Role
	var oldGrad, newGrad *int
	if ag.Profile != nil {
		oldGrad = cloneAdminIntPtr(ag.Profile.Grad)
	}
	if u.Name != "" {
		ag.Name = genesis.ResolveUniqueName(u.Name, collectOtherAgentNames(o.snapshotAgentNamesLocked(), ag.ID))
	}
	if u.Role != "" {
		ag.Role = u.Role
	}
	if u.Grad != nil {
		cp := protocol.CloneAgentProfile(ag.Profile)
		if cp == nil {
			cp = &protocol.AgentProfile{}
		}
		cp.Grad = cloneAdminIntPtr(u.Grad)
		ag.Profile = protocol.NormalizeAgentProfile(cp)
	}
	o.persistAgentLocked(ag)
	dmID := "dm-" + ag.ID
	if dm := o.threads[dmID]; dm != nil && ag.Name != oldName {
		dm.Name = ag.Name
		o.persistThreadLocked(dm)
	}
	if ag.Profile != nil {
		newGrad = cloneAdminIntPtr(ag.Profile.Grad)
	}
	snap := *ag
	snap.Profile = protocol.CloneAgentProfile(ag.Profile)
	snap.TrustedRelayTargets = append([]string(nil), ag.TrustedRelayTargets...)
	ref := protocol.AdminUpdatedAgentRef{
		AgentID: ag.ID, ThreadID: dmID, OldName: oldName, Name: ag.Name,
		OldRole: oldRole, Role: ag.Role, OldGrad: oldGrad, Grad: newGrad,
	}
	o.mu.Unlock()
	o.sendEnv("agent.updated", dmID, ag.ID, map[string]any{"agent": &snap})
	return ref, ""
}

func (o *Orchestrator) executeAdminDirectUpdateAgents(
	ctx context.Context, aid, callerName, tid, callerScopeID, turnKey, summary string,
	prep []preparedUpdateAgent, wsByID, wsByPath map[string]storage.WorkspaceRow,
) (int, AdminApplyPlanResult) {
	o.mu.Lock()
	curCaller, turn := o.agents[aid], o.activeTurns[turnKey]
	if curCaller == nil || !curCaller.IsPlatformAdmin {
		o.mu.Unlock()
		return o.failAdminPlan(http.StatusForbidden, aid, callerName, tid, summary, "blocked_not_admin", nil, "platform admin revoked before direct update")
	}
	if turn == nil || turn.TriggerMode != "user" || turn.HopCount > 0 || turn.GroupRelayHop > 0 {
		o.mu.Unlock()
		return o.failAdminPlan(http.StatusForbidden, aid, callerName, tid, summary, "blocked_relayed_turn", nil, "active user turn ended before direct update")
	}
	if turn.AdminPlanApplied >= AdminMaxAppliedPerTurn {
		o.mu.Unlock()
		return o.failAdminPlan(http.StatusTooManyRequests, aid, callerName, tid, summary, "blocked_rate_limit", nil, "per-turn applied limit already reached")
	}
	o.mu.Unlock()
	if code, status, detail := o.reverifyAdminUpdateAgentsGuardrails(aid, callerScopeID, prep, wsByID, wsByPath); code != 0 {
		return o.failAdminPlan(code, aid, callerName, tid, summary, status, nil, detail)
	}
	o.mu.Lock()
	if curTurn := o.activeTurns[turnKey]; curTurn != nil {
		curTurn.AdminPlanApplied++
	}
	o.mu.Unlock()
	updated, errs := o.executeAdminUpdateAgents(ctx, prep)
	status, decision, errMsg := "applied", "direct_updated", ""
	if len(errs) > 0 {
		status, decision, errMsg = "partial_failed", "partial_failed", sanitizeWorkflowErrorMessage(strings.Join(errs, "；"))
	}
	auditID := o.appendAdminAudit(aid, callerName, tid, "apply_plan", summary, decision, buildAdminUpdateAgentsAuditSummary(updated, true), errMsg)
	now := o.adminNow()
	receipt := protocol.AdminReceipt{
		ID: fmt.Sprintf("ar_%d_%d", now.UnixNano(), o.seq.Add(1)), AuditID: auditID,
		Summary: summary, Status: status, ErrorMessage: errMsg, UpdatedAgents: updated, CreatedAt: now.UnixMilli(),
	}
	o.mu.Lock()
	if curTurn := o.activeTurns[turnKey]; curTurn != nil {
		curTurn.AdminReceipts = append(curTurn.AdminReceipts, receipt)
	}
	if snap := o.liveTurns[tid]; snap != nil && snap.AgentID == aid {
		snap.AdminReceipts = append(snap.AdminReceipts, receipt)
	}
	o.mu.Unlock()
	o.sendEnv("agent.event", tid, aid, map[string]any{"kind": "admin.receipt", "receipt": receipt})
	o.MarkSyncDirty()
	return http.StatusOK, AdminApplyPlanResult{
		OK: status == "applied", Status: status, AuditID: auditID, UpdatedAgents: updated,
		Message: fmt.Sprintf("Updated %d employee(s) directly without approval card.", len(updated)),
	}
}
