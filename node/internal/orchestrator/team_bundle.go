package orchestrator

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) resolveBundleWorkspaceTarget(rawWSID string) (string, string, *storage.WorkspaceRow, error) {
	wsID := strings.TrimSpace(rawWSID)
	if wsID == "" {
		wsID = storage.GeneralWorkspaceID
	}
	if strings.EqualFold(wsID, "all") || strings.EqualFold(wsID, storage.LegacySharedWSID) {
		return "", "", nil, fmt.Errorf("导入目标空间不能为全部分组或共享空间")
	}
	if wsID == storage.GeneralWorkspaceID {
		targetPath, _ := o.ensureValidWorkspacePath(GeneralWorkspaceKey)
		if isFilesystemRootPath(targetPath) || config.IsSensitiveDir(targetPath) || config.IsSensitiveLocalPath(targetPath) {
			return "", "", nil, fmt.Errorf("默认通用空间目录未通过路径安全校验")
		}
		return storage.GeneralWorkspaceID, targetPath, nil, nil
	}
	if o.store == nil {
		return "", "", nil, fmt.Errorf("本地存储未就绪")
	}
	wsRow, err := o.store.GetWorkspace(wsID)
	if err != nil || wsRow == nil || strings.TrimSpace(wsRow.RootPath) == "" {
		return "", "", nil, fmt.Errorf("目标空间 %q 不存在或未注册", wsID)
	}
	authPath := filepath.Clean(strings.TrimSpace(wsRow.RootPath))
	if isFilesystemRootPath(authPath) || config.IsSensitiveDir(authPath) || config.IsSensitiveLocalPath(authPath) {
		return "", "", nil, fmt.Errorf("目标空间目录未通过路径安全校验")
	}
	if !isExistingDir(authPath) {
		return "", "", nil, fmt.Errorf("目标空间目录 %q 不存在", authPath)
	}
	return wsRow.ID, authPath, wsRow, nil
}

func (o *Orchestrator) resolveBundleTargetEngine(requested string, wsRow *storage.WorkspaceRow) (protocol.EngineID, error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	checkReady := func(raw string) protocol.EngineID {
		eid := protocol.EngineID(strings.ToLower(strings.TrimSpace(raw)))
		if eid == "" {
			return ""
		}
		if _, ok := o.drivers[eid]; ok && o.isEngineReadyLocked(eid) {
			return eid
		}
		return ""
	}
	if eid := checkReady(requested); eid != "" {
		return eid, nil
	}
	if wsRow != nil {
		if eid := checkReady(wsRow.DefaultEngine); eid != "" {
			return eid, nil
		}
	}
	if best := o.pickBestReadyEngineLocked(); best != "" {
		return best, nil
	}
	return "", fmt.Errorf("当前电脑没有就绪的 AI 引擎，请先登录终端或配置国产 Key / API 引擎后再导入")
}

func (o *Orchestrator) allocateUniqueAgentName(baseName, wsID string, used map[string]bool) string {
	o.mu.Lock()
	for _, a := range o.agents {
		if a == nil {
			continue
		}
		if o.resolveWorkspacePathScope(a.WorkspacePath) == wsID {
			used[strings.ToLower(strings.TrimSpace(a.Name))] = true
		}
	}
	o.mu.Unlock()
	if !used[strings.ToLower(baseName)] {
		used[strings.ToLower(baseName)] = true
		return baseName
	}
	for n := 2; n < 1000; n++ {
		candidate := fmt.Sprintf("%s (%d)", baseName, n)
		key := strings.ToLower(candidate)
		if !used[key] {
			used[key] = true
			return candidate
		}
	}
	return baseName
}

func (o *Orchestrator) importBundleRules(wsID string, rules []sanitizedBundleRule, warnings *[]string) int {
	if len(rules) == 0 || o.store == nil {
		return 0
	}
	styleTID := storage.WorkspaceStyleThreadID(wsID)
	if styleTID == "" {
		return 0
	}
	existing := o.listWorkspaceRulesLockedFree(wsID, styleTID)
	seenActive := map[string]bool{}
	activeCount := 0
	for _, it := range existing {
		if storage.NormalizeMemoryStatus(it.Status) == storage.MemoryStatusActive {
			activeCount++
			seenActive[strings.ToLower(strings.TrimSpace(it.Content))] = true
		}
	}
	imported := 0
	for _, r := range rules {
		key := strings.ToLower(strings.TrimSpace(r.content))
		if seenActive[key] {
			*warnings = append(*warnings, fmt.Sprintf("跳过重复规矩「%s」", truncateRunes(r.content, 24)))
			continue
		}
		if activeCount >= maxWorkspaceActiveRules {
			*warnings = append(*warnings, fmt.Sprintf("当前空间活跃规矩已达 %d 条上限，剩余附带规矩已跳过", maxWorkspaceActiveRules))
			break
		}
		if _, err := o.store.UpsertMemoryItem(storage.MemoryItem{
			ThreadID:    styleTID,
			WorkspaceID: wsID,
			Slot:        "constraint",
			Content:     r.content,
			Source:      workspaceRuleSource,
			Locked:      r.locked,
			Status:      storage.MemoryStatusActive,
		}); err == nil {
			seenActive[key] = true
			activeCount++
			imported++
		}
	}
	return imported
}

