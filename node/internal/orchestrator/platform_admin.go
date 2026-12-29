package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	AdminMaxCreateAgents     = 20
	AdminMaxCreateGroups     = 5
	AdminMaxGroupMembers     = 20
	AdminMaxPromptsPerTurn   = 2
	AdminMaxAppliedPerTurn   = 1
	AdminPlanApprovalTimeout = 10 * time.Minute
	AdminMaxSummaryRunes     = 200
	AdminMaxAgentNameRunes   = 40
	AdminMaxRoleRunes        = 40
	AdminMaxGroupNameRunes   = 60
	AdminMaxGoalRunes        = 300
	AdminMaxWorkspacesList   = 50
	AdminMaxAgentsList       = 100
	AdminMaxGroupsList       = 100
	AdminMaxSkillsList       = 200
)

type adminApprovalDecision struct {
	Allow       bool
	Interrupted bool
	Reason      string
}

type pendingAdminApproval struct {
	RequestID      string
	CallerThreadID string
	CallerAgentID  string
	Summary        string
	Preview        any
	CreatedAt      int64
	Answered       bool
	Ch             chan adminApprovalDecision
}

// ActiveAdminPermissionSnapshot is emitted in host.state so page reloads restore
// only genuinely pending platform_admin_plan approval cards.
type ActiveAdminPermissionSnapshot struct {
	RequestID        string `json:"requestId"`
	ThreadID         string `json:"threadId"`
	AgentID          string `json:"agentId"`
	Summary          string `json:"summary"`
	AdminPlanPreview any    `json:"adminPlanPreview"`
	CreatedAt        int64  `json:"createdAt"`
}

// --- L1 Read-Only Inventory Types ---

type AdminWorkspaceItem struct {
	WorkspaceID string `json:"workspaceId"`
	Name        string `json:"name"`
	IsGeneral   bool   `json:"isGeneral"`
	IsGitRepo   bool   `json:"isGitRepo"`
}

type AdminAgentItem struct {
	AgentID         string              `json:"agentId"`
	ThreadID        string              `json:"threadId"`
	Name            string              `json:"name"`
	Role            string              `json:"role"`
	Engine          protocol.EngineID   `json:"engine"`
	PermissionMode  string              `json:"permissionMode"`
	WorkspaceID     string              `json:"workspaceId"`
	WorkspaceName   string              `json:"workspaceName"`
	ProfileSummary  string              `json:"profileSummary,omitempty"`
	SkillRefs       []protocol.SkillRef `json:"skillRefs,omitempty"`
	IsPlatformAdmin bool                `json:"isPlatformAdmin"`
	Status          string              `json:"status"`
}

type AdminGroupMemberItem struct {
	AgentID string `json:"agentId"`
	Name    string `json:"name"`
	Role    string `json:"role,omitempty"`
}

type AdminGroupItem struct {
	ThreadID       string                 `json:"threadId"`
	Name           string                 `json:"name"`
	Members        []AdminGroupMemberItem `json:"members"`
	LeadAgentID    string                 `json:"leadAgentId,omitempty"`
	WorkspaceID    string                 `json:"workspaceId"`
	WorkspaceName  string                 `json:"workspaceName"`
	HasWorkflow    bool                   `json:"hasWorkflow"`
	WorkflowStatus string                 `json:"workflowStatus,omitempty"`
}

type AdminSkillItem struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	DisplayName string `json:"displayName,omitempty"`
	Description string `json:"description,omitempty"`
	Source      string `json:"source"`
}

type AdminEngineItem struct {
	EngineID    protocol.EngineID   `json:"engineId"`
	DisplayName string              `json:"displayName"`
	Kind        protocol.EngineKind `json:"kind"`
	Ready       bool                `json:"ready"`
}

type AdminNodeSummary struct {
	NodeVersion          string `json:"nodeVersion"`
	OS                   string `json:"os"`
	Arch                 string `json:"arch"`
	Online               bool   `json:"online"`
	DefaultWorkspaceID   string `json:"defaultWorkspaceId"`
	DefaultWorkspaceName string `json:"defaultWorkspaceName"`
}

type AdminResourcesResult struct {
	OK         bool                 `json:"ok"`
	Status     string               `json:"status"`
	Message    string               `json:"message,omitempty"`
	Workspaces []AdminWorkspaceItem `json:"workspaces,omitempty"`
	Agents     []AdminAgentItem     `json:"agents,omitempty"`
	Groups     []AdminGroupItem     `json:"groups,omitempty"`
	Skills     []AdminSkillItem     `json:"skills,omitempty"`
	Engines    []AdminEngineItem    `json:"engines,omitempty"`
	Schedules  []AdminScheduleItem  `json:"schedules,omitempty"`
	Node       *AdminNodeSummary    `json:"node,omitempty"`
}

// --- L2 Batch Orchestration Plan Types ---

type AdminCreateAgentInput struct {
	ClientRef      string                 `json:"clientRef,omitempty"`
	Name           string                 `json:"name"`
	Role           string                 `json:"role"`
	Engine         string                 `json:"engine,omitempty"`
	WorkspaceID    string                 `json:"workspaceId,omitempty"`
	WorkspacePath  string                 `json:"workspacePath,omitempty"`
	PermissionMode string                 `json:"permissionMode,omitempty"`
	Profile        *protocol.AgentProfile `json:"profile,omitempty"`
}

type AdminWorkflowStepInput struct {
	Title                 string `json:"title"`
	AgentRef              string `json:"agentRef"`
	IsReviewStep          bool   `json:"isReviewStep,omitempty"`
	RejectTargetStepIndex *int   `json:"rejectTargetStepIndex,omitempty"`
}

type AdminWorkflowInput struct {
	GateMode string                   `json:"gateMode,omitempty"`
	Goal     string                   `json:"goal,omitempty"`
	Steps    []AdminWorkflowStepInput `json:"steps"`
}

type AdminCreateGroupInput struct {
	Name          string              `json:"name"`
	WorkspaceID   string              `json:"workspaceId,omitempty"`
	WorkspacePath string              `json:"workspacePath,omitempty"`
	MemberRefs    []string            `json:"memberRefs"`
	LeadRef       string              `json:"leadRef,omitempty"`
	RunMode       string              `json:"runMode,omitempty"`
	Workflow      *AdminWorkflowInput `json:"workflow,omitempty"`
}

type AdminApplyPlanRequest struct {
	Summary         string                          `json:"summary"`
	CreateAgents    []AdminCreateAgentInput         `json:"createAgents,omitempty"`
	UpdateAgents    []protocol.AdminUpdateAgentSpec `json:"updateAgents,omitempty"`
	CreateGroups    []AdminCreateGroupInput         `json:"createGroups,omitempty"`
	UpdateGroups    []AdminUpdateGroupInput         `json:"updateGroups,omitempty"`
	DeleteAgentIDs  []string                        `json:"deleteAgentIds,omitempty"`
	DeleteGroupIDs  []string                        `json:"deleteGroupIds,omitempty"`
	UpsertSchedules []AdminUpsertScheduleInput      `json:"upsertSchedules,omitempty"`
	ToggleSchedules []AdminToggleScheduleInput      `json:"toggleSchedules,omitempty"`
}

type AdminApplyPlanResult struct {
	OK                bool                            `json:"ok"`
	Status            string                          `json:"status"`
	AuditID           string                          `json:"auditId,omitempty"`
	DraftID           string                          `json:"draftId,omitempty"`
	PayloadHash       string                          `json:"payloadHash,omitempty"`
	CreatedAgents     []protocol.AdminCreatedAgentRef `json:"createdAgents,omitempty"`
	UpdatedAgents     []protocol.AdminUpdatedAgentRef `json:"updatedAgents,omitempty"`
	CreatedGroups     []protocol.AdminCreatedGroupRef `json:"createdGroups,omitempty"`
	UpdatedGroups     []AdminUpdatedGroupRef          `json:"updatedGroups,omitempty"`
	DeletedAgents     []AdminDeletedEntityRef         `json:"deletedAgents,omitempty"`
	DeletedGroups     []AdminDeletedEntityRef         `json:"deletedGroups,omitempty"`
	UpsertedSchedules []AdminScheduleActionRef        `json:"upsertedSchedules,omitempty"`
	ToggledSchedules  []AdminScheduleActionRef        `json:"toggledSchedules,omitempty"`
	FreeDelete        bool                            `json:"freeDelete,omitempty"`
	Message           string                          `json:"message"`
}

