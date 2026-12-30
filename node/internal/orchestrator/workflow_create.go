package orchestrator

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

// persistThreadLocked saves a ThreadRecord to SQLite while preserving WorkflowJSON.
// Caller must hold o.mu.
func (o *Orchestrator) persistThreadLocked(t *ThreadRecord) {
	if t != nil {
		o.cacheThreadWorkspaceKeyLocked(t)
	}
	if o.store == nil || t == nil {
		return
	}
	_ = o.store.SaveThread(storage.ThreadRow{
		ID:                  t.ID,
		Type:                t.Type,
		Name:                t.Name,
		AgentID:             t.AgentID,
		Members:             t.Members,
		LeadAgentID:         t.LeadAgentID,
		WorkspaceID:         t.WorkspaceID,
		WorkspacePath:       t.WorkspacePath,
		NativeRefs:          t.NativeRefs,
		SyncedCounts:        t.SyncedCounts,
		SourceSessionID:     t.SourceSessionID,
		WorkflowJSON:        protocol.MarshalWorkflowState(t.Workflow),
		RelayMaxTurns:       t.RelayMaxTurns,
		RelayCheckpointJSON: protocol.MarshalRelayCheckpoint(t.RelayCheckpoint),
	})
}

func (o *Orchestrator) isWorkflowThread(threadID string) bool {
	o.mu.Lock()
	defer o.mu.Unlock()
	th, ok := o.threads[threadID]
	return ok && th != nil && th.Type == "group" && th.Workflow != nil && len(th.Workflow.Steps) >= 2
}

func resetWorkflowToIdle(wf *protocol.WorkflowState) {
	if wf == nil {
		return
	}
	wf.Status = protocol.WorkflowStatusIdle
	wf.Goal = ""
	wf.CurrentStepIndex = 0
	wf.BlockedReason = ""
	wf.BlockedDraftSummary = ""
	for i := range wf.Steps {
		wf.Steps[i].Status = protocol.WorkflowStepPending
		wf.Steps[i].BounceCount = 0
		wf.Steps[i].LastRejectReason = ""
		wf.Steps[i].Deliverables = []protocol.WorkflowDeliverable{}
	}
	wf.UpdatedAt = time.Now().UnixMilli()
}

func (o *Orchestrator) handleCreateGroupWithWorkflow(body map[string]any, name string, members []string, leadID, wsPath string) {
	rawWf, err := json.Marshal(body["workflow"])
	if err != nil {
		o.emitGroupCreateFailed("invalid_workflow_steps", "自动化项目群步骤配置无效，请检查后重试。")
		return
	}
	var wfIn workflowCreateInput
	if err := json.Unmarshal(rawWf, &wfIn); err != nil || len(wfIn.Steps) < minWorkflowSteps {
		o.emitGroupCreateFailed("invalid_workflow_steps", "自动化项目群至少需要配置 2 个执行步骤。")
		return
	}
	var autoHires []workflowAutoHireInput
	if rawHires, ok := body["autoHirePresets"]; ok && rawHires != nil {
		if b, merr := json.Marshal(rawHires); merr == nil {
			_ = json.Unmarshal(b, &autoHires)
		}
	}
	o.CreateGroupWithWorkflow(name, members, leadID, wsPath, wfIn, autoHires)
}

func (o *Orchestrator) findExistingAgentForPreset(presetID, presetName string) string {
	o.mu.Lock()
	defer o.mu.Unlock()
	pid := strings.TrimSpace(presetID)
	pName := strings.ToLower(strings.TrimSpace(presetName))
	if pid != "" {
		for _, a := range o.agents {
			if a != nil && a.Profile != nil && strings.TrimSpace(a.Profile.PresetID) == pid {
				return a.ID
			}
		}
	}
	if pName != "" {
		for _, a := range o.agents {
			if a != nil && strings.ToLower(strings.TrimSpace(a.Name)) == pName {
				return a.ID
			}
		}
	}
	return ""
}

func (o *Orchestrator) autoHireWorkflowPresets(autoHires []workflowAutoHireInput, wsPath string) (map[string]string, bool, bool) {
	presetToAgent := map[string]string{}
	needsAutoHire := false
	for _, hire := range autoHires {
		if pid := strings.TrimSpace(hire.PresetID); pid != "" && o.findExistingAgentForPreset(pid, hire.Name) == "" {
			needsAutoHire = true
			break
		}
	}
	if needsAutoHire {
		o.mu.Lock()
		noReadyEngine := len(o.drivers) == 0 || (len(o.lastEngines) > 0 && o.pickBestReadyEngineLocked() == "")
		o.mu.Unlock()
		if noReadyEngine {
			o.emitGroupCreateFailed("no_ready_engine", "当前电脑没有就绪的 AI 模型引擎，请先配置引擎后再自动入职。")
			return nil, false, false
		}
	}

	autoHiredAny := false
	for _, hire := range autoHires {
		pid := strings.TrimSpace(hire.PresetID)
		if pid == "" {
			continue
		}
		if existingID := o.findExistingAgentForPreset(pid, hire.Name); existingID != "" {
			presetToAgent[pid] = existingID
			continue
		}
		prof := protocol.NormalizeAgentProfile(hire.Profile)
		if prof == nil {
			prof = &protocol.AgentProfile{PresetID: pid}
		} else if prof.PresetID == "" {
			prof.PresetID = pid
		}
		created := o.CreateAgentWithOptions(CreateAgentOptions{
			Name: strings.TrimSpace(hire.Name), Role: strings.TrimSpace(hire.Role),
			WorkspacePath: strings.TrimSpace(wsPath), Profile: prof,
			Greeting: strings.TrimSpace(hire.Greeting), SilentAutoHire: true,
		})
		if created == nil {
			if autoHiredAny {
				o.MarkSyncDirty()
			}
			o.emitGroupCreateFailed("auto_hire_failed", "自动入职精选员工失败，请检查引擎状态后重试。")
			return nil, autoHiredAny, false
		}
		autoHiredAny = true
		presetToAgent[pid] = created.ID
	}
	return presetToAgent, autoHiredAny, true
}