func (o *Orchestrator) createImportedGroup(grp sanitizedBundleGroup, refToAgentID map[string]string, targetPath string) *ThreadRecord {
	memberIDs := make([]string, 0, len(grp.memberRefs))
	for _, r := range grp.memberRefs {
		if aid := refToAgentID[r]; aid != "" {
			memberIDs = append(memberIDs, aid)
		}
	}
	leadID := refToAgentID[grp.leadRef]
	var th *ThreadRecord
	if grp.workflow == nil {
		th = o.CreateGroupWithOptions(CreateGroupOptions{
			Name: grp.name, Members: memberIDs, LeadID: leadID, WorkspacePath: targetPath, Source: "team_bundle",
		})
	} else {
		gateMode := protocol.WorkflowGateCheckpoint
		if strings.EqualFold(strings.TrimSpace(grp.workflow.GateMode), string(protocol.WorkflowGateAuto)) {
			gateMode = protocol.WorkflowGateAuto
		}
		steps := make([]workflowStepCreateInput, 0, len(grp.workflow.Steps))
		for idx, st := range grp.workflow.Steps {
			steps = append(steps, workflowStepCreateInput{
				StepID:                fmt.Sprintf("step_%d", idx+1),
				Title:                 strings.TrimSpace(st.Title),
				AgentID:               refToAgentID[strings.TrimSpace(st.MemberRef)],
				IsReviewStep:          st.IsReviewStep,
				RejectTargetStepIndex: st.RejectTargetStepIndex,
			})
		}
		th = o.CreateGroupWithWorkflow(grp.name, memberIDs, leadID, targetPath, workflowCreateInput{
			GateMode: gateMode, MaxBounces: grp.workflow.MaxBounces, Source: "team_bundle", Steps: steps,
		}, nil)
	}
	if th != nil && grp.relayMaxTurns > 0 {
		_ = o.SetGroupRelayLimit(th.ID, grp.relayMaxTurns)
	}
	return th
}

func (o *Orchestrator) sendTeamBundleImportFail(msg string) {
	o.sendEnv("team.bundle.import.result", "", "", map[string]any{"ok": false, "createdAgentIds": []string{}, "createdGroupIds": []string{}, "importedRuleCount": 0, "warnings": []string{}, "error": msg})
}

func (o *Orchestrator) checkMissingOfficialSkills(agents []sanitizedBundleAgent, warnings *[]string) {
	if o.skills == nil {
		return
	}
	installed, seen := map[string]bool{}, map[string]bool{}
	for _, sk := range o.skills.List() {
		if strings.EqualFold(sk.Source, "official") {
			installed[strings.ToLower(strings.TrimSpace(sk.Name))] = true
		}
	}
	for _, ag := range agents {
		for _, slug := range ag.profile.BoundSkills {
			if !installed[slug] && !seen[slug] {
				seen[slug] = true
				*warnings = append(*warnings, fmt.Sprintf("未检测到官方 Skill「%s」，可在技能中心同步", slug))
			}
		}
	}
}

func (o *Orchestrator) handleTeamBundleImport(ctx context.Context, body map[string]any) {
	fail := o.sendTeamBundleImportFail
	if mOrigin, _ := body["memberOrigin"].(bool); mOrigin || protocol.ParseTeamActor(body).IsMember() {
		fail("受邀协作成员无权导入团队或雇佣员工")
		return
	}
	payload, err := decodeTeamBundle(body["bundle"])
	if err != nil {
		fail(err.Error())
		return
	}
	agents, refSet, warnings, err := sanitizeBundleAgents(payload.Agents)
	if err != nil {
		fail(err.Error())
		return
	}
	groups, err := sanitizeBundleGroups(payload.Groups, refSet)
	if err != nil {
		fail(err.Error())
		return
	}
	rules, err := sanitizeBundleRules(payload.WorkspaceRules)
	if err != nil {
		fail(err.Error())
		return
	}
	wsID, targetPath, wsRow, err := o.resolveBundleWorkspaceTarget(stringField(body, "workspaceId"))
	if err != nil {
		fail(err.Error())
		return
	}
	engineID, err := o.resolveBundleTargetEngine(stringField(body, "targetEngine"), wsRow)
	if err != nil {
		fail(err.Error())
		return
	}
	o.checkMissingOfficialSkills(agents, &warnings)

	usedNames := map[string]bool{}
	refToAgentID := make(map[string]string, len(agents))
	createdAgentIDs := make([]string, 0, len(agents))
	for _, ag := range agents {
		uniqueName := o.allocateUniqueAgentName(ag.name, wsID, usedNames)
		created := o.CreateAgentWithOptions(CreateAgentOptions{
			Name:           uniqueName,
			Role:           ag.role,
			Engine:         engineID,
			WorkspacePath:  targetPath,
			PermissionMode: ag.perm,
			Profile:        ag.profile,
			SilentAutoHire: true,
			Source:         "team_bundle",
		})
		if created != nil {
			refToAgentID[ag.localRef] = created.ID
			createdAgentIDs = append(createdAgentIDs, created.ID)
		}
	}
	createdGroupIDs := make([]string, 0, len(groups))
	for _, grp := range groups {
		if th := o.createImportedGroup(grp, refToAgentID, targetPath); th != nil {
			createdGroupIDs = append(createdGroupIDs, th.ID)
		}
	}
	importedRules := o.importBundleRules(wsID, rules, &warnings)
	if warnings == nil {
		warnings = []string{}
	}
	o.handleSync(ctx)
	o.sendEnv("team.bundle.import.result", "", "", map[string]any{
		"ok":                true,
		"createdAgentIds":   createdAgentIDs,
		"createdGroupIds":   createdGroupIDs,
		"importedRuleCount": importedRules,
		"warnings":          warnings,
	})
}
