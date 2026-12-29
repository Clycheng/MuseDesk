package orchestrator

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const DraftMaxOwnerNoteRunes = 500

var ErrOwnerNoteTooLong = errors.New("ownerNote exceeds maximum length of 500 characters")

// DraftPlanPayload is the immutable, hash-locked execution blueprint stored in draft_plans.payload_json.
type DraftPlanPayload struct {
	WorkspaceID     string                          `json:"workspaceId"`
	WorkspacePath   string                          `json:"workspacePath"`
	Title           string                          `json:"title"`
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

// CreateDraftPlanRequest creates a pending immutable draft plan in a workspace.
type CreateDraftPlanRequest struct {
	WorkspaceID    string           `json:"workspaceId"`
	SourceThreadID string           `json:"sourceThreadId,omitempty"`
	EvalRunID      string           `json:"evalRunId,omitempty"`
	Title          string           `json:"title"`
	KickoffPrompt  string           `json:"kickoffPrompt,omitempty"`
	Payload        DraftPlanPayload `json:"payload"`
}

// ApproveDraftPlanRequest is submitted by the human owner to approve and auto-kickoff a pending draft.
// Frontend/client NEVER recomputes payloadHash or mutates permissions/workspace paths.
type ApproveDraftPlanRequest struct {
	DraftID     string `json:"draftId"`
	WorkspaceID string `json:"workspaceId,omitempty"`
	PayloadHash string `json:"payloadHash"`
	OwnerNote   string `json:"ownerNote,omitempty"`
}

// ApproveDraftPlanResult summarizes entities atomically committed upon draft approval.
type ApproveDraftPlanResult struct {
	DraftID           string                          `json:"draftId"`
	WorkspaceID       string                          `json:"workspaceId"`
	CreatedGroupID    string                          `json:"createdGroupId,omitempty"`
	CreatedAgents     []protocol.AdminCreatedAgentRef `json:"createdAgents,omitempty"`
	UpdatedAgents     []protocol.AdminUpdatedAgentRef `json:"updatedAgents,omitempty"`
	CreatedGroups     []protocol.AdminCreatedGroupRef `json:"createdGroups,omitempty"`
	UpdatedGroups     []AdminUpdatedGroupRef          `json:"updatedGroups,omitempty"`
	DeletedAgents     []AdminDeletedEntityRef         `json:"deletedAgents,omitempty"`
	DeletedGroups     []AdminDeletedEntityRef         `json:"deletedGroups,omitempty"`
	UpsertedSchedules []AdminScheduleActionRef        `json:"upsertedSchedules,omitempty"`
	ToggledSchedules  []AdminScheduleActionRef        `json:"toggledSchedules,omitempty"`
	CreatedTaskIDs    []string                        `json:"createdTaskIds,omitempty"`
	KickoffDispatched bool                            `json:"kickoffDispatched"`
}

// ComputeDraftPayloadHash deterministically serializes payload and returns (canonicalJSON, sha256Hex).
func ComputeDraftPayloadHash(payload DraftPlanPayload) (string, string, error) {
	b, err := json.Marshal(payload)
	if err != nil {
		return "", "", err
	}
	sum := sha256.Sum256(b)
	return string(b), hex.EncodeToString(sum[:]), nil
}

func sha256HexString(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

func (o *Orchestrator) resolveAuthoritativeDraftRoots(wsScope string) (string, []string) {
	wsScope = storage.NormalizeWorkspaceScope(wsScope)
	if wsScope == storage.GeneralWorkspaceID {
		genPath := o.generalWorkspacePath()
		_ = os.MkdirAll(genPath, 0o755)
		return genPath, nil
	}
	_, authRoot := o.resolveEvalWorkspace(wsScope, "")
	var allowed []string
	if o.store != nil {
		if w, err := o.store.GetWorkspace(wsScope); err == nil && w != nil {
			if strings.TrimSpace(w.RootPath) != "" {
				authRoot = w.RootPath
			}
			allowed = append(allowed, w.AllowedRoots...)
		}
	}
	return authRoot, allowed
}

// CreateDraftPlan validates workspace/permission invariants against authoritative workspace roots,
// locks SHA-256 payload_hash, enforces EvalMaxPendingDraftsPerSpace atomically, and emits draft.created.
func (o *Orchestrator) CreateDraftPlan(req CreateDraftPlanRequest) (*storage.DraftPlanRow, error) {
	if o.store == nil {
		return nil, fmt.Errorf("store unavailable")
	}
	wsScope, _ := o.resolveEvalWorkspace(req.WorkspaceID, req.SourceThreadID)
	authRoot, allowedRoots := o.resolveAuthoritativeDraftRoots(wsScope)
	title := firstNonEmpty(req.Title, req.Payload.Title)
	if title == "" {
		return nil, fmt.Errorf("draft title is required")
	}

	payload := req.Payload
	payload.WorkspaceID = wsScope
	if strings.TrimSpace(payload.WorkspacePath) == "" {
		payload.WorkspacePath = authRoot
	}
	payload.Title = title
	if strings.TrimSpace(payload.Summary) == "" {
		payload.Summary = title
	}

	if err := o.validateDraftPayload(wsScope, authRoot, allowedRoots, &payload); err != nil {
		return nil, err
	}
	canonicalJSON, payloadHash, err := ComputeDraftPayloadHash(payload)
	if err != nil {
		return nil, err
	}

	now := time.Now().UnixMilli()
	row := storage.DraftPlanRow{
		ID:             fmt.Sprintf("draft_%d_%d", now, o.seq.Add(1)),
		WorkspaceID:    wsScope,
		SourceThreadID: strings.TrimSpace(req.SourceThreadID),
		EvalRunID:      strings.TrimSpace(req.EvalRunID),
		Title:          title,
		PayloadJSON:    canonicalJSON,
		PayloadHash:    payloadHash,
		KickoffPrompt:  strings.TrimSpace(req.KickoffPrompt),
		Status:         storage.DraftStatusPending,
		CreatedAt:      now,
	}
	if err := o.store.CreateDraftPlanAtomic(row, EvalMaxPendingDraftsPerSpace); err != nil {
		return nil, err
	}
	o.sendEnv("draft.created", row.SourceThreadID, "", map[string]any{
		"draft": row,
	})
	return &row, nil
}

// ProposeDraftFromTurn routes non-user turns (hopCount > 0, groupRelayHop > 0, or TriggerMode == "system")
// strictly into immutable draft_plans instead of blocking on a 10-minute in-memory channel.
func (o *Orchestrator) ProposeDraftFromTurn(callerThreadID, callerAgentID string, req CreateDraftPlanRequest) (*storage.DraftPlanRow, error) {
	tid := strings.TrimSpace(callerThreadID)
	aid := strings.TrimSpace(callerAgentID)
	o.mu.Lock()
	callerScope, okScope := o.resolveCallerWorkspaceScopeLocked(tid, aid)
	o.mu.Unlock()
	if !okScope || callerScope == "" {
		return nil, fmt.Errorf("caller workspace scope unavailable")
	}
	if strings.TrimSpace(req.WorkspaceID) != "" && storage.NormalizeWorkspaceScope(req.WorkspaceID) != callerScope {
		return nil, fmt.Errorf("cross-workspace draft creation is prohibited")
	}
	req.WorkspaceID = callerScope
	req.SourceThreadID = tid
	return o.CreateDraftPlan(req)
}

// finalizeAdminPlanAsDraft handles ExecuteAdminApplyPlan calls arriving from non-user turns
// (hopCount > 0, groupRelayHop > 0, or TriggerMode != "user") after full L2 validation passes,
// persisting an immutable draft_plans card with zero 10-minute synchronous channel blocking.
func (o *Orchestrator) finalizeAdminPlanAsDraft(
	aid, callerName, tid, callerScopeID, callerWSPath string,
	req AdminApplyPlanRequest,
) (int, AdminApplyPlanResult) {
	wsScope := storage.NormalizeWorkspaceScope(callerScopeID)
	authRoot, _ := o.resolveAuthoritativeDraftRoots(wsScope)
	wsPath := authRoot
	if wsScope != storage.GeneralWorkspaceID && strings.TrimSpace(callerWSPath) != "" {
		wsPath = callerWSPath
	}
	kickoff := strings.TrimSpace(req.Summary)
	for _, g := range req.CreateGroups {
		if g.Workflow != nil && strings.TrimSpace(g.Workflow.Goal) != "" {
			kickoff = strings.TrimSpace(g.Workflow.Goal)
			break
		}
	}
	draft, err := o.ProposeDraftFromTurn(tid, aid, CreateDraftPlanRequest{
		WorkspaceID:    wsScope,
		SourceThreadID: tid,
		Title:          req.Summary,
		KickoffPrompt:  kickoff,
		Payload: DraftPlanPayload{
			WorkspaceID:   wsScope,
			WorkspacePath: wsPath,
			Title:         req.Summary,
			Summary:       req.Summary,
			CreateAgents:  req.CreateAgents,
			CreateGroups:  req.CreateGroups,
		},
	})
	if err != nil {
		code := http.StatusBadRequest
		status := "invalid_plan"
		if errors.Is(err, storage.ErrDraftLimitReached) {
			code = http.StatusTooManyRequests
			status = "blocked_plan_limit"
		}
		auditID := o.appendAdminAudit(aid, callerName, tid, "apply_plan", req.Summary, status, nil, err.Error())
		return code, AdminApplyPlanResult{OK: false, Status: status, AuditID: auditID, Message: err.Error()}
	}
	auditID := o.appendAdminAudit(aid, callerName, tid, "apply_plan", req.Summary, "draft_created", map[string]any{
		"draftId":     draft.ID,
		"payloadHash": draft.PayloadHash,
	}, "")
	return http.StatusOK, AdminApplyPlanResult{
		OK:          true,
		Status:      "draft_created",
		AuditID:     auditID,
		DraftID:     draft.ID,
		PayloadHash: draft.PayloadHash,
		Message:     fmt.Sprintf("Non-user turn routed to immutable draft plan %s awaiting owner approval.", draft.ID),
	}
}

func (o *Orchestrator) validateDraftPath(wsScope, authRoot string, allowedRoots []string, raw string) error {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil
	}
	realPath, err := o.validateAdminWorkspacePath(trimmed)
	if err != nil {
		return err
	}
	normTarget := normalizeWorkspaceCompare(realPath)
	if wsScope == storage.GeneralWorkspaceID {
		normGeneral := normalizeWorkspaceCompare(o.generalWorkspacePath())
		if normGeneral == "" || normTarget != normGeneral {
			return fmt.Errorf("general workspace drafts may only target the general workspace directory")
		}
		return nil
	}
	normRoot := normalizeWorkspaceCompare(authRoot)
	if normRoot != "" && config.IsWithinRootCrossPlatform(normTarget, normRoot) {
		return nil
	}
	for _, ar := range allowedRoots {
		if normAR := normalizeWorkspaceCompare(ar); normAR != "" && config.IsWithinRootCrossPlatform(normTarget, normAR) {
			return nil
		}
	}
	return fmt.Errorf("target path %q is outside workspace %q", filepath.Base(normTarget), wsScope)
}

func (o *Orchestrator) validateDraftPayload(wsScope, authRoot string, allowedRoots []string, p *DraftPlanPayload) error {
	p.DeleteAgentIDs = dedupeTrimmedStrings(p.DeleteAgentIDs)
	p.DeleteGroupIDs = dedupeTrimmedStrings(p.DeleteGroupIDs)
	schedOps := len(p.UpsertSchedules) + len(p.ToggleSchedules)
	if len(p.CreateAgents) == 0 && len(p.UpdateAgents) == 0 && len(p.CreateGroups) == 0 && len(p.UpdateGroups) == 0 && len(p.DeleteAgentIDs) == 0 && len(p.DeleteGroupIDs) == 0 && schedOps == 0 {
		return fmt.Errorf("draft plan must include at least one agent, group, update, delete, or schedule action")
	}
	if len(p.CreateAgents) > AdminMaxCreateAgents || len(p.UpdateAgents) > AdminMaxUpdateAgents || len(p.CreateGroups) > AdminMaxCreateGroups ||
		len(p.UpdateGroups) > AdminMaxUpdateGroups || len(p.DeleteAgentIDs) > AdminMaxDeleteAgents || len(p.DeleteGroupIDs) > AdminMaxDeleteGroups || schedOps > AdminMaxSchedulesPerPlan {
		return fmt.Errorf("draft plan exceeds batch limits (max %d agents, %d update agents, %d groups, %d update groups, %d delete agents, %d delete groups, %d schedules)",
			AdminMaxCreateAgents, AdminMaxUpdateAgents, AdminMaxCreateGroups, AdminMaxUpdateGroups, AdminMaxDeleteAgents, AdminMaxDeleteGroups, AdminMaxSchedulesPerPlan)
	}
	if err := o.validateDraftPath(wsScope, authRoot, allowedRoots, p.WorkspacePath); err != nil {
		return err
	}
	clientRefs, err := o.validateDraftAgents(wsScope, authRoot, allowedRoots, p)
	if err != nil {
		return err
	}
	return o.validateDraftGroups(wsScope, authRoot, allowedRoots, p, clientRefs)
}

func (o *Orchestrator) validateDraftAgents(wsScope, authRoot string, allowedRoots []string, p *DraftPlanPayload) (map[string]bool, error) {
	clientRefs := map[string]bool{}
	for i := range p.CreateAgents {
		ag := &p.CreateAgents[i]
		ag.Name = strings.TrimSpace(ag.Name)
		ag.Role = strings.TrimSpace(ag.Role)
		if ag.Name == "" || ag.Role == "" {
			return nil, fmt.Errorf("createAgents[%d] requires name and role", i)
		}
		pm := strings.ToLower(strings.TrimSpace(ag.PermissionMode))
		switch pm {
		case "":
			ag.PermissionMode = string(protocol.PermissionAuto)
		case string(protocol.PermissionAuto), string(protocol.PermissionAsk), string(protocol.PermissionReadOnly):
			ag.PermissionMode = pm
		default:
			return nil, fmt.Errorf("createAgents[%d].permissionMode %q is invalid", i, ag.PermissionMode)
		}
		if strings.TrimSpace(ag.WorkspaceID) != "" && storage.NormalizeWorkspaceScope(ag.WorkspaceID) != wsScope {
			return nil, fmt.Errorf("createAgents[%d] targets another workspace", i)
		}
		ag.WorkspaceID = wsScope
		if strings.TrimSpace(ag.WorkspacePath) == "" {
			ag.WorkspacePath = p.WorkspacePath
		}
		if err := o.validateDraftPath(wsScope, authRoot, allowedRoots, ag.WorkspacePath); err != nil {
			return nil, err
		}
		if ref := strings.TrimSpace(ag.ClientRef); ref != "" {
			if clientRefs[ref] {
				return nil, fmt.Errorf("duplicate clientRef %q", ref)
			}
			clientRefs[ref] = true
		}
	}
	return clientRefs, nil
}

func (o *Orchestrator) validateDraftGroups(wsScope, authRoot string, allowedRoots []string, p *DraftPlanPayload, clientRefs map[string]bool) error {
	o.mu.Lock()
	defer o.mu.Unlock()
	for i := range p.CreateGroups {
		grp := &p.CreateGroups[i]
		grp.Name = strings.TrimSpace(grp.Name)
		if grp.Name == "" {
			return fmt.Errorf("createGroups[%d].name is required", i)
		}
		if _, err := resolveCreateGroupRunMode(*grp); err != nil {
			return fmt.Errorf("createGroups[%d].%w", i, err)
		}
		if strings.TrimSpace(grp.RunMode) != "" {
			grp.RunMode = strings.ToLower(strings.TrimSpace(grp.RunMode))
		}
		if strings.TrimSpace(grp.WorkspaceID) != "" && storage.NormalizeWorkspaceScope(grp.WorkspaceID) != wsScope {
			return fmt.Errorf("createGroups[%d] targets another workspace", i)
		}
		grp.WorkspaceID = wsScope
		if strings.TrimSpace(grp.WorkspacePath) == "" {
			grp.WorkspacePath = p.WorkspacePath
		}
		if err := o.validateDraftPath(wsScope, authRoot, allowedRoots, grp.WorkspacePath); err != nil {
			return err
		}
		if len(grp.MemberRefs) < 2 || len(grp.MemberRefs) > AdminMaxGroupMembers {
			return fmt.Errorf("createGroups[%d] must have 2-%d members", i, AdminMaxGroupMembers)
		}
		for _, ref := range grp.MemberRefs {
			ref = strings.TrimSpace(ref)
			if clientRefs[ref] {
				continue
			}
			ag, ok := o.agents[ref]
			if !ok || ag == nil {
				return fmt.Errorf("createGroups[%d] memberRef %q not found", i, ref)
			}
			if o.resolveAgentWorkspaceScopeLocked(ag) != wsScope {
				return fmt.Errorf("createGroups[%d] memberRef %q belongs to another workspace", i, ref)
			}
		}
	}
	return nil
}

// resolveCreateGroupRunMode determines a newly created group's run_mode without ever
// guessing from the group name:
//   - explicit "discussion" or "execution" is honored directly;
//   - any other non-empty value is rejected;
//   - when omitted, groups with explicit workflow configuration default to "execution",
//     and ordinary collaboration / brainstorming groups default to "discussion".
func resolveCreateGroupRunMode(rawGrp AdminCreateGroupInput) (string, error) {
	rm := strings.ToLower(strings.TrimSpace(rawGrp.RunMode))
	switch rm {
	case storage.RunModeDiscussion, storage.RunModeExecution:
		return rm, nil
	case "":
		if rawGrp.Workflow != nil && (len(rawGrp.Workflow.Steps) > 0 || strings.TrimSpace(rawGrp.Workflow.GateMode) != "" || strings.TrimSpace(rawGrp.Workflow.Goal) != "") {
			return storage.RunModeExecution, nil
		}
		return storage.RunModeDiscussion, nil
	default:
		return "", fmt.Errorf("runMode %q is invalid (must be %q or %q)", rawGrp.RunMode, storage.RunModeDiscussion, storage.RunModeExecution)
	}
}

func (o *Orchestrator) applyAdminGroupRunMode(threadID, runMode string) {
	if strings.TrimSpace(threadID) == "" || strings.TrimSpace(runMode) == "" {
		return
	}
	_ = o.SetThreadRunMode(threadID, runMode)
}
