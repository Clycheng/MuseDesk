package orchestrator

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

type preparedAgent struct {
	ClientRef, Name, Role, EngineDis string
	Engine                           protocol.EngineID
	PermMode                         protocol.PermissionMode
	Workspace                        resolvedAdminWorkspace
	Profile                          *protocol.AgentProfile
	SkillName                        []string
}

type preparedStep struct {
	Title, AgentRef       string
	IsReviewStep          bool
	RejectTargetStepIndex *int
}

type preparedGroup struct {
	Name, LeadRef, RunMode, Goal string
	Workspace                    resolvedAdminWorkspace
	MemberRefs                   []string
	HasWorkflow                  bool
	GateMode                     protocol.WorkflowGateMode
	Steps                        []preparedStep
}

type validatedAdminApplyPlan struct {
	delAgentIDs, delGroupIDs []string
	wsByID, wsByPath         map[string]storage.WorkspaceRow
	callerWSPath             string
	callerScopeID            string
	prepAgents               []preparedAgent
	prepGroups               []preparedGroup
	prepAgentUpdates         []preparedUpdateAgent
	prepUpdates              []preparedUpdateGroup
	prepDeletes              *preparedDeletePlan
	prepScheds               *preparedSchedulePlan
	resolveMember            func(ref string) (name string, isNew bool, wsID string, wsPath string, ok bool)
}

func (v *validatedAdminApplyPlan) hasExtendedOps() bool {
	return len(v.prepAgentUpdates) > 0 || len(v.prepUpdates) > 0 || len(v.delAgentIDs) > 0 || len(v.delGroupIDs) > 0 || v.prepScheds.hasOps()
}

type adminPlanExecOutcome struct {
	createdAgents     []protocol.AdminCreatedAgentRef
	updatedAgents     []protocol.AdminUpdatedAgentRef
	createdGroups     []protocol.AdminCreatedGroupRef
	updatedGroups     []AdminUpdatedGroupRef
	deletedAgents     []AdminDeletedEntityRef
	deletedGroups     []AdminDeletedEntityRef
	upsertedSchedules []AdminScheduleActionRef
	toggledSchedules  []AdminScheduleActionRef
	partialErrors     []string
}

// applyApprovedAdminPlan executes Step 8: TOCTOU guardrail re-check, secondary per-turn
// applied check, sequential execution, receipt broadcast, and immutable audit logging.
func (o *Orchestrator) applyApprovedAdminPlan(ctx context.Context, aid, callerName, tid, turnKey, reqID string, req AdminApplyPlanRequest, v *validatedAdminApplyPlan) (int, AdminApplyPlanResult) {
	if code, res := o.reverifyAdminPlanBeforeExec(aid, callerName, tid, turnKey, reqID, req, v); code != 0 {
		return code, res
	}

	_, callerIsRegistered := v.wsByID[v.callerScopeID]
	createdAgents, refToAgentID, partialErrors := o.applyAdminCreateAgents(v.prepAgents, v.callerScopeID, callerIsRegistered)

	resolveFinalAgentID := func(ref string) (string, bool) {
		if id, ok := refToAgentID[ref]; ok {
			return id, true
		}
		o.mu.Lock()
		_, exists := o.agents[ref]
		o.mu.Unlock()
		return ref, exists
	}

	createdGroups, grpErrs := o.applyAdminCreateGroups(v.prepGroups, v.callerScopeID, callerIsRegistered, resolveFinalAgentID)
	partialErrors = append(partialErrors, grpErrs...)

	updatedAgents, auErrs := o.executeAdminUpdateAgents(ctx, v.prepAgentUpdates)
	partialErrors = append(partialErrors, auErrs...)
	updatedGroups, updErrs := o.executeAdminUpdateGroups(v.prepUpdates, resolveFinalAgentID)
	partialErrors = append(partialErrors, updErrs...)
	deletedAgents, deletedGroups, delErrs := o.executeAdminDeletions(ctx, v.prepDeletes)
	upsertedSchedules, toggledSchedules, schedErrs := o.executeAdminSchedules(v.prepScheds)
	partialErrors = append(partialErrors, append(delErrs, schedErrs...)...)

	return o.finalizeAdminPlanReceipt(aid, callerName, tid, turnKey, reqID, req.Summary, v.prepDeletes, adminPlanExecOutcome{
		createdAgents: createdAgents, updatedAgents: updatedAgents, createdGroups: createdGroups, updatedGroups: updatedGroups,
		deletedAgents: deletedAgents, deletedGroups: deletedGroups, upsertedSchedules: upsertedSchedules, toggledSchedules: toggledSchedules,
		partialErrors: partialErrors,
	})
}

