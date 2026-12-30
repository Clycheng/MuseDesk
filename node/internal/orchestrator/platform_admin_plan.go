package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

// ExecuteAdminApplyPlan enforces all 8 fail-closed security steps, suspends for a single
// Owner approval card, sequentially applies approved creations, writes immutable audit logs,
// and broadcasts admin.receipt + permission.resolved events.
func (o *Orchestrator) ExecuteAdminApplyPlan(ctx context.Context, rawJSON []byte, callerThreadID, callerAgentID string) (int, AdminApplyPlanResult) {
	tid := strings.TrimSpace(callerThreadID)
	aid := strings.TrimSpace(callerAgentID)

	// Step 1: Authoritative isPlatformAdmin check.
	callerName, callerWS, errCode, errRes := o.checkAdminPlanCaller(aid, tid)
	if errCode != 0 {
		return errCode, errRes
	}

	// Steps 2–3: Raw JSON forbidden-key scan BEFORE struct unmarshaling, decode, and permissionMode check.
	req, errCode, errRes := o.decodeAndCheckAdminApplyPlan(rawJSON, aid, callerName, tid)
	if errCode != 0 {
		return errCode, errRes
	}

	// Step 4: Active turn existence check (non-user active turns route to immutable draft_plans after Step 5 validation).
	turnKey := sessionKey(tid, aid)
	nonUserTurn, voiceOriginTurn, errCode, errRes := o.checkAdminPlanActiveTurn(turnKey, aid, callerName, tid, req)
	if errCode != 0 {
		return errCode, errRes
	}

	// Step 5: Plan count limits, path security guard, referential integrity pre-check, and Step 5A delegations.
	v, errCode, errRes := o.validateAdminApplyPlan(aid, callerName, tid, callerWS, req)
	if errCode != 0 {
		return errCode, errRes
	}

	// Step 5B: Non-user / relayed / system turns route to immutable draft_plans (never free-delete or direct-update on relayed turns).
	if nonUserTurn {
		if v.hasExtendedOps() {
			return o.finalizeExtendedAdminPlanAsDraft(aid, callerName, tid, v.callerScopeID, v.callerWSPath, req, v.prepDeletes)
		}
		return o.finalizeAdminPlanAsDraft(aid, callerName, tid, v.callerScopeID, v.callerWSPath, req)
	}

	// Step 5C: Direct fast paths on active direct user turns (Option B free-delete / metadata-only updateAgents).
	// Voice-originated turns NEVER bypass click confirmation via silent fast paths.
	if !voiceOriginTurn {
		if isEligibleForAdminDirectUpdateAgents(req, nonUserTurn, v.prepAgentUpdates, v.delAgentIDs, v.delGroupIDs) {
			return o.executeAdminDirectUpdateAgents(ctx, aid, callerName, tid, v.callerScopeID, turnKey, req.Summary, v.prepAgentUpdates, v.wsByID, v.wsByPath)
		}
		if isEligibleForAdminFreeDelete(req, nonUserTurn, v.prepDeletes) {
			return o.executeAdminFreeDelete(ctx, aid, callerName, tid, v.callerScopeID, turnKey, req.Summary, v.prepDeletes, v.wsByID, v.wsByPath)
		}
	}

	// Step 6: Per-turn rate limit check & prompt slot reservation (not refunded on decline).
	if errCode, errRes = o.reserveAdminPlanPromptSlot(aid, callerName, tid, turnKey, req.Summary, v.prepDeletes); errCode != 0 {
		return errCode, errRes
	}

	// Step 7: Build sanitized AdminPlanPreview and suspend for single Owner approval card.
	preview, previewPayload := buildAdminApplyPlanPreview(req.Summary, v)
	riskLevel := "medium"
	if len(v.delAgentIDs) > 0 || len(v.delGroupIDs) > 0 {
		riskLevel = "high"
	}
	reqID, errCode, errRes := o.awaitAdminPlanApproval(ctx, aid, callerName, tid, req.Summary, preview, previewPayload, riskLevel, v.prepDeletes)
	if errCode != 0 {
		return errCode, errRes
	}

	// Step 8: TOCTOU guardrail re-check, secondary per-turn applied check, sequential execution, receipt & immutable audit.
	return o.applyApprovedAdminPlan(ctx, aid, callerName, tid, turnKey, reqID, req, v)
}