// IsAgentPlatformAdmin reports whether agentID currently holds authoritative platform admin permission.
func (o *Orchestrator) IsAgentPlatformAdmin(agentID string) bool {
	if strings.TrimSpace(agentID) == "" {
		return false
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	a, ok := o.agents[agentID]
	return ok && a != nil && a.IsPlatformAdmin
}

// SetAgentPlatformAdmin explicitly grants, atomically transfers (when another secretary exists),
// or revokes platform secretary privileges for agentID. Only reachable from authenticated Web UI.
func (o *Orchestrator) SetAgentPlatformAdmin(ctx context.Context, agentID string, enabled bool) error {
	aid := strings.TrimSpace(agentID)
	if aid == "" {
		return fmt.Errorf("agentId is required")
	}

	o.mu.Lock()
	target, ok := o.agents[aid]
	if !ok || target == nil {
		o.mu.Unlock()
		return fmt.Errorf("agent %s not found", aid)
	}

	var changed []*AgentRecord
	var revokedIDs []string

	if enabled {
		for _, other := range o.agents {
			if other == nil || other.ID == aid || !other.IsPlatformAdmin {
				continue
			}
			other.IsPlatformAdmin = false
			o.persistAgentLocked(other)
			snap := *other
			snap.Profile = protocol.CloneAgentProfile(other.Profile)
			changed = append(changed, &snap)
			revokedIDs = append(revokedIDs, other.ID)
		}
	}

	if target.IsPlatformAdmin != enabled {
		target.IsPlatformAdmin = enabled
		o.persistAgentLocked(target)
		if !enabled {
			revokedIDs = append(revokedIDs, aid)
		}
	}
	targetSnap := *target
	targetSnap.Profile = protocol.CloneAgentProfile(target.Profile)
	changed = append(changed, &targetSnap)

	var canceledPerms []*pendingAdminApproval
	for _, rid := range revokedIDs {
		canceledPerms = append(canceledPerms, o.cancelAdminPendingPermsForAgentLocked(rid)...)
	}

	changedSet := map[string]bool{}
	for _, ca := range changed {
		changedSet[ca.ID] = true
	}
	var evictedSessions []driver.EngineSession
	for k, as := range o.sessions {
		idx := strings.LastIndexByte(k, ':')
		if idx >= 0 && changedSet[k[idx+1:]] {
			if as != nil && as.sess != nil {
				evictedSessions = append(evictedSessions, as.sess)
			}
			delete(o.sessions, k)
		}
	}
	o.mu.Unlock()

	for _, p := range canceledPerms {
		select {
		case p.Ch <- adminApprovalDecision{Allow: false, Interrupted: true, Reason: "revoked"}:
		default:
		}
	}
	for _, sess := range evictedSessions {
		_ = sess.Close()
	}
	for _, snap := range changed {
		o.sendEnv("agent.updated", "dm-"+snap.ID, snap.ID, map[string]any{"agent": snap})
	}
	o.MarkSyncDirty()
	return nil
}

func (o *Orchestrator) cancelAdminPendingPermsForAgentLocked(agentID string) []*pendingAdminApproval {
	var canceled []*pendingAdminApproval
	for reqID, p := range o.adminPendingPerms {
		if p != nil && p.CallerAgentID == agentID {
			canceled = append(canceled, p)
			delete(o.adminPendingPerms, reqID)
			o.recomputeAgentStatusLocked(p.CallerAgentID)
		}
	}
	return canceled
}

func (o *Orchestrator) cancelAdminPendingPermsForThreadLocked(threadID string) []*pendingAdminApproval {
	var canceled []*pendingAdminApproval
	for reqID, p := range o.adminPendingPerms {
		if p != nil && p.CallerThreadID == threadID {
			canceled = append(canceled, p)
			delete(o.adminPendingPerms, reqID)
			o.recomputeAgentStatusLocked(p.CallerAgentID)
		}
	}
	return canceled
}

func (o *Orchestrator) cancelAllAdminPendingPermsLocked() []*pendingAdminApproval {
	canceled := make([]*pendingAdminApproval, 0, len(o.adminPendingPerms))
	for reqID, p := range o.adminPendingPerms {
		if p != nil {
			canceled = append(canceled, p)
		}
		delete(o.adminPendingPerms, reqID)
	}
	return canceled
}

func (o *Orchestrator) snapshotActiveAdminPermissionsLocked() []ActiveAdminPermissionSnapshot {
	if len(o.adminPendingPerms) == 0 {
		return nil
	}
	out := make([]ActiveAdminPermissionSnapshot, 0, len(o.adminPendingPerms))
	for _, p := range o.adminPendingPerms {
		if p == nil || p.Answered {
			continue
		}
		out = append(out, ActiveAdminPermissionSnapshot{
			RequestID:        p.RequestID,
			ThreadID:         p.CallerThreadID,
			AgentID:          p.CallerAgentID,
			Summary:          p.Summary,
			AdminPlanPreview: p.Preview,
			CreatedAt:        p.CreatedAt,
		})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].CreatedAt != out[j].CreatedAt {
			return out[i].CreatedAt < out[j].CreatedAt
		}
		return out[i].RequestID < out[j].RequestID
	})
	return out
}

func (o *Orchestrator) generalWorkspacePath() string {
	return cloudSandboxGeneralWorkspacePath(o.dataDir)
}

func (o *Orchestrator) workspaceDisplayInfo(wsID, wsPath string, wsByID map[string]storage.WorkspaceRow, wsByPath map[string]storage.WorkspaceRow) (resolvedID, name string, isGeneral bool) {
	trimmedID := strings.TrimSpace(wsID)
	trimmedPath := strings.TrimSpace(wsPath)
	if storage.IsGeneralWorkspaceID(trimmedID) {
		return GeneralWorkspaceKey, "通用空间", true
	}
	if trimmedID != "" {
		if w, ok := wsByID[trimmedID]; ok {
			n := strings.TrimSpace(w.Name)
			if n == "" {
				n = filepath.Base(w.RootPath)
			}
			return w.ID, n, false
		}
	}
	if trimmedID == "" && (trimmedPath == "" || storage.IsPseudoWorkspace("", trimmedPath)) {
		return GeneralWorkspaceKey, "通用空间", true
	}
	if trimmedPath != "" {
		clean := filepath.Clean(trimmedPath)
		norm := normalizeWorkspaceCompare(clean)
		if trimmedID == "" && (norm == "" || storage.IsPseudoWorkspace("", norm)) {
			return GeneralWorkspaceKey, "通用空间", true
		}
		if w, ok := wsByPath[clean]; ok {
			n := strings.TrimSpace(w.Name)
			if n == "" {
				n = filepath.Base(w.RootPath)
			}
			return w.ID, n, false
		}
		if norm != "" {
			if w, ok := wsByPath[norm]; ok {
				n := strings.TrimSpace(w.Name)
				if n == "" {
					n = filepath.Base(w.RootPath)
				}
				return w.ID, n, false
			}
			if o.store != nil {
				scope := o.store.ResolveWorkspaceScopeByPath(norm)
				if w, ok := wsByID[scope]; ok {
					n := strings.TrimSpace(w.Name)
					if n == "" {
						n = filepath.Base(w.RootPath)
					}
					return w.ID, n, false
				}
			}
		}
		resolved := trimmedID
		if resolved == "" {
			if norm != "" {
				resolved = "path:" + norm
			} else {
				resolved = "path:" + clean
			}
		}
		if base := filepath.Base(clean); base != "" && base != "." && base != "/" {
			return resolved, base, false
		}
		return resolved, clean, false
	}
	if trimmedID != "" {
		return trimmedID, trimmedID, false
	}
	return GeneralWorkspaceKey, "通用空间", true
}

func (o *Orchestrator) appendAdminAudit(callerAgentID, callerAgentName, callerThreadID, actionType, planSummary, decision string, resultSummary any, errorDetail string) string {
	auditID := fmt.Sprintf("audit_admin_%d_%d", time.Now().UnixNano(), o.seq.Add(1))
	resJSON := "{}"
	if resultSummary != nil {
		if b, err := json.Marshal(resultSummary); err == nil {
			resJSON = string(b)
		}
	}
	if o.store != nil {
		_ = o.store.AppendPlatformAdminAuditLog(storage.PlatformAdminAuditRow{
			ID:                auditID,
			TS:                time.Now().UnixMilli(),
			CallerAgentID:     callerAgentID,
			CallerAgentName:   callerAgentName,
			CallerThreadID:    callerThreadID,
			ActionType:        actionType,
			PlanSummary:       truncateRunesAdmin(planSummary, AdminMaxSummaryRunes),
			Decision:          decision,
			ResultSummaryJSON: resJSON,
			ErrorDetail:       truncateRunesAdmin(sanitizeWorkflowErrorMessage(errorDetail), 320),
		})
	}
	return auditID
}

func (o *Orchestrator) failAdminPlan(httpCode int, aid, callerName, tid, summary, status string, resultSummary any, detail string) (int, AdminApplyPlanResult) {
	auditID := o.appendAdminAudit(aid, callerName, tid, "apply_plan", summary, status, resultSummary, detail)
	return httpCode, AdminApplyPlanResult{OK: false, Status: status, AuditID: auditID, Message: detail}
}

func (o *Orchestrator) loadAdminWorkspaceMaps() ([]storage.WorkspaceRow, map[string]storage.WorkspaceRow, map[string]storage.WorkspaceRow) {
	wsRows, _ := o.store.ListWorkspaces()
	wsByID := map[string]storage.WorkspaceRow{}
	wsByPath := map[string]storage.WorkspaceRow{}
	for _, w := range wsRows {
		if storage.IsPseudoWorkspace(w.ID, w.RootPath) {
			continue
		}
		wsByID[w.ID] = w
		if clean := filepath.Clean(strings.TrimSpace(w.RootPath)); clean != "" {
			wsByPath[clean] = w
		}
		if norm := normalizeWorkspaceCompare(w.RootPath); norm != "" {
			wsByPath[norm] = w
		}
	}
	return wsRows, wsByID, wsByPath
}

func truncateRunesAdmin(s string, max int) string {
	trimmed := strings.TrimSpace(s)
	runes := []rune(trimmed)
	if len(runes) <= max {
		return trimmed
	}
	return string(runes[:max])
}

func (o *Orchestrator) engineKindLocked(id protocol.EngineID) protocol.EngineKind {
	if protocol.IsBuiltinEngineID(id) {
		return protocol.EngineKindBuiltinCLI
	}
	if drv, ok := o.drivers[id]; ok && drv != nil {
		switch d := drv.(type) {
		case *driver.PluginCLIDriver:
			return protocol.EngineKindPluginCLI
		case *driver.APIEngineDriver:
			if st, err := d.Detect(context.Background()); err == nil && st.Kind != "" {
				return st.Kind
			}
			return protocol.EngineKindAPIOpenAI
		}
	}
	return protocol.EngineKindAPIOpenAI
}