func (o *Orchestrator) reverifyAdminPlanBeforeExec(aid, callerName, tid, turnKey, reqID string, req AdminApplyPlanRequest, v *validatedAdminApplyPlan) (int, AdminApplyPlanResult) {
	if code, status, detail := o.reverifyAdminUpdateAgentsGuardrails(aid, v.callerScopeID, v.prepAgentUpdates, v.wsByID, v.wsByPath); code != 0 {
		o.sendAdminPlanResolved(tid, aid, reqID, "declined")
		return o.failAdminPlan(code, aid, callerName, tid, req.Summary, status, nil, detail)
	}
	if code, status, detail := o.reverifyAdminDeleteGuardrails(aid, v.callerScopeID, v.prepDeletes, v.wsByID, v.wsByPath); code != 0 {
		o.sendAdminPlanResolved(tid, aid, reqID, "declined")
		return o.failAdminPlan(code, aid, callerName, tid, req.Summary, status, buildAdminDeleteAuditSummary(v.prepDeletes, false), detail)
	}
	reScheds, code, status, detail := o.validateAdminSchedulePlan(v.callerScopeID, req.UpsertSchedules, req.ToggleSchedules, v.delAgentIDs, v.delGroupIDs, v.wsByID, v.wsByPath)
	if code != 0 {
		o.sendAdminPlanResolved(tid, aid, reqID, "declined")
		return o.failAdminPlan(code, aid, callerName, tid, req.Summary, status, nil, detail)
	}
	v.prepScheds = reScheds

	o.mu.Lock()
	turn := o.activeTurns[turnKey]
	if turn != nil {
		if turn.AdminPlanApplied >= AdminMaxAppliedPerTurn {
			o.mu.Unlock()
			o.sendAdminPlanResolved(tid, aid, reqID, "declined")
			return o.failAdminPlan(http.StatusTooManyRequests, aid, callerName, tid, req.Summary, "blocked_rate_limit", buildAdminDeleteAuditSummary(v.prepDeletes, false), "only one L2 orchestration plan may be applied per user turn")
		}
		turn.AdminPlanApplied++
	}
	o.mu.Unlock()
	return 0, AdminApplyPlanResult{}
}

func (o *Orchestrator) applyAdminCreateAgents(prepAgents []preparedAgent, callerScopeID string, callerIsRegistered bool) ([]protocol.AdminCreatedAgentRef, map[string]string, []string) {
	refToAgentID := map[string]string{}
	createdAgents := make([]protocol.AdminCreatedAgentRef, 0, len(prepAgents))
	var partialErrors []string
	for _, pa := range prepAgents {
		created := o.CreateAgentWithOptions(CreateAgentOptions{
			Name: pa.Name, Role: pa.Role, Engine: pa.Engine, WorkspacePath: pa.Workspace.Path,
			PermissionMode: pa.PermMode, Profile: pa.Profile, Source: "platform_admin",
		})
		if created == nil {
			partialErrors = append(partialErrors, fmt.Sprintf("创建员工「%s」失败", pa.Name))
			continue
		}
		if callerIsRegistered {
			o.bindThreadWorkspaceID("dm-"+created.ID, callerScopeID)
		}
		if pa.ClientRef != "" {
			refToAgentID[pa.ClientRef] = created.ID
		}
		var gradPtr *int
		if created.Profile != nil && created.Profile.Grad != nil {
			g := *created.Profile.Grad
			gradPtr = &g
		}
		createdAgents = append(createdAgents, protocol.AdminCreatedAgentRef{
			ClientRef: pa.ClientRef, AgentID: created.ID, ThreadID: "dm-" + created.ID,
			Name: created.Name, Role: created.Role, Grad: gradPtr,
		})
	}
	return createdAgents, refToAgentID, partialErrors
}

