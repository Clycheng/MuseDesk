package orchestrator

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

type resolvedAdminWorkspace struct {
	Path      string
	Name      string
	IsGeneral bool
}

// scanRawAdminPlanForbiddenKeys inspects the raw JSON tree before struct unmarshaling
// to enforce cross-account tenant boundaries and block any isPlatformAdmin self-escalation.
func scanRawAdminPlanForbiddenKeys(v any) (blockedStatus string, detail string) {
	switch node := v.(type) {
	case map[string]any:
		for k, val := range node {
			switch strings.ToLower(strings.TrimSpace(k)) {
			case "userid", "user_id", "accountid", "account_id", "hostid", "host_id", "tenantid", "tenant_id":
				if !isEmptyJSONValue(val) {
					return "blocked_tenant_boundary", fmt.Sprintf("cross-account field %q is strictly forbidden", k)
				}
			case "isplatformadmin", "is_platform_admin":
				if val != nil {
					if b, ok := val.(bool); !ok || b {
						return "blocked_privilege_escalation", fmt.Sprintf("field %q cannot be set by control-plane plans", k)
					}
				}
			}
			if st, det := scanRawAdminPlanForbiddenKeys(val); st != "" {
				return st, det
			}
		}
	case []any:
		for _, item := range node {
			if st, det := scanRawAdminPlanForbiddenKeys(item); st != "" {
				return st, det
			}
		}
	}
	return "", ""
}

func isEmptyJSONValue(v any) bool {
	if v == nil {
		return true
	}
	if s, ok := v.(string); ok {
		return strings.TrimSpace(s) == ""
	}
	return false
}