func (o *Orchestrator) checkAdminPlanCaller(aid, tid string) (string, string, int, AdminApplyPlanResult) {
	o.mu.Lock()
	caller, exists := o.agents[aid]
	if !exists || caller == nil || !caller.IsPlatformAdmin {
		callerName := ""
		if caller != nil {
			callerName = caller.Name
		}
		o.mu.Unlock()
		auditID := o.appendAdminAudit(aid, callerName, tid, "apply_plan", "", "blocked_not_admin", nil, "caller is not an authorized platform secretary")
		return "", "", http.StatusForbidden, AdminApplyPlanResult{OK: false, Status: "blocked_not_admin", AuditID: auditID, Message: "platform secretary privileges are not enabled for this agent"}
	}
	callerName, callerWS := caller.Name, caller.WorkspacePath
	o.mu.Unlock()
	return callerName, callerWS, 0, AdminApplyPlanResult{}
}

func (o *Orchestrator) decodeAndCheckAdminApplyPlan(rawJSON []byte, aid, callerName, tid string) (AdminApplyPlanRequest, int, AdminApplyPlanResult) {
	var rawTree any
	if err := json.Unmarshal(rawJSON, &rawTree); err != nil {
		code, res := o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, "", "invalid_plan", nil, "invalid JSON plan payload")
		return AdminApplyPlanRequest{}, code, res
	}
	rawObj, isObj := rawTree.(map[string]any)
	if !isObj || rawObj == nil {
		code, res := o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, "", "invalid_plan", nil, "plan payload must be a JSON object")
		return AdminApplyPlanRequest{}, code, res
	}
	if blockedStatus, detail := scanRawAdminPlanForbiddenKeys(rawObj); blockedStatus != "" {
		httpCode := http.StatusBadRequest
		if blockedStatus == "blocked_privilege_escalation" {
			httpCode = http.StatusForbidden
		}
		code, res := o.failAdminPlan(httpCode, aid, callerName, tid, "", blockedStatus, nil, detail)
		return AdminApplyPlanRequest{}, code, res
	}
	if blockedStatus, detail := scanRawAdminUpdateAgentsForbiddenFields(rawObj); blockedStatus != "" {
		code, res := o.failAdminPlan(http.StatusForbidden, aid, callerName, tid, "", blockedStatus, nil, detail)
		return AdminApplyPlanRequest{}, code, res
	}
	var req AdminApplyPlanRequest
	if err := json.Unmarshal(rawJSON, &req); err != nil {
		code, res := o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, "", "invalid_plan", nil, "failed to parse plan request: "+err.Error())
		return AdminApplyPlanRequest{}, code, res
	}
	req.Summary = strings.TrimSpace(req.Summary)
	for i, ag := range req.CreateAgents {
		pm := strings.ToLower(strings.TrimSpace(ag.PermissionMode))
		if pm != "" && pm != string(protocol.PermissionAuto) && pm != string(protocol.PermissionAsk) && pm != string(protocol.PermissionReadOnly) {
			code, res := o.failAdminPlan(http.StatusForbidden, aid, callerName, tid, req.Summary, "blocked_privilege_escalation", nil, fmt.Sprintf("createAgents[%d].permissionMode %q is not allowed", i, ag.PermissionMode))
			return AdminApplyPlanRequest{}, code, res
		}
	}
	return req, 0, AdminApplyPlanResult{}
}

func (o *Orchestrator) checkAdminPlanActiveTurn(turnKey, aid, callerName, tid string, req AdminApplyPlanRequest) (bool, bool, int, AdminApplyPlanResult) {
	o.mu.Lock()
	turn := o.activeTurns[turnKey]
	if turn == nil {
		o.mu.Unlock()
		code, res := o.failAdminPlan(http.StatusForbidden, aid, callerName, tid, req.Summary, "blocked_relayed_turn", nil, "L2 orchestration plans require an active turn bound to the caller")
		return false, false, code, res
	}
	if code, status, detail := checkAdminTurnOrigin(turn, req); code != 0 {
		o.mu.Unlock()
		c, res := o.failAdminPlan(code, aid, callerName, tid, req.Summary, status, nil, detail)
		return false, false, c, res
	}
	nonUserTurn := turn.HopCount > 0 || turn.GroupRelayHop > 0 || turn.TriggerMode == TriggerModeSystem || turn.TriggerMode != "user"
	voiceOriginTurn := turn.VoiceOrigin
	o.mu.Unlock()
	return nonUserTurn, voiceOriginTurn, 0, AdminApplyPlanResult{}
}