func (o *Orchestrator) resolveWorkflowStepAgentLocked(st workflowStepCreateInput, presetToAgent map[string]string) string {
	aid, pid := strings.TrimSpace(st.AgentID), strings.TrimSpace(st.PresetID)
	if aid != "" || pid == "" {
		return aid
	}
	if mapped := presetToAgent[pid]; mapped != "" {
		return mapped
	}
	for _, a := range o.agents {
		if a != nil && a.Profile != nil && strings.TrimSpace(a.Profile.PresetID) == pid {
			return a.ID
		}
	}
	return ""
}

func (o *Orchestrator) buildWorkflowStepsAndMembersLocked(wfIn workflowCreateInput, members []string, presetToAgent map[string]string) ([]protocol.WorkflowStep, []string, map[string]bool, int) {
	validMembers := make([]string, 0, len(wfIn.Steps)+len(members))
	seenMember := map[string]bool{}
	addMember := func(aid string) {
		aid = strings.TrimSpace(aid)
		if aid == "" || seenMember[aid] {
			return
		}
		if _, ok := o.agents[aid]; ok {
			seenMember[aid] = true
			validMembers = append(validMembers, aid)
		}
	}

	steps := make([]protocol.WorkflowStep, 0, len(wfIn.Steps))
	for i, st := range wfIn.Steps {
		aid := o.resolveWorkflowStepAgentLocked(st, presetToAgent)
		if _, exists := o.agents[aid]; !exists {
			return nil, nil, nil, i + 1
		}
		addMember(aid)
		stepID := strings.TrimSpace(st.StepID)
		if stepID == "" {
			stepID = fmt.Sprintf("step_%d", i+1)
		}
		title := strings.TrimSpace(st.Title)
		if title == "" {
			title = fmt.Sprintf("步骤 %d", i+1)
		}
		var rejectIdx *int
		if st.IsReviewStep && i > 0 {
			idx := i - 1
			if st.RejectTargetStepIndex != nil && *st.RejectTargetStepIndex >= 0 && *st.RejectTargetStepIndex < i {
				idx = *st.RejectTargetStepIndex
			}
			rejectIdx = &idx
		}
		steps = append(steps, protocol.WorkflowStep{
			StepID: stepID, Title: truncateRunesWorkflow(title, 64), AgentID: aid,
			PresetID: strings.TrimSpace(st.PresetID), IsReviewStep: st.IsReviewStep && i > 0,
			RejectTargetStepIndex: rejectIdx, Status: protocol.WorkflowStepPending,
			BounceCount: 0, Deliverables: []protocol.WorkflowDeliverable{},
		})
	}
	for _, mid := range members {
		addMember(mid)
	}
	return steps, validMembers, seenMember, 0
}

func (o *Orchestrator) resolveWorkflowGroupMetaLocked(name, leadID, wsPath string, validMembers []string, seenMember map[string]bool) (string, string, string, string) {
	if leadID == "" || !seenMember[leadID] {
		leadID = validMembers[0]
	}
	if strings.TrimSpace(name) == "" {
		names := make([]string, 0, len(validMembers))
		for _, mid := range validMembers {
			if a := o.agents[mid]; a != nil {
				names = append(names, a.Name)
			}
		}
		name = strings.Join(names, "、")
	}
	ws := o.defaultWorkspace
	if strings.TrimSpace(wsPath) != "" {
		ws = strings.TrimSpace(wsPath)
	} else if leadAgent, ok := o.agents[leadID]; ok && leadAgent.WorkspacePath != "" {
		ws = leadAgent.WorkspacePath
	}
	ws, _ = o.ensureValidWorkspacePath(ws)
	return name, leadID, ws, o.lookupWorkspaceID(ws)
}

