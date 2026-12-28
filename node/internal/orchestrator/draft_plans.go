package orchestrator

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const DraftMaxOwnerNoteRunes = 500

var ErrOwnerNoteTooLong = errors.New("ownerNote exceeds maximum length of 500 characters")

// DraftPlanPayload is the immutable, hash-locked execution blueprint stored in draft_plans.payload_json.
type DraftPlanPayload struct {
	WorkspaceID   string                  `json:"workspaceId"`
	WorkspacePath string                  `json:"workspacePath"`
	Title         string                  `json:"title"`
	Summary       string                  `json:"summary"`
	CreateAgents  []AdminCreateAgentInput `json:"createAgents,omitempty"`
	CreateGroups  []AdminCreateGroupInput `json:"createGroups,omitempty"`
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
	CreatedGroups     []protocol.AdminCreatedGroupRef `json:"createdGroups,omitempty"`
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

// CreateDraftPlan validates workspace/permission invariants, locks SHA-256 payload_hash,
// enforces EvalMaxPendingDraftsPerSpace atomically, and broadcasts draft.created.
func (o *Orchestrator) CreateDraftPlan(req CreateDraftPlanRequest) (*storage.DraftPlanRow, error) {
	if o.store == nil {
		return nil, fmt.Errorf("store unavailable")
	}
	wsScope, wsPath := o.resolveEvalWorkspace(req.WorkspaceID, req.SourceThreadID)
	title := strings.TrimSpace(req.Title)
	if title == "" {
		title = strings.TrimSpace(req.Payload.Title)
	}
	if title == "" {
		return nil, fmt.Errorf("draft title is required")
	}

	payload := req.Payload
	payload.WorkspaceID = wsScope
	if strings.TrimSpace(payload.WorkspacePath) == "" {
		payload.WorkspacePath = wsPath
	}
	payload.Title = title
	if strings.TrimSpace(payload.Summary) == "" {
		payload.Summary = title
	}

	if err := o.validateDraftPayload(wsScope, wsPath, &payload); err != nil {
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

// ProposeDraftFromTurn routes non-user turns (hopCount > 0 or TriggerMode == "system")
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

func (o *Orchestrator) validateDraftPath(wsScope, normWSRoot, raw string) error {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil
	}
	norm := normalizeWorkspaceCompare(trimmed)
	if config.IsSensitiveDir(norm) || config.IsSensitiveLocalPath(norm) {
		return fmt.Errorf("target path %q is blocked by security policy", filepath.Base(norm))
	}
	if wsScope != storage.GeneralWorkspaceID && normWSRoot != "" && !config.IsWithinRootCrossPlatform(norm, normWSRoot) {
		return fmt.Errorf("target path %q is outside workspace %q", filepath.Base(norm), wsScope)
	}
	return nil
}

func (o *Orchestrator) validateDraftPayload(wsScope, wsPath string, p *DraftPlanPayload) error {
	if len(p.CreateAgents) == 0 && len(p.CreateGroups) == 0 {
		return fmt.Errorf("draft plan must include at least one agent or group")
	}
	if len(p.CreateAgents) > AdminMaxCreateAgents || len(p.CreateGroups) > AdminMaxCreateGroups {
		return fmt.Errorf("draft plan exceeds batch limits (max %d agents, max %d groups)", AdminMaxCreateAgents, AdminMaxCreateGroups)
	}
	normWSRoot := normalizeWorkspaceCompare(wsPath)
	if err := o.validateDraftPath(wsScope, normWSRoot, p.WorkspacePath); err != nil {
		return err
	}
	clientRefs, err := o.validateDraftAgents(wsScope, normWSRoot, p)
	if err != nil {
		return err
	}
	return o.validateDraftGroups(wsScope, normWSRoot, p, clientRefs)
}

func (o *Orchestrator) validateDraftAgents(wsScope, normWSRoot string, p *DraftPlanPayload) (map[string]bool, error) {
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
		if err := o.validateDraftPath(wsScope, normWSRoot, ag.WorkspacePath); err != nil {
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

func (o *Orchestrator) validateDraftGroups(wsScope, normWSRoot string, p *DraftPlanPayload, clientRefs map[string]bool) error {
	o.mu.Lock()
	defer o.mu.Unlock()
	for i := range p.CreateGroups {
		grp := &p.CreateGroups[i]
		grp.Name = strings.TrimSpace(grp.Name)
		if grp.Name == "" {
			return fmt.Errorf("createGroups[%d].name is required", i)
		}
		if strings.TrimSpace(grp.WorkspaceID) != "" && storage.NormalizeWorkspaceScope(grp.WorkspaceID) != wsScope {
			return fmt.Errorf("createGroups[%d] targets another workspace", i)
		}
		grp.WorkspaceID = wsScope
		if strings.TrimSpace(grp.WorkspacePath) == "" {
			grp.WorkspacePath = p.WorkspacePath
		}
		if err := o.validateDraftPath(wsScope, normWSRoot, grp.WorkspacePath); err != nil {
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

// ApproveDraftPlan verifies draft_id + payload_hash + status='pending', commits agents, groups,
// initial task_runs, and draft approved status in ONE SQLite transaction, then asynchronously
// dispatches kickoffPrompt at most once via CAS (kickoff_dispatched=1).
func (o *Orchestrator) ApproveDraftPlan(ctx context.Context, req ApproveDraftPlanRequest) (*ApproveDraftPlanResult, error) {
	if o.store == nil {
		return nil, fmt.Errorf("store unavailable")
	}
	draftID := strings.TrimSpace(req.DraftID)
	expectedHash := strings.TrimSpace(req.PayloadHash)
	if draftID == "" || expectedHash == "" {
		return nil, fmt.Errorf("draftId and payloadHash are required")
	}
	ownerNote := strings.TrimSpace(req.OwnerNote)
	if utf8.RuneCountInString(ownerNote) > DraftMaxOwnerNoteRunes {
		return nil, ErrOwnerNoteTooLong
	}

	draft, err := o.store.GetDraftPlanByID(draftID)
	if err != nil {
		return nil, err
	}
	if draft == nil {
		return nil, storage.ErrDraftNotFound
	}
	if strings.TrimSpace(req.WorkspaceID) != "" && storage.NormalizeWorkspaceScope(req.WorkspaceID) != draft.WorkspaceID {
		return nil, fmt.Errorf("draft belongs to another workspace")
	}
	if draft.Status != storage.DraftStatusPending {
		return nil, storage.ErrDraftAlreadyDecided
	}
	if subtle.ConstantTimeCompare([]byte(draft.PayloadHash), []byte(expectedHash)) != 1 ||
		subtle.ConstantTimeCompare([]byte(sha256HexString(draft.PayloadJSON)), []byte(draft.PayloadHash)) != 1 {
		return nil, storage.ErrDraftHashMismatch
	}

	var payload DraftPlanPayload
	if err := json.Unmarshal([]byte(draft.PayloadJSON), &payload); err != nil {
		return nil, fmt.Errorf("corrupt draft payload: %w", err)
	}
	if err := o.validateDraftPayload(draft.WorkspaceID, payload.WorkspacePath, &payload); err != nil {
		return nil, err
	}

	built, err := o.prepareDraftApprovalEntities(draft, payload, ownerNote)
	if err != nil {
		return nil, err
	}

	// Step 1: Atomic single SQLite transaction (agents + threads + messages + task_runs + draft approved).
	if err := o.store.CommitDraftPlanApprovalTx(ctx, built.txInput); err != nil {
		return nil, err
	}

	// Step 2: Hydrate committed records into Orchestrator memory & emit state events.
	o.hydrateCommittedDraftEntities(built)

	// Step 3: Post-commit idempotent CAS dispatch of kickoffPrompt (zero second LLM planning step).
	kickoffDispatched := false
	if built.createdGroupID != "" {
		claimed, cerr := o.store.ClaimDraftKickoffDispatch(draft.ID, draft.WorkspaceID)
		if cerr == nil && claimed {
			kickoffDispatched = true
			finalKickoff := buildDraftKickoffText(draft.KickoffPrompt, ownerNote)
			if finalKickoff != "" {
				groupID := built.createdGroupID
				o.spawnBG(func() {
					runCtx, cancel := o.withBaseContext(ctx)
					defer cancel()
					o.dispatchDraftKickoff(runCtx, groupID, finalKickoff)
				})
			}
		}
	}

	o.MarkSyncDirty()
	return &ApproveDraftPlanResult{
		DraftID:           draft.ID,
		WorkspaceID:       draft.WorkspaceID,
		CreatedGroupID:    built.createdGroupID,
		CreatedAgents:     built.createdAgents,
		CreatedGroups:     built.createdGroups,
		CreatedTaskIDs:    built.createdTaskIDs,
		KickoffDispatched: kickoffDispatched,
	}, nil
}

type preparedDraftApproval struct {
	txInput        storage.DraftApprovalTxInput
	memAgents      []*AgentRecord
	memThreads     []*ThreadRecord
	createdGroupID string
	createdAgents  []protocol.AdminCreatedAgentRef
	createdGroups  []protocol.AdminCreatedGroupRef
	createdTaskIDs []string
}

func (o *Orchestrator) snapshotDraftDefaults() (protocol.EngineID, map[string]string) {
	o.mu.Lock()
	defer o.mu.Unlock()
	defaultEng := o.pickBestReadyEngineLocked()
	if defaultEng == "" {
		if order := o.deterministicDriverOrderLocked(); len(order) > 0 {
			defaultEng = order[0]
		}
	}
	if defaultEng == "" {
		defaultEng = protocol.EngineAntigravity
	}
	existingNames := make(map[string]string, len(o.agents))
	for id, ag := range o.agents {
		if ag != nil {
			existingNames[id] = ag.Name
		}
	}
	return defaultEng, existingNames
}

func (o *Orchestrator) prepareDraftApprovalEntities(draft *storage.DraftPlanRow, payload DraftPlanPayload, ownerNote string) (*preparedDraftApproval, error) {
	now := time.Now().UnixMilli()
	out := &preparedDraftApproval{
		txInput: storage.DraftApprovalTxInput{
			DraftID:      draft.ID,
			WorkspaceID:  draft.WorkspaceID,
			ExpectedHash: draft.PayloadHash,
			OwnerNote:    ownerNote,
			DecidedAt:    now,
		},
	}
	defaultEng, existingNames := o.snapshotDraftDefaults()
	refToAgentID := o.prepareDraftAgents(out, draft, payload, defaultEng, existingNames, now)
	if err := o.prepareDraftGroups(out, draft, payload, refToAgentID, existingNames, now); err != nil {
		return nil, err
	}
	out.txInput.CreatedGroupID = out.createdGroupID
	return out, nil
}

func (o *Orchestrator) prepareDraftAgents(
	out *preparedDraftApproval,
	draft *storage.DraftPlanRow,
	payload DraftPlanPayload,
	defaultEng protocol.EngineID,
	existingNames map[string]string,
	now int64,
) map[string]string {
	refToAgentID := map[string]string{}
	for _, rawAg := range payload.CreateAgents {
		aid := fmt.Sprintf("a_%d_%d", now, o.seq.Add(1))
		eng := protocol.EngineID(strings.TrimSpace(rawAg.Engine))
		if eng == "" {
			eng = defaultEng
		}
		pm := normalizeAgentPerm(protocol.PermissionMode(rawAg.PermissionMode))
		wsPath := o.resolveWorkspacePath(firstNonEmpty(rawAg.WorkspacePath, payload.WorkspacePath))
		normProfile := protocol.NormalizeAgentProfile(rawAg.Profile)
		profJSON := ""
		if normProfile != nil {
			if b, err := json.Marshal(normProfile); err == nil {
				profJSON = string(b)
			}
		}
		ag := &AgentRecord{
			ID: aid, Name: rawAg.Name, Role: rawAg.Role, Engine: eng,
			WorkspacePath: wsPath, PermissionMode: pm, Status: "idle", Profile: normProfile,
		}
		welcomeText := fmt.Sprintf("你好，我是%s（%s）。已按拍板草案就位。", rawAg.Name, rawAg.Role)
		dmID := "dm-" + aid
		dmMsg := MessageRecord{From: aid, Engine: eng, Text: welcomeText, TS: now}
		dmThread := &ThreadRecord{
			ID: dmID, Type: "dm", Name: rawAg.Name, AgentID: aid,
			WorkspaceID: draft.WorkspaceID, WorkspacePath: wsPath,
			NativeRefs: map[string]string{}, SyncedCounts: map[string]int{},
			Messages: []MessageRecord{dmMsg},
		}
		out.memAgents = append(out.memAgents, ag)
		out.memThreads = append(out.memThreads, dmThread)
		out.txInput.Agents = append(out.txInput.Agents, storage.AgentRow{
			ID: aid, Name: ag.Name, Role: ag.Role, Engine: string(ag.Engine),
			WorkspacePath: ag.WorkspacePath, PermissionMode: string(ag.PermissionMode),
			Status: ag.Status, ProfileJSON: profJSON, TrustedRelayTargetsJSON: "[]",
		})
		out.txInput.Threads = append(out.txInput.Threads, storage.ThreadRow{
			ID: dmID, Type: "dm", Name: ag.Name, AgentID: aid,
			WorkspaceID: draft.WorkspaceID, WorkspacePath: wsPath,
			NativeRefs: map[string]string{}, SyncedCounts: map[string]int{},
		})
		out.txInput.Messages = append(out.txInput.Messages, storage.MessageRow{
			ThreadID: dmID, From: aid, Engine: string(eng), Text: welcomeText, TS: now,
		})
		out.createdAgents = append(out.createdAgents, protocol.AdminCreatedAgentRef{
			ClientRef: rawAg.ClientRef, AgentID: aid, ThreadID: dmID, Name: ag.Name, Role: ag.Role,
		})
		existingNames[aid] = ag.Name
		if ref := strings.TrimSpace(rawAg.ClientRef); ref != "" {
			refToAgentID[ref] = aid
		}
	}
	return refToAgentID
}

func (o *Orchestrator) prepareDraftGroups(
	out *preparedDraftApproval,
	draft *storage.DraftPlanRow,
	payload DraftPlanPayload,
	refToAgentID, existingNames map[string]string,
	now int64,
) error {
	resolveRef := func(ref string) string {
		ref = strings.TrimSpace(ref)
		if id, ok := refToAgentID[ref]; ok {
			return id
		}
		return ref
	}
	for _, rawGrp := range payload.CreateGroups {
		memberIDs := make([]string, 0, len(rawGrp.MemberRefs))
		seen := map[string]bool{}
		for _, r := range rawGrp.MemberRefs {
			id := resolveRef(r)
			if id != "" && !seen[id] {
				seen[id] = true
				memberIDs = append(memberIDs, id)
			}
		}
		if len(memberIDs) < 2 {
			return fmt.Errorf("group %q has fewer than 2 valid members", rawGrp.Name)
		}
		leadID := resolveRef(rawGrp.LeadRef)
		if leadID == "" || !seen[leadID] {
			leadID = memberIDs[0]
		}
		gWS := o.resolveWorkspacePath(firstNonEmpty(rawGrp.WorkspacePath, payload.WorkspacePath))
		gid := fmt.Sprintf("g_%d_%d", now, o.seq.Add(1))
		leadName := firstNonEmpty(existingNames[leadID], leadID)
		sysText := fmt.Sprintf("群聊已按拍板草案自动组建，%s 担任组长。", leadName)
		sysMsg := MessageRecord{From: "system", Text: sysText, TS: now}

		grpThread := &ThreadRecord{
			ID: gid, Type: "group", Name: rawGrp.Name, Members: memberIDs, LeadAgentID: leadID,
			WorkspaceID: draft.WorkspaceID, WorkspacePath: gWS,
			NativeRefs: map[string]string{}, SyncedCounts: map[string]int{},
			RunMode: storage.RunModeExecution, RunStatus: storage.RunStatusIdle,
			Messages: []MessageRecord{sysMsg},
		}
		out.memThreads = append(out.memThreads, grpThread)
		out.txInput.Threads = append(out.txInput.Threads, storage.ThreadRow{
			ID: gid, Type: "group", Name: rawGrp.Name, Members: memberIDs, LeadAgentID: leadID,
			WorkspaceID: draft.WorkspaceID, WorkspacePath: gWS,
			NativeRefs: map[string]string{}, SyncedCounts: map[string]int{},
		})
		out.txInput.Messages = append(out.txInput.Messages, storage.MessageRow{
			ThreadID: gid, From: "system", Text: sysText, TS: now,
		})
		taskID := fmt.Sprintf("task_%d_%d", now, o.seq.Add(1))
		out.txInput.TaskRuns = append(out.txInput.TaskRuns, storage.TaskRunRow{
			ID: taskID, WorkspaceID: draft.WorkspaceID, ThreadID: gid,
			Title: draft.Title, Stage: "kickoff", OwnerAgentID: leadID,
			Status: storage.TaskStatusQueued, MaxBounces: storage.DefaultTaskMaxBounces,
			Summary: payload.Summary, UpdatedAt: now, CreatedAt: now,
		})
		out.createdTaskIDs = append(out.createdTaskIDs, taskID)
		out.createdGroups = append(out.createdGroups, protocol.AdminCreatedGroupRef{
			ThreadID: gid, Name: rawGrp.Name, MemberCount: len(memberIDs),
		})
		if out.createdGroupID == "" {
			out.createdGroupID = gid
		}
	}
	return nil
}

func (o *Orchestrator) hydrateCommittedDraftEntities(built *preparedDraftApproval) {
	o.mu.Lock()
	for _, ag := range built.memAgents {
		o.agents[ag.ID] = ag
	}
	for _, th := range built.memThreads {
		o.threads[th.ID] = th
	}
	o.mu.Unlock()

	for _, ag := range built.memAgents {
		if dm := o.getThread("dm-" + ag.ID); dm != nil {
			o.sendEnv("agent.created", dm.ID, ag.ID, map[string]any{"agent": ag, "thread": dm, "source": "draft_plan"})
		}
	}
	for _, th := range built.memThreads {
		if th.Type == "group" {
			o.sendEnv("group.created", th.ID, "", map[string]any{"thread": th, "source": "draft_plan"})
		}
	}
	for _, tr := range built.txInput.TaskRuns {
		o.sendEnv("task.updated", tr.ThreadID, tr.OwnerAgentID, map[string]any{"task": tr})
	}
	if updated, err := o.store.GetDraftPlan(built.txInput.DraftID, built.txInput.WorkspaceID); err == nil && updated != nil {
		o.sendEnv("draft.updated", updated.SourceThreadID, "", map[string]any{"draft": updated})
	}
}

func buildDraftKickoffText(kickoffPrompt, ownerNote string) string {
	base := strings.TrimSpace(kickoffPrompt)
	note := strings.TrimSpace(ownerNote)
	if base == "" && note == "" {
		return ""
	}
	if note == "" {
		return base
	}
	if base == "" {
		return "【老板开工指示】\n" + note
	}
	return base + "\n\n【老板补充说明】\n" + note
}

func (o *Orchestrator) dispatchDraftKickoff(ctx context.Context, groupID, prompt string) {
	th := o.getThread(groupID)
	if th == nil {
		return
	}
	o.appendMessage(groupID, MessageRecord{
		From: "system",
		Text: prompt,
		TS:   time.Now().UnixMilli(),
	})
	o.sendEnv("agent.event", groupID, "", map[string]any{
		"kind":    "system.notice",
		"message": prompt,
	})
	recipients := o.ResolveRecipients(groupID, prompt)
	if len(recipients) == 0 {
		return
	}
	thMu := o.getThreadTurnMutex(groupID)
	thMu.Lock()
	defer thMu.Unlock()
	turnCtx, cancel := context.WithCancel(ctx)
	gen := o.setTurnCancel(groupID, cancel)
	defer func() {
		cancel()
		o.clearTurnCancelIfMatch(groupID, gen)
	}()
	o.dispatchChainWithMeta(turnCtx, groupID, prompt, recipients, 0, nil, nil, a2aTurnMeta{
		TriggerMode: TriggerModeSystem,
		HopCount:    1,
	})
}

// RejectDraftPlan marks a pending draft plan as rejected.
func (o *Orchestrator) RejectDraftPlan(draftID, workspaceID, ownerNote string) error {
	if o.store == nil {
		return fmt.Errorf("store unavailable")
	}
	draftID = strings.TrimSpace(draftID)
	if draftID == "" {
		return fmt.Errorf("draftId is required")
	}
	note := strings.TrimSpace(ownerNote)
	if utf8.RuneCountInString(note) > DraftMaxOwnerNoteRunes {
		return ErrOwnerNoteTooLong
	}
	draft, err := o.store.GetDraftPlanByID(draftID)
	if err != nil {
		return err
	}
	if draft == nil {
		return storage.ErrDraftNotFound
	}
	if strings.TrimSpace(workspaceID) != "" && storage.NormalizeWorkspaceScope(workspaceID) != draft.WorkspaceID {
		return fmt.Errorf("draft belongs to another workspace")
	}
	ok, err := o.store.RejectDraftPlan(draftID, draft.WorkspaceID, note, time.Now().UnixMilli())
	if err != nil {
		return err
	}
	if !ok {
		return storage.ErrDraftAlreadyDecided
	}
	if updated, err := o.store.GetDraftPlan(draftID, draft.WorkspaceID); err == nil && updated != nil {
		o.sendEnv("draft.updated", updated.SourceThreadID, "", map[string]any{"draft": updated})
	}
	return nil
}