func (o *Orchestrator) reserveAdminPlanPromptSlot(aid, callerName, tid, turnKey, summary string, prepDeletes *preparedDeletePlan) (int, AdminApplyPlanResult) {
	o.mu.Lock()
	turn := o.activeTurns[turnKey]
	if turn == nil || turn.TriggerMode != "user" || turn.HopCount > 0 || turn.GroupRelayHop > 0 {
		o.mu.Unlock()
		return o.failAdminPlan(http.StatusForbidden, aid, callerName, tid, summary, "blocked_relayed_turn", buildAdminDeleteAuditSummary(prepDeletes, false), "active user turn ended before plan approval could start")
	}
	if turn.AdminPlanApplied >= AdminMaxAppliedPerTurn || turn.AdminPlanPrompts >= AdminMaxPromptsPerTurn {
		o.mu.Unlock()
		return o.failAdminPlan(http.StatusTooManyRequests, aid, callerName, tid, summary, "blocked_rate_limit", buildAdminDeleteAuditSummary(prepDeletes, false), fmt.Sprintf("per-turn orchestration limit reached (max %d applied, %d approval prompts per user turn)", AdminMaxAppliedPerTurn, AdminMaxPromptsPerTurn))
	}
	turn.AdminPlanPrompts++
	o.mu.Unlock()
	return 0, AdminApplyPlanResult{}
}

func buildAdminApplyPlanPreview(summary string, v *validatedAdminApplyPlan) (*protocol.AdminPlanPreview, any) {
	preview := &protocol.AdminPlanPreview{Summary: summary, UpdateAgents: buildAdminUpdateAgentPreviews(v.prepAgentUpdates)}
	for _, pa := range v.prepAgents {
		var gradPtr *int
		profileSummary := ""
		if pa.Profile != nil {
			profileSummary = pa.Profile.Summary
			if pa.Profile.Grad != nil {
				g := *pa.Profile.Grad
				gradPtr = &g
			}
		}
		preview.CreateAgents = append(preview.CreateAgents, protocol.AdminPlanAgentPreview{
			Name: pa.Name, Role: pa.Role, Engine: pa.Engine, EngineDisplayName: pa.EngineDis,
			PermissionMode: pa.PermMode, WorkspaceName: pa.Workspace.Name,
			IsGeneralWorkspace: pa.Workspace.IsGeneral, SkillNames: pa.SkillName, Summary: profileSummary, Grad: gradPtr,
		})
	}
	for _, pg := range v.prepGroups {
		gp := protocol.AdminPlanGroupPreview{
			Name: pg.Name, WorkspaceName: pg.Workspace.Name, IsGeneralWorkspace: pg.Workspace.IsGeneral,
			HasWorkflow: pg.HasWorkflow, GateMode: pg.GateMode, Goal: pg.Goal,
		}
		for _, mRef := range pg.MemberRefs {
			mName, isNew, _, _, _ := v.resolveMember(mRef)
			gp.Members = append(gp.Members, protocol.AdminPlanGroupMemberPreview{Name: mName, IsNew: isNew, IsLead: mRef == pg.LeadRef})
		}
		for _, st := range pg.Steps {
			aName, isNew, _, _, _ := v.resolveMember(st.AgentRef)
			gp.Steps = append(gp.Steps, protocol.AdminPlanStepPreview{Title: st.Title, AgentName: aName, IsNewAgent: isNew, IsReviewStep: st.IsReviewStep})
		}
		preview.CreateGroups = append(preview.CreateGroups, gp)
	}
	return preview, buildAdminPlanPreviewPayload(preview, v.prepUpdates, v.prepDeletes, v.prepScheds)
}