// CreateGroupWithWorkflow atomically auto-hires any missing curated presets (idempotently)
// and creates an automated project group persisted with workflow_json.
func (o *Orchestrator) CreateGroupWithWorkflow(name string, members []string, leadID, wsPath string, wfIn workflowCreateInput, autoHires []workflowAutoHireInput) *ThreadRecord {
	suppressFailEvent := strings.TrimSpace(wfIn.Source) == "platform_admin"
	emitFail := func(code, msg string) {
		if !suppressFailEvent {
			o.emitGroupCreateFailed(code, msg)
		}
	}
	if len(wfIn.Steps) < minWorkflowSteps {
		emitFail("invalid_workflow_steps", "自动化项目群至少需要配置 2 个执行步骤。")
		return nil
	}
	if len(wfIn.Steps) > maxWorkflowSteps {
		emitFail("invalid_workflow_steps", "自动化项目群最多支持 5 个步骤，请精简后再试。")
		return nil
	}

	// 1. Idempotently auto-hire any missing curated employees required by the template.
	presetToAgent, autoHiredAny, ok := o.autoHireWorkflowPresets(autoHires, wsPath)
	if !ok {
		return nil
	}

	// 2. Bind steps to verified existing/newly-hired agent IDs and assemble deduplicated member list.
	o.mu.Lock()
	steps, validMembers, seenMember, missingStepNum := o.buildWorkflowStepsAndMembersLocked(wfIn, members, presetToAgent)
	if missingStepNum > 0 || len(validMembers) < 2 || len(steps) < minWorkflowSteps {
		o.mu.Unlock()
		if autoHiredAny {
			o.MarkSyncDirty()
		}
		if missingStepNum > 0 {
			emitFail("member_not_found", fmt.Sprintf("第 %d 步指定的成员不存在或已被移除，请重新选择。", missingStepNum))
		} else {
			emitFail("insufficient_members", "自动化项目群至少需要 2 位不同的团队成员。")
		}
		return nil
	}

	name, leadID, ws, wsID := o.resolveWorkflowGroupMetaLocked(name, leadID, wsPath, validMembers, seenMember)
	now := time.Now().UnixMilli()
	maxBounces := wfIn.MaxBounces
	if maxBounces < 1 {
		maxBounces = 2
	} else if maxBounces > 5 {
		maxBounces = 5
	}
	wfState := protocol.NormalizeWorkflowState(&protocol.WorkflowState{
		TemplateID: strings.TrimSpace(wfIn.TemplateID), GateMode: protocol.NormalizeWorkflowGateMode(wfIn.GateMode),
		Status: protocol.WorkflowStatusIdle, Goal: truncateRunesWorkflow(strings.TrimSpace(wfIn.Goal), 300),
		CurrentStepIndex: 0, MaxBounces: maxBounces, ActiveRound: 0, Steps: steps, UpdatedAt: now,
	})

	id := fmt.Sprintf("g_%d", time.Now().UnixNano())
	for _, exists := o.threads[id]; exists; _, exists = o.threads[id] {
		id = fmt.Sprintf("g_%d_%d", time.Now().UnixNano(), o.seq.Add(1))
	}
	t := &ThreadRecord{
		ID: id, Type: "group", Name: strings.TrimSpace(name), Members: validMembers, LeadAgentID: leadID,
		WorkspaceID: wsID, WorkspacePath: ws, NativeRefs: map[string]string{}, SyncedCounts: map[string]int{},
		Workflow: wfState, Messages: []MessageRecord{},
	}
	o.threads[id] = t
	o.persistThreadLocked(t)
	threadSnap := *t
	threadSnap.Workflow = protocol.CloneWorkflowState(t.Workflow)
	isGit := isGitRepoDir(t.WorkspacePath)
	threadSnap.IsGitRepo = &isGit
	o.mu.Unlock()

	o.MarkSyncDirty()
	body := map[string]any{"thread": &threadSnap}
	if src := strings.TrimSpace(wfIn.Source); src != "" {
		body["source"] = src
	}
	o.sendEnv("group.created", t.ID, "", body)
	return t
}

func (o *Orchestrator) broadcastWorkflowUpdated(threadID string, wf *protocol.WorkflowState, metaUpdates []workflowMessageMetaUpdate) {
	body := map[string]any{"threadId": threadID, "workflow": protocol.CloneWorkflowState(wf)}
	if len(metaUpdates) > 0 {
		body["messageMetaUpdates"] = metaUpdates
	}
	o.sendEnv("workflow.updated", threadID, "", body)
	o.syncThreadRunFromWorkflow(threadID, wf)
}

func (o *Orchestrator) SetWorkflowGateMode(threadID string, mode protocol.WorkflowGateMode) {
	threadID = strings.TrimSpace(threadID)
	if threadID == "" {
		return
	}
	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok || th == nil || th.Workflow == nil {
		o.mu.Unlock()
		return
	}
	th.Workflow.GateMode = protocol.NormalizeWorkflowGateMode(mode)
	th.Workflow.UpdatedAt = time.Now().UnixMilli()
	o.persistThreadLocked(th)
	snap := protocol.CloneWorkflowState(th.Workflow)
	o.mu.Unlock()

	o.MarkSyncDirty()
	o.broadcastWorkflowUpdated(threadID, snap, nil)
}