func (o *Orchestrator) deterministicDriverOrderLocked() []protocol.EngineID {
	seen := make(map[protocol.EngineID]bool, len(o.drivers))
	out := make([]protocol.EngineID, 0, len(o.drivers))
	for _, id := range protocol.BuiltinEngineOrder {
		if _, ok := o.drivers[id]; ok {
			out = append(out, id)
			seen[id] = true
		}
	}
	for _, id := range o.customOrder {
		if _, ok := o.drivers[id]; ok && !seen[id] {
			out = append(out, id)
			seen[id] = true
		}
	}
	var extra []protocol.EngineID
	for id := range o.drivers {
		if !seen[id] {
			extra = append(extra, id)
			seen[id] = true
		}
	}
	sort.Slice(extra, func(i, j int) bool { return extra[i] < extra[j] })
	out = append(out, extra...)
	return out
}

func (o *Orchestrator) resolveAdminCallerWorkspaceLocked(callerThreadID, callerAgentID string, caller *AgentRecord) (wsID, wsPath string) {
	if caller != nil {
		wsPath = caller.WorkspacePath
	}
	tid := strings.TrimSpace(callerThreadID)
	if tid != "" {
		if cth := o.threads[tid]; cth != nil {
			wsID = strings.TrimSpace(cth.WorkspaceID)
			if strings.TrimSpace(cth.WorkspacePath) != "" {
				wsPath = cth.WorkspacePath
			}
		}
	}
	if wsID == "" {
		aid := strings.TrimSpace(callerAgentID)
		if aid != "" && (tid == "" || tid == "dm-"+aid || strings.TrimSpace(wsPath) == "") {
			if cdm := o.threads["dm-"+aid]; cdm != nil {
				wsID = strings.TrimSpace(cdm.WorkspaceID)
				if strings.TrimSpace(wsPath) == "" && strings.TrimSpace(cdm.WorkspacePath) != "" {
					wsPath = cdm.WorkspacePath
				}
			}
		}
	}
	return wsID, wsPath
}

// ListAdminResources executes L1 read-only sanitized inventory for authorized platform secretaries.
func (o *Orchestrator) ListAdminResources(callerAgentID string, scopes []string, query string) (int, AdminResourcesResult) {
	return o.ListAdminResourcesForThread("", callerAgentID, scopes, query)
}

// ListAdminResourcesForThread executes L1 read-only sanitized inventory scoped to the caller thread/agent workspace.
func (o *Orchestrator) ListAdminResourcesForThread(callerThreadID, callerAgentID string, scopes []string, query string) (int, AdminResourcesResult) {
	cid := strings.TrimSpace(callerAgentID)
	ctid := strings.TrimSpace(callerThreadID)
	o.mu.Lock()
	caller, ok := o.agents[cid]
	if !ok || caller == nil || !caller.IsPlatformAdmin {
		callerName := ""
		if caller != nil {
			callerName = caller.Name
		}
		o.mu.Unlock()
		o.appendAdminAudit(cid, callerName, ctid, "list_resources", "", "blocked_not_admin", nil, "caller does not have platform admin permission")
		return http.StatusForbidden, AdminResourcesResult{
			OK:      false,
			Status:  "blocked_not_admin",
			Message: "platform secretary privileges are not enabled for this agent",
		}
	}
	if o.isActiveTurnMemberOriginLocked(ctid, cid) {
		callerName := caller.Name
		o.mu.Unlock()
		o.appendAdminAudit(cid, callerName, ctid, "list_resources", "", "blocked_member_origin", nil, "platform admin tools are forbidden on collaborator turns")
		return http.StatusForbidden, AdminResourcesResult{OK: false, Status: "blocked_member_origin", Message: "platform secretary tools are forbidden on team collaborator turns"}
	}
	callerWSID, callerWSPath := o.resolveAdminCallerWorkspaceLocked(ctid, cid, caller)

	// Snapshot agents, threads, engines, and node metadata under lock.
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
	lastEngines := append([]protocol.EngineStatus(nil), o.lastEngines...)
	driverIDs := o.deterministicDriverOrderLocked()
	driverNames := map[protocol.EngineID]string{}
	driverKinds := map[protocol.EngineID]protocol.EngineKind{}
	for _, id := range driverIDs {
		driverNames[id] = o.engineDisplayNameLocked(id)
		driverKinds[id] = o.engineKindLocked(id)
	}
	nodeVersion := o.nodeVersion
	defWS := o.defaultWorkspace
	o.mu.Unlock()

	sort.Slice(agentList, func(i, j int) bool { return agentList[i].ID < agentList[j].ID })
	sort.Slice(threadList, func(i, j int) bool { return threadList[i].ID < threadList[j].ID })

	scopeSet := map[string]bool{}
	validScopes := map[string]bool{"workspaces": true, "agents": true, "groups": true, "skills": true, "engines": true, "schedules": true, "node": true}
	for _, sc := range scopes {
		k := strings.ToLower(strings.TrimSpace(sc))
		if validScopes[k] {
			scopeSet[k] = true
		}
	}
	if len(scopeSet) == 0 {
		for k := range validScopes {
			scopeSet[k] = true
		}
	}
	qLow := strings.ToLower(strings.TrimSpace(query))
	matchesQuery := func(fields ...string) bool {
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

	wsRows, wsByID, wsByPath := o.loadAdminWorkspaceMaps()

	// Gate 3 (US-03L2): Resolve caller workspace scope for strict cross-workspace isolation.
	// Index DM threads by agent ID so both caller and listed agents honor explicit thread WorkspaceID.
	dmByAgent := make(map[string]*ThreadRecord, len(threadList))
	for _, t := range threadList {
		if t != nil && strings.HasPrefix(t.ID, "dm-") {
			dmByAgent[strings.TrimPrefix(t.ID, "dm-")] = t
		}
	}
	resolveAgentScope := func(a *AgentRecord) (scopeID, wsName string, isGen bool) {
		wsID := ""
		wsPath := ""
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
	callerScopeID, callerScopeName, _ := o.workspaceDisplayInfo(callerWSID, callerWSPath, wsByID, wsByPath)
	isScopeAllowed := func(targetScopeID string) bool {
		tID := strings.TrimSpace(targetScopeID)
		if tID == "" {
			return false
		}
		return tID == callerScopeID
	}

	res := AdminResourcesResult{
		OK:     true,
		Status: "ok",
	}

	if scopeSet["workspaces"] {
		wsOut := make([]AdminWorkspaceItem, 0, len(wsRows)+1)
		if isScopeAllowed(GeneralWorkspaceKey) && matchesQuery(GeneralWorkspaceKey, "通用空间", "general") {
			wsOut = append(wsOut, AdminWorkspaceItem{
				WorkspaceID: GeneralWorkspaceKey,
				Name:        "通用空间",
				IsGeneral:   true,
				IsGitRepo:   false,
			})
		}
		for _, w := range wsRows {
			if len(wsOut) >= AdminMaxWorkspacesList {
				break
			}
			if storage.IsPseudoWorkspace(w.ID, w.RootPath) {
				continue
			}
			if !isScopeAllowed(w.ID) {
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
			wsOut = append(wsOut, AdminWorkspaceItem{
				WorkspaceID: w.ID,
				Name:        name,
				IsGeneral:   false,
				IsGitRepo:   isGitRepoDir(w.RootPath),
			})
		}
		res.Workspaces = wsOut
	}

	agentByID := map[string]*AgentRecord{}
	for _, a := range agentList {
		agentByID[a.ID] = a
	}

	if scopeSet["agents"] {
		agOut := make([]AdminAgentItem, 0, len(agentList))
		for _, a := range agentList {
			if len(agOut) >= AdminMaxAgentsList {
				break
			}
			wsID, wsName, _ := resolveAgentScope(a)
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
				AgentID:         a.ID,
				ThreadID:        "dm-" + a.ID,
				Name:            a.Name,
				Role:            a.Role,
				Engine:          a.Engine,
				PermissionMode:  string(a.PermissionMode),
				WorkspaceID:     wsID,
				WorkspaceName:   wsName,
				ProfileSummary:  summary,
				SkillRefs:       skillRefs,
				IsPlatformAdmin: a.IsPlatformAdmin,
				Status:          a.Status,
			})
		}
		res.Agents = agOut
	}

	if scopeSet["groups"] {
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
				ThreadID:       t.ID,
				Name:           t.Name,
				Members:        members,
				LeadAgentID:    t.LeadAgentID,
				WorkspaceID:    wsID,
				WorkspaceName:  wsName,
				HasWorkflow:    hasWf,
				WorkflowStatus: wfStatus,
			})
		}
		res.Groups = grpOut
	}

	if scopeSet["skills"] {
		skOut := make([]AdminSkillItem, 0)
		if o.skills != nil {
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
				skOut = append(skOut, AdminSkillItem{
					ID:          sk.Name,
					Name:        sk.Name,
					DisplayName: sk.DisplayName,
					Description: sk.Description,
					Source:      sk.Source,
				})
			}
		}
		res.Skills = skOut
	}

	if scopeSet["engines"] {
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
			engOut = append(engOut, AdminEngineItem{
				EngineID:    st.Engine,
				DisplayName: disp,
				Kind:        kind,
				Ready:       st.Installed && st.LoggedIn,
			})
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
			ready := !hasProbed && protocol.IsBuiltinEngineID(id)
			engOut = append(engOut, AdminEngineItem{
				EngineID:    id,
				DisplayName: disp,
				Kind:        kind,
				Ready:       ready,
			})
		}
		res.Engines = engOut
	}

	if scopeSet["node"] {
		defID, defName, _ := o.workspaceDisplayInfo("", defWS, wsByID, wsByPath)
		if !isScopeAllowed(defID) {
			defID = callerScopeID
			defName = callerScopeName
		}
		res.Node = &AdminNodeSummary{
			NodeVersion:          nodeVersion,
			OS:                   runtime.GOOS,
			Arch:                 runtime.GOARCH,
			Online:               true,
			DefaultWorkspaceID:   defID,
			DefaultWorkspaceName: defName,
		}
	}
	if scopeSet["schedules"] {
		res.Schedules = o.listAdminSchedules(callerScopeID, wsByID, wsByPath, matchesQuery)
	}

	return http.StatusOK, res
}

