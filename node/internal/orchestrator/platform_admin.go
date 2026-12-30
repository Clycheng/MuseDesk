package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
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
		changed, revokedIDs = o.revokeOtherPlatformAdminsLocked(aid)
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
	evictedSessions := o.evictSessionsForAdminChangesLocked(changed)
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

func (o *Orchestrator) revokeOtherPlatformAdminsLocked(keepAgentID string) ([]*AgentRecord, []string) {
	var changed []*AgentRecord
	var revokedIDs []string
	for _, other := range o.agents {
		if other == nil || other.ID == keepAgentID || !other.IsPlatformAdmin {
			continue
		}
		other.IsPlatformAdmin = false
		o.persistAgentLocked(other)
		snap := *other
		snap.Profile = protocol.CloneAgentProfile(other.Profile)
		changed = append(changed, &snap)
		revokedIDs = append(revokedIDs, other.ID)
	}
	return changed, revokedIDs
}

func (o *Orchestrator) evictSessionsForAdminChangesLocked(changed []*AgentRecord) []driver.EngineSession {
	changedSet := make(map[string]bool, len(changed))
	for _, ca := range changed {
		changedSet[ca.ID] = true
	}
	var evicted []driver.EngineSession
	for k, as := range o.sessions {
		if idx := strings.LastIndexByte(k, ':'); idx >= 0 && changedSet[k[idx+1:]] {
			if as != nil && as.sess != nil {
				evicted = append(evicted, as.sess)
			}
			delete(o.sessions, k)
		}
	}
	return evicted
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
			RequestID: p.RequestID, ThreadID: p.CallerThreadID, AgentID: p.CallerAgentID,
			Summary: p.Summary, AdminPlanPreview: p.Preview, CreatedAt: p.CreatedAt,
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

// --- API Engine Callbacks ---

func (o *Orchestrator) apiAdminAuthorized(agentID string) driver.AdminAuthorizedFunc {
	return func() bool { return o.IsAgentPlatformAdmin(agentID) }
}

func (o *Orchestrator) apiAdminListResources(threadID, agentID string) driver.AdminListResourcesFunc {
	return func(_ context.Context, scopes []string, query string) (string, error) {
		_, res := o.ListAdminResourcesForThread(threadID, agentID, scopes, query)
		raw, err := json.Marshal(res)
		return string(raw), err
	}
}

func (o *Orchestrator) apiAdminApplyPlan(threadID, agentID string) driver.AdminApplyPlanFunc {
	return func(ctx context.Context, rawArgsJSON []byte) (string, error) {
		_, res := o.ExecuteAdminApplyPlan(ctx, rawArgsJSON, threadID, agentID)
		raw, err := json.Marshal(res)
		return string(raw), err
	}
}