func (o *Orchestrator) awaitAdminPlanApproval(ctx context.Context, aid, callerName, tid, summary string, preview *protocol.AdminPlanPreview, previewPayload any, riskLevel string, prepDeletes *preparedDeletePlan) (string, int, AdminApplyPlanResult) {
	reqID := fmt.Sprintf("perm_admin_%d_%d", time.Now().UnixNano(), o.seq.Add(1))
	pending := &pendingAdminApproval{
		RequestID: reqID, CallerThreadID: tid, CallerAgentID: aid,
		Summary: summary, Preview: previewPayload, CreatedAt: time.Now().UnixMilli(),
		Ch: make(chan adminApprovalDecision, 1),
	}

	o.mu.Lock()
	if o.adminPendingPerms == nil {
		o.adminPendingPerms = map[string]*pendingAdminApproval{}
	}
	// Final check before suspending in case privilege was revoked concurrently.
	curCaller := o.agents[aid]
	if curCaller == nil || !curCaller.IsPlatformAdmin {
		o.mu.Unlock()
		code, res := o.failAdminPlan(http.StatusForbidden, aid, callerName, tid, summary, "blocked_not_admin", buildAdminDeleteAuditSummary(prepDeletes, false), "platform secretary privileges were revoked")
		return "", code, res
	}
	o.adminPendingPerms[reqID] = pending
	curCaller.Status = "waiting"
	o.mu.Unlock()

	o.sendEnv("agent.event", tid, aid, map[string]any{
		"kind": "permission.requested", "requestId": reqID, "action": "platform_admin_plan",
		"permissionKind": "platform_admin_plan", "command": preview.Summary,
		"riskLevel": riskLevel, "adminPlanPreview": previewPayload,
	})

	timer := time.NewTimer(AdminPlanApprovalTimeout)
	defer timer.Stop()
	var decision adminApprovalDecision
	var timedOut bool
	select {
	case decision = <-pending.Ch:
	case <-ctx.Done():
		decision = adminApprovalDecision{Allow: false, Interrupted: true, Reason: "interrupted"}
	case <-o.baseCtx.Done():
		decision = adminApprovalDecision{Allow: false, Interrupted: true, Reason: "shutdown"}
	case <-timer.C:
		timedOut = true
		decision = adminApprovalDecision{Allow: false, Interrupted: true, Reason: "timeout"}
	}

	o.mu.Lock()
	delete(o.adminPendingPerms, reqID)
	stillAdmin := false
	if a, aok := o.agents[aid]; aok && a != nil {
		stillAdmin = a.IsPlatformAdmin
	}
	o.recomputeAgentStatusLocked(aid)
	o.mu.Unlock()

	if !stillAdmin || decision.Reason == "revoked" {
		o.sendAdminPlanResolved(tid, aid, reqID, "interrupted")
		auditID := o.appendAdminAudit(aid, callerName, tid, "apply_plan", summary, "blocked_not_admin", nil, "platform admin permission revoked while awaiting approval")
		return "", http.StatusForbidden, AdminApplyPlanResult{OK: false, Status: "blocked_not_admin", AuditID: auditID, Message: "platform secretary privileges were revoked; plan canceled"}
	}
	if !decision.Allow {
		resolvedDec, auditDec, msg := resolveDeclinedAdminDecision(decision.Interrupted, timedOut)
		o.sendAdminPlanResolved(tid, aid, reqID, resolvedDec)
		auditID := o.appendAdminAudit(aid, callerName, tid, "apply_plan", summary, auditDec, buildAdminDeleteAuditSummary(prepDeletes, false), msg)
		return "", http.StatusOK, AdminApplyPlanResult{OK: false, Status: "rejected_by_user", AuditID: auditID, Message: msg}
	}
	return reqID, 0, AdminApplyPlanResult{}
}

func resolveDeclinedAdminDecision(interrupted, timedOut bool) (resolvedDec, auditDec, msg string) {
	if !interrupted && !timedOut {
		return "declined", "rejected_by_user", "Owner declined the team setup plan; no changes were made."
	}
	if timedOut {
		return "interrupted", "interrupted_or_timeout", "Approval timed out after 10 minutes; no changes were made."
	}
	return "interrupted", "interrupted_or_timeout", "Approval was interrupted; no changes were made."
}

func (o *Orchestrator) sendAdminPlanResolved(tid, aid, reqID, decision string) {
	o.sendEnv("agent.event", tid, aid, map[string]any{
		"kind": "permission.resolved", "requestId": reqID, "permissionKind": "platform_admin_plan", "decision": decision,
	})
}