func (o *Orchestrator) applyAdminCreateGroups(prepGroups []preparedGroup, callerScopeID string, callerIsRegistered bool, resolveFinalAgentID func(string) (string, bool)) ([]protocol.AdminCreatedGroupRef, []string) {
	createdGroups := make([]protocol.AdminCreatedGroupRef, 0, len(prepGroups))
	var partialErrors []string
	for _, pg := range prepGroups {
		memberIDs, ok := resolveAdminGroupMemberIDs(pg.MemberRefs, resolveFinalAgentID)
		if !ok || len(memberIDs) < 2 {
			partialErrors = append(partialErrors, fmt.Sprintf("创建群聊「%s」失败：依赖成员未创建成功", pg.Name))
			continue
		}
		leadID, ok := resolveFinalAgentID(pg.LeadRef)
		if !ok {
			leadID = memberIDs[0]
		}
		var createdThread *ThreadRecord
		if pg.HasWorkflow {
			wfSteps, stepOK := buildAdminWorkflowSteps(pg.Steps, resolveFinalAgentID)
			if !stepOK {
				partialErrors = append(partialErrors, fmt.Sprintf("创建自动化群「%s」失败：步骤负责人不可用", pg.Name))
				continue
			}
			createdThread = o.CreateGroupWithWorkflow(pg.Name, memberIDs, leadID, pg.Workspace.Path, workflowCreateInput{
				GateMode: pg.GateMode, Goal: pg.Goal, Steps: wfSteps, Source: "platform_admin",
			}, nil)
		} else {
			createdThread = o.CreateGroupWithOptions(CreateGroupOptions{
				Name: pg.Name, Members: memberIDs, LeadID: leadID, WorkspacePath: pg.Workspace.Path, Source: "platform_admin",
			})
		}
		if createdThread == nil {
			partialErrors = append(partialErrors, fmt.Sprintf("创建群聊「%s」失败", pg.Name))
			continue
		}
		if callerIsRegistered {
			o.bindThreadWorkspaceID(createdThread.ID, callerScopeID)
		}
		o.applyAdminGroupRunMode(createdThread.ID, pg.RunMode)
		createdGroups = append(createdGroups, protocol.AdminCreatedGroupRef{
			ThreadID: createdThread.ID, Name: createdThread.Name, HasWorkflow: pg.HasWorkflow, MemberCount: len(createdThread.Members),
		})
	}
	return createdGroups, partialErrors
}

func resolveAdminGroupMemberIDs(refs []string, resolveFinalAgentID func(string) (string, bool)) ([]string, bool) {
	memberIDs := make([]string, 0, len(refs))
	for _, mRef := range refs {
		realID, ok := resolveFinalAgentID(mRef)
		if !ok {
			return nil, false
		}
		memberIDs = append(memberIDs, realID)
	}
	return memberIDs, true
}

func buildAdminWorkflowSteps(steps []preparedStep, resolveFinalAgentID func(string) (string, bool)) ([]workflowStepCreateInput, bool) {
	wfSteps := make([]workflowStepCreateInput, 0, len(steps))
	for idx, st := range steps {
		sAgentID, ok := resolveFinalAgentID(st.AgentRef)
		if !ok {
			return nil, false
		}
		wfSteps = append(wfSteps, workflowStepCreateInput{
			StepID: fmt.Sprintf("step_%d", idx+1), Title: st.Title, AgentID: sAgentID,
			IsReviewStep: st.IsReviewStep, RejectTargetStepIndex: st.RejectTargetStepIndex,
		})
	}
	return wfSteps, true
}