// scanRawAdminPlanForbiddenKeys inspects the raw JSON tree before struct unmarshaling
// to enforce cross-account tenant boundaries and block any isPlatformAdmin self-escalation.
func scanRawAdminPlanForbiddenKeys(v any) (blockedStatus string, detail string) {
	switch node := v.(type) {
	case map[string]any:
		for k, val := range node {
			low := strings.ToLower(strings.TrimSpace(k))
			switch low {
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
	dataDirClean := filepath.Clean(o.dataDir)
	realDataDir := dataDirClean
	if r, err := filepath.EvalSymlinks(dataDirClean); err == nil {
		realDataDir = filepath.Clean(r)
	}
	musedeskHome := ""
	realMusedeskHome := ""
	if dataDirClean != "" {
		if parent := filepath.Dir(dataDirClean); parent != dataDirClean && !config.IsFilesystemRoot(parent) {
			musedeskHome = filepath.Clean(parent)
			realMusedeskHome = musedeskHome
			if r, err := filepath.EvalSymlinks(musedeskHome); err == nil {
				realMusedeskHome = filepath.Clean(r)
			}
		}
	}
	defaultMusedeskHome := ""
	realDefaultMusedeskHome := ""
	if curHome != "" {
		defaultMusedeskHome = filepath.Clean(filepath.Join(curHome, ".musedesk"))
		realDefaultMusedeskHome = defaultMusedeskHome
		if r, err := filepath.EvalSymlinks(defaultMusedeskHome); err == nil {
			realDefaultMusedeskHome = filepath.Clean(r)
		}
	}
	generalClean := filepath.Clean(o.generalWorkspacePath())
	realGeneral := generalClean
	if r, err := filepath.EvalSymlinks(generalClean); err == nil {
		realGeneral = filepath.Clean(r)
	}
	samePath := func(a, b string) bool {
		if a == "" || b == "" {
			return false
		}
		if runtime.GOOS == "windows" {
			return strings.EqualFold(filepath.Clean(a), filepath.Clean(b))
		}
		return filepath.Clean(a) == filepath.Clean(b)
	}
	checkPathSafety := func(p string) error {
		if config.IsFilesystemRoot(p) {
			return fmt.Errorf("filesystem root is blocked by security policy")
		}
		if config.IsSensitiveDir(p) || config.IsSensitiveLocalPath(p) {
			return fmt.Errorf("sensitive path is blocked by security policy")
		}
		if config.IsOtherOSUserHome(p, curHome) {
			return fmt.Errorf("access to another OS user's home directory is blocked")
		}
		if dataDirClean != "" && config.IsWithinRootCrossPlatform(p, dataDirClean) {
			return fmt.Errorf("MuseDesk internal data directory is blocked")
		}
		if realDataDir != "" && config.IsWithinRootCrossPlatform(p, realDataDir) {
			return fmt.Errorf("MuseDesk internal data directory is blocked")
		}
		isStrictlyGeneral := samePath(p, generalClean) || samePath(p, realGeneral)
		if musedeskHome != "" && config.IsWithinRootCrossPlatform(p, musedeskHome) && !isStrictlyGeneral {
			return fmt.Errorf("MuseDesk home directory and internal files are blocked")
		}
		if realMusedeskHome != "" && config.IsWithinRootCrossPlatform(p, realMusedeskHome) && !isStrictlyGeneral {
			return fmt.Errorf("MuseDesk home directory and internal files are blocked")
		}
		if defaultMusedeskHome != "" && config.IsWithinRootCrossPlatform(p, defaultMusedeskHome) && !isStrictlyGeneral {
			return fmt.Errorf("MuseDesk home directory and internal files are blocked")
		}
		if realDefaultMusedeskHome != "" && config.IsWithinRootCrossPlatform(p, realDefaultMusedeskHome) && !isStrictlyGeneral {
			return fmt.Errorf("MuseDesk home directory and internal files are blocked")
		}
		return nil
	}
	if err := checkPathSafety(clean); err != nil {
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
	if err := checkPathSafety(realPath); err != nil {
		return "", err
	}
	return validateCloudSandboxWorkspaceDir(realPath)
}

type resolvedAdminWorkspace struct {
	Path      string
	Name      string
	IsGeneral bool
}

func (o *Orchestrator) resolveAdminWorkspace(wsID, wsPath, fallbackPath string, wsByID map[string]storage.WorkspaceRow, wsByPath map[string]storage.WorkspaceRow) (resolvedAdminWorkspace, string, error) {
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
			genPath := o.generalWorkspacePath()
			_ = os.MkdirAll(genPath, 0o755)
			return resolvedAdminWorkspace{Path: genPath, Name: "通用空间", IsGeneral: true}, "", nil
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
		genPath := o.generalWorkspacePath()
		_ = os.MkdirAll(genPath, 0o755)
		return resolvedAdminWorkspace{Path: genPath, Name: "通用空间", IsGeneral: true}, "", nil
	}
	safePath, err := o.validateAdminWorkspacePath(fb)
	if err != nil {
		genPath := o.generalWorkspacePath()
		_ = os.MkdirAll(genPath, 0o755)
		return resolvedAdminWorkspace{Path: genPath, Name: "通用空间", IsGeneral: true}, "", nil
	}
	_, name, isGen := o.workspaceDisplayInfo("", safePath, wsByID, wsByPath)
	return resolvedAdminWorkspace{Path: safePath, Name: name, IsGeneral: isGen}, "", nil
}

// ExecuteAdminApplyPlan enforces all 8 fail-closed security steps, suspends for a single
// Owner approval card, sequentially applies approved creations, writes immutable audit logs,
// and broadcasts admin.receipt + permission.resolved events.
func (o *Orchestrator) ExecuteAdminApplyPlan(ctx context.Context, rawJSON []byte, callerThreadID, callerAgentID string) (int, AdminApplyPlanResult) {
	tid := strings.TrimSpace(callerThreadID)
	aid := strings.TrimSpace(callerAgentID)

	// Step 1: Authoritative isPlatformAdmin check.
	o.mu.Lock()
	caller, exists := o.agents[aid]
	if !exists || caller == nil || !caller.IsPlatformAdmin {
		callerName := ""
		if caller != nil {
			callerName = caller.Name
		}
		o.mu.Unlock()
		auditID := o.appendAdminAudit(aid, callerName, tid, "apply_plan", "", "blocked_not_admin", nil, "caller is not an authorized platform secretary")
		return http.StatusForbidden, AdminApplyPlanResult{
			OK:      false,
			Status:  "blocked_not_admin",
			AuditID: auditID,
			Message: "platform secretary privileges are not enabled for this agent",
		}
	}
	callerName := caller.Name
	callerWS := caller.WorkspacePath
	o.mu.Unlock()

	// Step 2: Raw JSON forbidden-key scan BEFORE struct unmarshaling.
	var rawTree any
	if err := json.Unmarshal(rawJSON, &rawTree); err != nil {
		return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, "", "invalid_plan", nil, "invalid JSON plan payload")
	}
	rawObj, isObj := rawTree.(map[string]any)
	if !isObj || rawObj == nil {
		return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, "", "invalid_plan", nil, "plan payload must be a JSON object")
	}
	if blockedStatus, detail := scanRawAdminPlanForbiddenKeys(rawObj); blockedStatus != "" {
		httpCode := http.StatusBadRequest
		if blockedStatus == "blocked_privilege_escalation" {
			httpCode = http.StatusForbidden
		}
		return o.failAdminPlan(httpCode, aid, callerName, tid, "", blockedStatus, nil, detail)
	}
	if blockedStatus, detail := scanRawAdminUpdateAgentsForbiddenFields(rawObj); blockedStatus != "" {
		return o.failAdminPlan(http.StatusForbidden, aid, callerName, tid, "", blockedStatus, nil, detail)
	}

	// Step 3: Struct decode & permissionMode escalation check.
	var req AdminApplyPlanRequest
	if err := json.Unmarshal(rawJSON, &req); err != nil {
		return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, "", "invalid_plan", nil, "failed to parse plan request: "+err.Error())
	}
	req.Summary = strings.TrimSpace(req.Summary)
	for i, ag := range req.CreateAgents {
		pm := strings.ToLower(strings.TrimSpace(ag.PermissionMode))
		if pm != "" && pm != string(protocol.PermissionAuto) && pm != string(protocol.PermissionAsk) && pm != string(protocol.PermissionReadOnly) {
			return o.failAdminPlan(http.StatusForbidden, aid, callerName, tid, req.Summary, "blocked_privilege_escalation", nil, fmt.Sprintf("createAgents[%d].permissionMode %q is not allowed", i, ag.PermissionMode))
		}
	}

	// Step 4: Active turn existence check (non-user active turns route to immutable draft_plans after Step 5 validation).
	turnKey := sessionKey(tid, aid)
	o.mu.Lock()
	turn := o.activeTurns[turnKey]
	if turn == nil {
		o.mu.Unlock()
		return o.failAdminPlan(http.StatusForbidden, aid, callerName, tid, req.Summary, "blocked_relayed_turn", nil, "L2 orchestration plans require an active turn bound to the caller")
	}
	if code, status, detail := checkAdminTurnOrigin(turn, req); code != 0 {
		o.mu.Unlock()
		return o.failAdminPlan(code, aid, callerName, tid, req.Summary, status, nil, detail)
	}
	nonUserTurn := turn.HopCount > 0 || turn.GroupRelayHop > 0 || turn.TriggerMode == TriggerModeSystem || turn.TriggerMode != "user"
	o.mu.Unlock()

	// Step 5: Plan count limits, path security guard, and full referential integrity pre-check.
	delAgentIDs := dedupeTrimmedStrings(req.DeleteAgentIDs)
	delGroupIDs := dedupeTrimmedStrings(req.DeleteGroupIDs)
	if req.Summary == "" || utf8.RuneCountInString(req.Summary) > AdminMaxSummaryRunes {
		return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, req.Summary, "invalid_plan", nil, fmt.Sprintf("summary is required and must be at most %d characters", AdminMaxSummaryRunes))
	}
	if code, status, detail := checkAdminPlanBatchBounds(req, delAgentIDs, delGroupIDs); code != 0 {
		return o.failAdminPlan(code, aid, callerName, tid, req.Summary, status, nil, detail)
	}

	_, wsByID, wsByPath := o.loadAdminWorkspaceMaps()

	// Gate 3 (US-03L2): Authoritatively resolve caller's authorized workspace scope.
	o.mu.Lock()
	callerWSID, callerWSPath := o.resolveAdminCallerWorkspaceLocked(tid, aid, o.agents[aid])
	if strings.TrimSpace(callerWSPath) == "" {
		callerWSPath = callerWS
	}
	existingAgentDMScope := make(map[string]struct{ wsID, wsPath string }, len(o.agents))
	for k, v := range o.agents {
		if v == nil {
			continue
		}
		aWSID := ""
		aWSPath := v.WorkspacePath
		if dm := o.threads["dm-"+k]; dm != nil {
			aWSID = strings.TrimSpace(dm.WorkspaceID)
			if strings.TrimSpace(aWSPath) == "" && strings.TrimSpace(dm.WorkspacePath) != "" {
				aWSPath = dm.WorkspacePath
			}
		}
		existingAgentDMScope[k] = struct{ wsID, wsPath string }{wsID: aWSID, wsPath: aWSPath}
	}
	o.mu.Unlock()
	callerScopeID, _, _ := o.workspaceDisplayInfo(callerWSID, callerWSPath, wsByID, wsByPath)

	validateAdminTargetWorkspace := func(ws resolvedAdminWorkspace) (string, error) {
		var targetID string
		if ws.IsGeneral {
			targetID = GeneralWorkspaceKey
		} else {
			targetID, _, _ = o.workspaceDisplayInfo("", ws.Path, wsByID, wsByPath)
		}
		if targetID == "" {
			return "blocked_cross_workspace", fmt.Errorf("cross-workspace action denied: unresolved target workspace")
		}
		if targetID == callerScopeID {
			return "", nil
		}
		if callerScopeID == GeneralWorkspaceKey {
			return "blocked_cross_workspace", fmt.Errorf("cross-workspace action denied: caller in general workspace cannot target project workspace %q", targetID)
		}
		if targetID == GeneralWorkspaceKey {
			return "blocked_cross_workspace", fmt.Errorf("cross-workspace action denied: project workspace %q cannot target general workspace", callerScopeID)
		}
		// Must match caller's workspace root or one of its explicitly configured allowed roots.
		if callerRow, ok := wsByID[callerScopeID]; ok {
			normTarget := normalizeWorkspaceCompare(ws.Path)
			if normRoot := normalizeWorkspaceCompare(callerRow.RootPath); normRoot != "" && config.IsWithinRootCrossPlatform(normTarget, normRoot) {
				return "", nil
			}
			for _, ar := range callerRow.AllowedRoots {
				if normAR := normalizeWorkspaceCompare(ar); normAR != "" && config.IsWithinRootCrossPlatform(normTarget, normAR) {
					return "", nil
				}
			}
		} else if strings.HasPrefix(callerScopeID, "path:") {
			callerRoot := strings.TrimPrefix(callerScopeID, "path:")
			normTarget := normalizeWorkspaceCompare(ws.Path)
			if callerRoot != "" && normTarget != "" && config.IsWithinRootCrossPlatform(normTarget, callerRoot) {
				return "", nil
			}
		}
		return "blocked_cross_workspace", fmt.Errorf("cross-workspace action denied: target workspace %q is outside caller workspace %q", targetID, callerScopeID)
	}

	allowedSkills := map[string]skillhub.Skill{} // key: source + ":" + id
	if o.skills != nil {
		for _, sk := range o.skills.List() {
			if sk.Enabled && (sk.Source == skillhub.SourceOfficial || sk.Source == skillhub.SourcePrivate) {
				allowedSkills[sk.Source+":"+sk.Name] = sk
			}
		}
	}

	type preparedAgent struct {
		ClientRef string
		Name      string
		Role      string
		Engine    protocol.EngineID
		EngineDis string
		PermMode  protocol.PermissionMode
		Workspace resolvedAdminWorkspace
		Profile   *protocol.AgentProfile
		SkillName []string
	}
	type preparedStep struct {
		Title                 string
		AgentRef              string
		IsReviewStep          bool
		RejectTargetStepIndex *int
	}
	type preparedGroup struct {
		Name        string
		Workspace   resolvedAdminWorkspace
		MemberRefs  []string
		LeadRef     string
		RunMode     string
		HasWorkflow bool
		GateMode    protocol.WorkflowGateMode
		Goal        string
		Steps       []preparedStep
	}

	o.mu.Lock()
	existingAgents := make(map[string]*AgentRecord, len(o.agents))
	for k, v := range o.agents {
		if v != nil {
			cp := *v
			existingAgents[k] = &cp
		}
	}
	driverOrder := o.deterministicDriverOrderLocked()
	registeredDrivers := make(map[protocol.EngineID]bool, len(o.drivers))
	driverDisplay := make(map[protocol.EngineID]string, len(o.drivers))
	for _, id := range driverOrder {
		registeredDrivers[id] = true
		driverDisplay[id] = o.engineDisplayNameLocked(id)
	}
	defaultEngine := o.pickBestReadyEngineLocked()
	if defaultEngine == "" {
		for _, id := range driverOrder {
			if registeredDrivers[id] {
				defaultEngine = id
				break
			}
		}
	}
	if defaultEngine == "" {
		defaultEngine = protocol.EngineAntigravity
	}
	o.mu.Unlock()

	prepAgents := make([]preparedAgent, 0, len(req.CreateAgents))
	batchAgentByRef := map[string]preparedAgent{}

	for i, rawAg := range req.CreateAgents {
		name := strings.TrimSpace(rawAg.Name)
		role := strings.TrimSpace(rawAg.Role)
		if name == "" || utf8.RuneCountInString(name) > AdminMaxAgentNameRunes {
			return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, req.Summary, "invalid_plan", nil, fmt.Sprintf("createAgents[%d].name is required (1-%d chars)", i, AdminMaxAgentNameRunes))
		}
		if role == "" || utf8.RuneCountInString(role) > AdminMaxRoleRunes {
			return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, req.Summary, "invalid_plan", nil, fmt.Sprintf("createAgents[%d].role is required (1-%d chars)", i, AdminMaxRoleRunes))
		}
		cRef := strings.TrimSpace(rawAg.ClientRef)
		if cRef != "" {
			if _, dup := batchAgentByRef[cRef]; dup {
				return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, req.Summary, "invalid_plan", nil, fmt.Sprintf("duplicate clientRef %q in createAgents", cRef))
			}
			if _, col := existingAgents[cRef]; col {
				return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, req.Summary, "invalid_plan", nil, fmt.Sprintf("clientRef %q collides with existing agentId", cRef))
			}
		}

		ws, wsStatus, wsErr := o.resolveAdminWorkspace(rawAg.WorkspaceID, rawAg.WorkspacePath, callerWS, wsByID, wsByPath)
		if wsErr != nil {
			return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, req.Summary, wsStatus, nil, wsErr.Error())
		}
		if scopeStatus, scopeErr := validateAdminTargetWorkspace(ws); scopeErr != nil {
			return o.failAdminPlan(http.StatusForbidden, aid, callerName, tid, req.Summary, scopeStatus, nil, scopeErr.Error())
		}

		engID := protocol.EngineID(strings.TrimSpace(rawAg.Engine))
		if engID != "" {
			if len(registeredDrivers) > 0 && !registeredDrivers[engID] {
				return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, req.Summary, "invalid_plan", nil, fmt.Sprintf("createAgents[%d].engine %q is not a registered engine", i, engID))
			}
		} else {
			engID = defaultEngine
		}
		engDisplay := driverDisplay[engID]
		if engDisplay == "" {
			engDisplay = string(engID)
		}

		pm := protocol.PermissionMode(strings.ToLower(strings.TrimSpace(rawAg.PermissionMode)))
		if pm == "" {
			pm = protocol.PermissionAuto
		}

		normProfile := protocol.NormalizeAgentProfile(rawAg.Profile)
		var skillNames []string
		if normProfile != nil && len(normProfile.SkillRefs) > 0 {
			for _, ref := range normProfile.SkillRefs {
				if ref.Source != skillhub.SourceOfficial && ref.Source != skillhub.SourcePrivate {
					detail := fmt.Sprintf("createAgents[%d] skillRef %q has disallowed source %q", i, ref.ID, ref.Source)
					auditID := o.appendAdminAudit(aid, callerName, tid, "apply_plan", req.Summary, "invalid_plan", nil, detail)
					return http.StatusBadRequest, AdminApplyPlanResult{OK: false, Status: "invalid_plan", AuditID: auditID, Message: detail}
				}
				if o.skills != nil {
					sk, found := allowedSkills[ref.Source+":"+ref.ID]
					if !found {
						detail := fmt.Sprintf("createAgents[%d] skillRef %q (%s) not found or disabled", i, ref.ID, ref.Source)
						auditID := o.appendAdminAudit(aid, callerName, tid, "apply_plan", req.Summary, "invalid_plan", nil, detail)
						return http.StatusBadRequest, AdminApplyPlanResult{OK: false, Status: "invalid_plan", AuditID: auditID, Message: detail}
					}
					label := strings.TrimSpace(sk.DisplayName)
					if label == "" {
						label = sk.Name
					}
					skillNames = append(skillNames, label)
				} else {
					skillNames = append(skillNames, ref.ID)
				}
			}
		}

		pa := preparedAgent{
			ClientRef: cRef,
			Name:      name,
			Role:      role,
			Engine:    engID,
			EngineDis: engDisplay,
			PermMode:  pm,
			Workspace: ws,
			Profile:   normProfile,
			SkillName: skillNames,
		}
		prepAgents = append(prepAgents, pa)
		if cRef != "" {
			batchAgentByRef[cRef] = pa
		}
	}

	resolveMemberInfo := func(ref string) (name string, isNew bool, wsID string, wsPath string, ok bool) {
		if pa, found := batchAgentByRef[ref]; found {
			if pa.Workspace.IsGeneral {
				return pa.Name, true, GeneralWorkspaceKey, pa.Workspace.Path, true
			}
			return pa.Name, true, "", pa.Workspace.Path, true
		}
		if ea, found := existingAgents[ref]; found {
			sc := existingAgentDMScope[ref]
			p := sc.wsPath
			if strings.TrimSpace(p) == "" {
				p = ea.WorkspacePath
			}
			return ea.Name, false, sc.wsID, p, true
		}
		return "", false, "", "", false
	}

	prepGroups := make([]preparedGroup, 0, len(req.CreateGroups))
	for i, rawGrp := range req.CreateGroups {
		gName := strings.TrimSpace(rawGrp.Name)
		if gName == "" || utf8.RuneCountInString(gName) > AdminMaxGroupNameRunes {
			return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, req.Summary, "invalid_plan", nil, fmt.Sprintf("createGroups[%d].name is required (1-%d chars)", i, AdminMaxGroupNameRunes))
		}
		seenRefs := map[string]bool{}
		dedupRefs := make([]string, 0, len(rawGrp.MemberRefs))
		for _, r := range rawGrp.MemberRefs {
			ref := strings.TrimSpace(r)
			if ref == "" || seenRefs[ref] {
				continue
			}
			_, isNew, memberWSID, memberWSPath, ok := resolveMemberInfo(ref)
			if !ok {
				return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, req.Summary, "invalid_plan", nil, fmt.Sprintf("createGroups[%d] memberRef %q not found in existing agents or batch clientRefs", i, ref))
			}
			if isNew {
				if pa, found := batchAgentByRef[ref]; found {
					if scopeStatus, scopeErr := validateAdminTargetWorkspace(pa.Workspace); scopeErr != nil {
						return o.failAdminPlan(http.StatusForbidden, aid, callerName, tid, req.Summary, scopeStatus, nil, fmt.Sprintf("createGroups[%d] memberRef %q belongs to another workspace: %s", i, ref, scopeErr.Error()))
					}
				}
			} else {
				if toStringSet(delAgentIDs)[ref] {
					return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, req.Summary, "invalid_plan", nil, fmt.Sprintf("createGroups[%d] memberRef %q is also scheduled in deleteAgentIds", i, ref))
				}
				mScopeID, _, _ := o.workspaceDisplayInfo(memberWSID, memberWSPath, wsByID, wsByPath)
				if mScopeID != callerScopeID {
					return o.failAdminPlan(http.StatusForbidden, aid, callerName, tid, req.Summary, "blocked_cross_workspace", nil, fmt.Sprintf("createGroups[%d] memberRef %q belongs to another workspace (%s)", i, ref, mScopeID))
				}
			}
			seenRefs[ref] = true
			dedupRefs = append(dedupRefs, ref)
		}
		if len(dedupRefs) < 2 || len(dedupRefs) > AdminMaxGroupMembers {
			return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, req.Summary, "invalid_plan", nil, fmt.Sprintf("createGroups[%d].memberRefs must contain between 2 and %d unique valid members", i, AdminMaxGroupMembers))
		}

		leadRef := strings.TrimSpace(rawGrp.LeadRef)
		if leadRef == "" {
			leadRef = dedupRefs[0]
		} else if !seenRefs[leadRef] {
			return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, req.Summary, "invalid_plan", nil, fmt.Sprintf("createGroups[%d].leadRef %q must be included in memberRefs", i, leadRef))
		}

		_, _, leadWSID, leadWSPath, _ := resolveMemberInfo(leadRef)
		effGrpWSID := rawGrp.WorkspaceID
		if strings.TrimSpace(effGrpWSID) == "" && strings.TrimSpace(rawGrp.WorkspacePath) == "" && strings.TrimSpace(leadWSPath) == "" {
			effGrpWSID = leadWSID
		}
		gWS, wsStatus, wsErr := o.resolveAdminWorkspace(effGrpWSID, rawGrp.WorkspacePath, leadWSPath, wsByID, wsByPath)
		if wsErr != nil {
			return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, req.Summary, wsStatus, nil, wsErr.Error())
		}
		if scopeStatus, scopeErr := validateAdminTargetWorkspace(gWS); scopeErr != nil {
			return o.failAdminPlan(http.StatusForbidden, aid, callerName, tid, req.Summary, scopeStatus, nil, scopeErr.Error())
		}

		runMode, rmErr := resolveCreateGroupRunMode(rawGrp)
		if rmErr != nil {
			return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, req.Summary, "invalid_plan", nil, fmt.Sprintf("createGroups[%d].%s", i, rmErr.Error()))
		}
		pg := preparedGroup{Name: gName, Workspace: gWS, MemberRefs: dedupRefs, LeadRef: leadRef, RunMode: runMode}
		if rawGrp.Workflow != nil {
			if len(rawGrp.Workflow.Steps) < minWorkflowSteps || len(rawGrp.Workflow.Steps) > maxWorkflowSteps {
				return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, req.Summary, "invalid_plan", nil, fmt.Sprintf("createGroups[%d].workflow.steps must have %d-%d steps", i, minWorkflowSteps, maxWorkflowSteps))
			}
			gm := strings.ToLower(strings.TrimSpace(rawGrp.Workflow.GateMode))
			if gm == "" {
				gm = string(protocol.WorkflowGateCheckpoint)
			}
			if gm != string(protocol.WorkflowGateCheckpoint) && gm != string(protocol.WorkflowGateAuto) {
				return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, req.Summary, "invalid_plan", nil, fmt.Sprintf("createGroups[%d].workflow.gateMode %q is invalid", i, rawGrp.Workflow.GateMode))
			}
			pg.HasWorkflow = true
			pg.GateMode = protocol.WorkflowGateMode(gm)
			pg.Goal = truncateRunesAdmin(rawGrp.Workflow.Goal, AdminMaxGoalRunes)
			for si, st := range rawGrp.Workflow.Steps {
				sTitle := strings.TrimSpace(st.Title)
				sAgent := strings.TrimSpace(st.AgentRef)
				if sTitle == "" || utf8.RuneCountInString(sTitle) > 64 {
					return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, req.Summary, "invalid_plan", nil, fmt.Sprintf("createGroups[%d].workflow.steps[%d].title is required (1-64 chars)", i, si))
				}
				if !seenRefs[sAgent] {
					return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, req.Summary, "invalid_plan", nil, fmt.Sprintf("createGroups[%d].workflow.steps[%d].agentRef %q must belong to group memberRefs", i, si, sAgent))
				}
				if st.IsReviewStep && st.RejectTargetStepIndex != nil {
					idx := *st.RejectTargetStepIndex
					if idx < 0 || idx >= si {
						return o.failAdminPlan(http.StatusBadRequest, aid, callerName, tid, req.Summary, "invalid_plan", nil, fmt.Sprintf("createGroups[%d].workflow.steps[%d].rejectTargetStepIndex %d out of range", i, si, idx))
					}
				}
				pg.Steps = append(pg.Steps, preparedStep{
					Title:                 sTitle,
					AgentRef:              sAgent,
					IsReviewStep:          st.IsReviewStep && si > 0,
					RejectTargetStepIndex: st.RejectTargetStepIndex,
				})
			}
		}
		prepGroups = append(prepGroups, pg)
	}

	// Step 5A: Validate updateAgents, updateGroups & controlled deletions.
	prepAgentUpdates, auCode, auStatus, auDetail := o.validateAdminUpdateAgents(aid, callerScopeID, req.UpdateAgents, delAgentIDs, wsByID, wsByPath)
	if auCode != 0 {
		return o.failAdminPlan(auCode, aid, callerName, tid, req.Summary, auStatus, nil, auDetail)
	}
	prepUpdates, updCode, updStatus, updDetail := o.validateAdminUpdateGroups(req.UpdateGroups, callerScopeID, resolveMemberInfo, delAgentIDs, delGroupIDs, wsByID, wsByPath)
	if updCode != 0 {
		return o.failAdminPlan(updCode, aid, callerName, tid, req.Summary, updStatus, nil, updDetail)
	}
	prepDeletes, delCode, delStatus, delDetail := o.validateAdminDeletePlan(aid, callerScopeID, delAgentIDs, delGroupIDs, wsByID, wsByPath)
	if delCode != 0 {
		return o.failAdminPlan(delCode, aid, callerName, tid, req.Summary, delStatus, buildAdminDeleteAuditSummary(prepDeletes, false), delDetail)
	}
	prepScheds, scCode, scStatus, scDetail := o.validateAdminSchedulePlan(callerScopeID, req.UpsertSchedules, req.ToggleSchedules, delAgentIDs, delGroupIDs, wsByID, wsByPath)
	if scCode != 0 {
		return o.failAdminPlan(scCode, aid, callerName, tid, req.Summary, scStatus, nil, scDetail)
	}

	// Step 5B: Non-user / relayed / system turns route to immutable draft_plans (never free-delete or direct-update on relayed turns).
	if nonUserTurn {
		if len(prepAgentUpdates) > 0 || len(prepUpdates) > 0 || len(delAgentIDs) > 0 || len(delGroupIDs) > 0 || prepScheds.hasOps() {
			return o.finalizeExtendedAdminPlanAsDraft(aid, callerName, tid, callerScopeID, callerWSPath, req, prepDeletes)
		}
		return o.finalizeAdminPlanAsDraft(aid, callerName, tid, callerScopeID, callerWSPath, req)
	}
	// Step 5C: Direct fast paths on active direct user turns (Option B free-delete / metadata-only updateAgents).
	// Voice-originated turns NEVER bypass click confirmation via silent fast paths.
	voiceOriginTurn := turn != nil && turn.VoiceOrigin
	if !voiceOriginTurn && isEligibleForAdminDirectUpdateAgents(req, nonUserTurn, prepAgentUpdates, delAgentIDs, delGroupIDs) {
		return o.executeAdminDirectUpdateAgents(ctx, aid, callerName, tid, callerScopeID, turnKey, req.Summary, prepAgentUpdates, wsByID, wsByPath)
	}
	if !voiceOriginTurn && isEligibleForAdminFreeDelete(req, nonUserTurn, prepDeletes) {
		return o.executeAdminFreeDelete(ctx, aid, callerName, tid, callerScopeID, turnKey, req.Summary, prepDeletes, wsByID, wsByPath)
	}
	// Step 6: Per-turn rate limit check & prompt slot reservation (not refunded on decline).
	o.mu.Lock()
	turn = o.activeTurns[turnKey]
	if turn == nil || turn.TriggerMode != "user" || turn.HopCount > 0 || turn.GroupRelayHop > 0 {
		o.mu.Unlock()
		return o.failAdminPlan(http.StatusForbidden, aid, callerName, tid, req.Summary, "blocked_relayed_turn", buildAdminDeleteAuditSummary(prepDeletes, false), "active user turn ended before plan approval could start")
	}
	if turn.AdminPlanApplied >= AdminMaxAppliedPerTurn || turn.AdminPlanPrompts >= AdminMaxPromptsPerTurn {
		o.mu.Unlock()
		return o.failAdminPlan(http.StatusTooManyRequests, aid, callerName, tid, req.Summary, "blocked_rate_limit", buildAdminDeleteAuditSummary(prepDeletes, false), fmt.Sprintf("per-turn orchestration limit reached (max %d applied, %d approval prompts per user turn)", AdminMaxAppliedPerTurn, AdminMaxPromptsPerTurn))
	}
	turn.AdminPlanPrompts++
	o.mu.Unlock()

	// Step 7: Build sanitized AdminPlanPreview and suspend for single Owner approval card.
	preview := &protocol.AdminPlanPreview{Summary: req.Summary, UpdateAgents: buildAdminUpdateAgentPreviews(prepAgentUpdates)}
	for _, pa := range prepAgents {
		var gradPtr *int
		summary := ""
		if pa.Profile != nil {
			summary = pa.Profile.Summary
			if pa.Profile.Grad != nil {
				g := *pa.Profile.Grad
				gradPtr = &g
			}
		}
		preview.CreateAgents = append(preview.CreateAgents, protocol.AdminPlanAgentPreview{
			Name:               pa.Name,
			Role:               pa.Role,
			Engine:             pa.Engine,
			EngineDisplayName:  pa.EngineDis,
			PermissionMode:     pa.PermMode,
			WorkspaceName:      pa.Workspace.Name,
			IsGeneralWorkspace: pa.Workspace.IsGeneral,
			SkillNames:         pa.SkillName,
			Summary:            summary,
			Grad:               gradPtr,
		})
	}
	for _, pg := range prepGroups {
		gp := protocol.AdminPlanGroupPreview{
			Name:               pg.Name,
			WorkspaceName:      pg.Workspace.Name,
			IsGeneralWorkspace: pg.Workspace.IsGeneral,
			HasWorkflow:        pg.HasWorkflow,
			GateMode:           pg.GateMode,
			Goal:               pg.Goal,
		}
		for _, mRef := range pg.MemberRefs {
			mName, isNew, _, _, _ := resolveMemberInfo(mRef)
			gp.Members = append(gp.Members, protocol.AdminPlanGroupMemberPreview{
				Name:   mName,
				IsNew:  isNew,
				IsLead: mRef == pg.LeadRef,
			})
		}
		for _, st := range pg.Steps {
			aName, isNew, _, _, _ := resolveMemberInfo(st.AgentRef)
			gp.Steps = append(gp.Steps, protocol.AdminPlanStepPreview{
				Title:        st.Title,
				AgentName:    aName,
				IsNewAgent:   isNew,
				IsReviewStep: st.IsReviewStep,
			})
		}
		preview.CreateGroups = append(preview.CreateGroups, gp)
	}

	previewPayload := buildAdminPlanPreviewPayload(preview, prepUpdates, prepDeletes, prepScheds)
	riskLevel := "medium"
	if len(delAgentIDs) > 0 || len(delGroupIDs) > 0 {
		riskLevel = "high"
	}

	reqID := fmt.Sprintf("perm_admin_%d_%d", time.Now().UnixNano(), o.seq.Add(1))
	pending := &pendingAdminApproval{
		RequestID:      reqID,
		CallerThreadID: tid,
		CallerAgentID:  aid,
		Summary:        req.Summary,
		Preview:        previewPayload,
		CreatedAt:      time.Now().UnixMilli(),
		Ch:             make(chan adminApprovalDecision, 1),
	}

	o.mu.Lock()
	if o.adminPendingPerms == nil {
		o.adminPendingPerms = map[string]*pendingAdminApproval{}
	}
	// Final check before suspending in case privilege was revoked concurrently.
	curCaller := o.agents[aid]
	if curCaller == nil || !curCaller.IsPlatformAdmin {
		o.mu.Unlock()
		return o.failAdminPlan(http.StatusForbidden, aid, callerName, tid, req.Summary, "blocked_not_admin", buildAdminDeleteAuditSummary(prepDeletes, false), "platform secretary privileges were revoked")
	}
	o.adminPendingPerms[reqID] = pending
	curCaller.Status = "waiting"
	o.mu.Unlock()

	o.sendEnv("agent.event", tid, aid, map[string]any{
		"kind":             "permission.requested",
		"requestId":        reqID,
		"action":           "platform_admin_plan",
		"permissionKind":   "platform_admin_plan",
		"command":          preview.Summary,
		"riskLevel":        riskLevel,
		"adminPlanPreview": previewPayload,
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
		o.sendEnv("agent.event", tid, aid, map[string]any{
			"kind":           "permission.resolved",
			"requestId":      reqID,
			"permissionKind": "platform_admin_plan",
			"decision":       "interrupted",
		})
		auditID := o.appendAdminAudit(aid, callerName, tid, "apply_plan", req.Summary, "blocked_not_admin", nil, "platform admin permission revoked while awaiting approval")
		return http.StatusForbidden, AdminApplyPlanResult{
			OK:      false,
			Status:  "blocked_not_admin",
			AuditID: auditID,
			Message: "platform secretary privileges were revoked; plan canceled",
		}
	}

	if !decision.Allow {
		resolvedDec := "declined"
		auditDec := "rejected_by_user"
		msg := "Owner declined the team setup plan; no changes were made."
		if decision.Interrupted || timedOut {
			resolvedDec = "interrupted"
			auditDec = "interrupted_or_timeout"
			if timedOut {
				msg = "Approval timed out after 10 minutes; no changes were made."
			} else {
				msg = "Approval was interrupted; no changes were made."
			}
		}
		o.sendEnv("agent.event", tid, aid, map[string]any{
			"kind":           "permission.resolved",
			"requestId":      reqID,
			"permissionKind": "platform_admin_plan",
			"decision":       resolvedDec,
		})
		auditID := o.appendAdminAudit(aid, callerName, tid, "apply_plan", req.Summary, auditDec, buildAdminDeleteAuditSummary(prepDeletes, false), msg)
		return http.StatusOK, AdminApplyPlanResult{
			OK:      false,
			Status:  "rejected_by_user",
			AuditID: auditID,
			Message: msg,
		}
	}

	// Step 8: TOCTOU guardrail re-check, secondary per-turn applied check, sequential execution, receipt & immutable audit.
	if code, status, detail := o.reverifyAdminUpdateAgentsGuardrails(aid, callerScopeID, prepAgentUpdates, wsByID, wsByPath); code != 0 {
		o.sendEnv("agent.event", tid, aid, map[string]any{
			"kind": "permission.resolved", "requestId": reqID, "permissionKind": "platform_admin_plan", "decision": "declined",
		})
		return o.failAdminPlan(code, aid, callerName, tid, req.Summary, status, nil, detail)
	}
	if code, status, detail := o.reverifyAdminDeleteGuardrails(aid, callerScopeID, prepDeletes, wsByID, wsByPath); code != 0 {
		o.sendEnv("agent.event", tid, aid, map[string]any{"kind": "permission.resolved", "requestId": reqID, "permissionKind": "platform_admin_plan", "decision": "declined"})
		return o.failAdminPlan(code, aid, callerName, tid, req.Summary, status, buildAdminDeleteAuditSummary(prepDeletes, false), detail)
	}
	if reScheds, code, status, detail := o.validateAdminSchedulePlan(callerScopeID, req.UpsertSchedules, req.ToggleSchedules, delAgentIDs, delGroupIDs, wsByID, wsByPath); code != 0 {
		o.sendEnv("agent.event", tid, aid, map[string]any{"kind": "permission.resolved", "requestId": reqID, "permissionKind": "platform_admin_plan", "decision": "declined"})
		return o.failAdminPlan(code, aid, callerName, tid, req.Summary, status, nil, detail)
	} else {
		prepScheds = reScheds
	}
	o.mu.Lock()
	turn = o.activeTurns[turnKey]
	if turn != nil {
		if turn.AdminPlanApplied >= AdminMaxAppliedPerTurn {
			o.mu.Unlock()
			o.sendEnv("agent.event", tid, aid, map[string]any{
				"kind": "permission.resolved", "requestId": reqID, "permissionKind": "platform_admin_plan", "decision": "declined",
			})
			return o.failAdminPlan(http.StatusTooManyRequests, aid, callerName, tid, req.Summary, "blocked_rate_limit", buildAdminDeleteAuditSummary(prepDeletes, false), "only one L2 orchestration plan may be applied per user turn")
		}
		turn.AdminPlanApplied++
	}
	o.mu.Unlock()

	refToAgentID := map[string]string{}
	createdAgents := make([]protocol.AdminCreatedAgentRef, 0, len(prepAgents))
	createdGroups := make([]protocol.AdminCreatedGroupRef, 0, len(prepGroups))
	var partialErrors []string

	_, callerIsRegistered := wsByID[callerScopeID]
	for _, pa := range prepAgents {
		created := o.CreateAgentWithOptions(CreateAgentOptions{
			Name:           pa.Name,
			Role:           pa.Role,
			Engine:         pa.Engine,
			WorkspacePath:  pa.Workspace.Path,
			PermissionMode: pa.PermMode,
			Profile:        pa.Profile,
			Source:         "platform_admin",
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
			ClientRef: pa.ClientRef,
			AgentID:   created.ID,
			ThreadID:  "dm-" + created.ID,
			Name:      created.Name,
			Role:      created.Role,
			Grad:      gradPtr,
		})
	}

	resolveFinalAgentID := func(ref string) (string, bool) {
		if id, ok := refToAgentID[ref]; ok {
			return id, true
		}
		o.mu.Lock()
		_, exists := o.agents[ref]
		o.mu.Unlock()
		if exists {
			return ref, true
		}
		return "", false
	}

	for _, pg := range prepGroups {
		memberIDs := make([]string, 0, len(pg.MemberRefs))
		missingMember := false
		for _, mRef := range pg.MemberRefs {
			realID, ok := resolveFinalAgentID(mRef)
			if !ok {
				missingMember = true
				break
			}
			memberIDs = append(memberIDs, realID)
		}
		if missingMember || len(memberIDs) < 2 {
			partialErrors = append(partialErrors, fmt.Sprintf("创建群聊「%s」失败：依赖成员未创建成功", pg.Name))
			continue
		}
		leadID, ok := resolveFinalAgentID(pg.LeadRef)
		if !ok {
			leadID = memberIDs[0]
		}

		var createdThread *ThreadRecord
		if pg.HasWorkflow {
			wfSteps := make([]workflowStepCreateInput, 0, len(pg.Steps))
			stepFailed := false
			for idx, st := range pg.Steps {
				sAgentID, ok := resolveFinalAgentID(st.AgentRef)
				if !ok {
					stepFailed = true
					break
				}
				wfSteps = append(wfSteps, workflowStepCreateInput{
					StepID:                fmt.Sprintf("step_%d", idx+1),
					Title:                 st.Title,
					AgentID:               sAgentID,
					IsReviewStep:          st.IsReviewStep,
					RejectTargetStepIndex: st.RejectTargetStepIndex,
				})
			}
			if stepFailed {
				partialErrors = append(partialErrors, fmt.Sprintf("创建自动化群「%s」失败：步骤负责人不可用", pg.Name))
				continue
			}
			createdThread = o.CreateGroupWithWorkflow(pg.Name, memberIDs, leadID, pg.Workspace.Path, workflowCreateInput{
				GateMode: pg.GateMode,
				Goal:     pg.Goal,
				Steps:    wfSteps,
				Source:   "platform_admin",
			}, nil)
		} else {
			createdThread = o.CreateGroupWithOptions(CreateGroupOptions{
				Name:          pg.Name,
				Members:       memberIDs,
				LeadID:        leadID,
				WorkspacePath: pg.Workspace.Path,
				Source:        "platform_admin",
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
			ThreadID:    createdThread.ID,
			Name:        createdThread.Name,
			HasWorkflow: pg.HasWorkflow,
			MemberCount: len(createdThread.Members),
		})
	}

	updatedAgents, auErrs := o.executeAdminUpdateAgents(ctx, prepAgentUpdates)
	partialErrors = append(partialErrors, auErrs...)
	updatedGroups, updErrs := o.executeAdminUpdateGroups(prepUpdates, resolveFinalAgentID)
	partialErrors = append(partialErrors, updErrs...)
	deletedAgents, deletedGroups, delErrs := o.executeAdminDeletions(ctx, prepDeletes)
	upsertedSchedules, toggledSchedules, schedErrs := o.executeAdminSchedules(prepScheds)
	partialErrors = append(partialErrors, append(delErrs, schedErrs...)...)

	receiptStatus := "applied"
	auditDecision := "approved_applied"
	errMsg := ""
	if len(partialErrors) > 0 {
		receiptStatus = "partial_failed"
		auditDecision = "partial_failed"
		errMsg = sanitizeWorkflowErrorMessage(strings.Join(partialErrors, "；"))
	}

	agentIDs := make([]string, 0, len(createdAgents))
	for _, a := range createdAgents {
		agentIDs = append(agentIDs, a.AgentID)
	}
	groupIDs := make([]string, 0, len(createdGroups))
	for _, g := range createdGroups {
		groupIDs = append(groupIDs, g.ThreadID)
	}
	auditPayload := map[string]any{
		"createdAgentCount": len(createdAgents),
		"updatedAgentCount": len(updatedAgents),
		"createdGroupCount": len(createdGroups),
		"updatedGroupCount": len(updatedGroups),
		"agentIds":          agentIDs,
		"groupIds":          groupIDs,
	}
	for k, v := range buildAdminUpdateAgentsAuditSummary(updatedAgents, false) {
		auditPayload[k] = v
	}
	for k, v := range buildAdminDeleteAuditSummary(prepDeletes, false) {
		auditPayload[k] = v
	}
	mergeAdminScheduleAuditSummary(auditPayload, upsertedSchedules, toggledSchedules)
	auditID := o.appendAdminAudit(aid, callerName, tid, "apply_plan", req.Summary, auditDecision, auditPayload, errMsg)

	receipt := protocol.AdminReceipt{
		ID:            fmt.Sprintf("ar_%d_%d", time.Now().UnixNano(), o.seq.Add(1)),
		AuditID:       auditID,
		RequestID:     reqID,
		Summary:       req.Summary,
		Status:        receiptStatus,
		ErrorMessage:  errMsg,
		CreatedAgents: createdAgents,
		UpdatedAgents: updatedAgents,
		CreatedGroups: createdGroups,
		CreatedAt:     time.Now().UnixMilli(),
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
	o.sendEnv("agent.event", tid, aid, map[string]any{"kind": "permission.resolved", "requestId": reqID, "permissionKind": "platform_admin_plan", "decision": "approved"})
	o.MarkSyncDirty()

	resultMsg := fmt.Sprintf("Applied plan: created %d employee(s), %d group(s); updated %d employee(s), %d group(s); deleted %d employee(s), %d group(s).", len(createdAgents), len(createdGroups), len(updatedAgents), len(updatedGroups), len(deletedAgents), len(deletedGroups))
	if errMsg != "" {
		resultMsg += " Partial failure: " + errMsg
	}
	return http.StatusOK, AdminApplyPlanResult{
		OK: receiptStatus == "applied", Status: receiptStatus, AuditID: auditID,
		CreatedAgents: createdAgents, UpdatedAgents: updatedAgents, CreatedGroups: createdGroups, UpdatedGroups: updatedGroups,
		DeletedAgents: deletedAgents, DeletedGroups: deletedGroups, UpsertedSchedules: upsertedSchedules, ToggledSchedules: toggledSchedules,
		Message: resultMsg,
	}
}

// --- API Engine Callbacks ---

func (o *Orchestrator) apiAdminAuthorized(agentID string) driver.AdminAuthorizedFunc {
	return func() bool {
		return o.IsAgentPlatformAdmin(agentID)
	}
}

func (o *Orchestrator) apiAdminListResources(threadID, agentID string) driver.AdminListResourcesFunc {
	return func(_ context.Context, scopes []string, query string) (string, error) {
		_, res := o.ListAdminResourcesForThread(threadID, agentID, scopes, query)
		raw, err := json.Marshal(res)
		if err != nil {
			return "", err
		}
		return string(raw), nil
	}
}

func (o *Orchestrator) apiAdminApplyPlan(threadID, agentID string) driver.AdminApplyPlanFunc {
	return func(ctx context.Context, rawArgsJSON []byte) (string, error) {
		_, res := o.ExecuteAdminApplyPlan(ctx, rawArgsJSON, threadID, agentID)
		raw, err := json.Marshal(res)
		if err != nil {
			return "", err
		}
		return string(raw), nil
	}
}
