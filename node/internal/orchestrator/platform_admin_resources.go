package orchestrator

import (
	"net/http"
	"path/filepath"
	"runtime"
	"sort"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

type adminResourcesSnapshot struct {
	callerWSID, callerWSPath string
	agentList                []*AgentRecord
	threadList               []*ThreadRecord
	lastEngines              []protocol.EngineStatus
	driverIDs                []protocol.EngineID
	driverNames              map[protocol.EngineID]string
	driverKinds              map[protocol.EngineID]protocol.EngineKind
	nodeVersion, defWS       string
}

// ListAdminResources executes L1 read-only sanitized inventory for authorized platform secretaries.
func (o *Orchestrator) ListAdminResources(callerAgentID string, scopes []string, query string) (int, AdminResourcesResult) {
	return o.ListAdminResourcesForThread("", callerAgentID, scopes, query)
}

// ListAdminResourcesForThread executes L1 read-only sanitized inventory scoped to the caller thread/agent workspace.
func (o *Orchestrator) ListAdminResourcesForThread(callerThreadID, callerAgentID string, scopes []string, query string) (int, AdminResourcesResult) {
	cid, ctid := strings.TrimSpace(callerAgentID), strings.TrimSpace(callerThreadID)
	o.mu.Lock()
	caller, ok := o.agents[cid]
	if !ok || caller == nil || !caller.IsPlatformAdmin {
		callerName := ""
		if caller != nil {
			callerName = caller.Name
		}
		o.mu.Unlock()
		o.appendAdminAudit(cid, callerName, ctid, "list_resources", "", "blocked_not_admin", nil, "caller does not have platform admin permission")
		return http.StatusForbidden, AdminResourcesResult{OK: false, Status: "blocked_not_admin", Message: "platform secretary privileges are not enabled for this agent"}
	}
	if o.isActiveTurnMemberOriginLocked(ctid, cid) {
		callerName := caller.Name
		o.mu.Unlock()
		o.appendAdminAudit(cid, callerName, ctid, "list_resources", "", "blocked_member_origin", nil, "platform admin tools are forbidden on collaborator turns")
		return http.StatusForbidden, AdminResourcesResult{OK: false, Status: "blocked_member_origin", Message: "platform secretary tools are forbidden on team collaborator turns"}
	}
	snap := o.snapshotAdminResourcesLocked(ctid, cid, caller)
	o.mu.Unlock()

	sort.Slice(snap.agentList, func(i, j int) bool { return snap.agentList[i].ID < snap.agentList[j].ID })
	sort.Slice(snap.threadList, func(i, j int) bool { return snap.threadList[i].ID < snap.threadList[j].ID })

	scopeSet := parseAdminResourceScopes(scopes)
	qLow := strings.ToLower(strings.TrimSpace(query))
	matchesQuery := func(fields ...string) bool { return matchesAdminResourceQuery(qLow, fields...) }

	wsRows, wsByID, wsByPath := o.loadAdminWorkspaceMaps()

	// Gate 3 (US-03L2): Resolve caller workspace scope for strict cross-workspace isolation.
	dmByAgent := buildAdminDMByAgent(snap.threadList)
	callerScopeID, callerScopeName, _ := o.workspaceDisplayInfo(snap.callerWSID, snap.callerWSPath, wsByID, wsByPath)
	isScopeAllowed := func(targetScopeID string) bool {
		tID := strings.TrimSpace(targetScopeID)
		return tID != "" && tID == callerScopeID
	}

	res := AdminResourcesResult{OK: true, Status: "ok"}
	if scopeSet["workspaces"] {
		res.Workspaces = listAdminWorkspaces(wsRows, isScopeAllowed, matchesQuery)
	}
	if scopeSet["agents"] {
		res.Agents = o.listAdminAgents(snap.agentList, dmByAgent, wsByID, wsByPath, isScopeAllowed, matchesQuery)
	}
	if scopeSet["groups"] {
		res.Groups = o.listAdminGroups(snap.threadList, snap.agentList, wsByID, wsByPath, isScopeAllowed, matchesQuery)
	}
	if scopeSet["skills"] {
		res.Skills = o.listAdminSkills(matchesQuery)
	}
	if scopeSet["engines"] {
		res.Engines = listAdminEngines(snap.lastEngines, snap.driverIDs, snap.driverNames, snap.driverKinds, matchesQuery)
	}
	if scopeSet["node"] {
		defID, defName, _ := o.workspaceDisplayInfo("", snap.defWS, wsByID, wsByPath)
		if !isScopeAllowed(defID) {
			defID, defName = callerScopeID, callerScopeName
		}
		res.Node = &AdminNodeSummary{
			NodeVersion: snap.nodeVersion, OS: runtime.GOOS, Arch: runtime.GOARCH,
			Online: true, DefaultWorkspaceID: defID, DefaultWorkspaceName: defName,
		}
	}
	if scopeSet["schedules"] {
		res.Schedules = o.listAdminSchedules(callerScopeID, wsByID, wsByPath, matchesQuery)
	}
	return http.StatusOK, res
}

func (o *Orchestrator) snapshotAdminResourcesLocked(ctid, cid string, caller *AgentRecord) adminResourcesSnapshot {
	callerWSID, callerWSPath := o.resolveAdminCallerWorkspaceLocked(ctid, cid, caller)
	agentList := make([]*AgentRecord, 0, len(o.agents))
	for _, a := range o.agents {
		if a != nil {
			cp := *a
			cp.Profile = protocol.CloneAgentProfile(a.Profile)
			agentList = append(agentList, &cp)
		}
	}
	threadList := make([]*ThreadRecord, 0, len(o.threads))
	for _, t := range o.threads {
		if t != nil {
			cp := *t
			cp.Members = append([]string(nil), t.Members...)
			cp.Workflow = protocol.CloneWorkflowState(t.Workflow)
			threadList = append(threadList, &cp)
		}
	}
	driverIDs := o.deterministicDriverOrderLocked()
	driverNames := make(map[protocol.EngineID]string, len(driverIDs))
	driverKinds := make(map[protocol.EngineID]protocol.EngineKind, len(driverIDs))
	for _, id := range driverIDs {
		driverNames[id] = o.engineDisplayNameLocked(id)
		driverKinds[id] = o.engineKindLocked(id)
	}
	return adminResourcesSnapshot{
		callerWSID: callerWSID, callerWSPath: callerWSPath,
		agentList: agentList, threadList: threadList,
		lastEngines: append([]protocol.EngineStatus(nil), o.lastEngines...),
		driverIDs:   driverIDs, driverNames: driverNames, driverKinds: driverKinds,
		nodeVersion: o.nodeVersion, defWS: o.defaultWorkspace,
	}
}

func parseAdminResourceScopes(scopes []string) map[string]bool {
	validScopes := map[string]bool{"workspaces": true, "agents": true, "groups": true, "skills": true, "engines": true, "schedules": true, "node": true}
	scopeSet := map[string]bool{}
	for _, sc := range scopes {
		if k := strings.ToLower(strings.TrimSpace(sc)); validScopes[k] {
			scopeSet[k] = true
		}
	}
	if len(scopeSet) == 0 {
		for k := range validScopes {
			scopeSet[k] = true
		}
	}
	return scopeSet
}

func matchesAdminResourceQuery(qLow string, fields ...string) bool {
	if qLow == "" {
		return true
	}
	for _, f := range fields {
		if strings.Contains(strings.ToLower(f), qLow) {
			return true
		}
	}
	return false
}

func buildAdminDMByAgent(threadList []*ThreadRecord) map[string]*ThreadRecord {
	dmByAgent := make(map[string]*ThreadRecord, len(threadList))
	for _, t := range threadList {
		if t != nil && strings.HasPrefix(t.ID, "dm-") {
			dmByAgent[strings.TrimPrefix(t.ID, "dm-")] = t
		}
	}
	return dmByAgent
}

func (o *Orchestrator) resolveAdminAgentScope(a *AgentRecord, dmByAgent map[string]*ThreadRecord, wsByID, wsByPath map[string]storage.WorkspaceRow) (string, string, bool) {
	wsID, wsPath := "", ""
	if a != nil {
		wsPath = a.WorkspacePath
		if dm := dmByAgent[a.ID]; dm != nil {
			wsID = strings.TrimSpace(dm.WorkspaceID)
			if strings.TrimSpace(wsPath) == "" && strings.TrimSpace(dm.WorkspacePath) != "" {
				wsPath = dm.WorkspacePath
			}
		}
	}
	return o.workspaceDisplayInfo(wsID, wsPath, wsByID, wsByPath)
}

func listAdminWorkspaces(wsRows []storage.WorkspaceRow, isScopeAllowed func(string) bool, matchesQuery func(...string) bool) []AdminWorkspaceItem {
	wsOut := make([]AdminWorkspaceItem, 0, len(wsRows)+1)
	if isScopeAllowed(GeneralWorkspaceKey) && matchesQuery(GeneralWorkspaceKey, "通用空间", "general") {
		wsOut = append(wsOut, AdminWorkspaceItem{WorkspaceID: GeneralWorkspaceKey, Name: "通用空间", IsGeneral: true, IsGitRepo: false})
	}
	for _, w := range wsRows {
		if len(wsOut) >= AdminMaxWorkspacesList {
			break
		}
		if storage.IsPseudoWorkspace(w.ID, w.RootPath) || !isScopeAllowed(w.ID) {
			continue
		}
		if config.IsSensitiveDir(w.RootPath) || config.IsSensitiveLocalPath(w.RootPath) {
			continue
		}
		name := strings.TrimSpace(w.Name)
		if name == "" {
			name = filepath.Base(w.RootPath)
		}
		if !matchesQuery(w.ID, name) {
			continue
		}
		wsOut = append(wsOut, AdminWorkspaceItem{WorkspaceID: w.ID, Name: name, IsGeneral: false, IsGitRepo: isGitRepoDir(w.RootPath)})
	}
	return wsOut
}

func (o *Orchestrator) listAdminAgents(agentList []*AgentRecord, dmByAgent map[string]*ThreadRecord, wsByID, wsByPath map[string]storage.WorkspaceRow, isScopeAllowed func(string) bool, matchesQuery func(...string) bool) []AdminAgentItem {
	agOut := make([]AdminAgentItem, 0, len(agentList))
	for _, a := range agentList {
		if len(agOut) >= AdminMaxAgentsList {
			break
		}
		wsID, wsName, _ := o.resolveAdminAgentScope(a, dmByAgent, wsByID, wsByPath)
		if !isScopeAllowed(wsID) {
			continue
		}
		summary := ""
		var skillRefs []protocol.SkillRef
		if a.Profile != nil {
			summary = a.Profile.Summary
			if len(a.Profile.SkillRefs) > 0 {
				skillRefs = append([]protocol.SkillRef(nil), a.Profile.SkillRefs...)
			}
		}
		if !matchesQuery(a.ID, a.Name, a.Role, summary, wsName, string(a.Engine)) {
			continue
		}
		agOut = append(agOut, AdminAgentItem{
			AgentID: a.ID, ThreadID: "dm-" + a.ID, Name: a.Name, Role: a.Role,
			Engine: a.Engine, PermissionMode: string(a.PermissionMode),
			WorkspaceID: wsID, WorkspaceName: wsName, ProfileSummary: summary,
			SkillRefs: skillRefs, IsPlatformAdmin: a.IsPlatformAdmin, Status: a.Status,
		})
	}
	return agOut
}

func (o *Orchestrator) listAdminGroups(threadList []*ThreadRecord, agentList []*AgentRecord, wsByID, wsByPath map[string]storage.WorkspaceRow, isScopeAllowed func(string) bool, matchesQuery func(...string) bool) []AdminGroupItem {
	agentByID := make(map[string]*AgentRecord, len(agentList))
	for _, a := range agentList {
		agentByID[a.ID] = a
	}
	grpOut := make([]AdminGroupItem, 0)
	for _, t := range threadList {
		if t.Type != "group" {
			continue
		}
		if len(grpOut) >= AdminMaxGroupsList {
			break
		}
		wsID, wsName, _ := o.workspaceDisplayInfo(t.WorkspaceID, t.WorkspacePath, wsByID, wsByPath)
		if !isScopeAllowed(wsID) {
			continue
		}
		members := make([]AdminGroupMemberItem, 0, len(t.Members))
		memberNames := make([]string, 0, len(t.Members))
		for _, mid := range t.Members {
			if ma := agentByID[mid]; ma != nil {
				members = append(members, AdminGroupMemberItem{AgentID: ma.ID, Name: ma.Name, Role: ma.Role})
				memberNames = append(memberNames, ma.Name)
			}
		}
		if !matchesQuery(t.ID, t.Name, wsName, strings.Join(memberNames, " ")) {
			continue
		}
		wfStatus := ""
		hasWf := t.Workflow != nil && len(t.Workflow.Steps) >= 2
		if hasWf {
			wfStatus = string(t.Workflow.Status)
		}
		grpOut = append(grpOut, AdminGroupItem{
			ThreadID: t.ID, Name: t.Name, Members: members, LeadAgentID: t.LeadAgentID,
			WorkspaceID: wsID, WorkspaceName: wsName, HasWorkflow: hasWf, WorkflowStatus: wfStatus,
		})
	}
	return grpOut
}

func (o *Orchestrator) listAdminSkills(matchesQuery func(...string) bool) []AdminSkillItem {
	skOut := make([]AdminSkillItem, 0)
	if o.skills == nil {
		return skOut
	}
	for _, sk := range o.skills.List() {
		if len(skOut) >= AdminMaxSkillsList {
			break
		}
		if !sk.Enabled || (sk.Source != skillhub.SourceOfficial && sk.Source != skillhub.SourcePrivate) {
			continue
		}
		if !matchesQuery(sk.Name, sk.DisplayName, sk.DisplayNameEn, sk.Description, sk.Source) {
			continue
		}
		skOut = append(skOut, AdminSkillItem{ID: sk.Name, Name: sk.Name, DisplayName: sk.DisplayName, Description: sk.Description, Source: sk.Source})
	}
	return skOut
}

func listAdminEngines(lastEngines []protocol.EngineStatus, driverIDs []protocol.EngineID, driverNames map[protocol.EngineID]string, driverKinds map[protocol.EngineID]protocol.EngineKind, matchesQuery func(...string) bool) []AdminEngineItem {
	engOut := make([]AdminEngineItem, 0)
	seenEng := map[protocol.EngineID]bool{}
	for _, st := range lastEngines {
		disp := strings.TrimSpace(st.DisplayName)
		if disp == "" {
			disp = driverNames[st.Engine]
		}
		if disp == "" {
			disp = string(st.Engine)
		}
		kind := st.Kind
		if kind == "" {
			kind = protocol.EngineKindBuiltinCLI
		}
		if !matchesQuery(string(st.Engine), disp, string(kind)) {
			continue
		}
		seenEng[st.Engine] = true
		engOut = append(engOut, AdminEngineItem{EngineID: st.Engine, DisplayName: disp, Kind: kind, Ready: st.Installed && st.LoggedIn})
	}
	hasProbed := len(lastEngines) > 0
	for _, id := range driverIDs {
		if seenEng[id] {
			continue
		}
		disp := driverNames[id]
		if disp == "" {
			disp = string(id)
		}
		kind := driverKinds[id]
		if kind == "" {
			kind = protocol.EngineKindAPIOpenAI
		}
		if !matchesQuery(string(id), disp, string(kind)) {
			continue
		}
		engOut = append(engOut, AdminEngineItem{EngineID: id, DisplayName: disp, Kind: kind, Ready: !hasProbed && protocol.IsBuiltinEngineID(id)})
	}
	return engOut
}