func (o *Orchestrator) finalizeAdminPlanReceipt(aid, callerName, tid, turnKey, reqID, summary string, prepDeletes *preparedDeletePlan, out adminPlanExecOutcome) (int, AdminApplyPlanResult) {
	receiptStatus, auditDecision, errMsg := "applied", "approved_applied", ""
	if len(out.partialErrors) > 0 {
		receiptStatus, auditDecision = "partial_failed", "partial_failed"
		errMsg = sanitizeWorkflowErrorMessage(strings.Join(out.partialErrors, "；"))
	}
	agentIDs := make([]string, 0, len(out.createdAgents))
	for _, a := range out.createdAgents {
		agentIDs = append(agentIDs, a.AgentID)
	}
	groupIDs := make([]string, 0, len(out.createdGroups))
	for _, g := range out.createdGroups {
		groupIDs = append(groupIDs, g.ThreadID)
	}
	auditPayload := map[string]any{
		"createdAgentCount": len(out.createdAgents), "updatedAgentCount": len(out.updatedAgents),
		"createdGroupCount": len(out.createdGroups), "updatedGroupCount": len(out.updatedGroups),
		"agentIds": agentIDs, "groupIds": groupIDs,
	}
	for k, v := range buildAdminUpdateAgentsAuditSummary(out.updatedAgents, false) {
		auditPayload[k] = v
	}
	for k, v := range buildAdminDeleteAuditSummary(prepDeletes, false) {
		auditPayload[k] = v
	}
	mergeAdminScheduleAuditSummary(auditPayload, out.upsertedSchedules, out.toggledSchedules)
	auditID := o.appendAdminAudit(aid, callerName, tid, "apply_plan", summary, auditDecision, auditPayload, errMsg)

	receipt := protocol.AdminReceipt{
		ID: fmt.Sprintf("ar_%d_%d", time.Now().UnixNano(), o.seq.Add(1)), AuditID: auditID, RequestID: reqID,
		Summary: summary, Status: receiptStatus, ErrorMessage: errMsg,
		CreatedAgents: out.createdAgents, UpdatedAgents: out.updatedAgents, CreatedGroups: out.createdGroups,
		CreatedAt: time.Now().UnixMilli(),
	}

	o.mu.Lock()
	if curTurn := o.activeTurns[turnKey]; curTurn != nil {
		curTurn.AdminReceipts = append(curTurn.AdminReceipts, receipt)
	}
	if snap, ok := o.liveTurns[tid]; ok && snap != nil && snap.AgentID == aid {
		snap.AdminReceipts = append(snap.AdminReceipts, receipt)
	}
	o.mu.Unlock()

	o.sendEnv("agent.event", tid, aid, map[string]any{"kind": "admin.receipt", "receipt": receipt})
	o.sendAdminPlanResolved(tid, aid, reqID, "approved")
	o.MarkSyncDirty()

	resultMsg := fmt.Sprintf("Applied plan: created %d employee(s), %d group(s); updated %d employee(s), %d group(s); deleted %d employee(s), %d group(s).", len(out.createdAgents), len(out.createdGroups), len(out.updatedAgents), len(out.updatedGroups), len(out.deletedAgents), len(out.deletedGroups))
	if errMsg != "" {
		resultMsg += " Partial failure: " + errMsg
	}
	return http.StatusOK, AdminApplyPlanResult{
		OK: receiptStatus == "applied", Status: receiptStatus, AuditID: auditID,
		CreatedAgents: out.createdAgents, UpdatedAgents: out.updatedAgents, CreatedGroups: out.createdGroups, UpdatedGroups: out.updatedGroups,
		DeletedAgents: out.deletedAgents, DeletedGroups: out.deletedGroups, UpsertedSchedules: out.upsertedSchedules, ToggledSchedules: out.toggledSchedules,
		Message: resultMsg,
	}
}