// validateAdminWorkspacePath applies the strict 5-step path security guard for explicit workspacePath inputs.
func (o *Orchestrator) validateAdminWorkspacePath(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", fmt.Errorf("workspacePath is empty")
	}
	if err := config.ValidateUnsafeWindowsPath(trimmed); err != nil {
		return "", fmt.Errorf("unsafe workspace path: %w", err)
	}
	curHome, _ := os.UserHomeDir()
	expanded := trimmed
	if expanded == "~" && curHome != "" {
		expanded = curHome
	} else if (strings.HasPrefix(expanded, "~/") || strings.HasPrefix(expanded, `~\`)) && curHome != "" {
		expanded = filepath.Join(curHome, filepath.FromSlash(strings.ReplaceAll(expanded[2:], "\\", "/")))
	}
	clean := filepath.Clean(expanded)
	if !filepath.IsAbs(clean) {
		return "", fmt.Errorf("workspacePath must be an absolute directory path")
	}
	guard := o.buildAdminPathGuard(curHome)
	if err := guard.check(clean); err != nil {
		return "", err
	}
	if _, err := os.Lstat(clean); err != nil {
		return "", fmt.Errorf("workspacePath does not exist or is inaccessible")
	}
	realPath, err := filepath.EvalSymlinks(clean)
	if err != nil {
		return "", fmt.Errorf("workspacePath symlink cannot be resolved safely")
	}
	realPath = filepath.Clean(realPath)
	st, err := os.Stat(realPath)
	if err != nil || !st.IsDir() {
		return "", fmt.Errorf("workspacePath must point to an existing directory")
	}
	if err := guard.check(realPath); err != nil {
		return "", err
	}
	return validateCloudSandboxWorkspaceDir(realPath)
}

func (o *Orchestrator) generalResolvedWorkspace() resolvedAdminWorkspace {
	genPath := o.generalWorkspacePath()
	_ = os.MkdirAll(genPath, 0o755)
	return resolvedAdminWorkspace{Path: genPath, Name: "通用空间", IsGeneral: true}
}

func (o *Orchestrator) resolveAdminWorkspace(wsID, wsPath, fallbackPath string, wsByID, wsByPath map[string]storage.WorkspaceRow) (resolvedAdminWorkspace, string, error) {
	if strings.TrimSpace(wsPath) != "" {
		safePath, err := o.validateAdminWorkspacePath(wsPath)
		if err != nil {
			return resolvedAdminWorkspace{}, "blocked_unsafe_path", err
		}
		_, name, isGen := o.workspaceDisplayInfo("", safePath, wsByID, wsByPath)
		return resolvedAdminWorkspace{Path: safePath, Name: name, IsGeneral: isGen}, "", nil
	}
	if id := strings.TrimSpace(wsID); id != "" {
		if id == GeneralWorkspaceKey {
			return o.generalResolvedWorkspace(), "", nil
		}
		if w, ok := wsByID[id]; ok {
			safePath, err := o.validateAdminWorkspacePath(w.RootPath)
			if err != nil {
				return resolvedAdminWorkspace{}, "blocked_unsafe_path", err
			}
			name := strings.TrimSpace(w.Name)
			if name == "" {
				name = filepath.Base(safePath)
			}
			return resolvedAdminWorkspace{Path: safePath, Name: name, IsGeneral: false}, "", nil
		}
		return resolvedAdminWorkspace{}, "invalid_plan", fmt.Errorf("workspaceId %q not found", id)
	}
	fb := strings.TrimSpace(fallbackPath)
	if fb == "" || storage.IsPseudoWorkspace("", fb) {
		return o.generalResolvedWorkspace(), "", nil
	}
	safePath, err := o.validateAdminWorkspacePath(fb)
	if err != nil {
		return o.generalResolvedWorkspace(), "", nil
	}
	_, name, isGen := o.workspaceDisplayInfo("", safePath, wsByID, wsByPath)
	return resolvedAdminWorkspace{Path: safePath, Name: name, IsGeneral: isGen}, "", nil
}

func (o *Orchestrator) validateAdminApplyPlan(aid, callerName, tid, callerWS string, req AdminApplyPlanRequest) (*validatedAdminApplyPlan, int, AdminApplyPlanResult) {
	fail := func(code int, status string, resSummary any, detail string) (*validatedAdminApplyPlan, int, AdminApplyPlanResult) {
		c, res := o.failAdminPlan(code, aid, callerName, tid, req.Summary, status, resSummary, detail)
		return nil, c, res
	}
	delAgentIDs := dedupeTrimmedStrings(req.DeleteAgentIDs)
	delGroupIDs := dedupeTrimmedStrings(req.DeleteGroupIDs)
	if req.Summary == "" || utf8.RuneCountInString(req.Summary) > AdminMaxSummaryRunes {
		return fail(http.StatusBadRequest, "invalid_plan", nil, fmt.Sprintf("summary is required and must be at most %d characters", AdminMaxSummaryRunes))
	}
	if code, status, detail := checkAdminPlanBatchBounds(req, delAgentIDs, delGroupIDs); code != 0 {
		return fail(code, status, nil, detail)
	}
	env, callerWSPath := o.buildAdminPlanValidationEnv(tid, aid, callerWS)
	prepAgents, batchByRef, code, status, detail := o.validateAdminCreateAgents(req.CreateAgents, &env)
	if code != 0 {
		return fail(code, status, nil, detail)
	}
	resolveMember := buildAdminMemberResolver(batchByRef, env.existingAgents, env.existingAgentDM)
	prepGroups, code, status, detail := o.validateAdminCreateGroups(req.CreateGroups, &env, batchByRef, delAgentIDs, resolveMember)
	if code != 0 {
		return fail(code, status, nil, detail)
	}
	// Step 5A: Validate updateAgents, updateGroups, controlled deletions, and schedules.
	prepAgentUpdates, auCode, auStatus, auDetail := o.validateAdminUpdateAgents(aid, env.callerScopeID, req.UpdateAgents, delAgentIDs, env.wsByID, env.wsByPath)
	if auCode != 0 {
		return fail(auCode, auStatus, nil, auDetail)
	}
	prepUpdates, updCode, updStatus, updDetail := o.validateAdminUpdateGroups(req.UpdateGroups, env.callerScopeID, resolveMember, delAgentIDs, delGroupIDs, env.wsByID, env.wsByPath)
	if updCode != 0 {
		return fail(updCode, updStatus, nil, updDetail)
	}
	prepDeletes, delCode, delStatus, delDetail := o.validateAdminDeletePlan(aid, env.callerScopeID, delAgentIDs, delGroupIDs, env.wsByID, env.wsByPath)
	if delCode != 0 {
		return fail(delCode, delStatus, buildAdminDeleteAuditSummary(prepDeletes, false), delDetail)
	}
	prepScheds, scCode, scStatus, scDetail := o.validateAdminSchedulePlan(env.callerScopeID, req.UpsertSchedules, req.ToggleSchedules, delAgentIDs, delGroupIDs, env.wsByID, env.wsByPath)
	if scCode != 0 {
		return fail(scCode, scStatus, nil, scDetail)
	}
	return &validatedAdminApplyPlan{
		delAgentIDs: delAgentIDs, delGroupIDs: delGroupIDs, wsByID: env.wsByID, wsByPath: env.wsByPath,
		callerWSPath: callerWSPath, callerScopeID: env.callerScopeID, prepAgents: prepAgents, prepGroups: prepGroups,
		prepAgentUpdates: prepAgentUpdates, prepUpdates: prepUpdates, prepDeletes: prepDeletes, prepScheds: prepScheds,
		resolveMember: resolveMember,
	}, 0, AdminApplyPlanResult{}
}

func (o *Orchestrator) validateAdminCreateAgents(inputs []AdminCreateAgentInput, env *adminPlanValidationEnv) ([]preparedAgent, map[string]preparedAgent, int, string, string) {
	prepAgents := make([]preparedAgent, 0, len(inputs))
	batchByRef := map[string]preparedAgent{}
	for i, rawAg := range inputs {
		name, role := strings.TrimSpace(rawAg.Name), strings.TrimSpace(rawAg.Role)
		if name == "" || utf8.RuneCountInString(name) > AdminMaxAgentNameRunes {
			return nil, nil, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("createAgents[%d].name is required (1-%d chars)", i, AdminMaxAgentNameRunes)
		}
		if role == "" || utf8.RuneCountInString(role) > AdminMaxRoleRunes {
			return nil, nil, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("createAgents[%d].role is required (1-%d chars)", i, AdminMaxRoleRunes)
		}
		cRef := strings.TrimSpace(rawAg.ClientRef)
		if cRef != "" {
			if _, dup := batchByRef[cRef]; dup {
				return nil, nil, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("duplicate clientRef %q in createAgents", cRef)
			}
			if _, col := env.existingAgents[cRef]; col {
				return nil, nil, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("clientRef %q collides with existing agentId", cRef)
			}
		}
		ws, wsStatus, wsErr := o.resolveAdminWorkspace(rawAg.WorkspaceID, rawAg.WorkspacePath, env.callerWS, env.wsByID, env.wsByPath)
		if wsErr != nil {
			return nil, nil, http.StatusBadRequest, wsStatus, wsErr.Error()
		}
		if scopeStatus, scopeErr := o.validateAdminTargetWorkspace(ws, env.callerScopeID, env.wsByID, env.wsByPath); scopeErr != nil {
			return nil, nil, http.StatusForbidden, scopeStatus, scopeErr.Error()
		}
		engID, engDisplay, errDetail := resolveAdminCreateAgentEngine(i, rawAg.Engine, env)
		if errDetail != "" {
			return nil, nil, http.StatusBadRequest, "invalid_plan", errDetail
		}
		pm := protocol.PermissionMode(strings.ToLower(strings.TrimSpace(rawAg.PermissionMode)))
		if pm == "" {
			pm = protocol.PermissionAuto
		}
		normProfile := protocol.NormalizeAgentProfile(rawAg.Profile)
		skillNames, skErr := o.validateAdminAgentSkillRefs(i, normProfile, env.allowedSkills)
		if skErr != "" {
			return nil, nil, http.StatusBadRequest, "invalid_plan", skErr
		}
		pa := preparedAgent{
			ClientRef: cRef, Name: name, Role: role, Engine: engID, EngineDis: engDisplay,
			PermMode: pm, Workspace: ws, Profile: normProfile, SkillName: skillNames,
		}
		prepAgents = append(prepAgents, pa)
		if cRef != "" {
			batchByRef[cRef] = pa
		}
	}
	return prepAgents, batchByRef, 0, "", ""
}

func resolveAdminCreateAgentEngine(idx int, rawEngine string, env *adminPlanValidationEnv) (protocol.EngineID, string, string) {
	engID := protocol.EngineID(strings.TrimSpace(rawEngine))
	if engID != "" {
		if len(env.registeredDrivers) > 0 && !env.registeredDrivers[engID] {
			return "", "", fmt.Sprintf("createAgents[%d].engine %q is not a registered engine", idx, engID)
		}
	} else {
		engID = env.defaultEngine
	}
	engDisplay := env.driverDisplay[engID]
	if engDisplay == "" {
		engDisplay = string(engID)
	}
	return engID, engDisplay, ""
}

func (o *Orchestrator) validateAdminAgentSkillRefs(idx int, normProfile *protocol.AgentProfile, allowedSkills map[string]skillhub.Skill) ([]string, string) {
	if normProfile == nil || len(normProfile.SkillRefs) == 0 {
		return nil, ""
	}
	skillNames := make([]string, 0, len(normProfile.SkillRefs))
	for _, ref := range normProfile.SkillRefs {
		if ref.Source != skillhub.SourceOfficial && ref.Source != skillhub.SourcePrivate {
			return nil, fmt.Sprintf("createAgents[%d] skillRef %q has disallowed source %q", idx, ref.ID, ref.Source)
		}
		if o.skills == nil {
			skillNames = append(skillNames, ref.ID)
			continue
		}
		sk, found := allowedSkills[ref.Source+":"+ref.ID]
		if !found {
			return nil, fmt.Sprintf("createAgents[%d] skillRef %q (%s) not found or disabled", idx, ref.ID, ref.Source)
		}
		label := strings.TrimSpace(sk.DisplayName)
		if label == "" {
			label = sk.Name
		}
		skillNames = append(skillNames, label)
	}
	return skillNames, ""
}

func buildAdminMemberResolver(batchByRef map[string]preparedAgent, existingAgents map[string]*AgentRecord, existingAgentDM map[string]adminAgentDMScope) func(string) (string, bool, string, string, bool) {
	return func(ref string) (name string, isNew bool, wsID string, wsPath string, ok bool) {
		if pa, found := batchByRef[ref]; found {
			if pa.Workspace.IsGeneral {
				return pa.Name, true, GeneralWorkspaceKey, pa.Workspace.Path, true
			}
			return pa.Name, true, "", pa.Workspace.Path, true
		}
		if ea, found := existingAgents[ref]; found {
			sc := existingAgentDM[ref]
			p := sc.wsPath
			if strings.TrimSpace(p) == "" {
				p = ea.WorkspacePath
			}
			return ea.Name, false, sc.wsID, p, true
		}
		return "", false, "", "", false
	}
}

func (o *Orchestrator) validateAdminCreateGroups(inputs []AdminCreateGroupInput, env *adminPlanValidationEnv, batchByRef map[string]preparedAgent, delAgentIDs []string, resolveMember func(string) (string, bool, string, string, bool)) ([]preparedGroup, int, string, string) {
	delAgentSet := toStringSet(delAgentIDs)
	prepGroups := make([]preparedGroup, 0, len(inputs))
	for i, rawGrp := range inputs {
		gName := strings.TrimSpace(rawGrp.Name)
		if gName == "" || utf8.RuneCountInString(gName) > AdminMaxGroupNameRunes {
			return nil, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("createGroups[%d].name is required (1-%d chars)", i, AdminMaxGroupNameRunes)
		}
		dedupRefs, seenRefs, code, status, detail := o.validateAdminGroupMembers(i, rawGrp.MemberRefs, env, batchByRef, delAgentSet, resolveMember)
		if code != 0 {
			return nil, code, status, detail
		}
		leadRef := strings.TrimSpace(rawGrp.LeadRef)
		if leadRef == "" {
			leadRef = dedupRefs[0]
		} else if !seenRefs[leadRef] {
			return nil, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("createGroups[%d].leadRef %q must be included in memberRefs", i, leadRef)
		}
		_, _, leadWSID, leadWSPath, _ := resolveMember(leadRef)
		effGrpWSID := rawGrp.WorkspaceID
		if strings.TrimSpace(effGrpWSID) == "" && strings.TrimSpace(rawGrp.WorkspacePath) == "" && strings.TrimSpace(leadWSPath) == "" {
			effGrpWSID = leadWSID
		}
		gWS, wsStatus, wsErr := o.resolveAdminWorkspace(effGrpWSID, rawGrp.WorkspacePath, leadWSPath, env.wsByID, env.wsByPath)
		if wsErr != nil {
			return nil, http.StatusBadRequest, wsStatus, wsErr.Error()
		}
		if scopeStatus, scopeErr := o.validateAdminTargetWorkspace(gWS, env.callerScopeID, env.wsByID, env.wsByPath); scopeErr != nil {
			return nil, http.StatusForbidden, scopeStatus, scopeErr.Error()
		}
		runMode, rmErr := resolveCreateGroupRunMode(rawGrp)
		if rmErr != nil {
			return nil, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("createGroups[%d].%s", i, rmErr.Error())
		}
		pg := preparedGroup{Name: gName, Workspace: gWS, MemberRefs: dedupRefs, LeadRef: leadRef, RunMode: runMode}
		if rawGrp.Workflow != nil {
			if wfErr := validateAdminGroupWorkflow(i, rawGrp.Workflow, seenRefs, &pg); wfErr != "" {
				return nil, http.StatusBadRequest, "invalid_plan", wfErr
			}
		}
		prepGroups = append(prepGroups, pg)
	}
	return prepGroups, 0, "", ""
}

func (o *Orchestrator) validateAdminGroupMembers(idx int, rawRefs []string, env *adminPlanValidationEnv, batchByRef map[string]preparedAgent, delAgentSet map[string]bool, resolveMember func(string) (string, bool, string, string, bool)) ([]string, map[string]bool, int, string, string) {
	seenRefs := map[string]bool{}
	dedupRefs := make([]string, 0, len(rawRefs))
	for _, r := range rawRefs {
		ref := strings.TrimSpace(r)
		if ref == "" || seenRefs[ref] {
			continue
		}
		_, isNew, memberWSID, memberWSPath, ok := resolveMember(ref)
		if !ok {
			return nil, nil, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("createGroups[%d] memberRef %q not found in existing agents or batch clientRefs", idx, ref)
		}
		if isNew {
			if pa, found := batchByRef[ref]; found {
				if scopeStatus, scopeErr := o.validateAdminTargetWorkspace(pa.Workspace, env.callerScopeID, env.wsByID, env.wsByPath); scopeErr != nil {
					return nil, nil, http.StatusForbidden, scopeStatus, fmt.Sprintf("createGroups[%d] memberRef %q belongs to another workspace: %s", idx, ref, scopeErr.Error())
				}
			}
		} else {
			if delAgentSet[ref] {
				return nil, nil, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("createGroups[%d] memberRef %q is also scheduled in deleteAgentIds", idx, ref)
			}
			mScopeID, _, _ := o.workspaceDisplayInfo(memberWSID, memberWSPath, env.wsByID, env.wsByPath)
			if mScopeID != env.callerScopeID {
				return nil, nil, http.StatusForbidden, "blocked_cross_workspace", fmt.Sprintf("createGroups[%d] memberRef %q belongs to another workspace (%s)", idx, ref, mScopeID)
			}
		}
		seenRefs[ref] = true
		dedupRefs = append(dedupRefs, ref)
	}
	if len(dedupRefs) < 2 || len(dedupRefs) > AdminMaxGroupMembers {
		return nil, nil, http.StatusBadRequest, "invalid_plan", fmt.Sprintf("createGroups[%d].memberRefs must contain between 2 and %d unique valid members", idx, AdminMaxGroupMembers)
	}
	return dedupRefs, seenRefs, 0, "", ""
}

func validateAdminGroupWorkflow(idx int, wf *AdminWorkflowInput, seenRefs map[string]bool, pg *preparedGroup) string {
	if len(wf.Steps) < minWorkflowSteps || len(wf.Steps) > maxWorkflowSteps {
		return fmt.Sprintf("createGroups[%d].workflow.steps must have %d-%d steps", idx, minWorkflowSteps, maxWorkflowSteps)
	}
	gm := strings.ToLower(strings.TrimSpace(wf.GateMode))
	if gm == "" {
		gm = string(protocol.WorkflowGateCheckpoint)
	}
	if gm != string(protocol.WorkflowGateCheckpoint) && gm != string(protocol.WorkflowGateAuto) {
		return fmt.Sprintf("createGroups[%d].workflow.gateMode %q is invalid", idx, wf.GateMode)
	}
	pg.HasWorkflow = true
	pg.GateMode = protocol.WorkflowGateMode(gm)
	pg.Goal = truncateRunesAdmin(wf.Goal, AdminMaxGoalRunes)
	for si, st := range wf.Steps {
		sTitle, sAgent := strings.TrimSpace(st.Title), strings.TrimSpace(st.AgentRef)
		if sTitle == "" || utf8.RuneCountInString(sTitle) > 64 {
			return fmt.Sprintf("createGroups[%d].workflow.steps[%d].title is required (1-64 chars)", idx, si)
		}
		if !seenRefs[sAgent] {
			return fmt.Sprintf("createGroups[%d].workflow.steps[%d].agentRef %q must belong to group memberRefs", idx, si, sAgent)
		}
		if st.IsReviewStep && st.RejectTargetStepIndex != nil {
			if targetIdx := *st.RejectTargetStepIndex; targetIdx < 0 || targetIdx >= si {
				return fmt.Sprintf("createGroups[%d].workflow.steps[%d].rejectTargetStepIndex %d out of range", idx, si, targetIdx)
			}
		}
		pg.Steps = append(pg.Steps, preparedStep{
			Title: sTitle, AgentRef: sAgent, IsReviewStep: st.IsReviewStep && si > 0, RejectTargetStepIndex: st.RejectTargetStepIndex,
		})
	}
	return ""
}
