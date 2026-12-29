package orchestrator

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/genesis"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) processGenesisBatchItem(
	jobCtx context.Context, mgr *genesisBatchManager, st *adminGenesisBatchState, idx int,
) {
	// Acquire Orchestrator-wide global semaphore (cap = GenesisBatchMaxConcurrency = 2)
	// so N concurrent batch jobs never exceed 2 active forge invocations globally.
	select {
	case mgr.sem <- struct{}{}:
		defer func() { <-mgr.sem }()
	case <-jobCtx.Done():
		now := time.Now().UnixMilli()
		mgr.mu.Lock()
		st.job.Items[idx].Status, st.job.Items[idx].FinishedAt = GenesisItemStatusCancelled, now
		st.job.Cancelled++
		st.job.UpdatedAt = now
		snap := cloneBatchJob(st.job)
		mgr.mu.Unlock()
		o.syncGenesisBatchTaskRun(snap)
		return
	}

	now := time.Now().UnixMilli()
	if jobCtx.Err() != nil {
		mgr.mu.Lock()
		st.job.Items[idx].Status, st.job.Items[idx].FinishedAt = GenesisItemStatusCancelled, now
		st.job.Cancelled++
		st.job.UpdatedAt = now
		snap := cloneBatchJob(st.job)
		mgr.mu.Unlock()
		o.syncGenesisBatchTaskRun(snap)
		return
	}

	mgr.mu.Lock()
	mgr.activeItems++
	st.job.Running++
	st.job.Status = GenesisJobStatusRunning
	st.job.Items[idx].Status, st.job.Items[idx].StartedAt = GenesisItemStatusRunning, now
	st.job.UpdatedAt = now
	startSnap := cloneBatchJob(st.job)
	mgr.mu.Unlock()
	o.syncGenesisBatchTaskRun(startSnap)

	res := o.forgeGenesisBatchItem(jobCtx, mgr, st, idx)
	doneAt := time.Now().UnixMilli()
	res.StartedAt, res.FinishedAt = now, doneAt

	mgr.mu.Lock()
	if mgr.activeItems > 0 {
		mgr.activeItems--
	}
	if st.job.Running > 0 {
		st.job.Running--
	}
	st.job.Items[idx] = res
	switch res.Status {
	case GenesisItemStatusCompleted:
		st.job.Completed++
	case GenesisItemStatusCancelled:
		st.job.Cancelled++
	default:
		st.job.Failed++
	}
	st.job.UpdatedAt = doneAt
	progressSnap := cloneBatchJob(st.job)
	mgr.mu.Unlock()
	o.syncGenesisBatchTaskRun(progressSnap)
}

func buildBatchGenesisPrompt(item AdminGenesisBatchItem) string {
	var parts []string
	if p := strings.TrimSpace(item.Prompt); p != "" {
		parts = append(parts, p)
	}
	joined := strings.Join(parts, " ")
	if r := strings.TrimSpace(item.Role); r != "" && !strings.Contains(joined, r) {
		parts = append(parts, "Role: "+r)
	}
	if g := strings.TrimSpace(item.Goal); g != "" && !strings.Contains(joined, g) {
		parts = append(parts, "Goal: "+g)
	}
	if n := strings.TrimSpace(item.Name); n != "" {
		parts = append(parts, "Name: "+n+" (must keep this exact name)")
	}
	return strings.Join(parts, "\n")
}

func (st *adminGenesisBatchState) snapshotReservedNamesExcluding(ownExplicitName string) []string {
	if st == nil {
		return nil
	}
	own := strings.TrimSpace(ownExplicitName)
	st.reservedMu.Lock()
	out := make([]string, 0, len(st.reservedNames))
	for name := range st.reservedNames {
		if own != "" && strings.EqualFold(name, own) {
			continue
		}
		out = append(out, name)
	}
	st.reservedMu.Unlock()
	return out
}

func (st *adminGenesisBatchState) claimReservedName(name string) {
	if st == nil {
		return
	}
	clean := strings.TrimSpace(name)
	if clean == "" {
		return
	}
	st.reservedMu.Lock()
	if st.reservedNames == nil {
		st.reservedNames = make(map[string]struct{})
	}
	st.reservedNames[clean] = struct{}{}
	st.reservedMu.Unlock()
}

func (o *Orchestrator) listBatchExistingNames(st *adminGenesisBatchState, ownExplicitName string) []string {
	existing := o.listExistingAgentNames()
	reserved := st.snapshotReservedNamesExcluding(ownExplicitName)
	if len(reserved) == 0 {
		return existing
	}
	out := make([]string, 0, len(existing)+len(reserved))
	seen := make(map[string]struct{}, len(existing)+len(reserved))
	for _, n := range existing {
		clean := strings.TrimSpace(n)
		if clean == "" {
			continue
		}
		key := strings.ToLower(clean)
		if _, ok := seen[key]; !ok {
			seen[key] = struct{}{}
			out = append(out, clean)
		}
	}
	for _, n := range reserved {
		clean := strings.TrimSpace(n)
		if clean == "" {
			continue
		}
		key := strings.ToLower(clean)
		if _, ok := seen[key]; !ok {
			seen[key] = struct{}{}
			out = append(out, clean)
		}
	}
	return out
}

func mergeBatchGenesisSkillRefs(base []protocol.SkillRef, recommended, extra []string, cloudSandbox bool) []protocol.SkillRef {
	seen := make(map[string]bool, len(base)+len(recommended)+len(extra))
	out := make([]protocol.SkillRef, 0, len(base)+len(recommended)+len(extra))
	add := func(ref protocol.SkillRef) {
		id := strings.TrimSpace(ref.ID)
		key := strings.ToLower(id)
		if id == "" || seen[key] || (cloudSandbox && skillhub.IsLocalOnlyOfficialSkill(key)) {
			return
		}
		seen[key] = true
		ref.Source = firstNonEmpty(ref.Source, skillhub.SourceOfficial)
		ref.Version = firstNonEmpty(ref.Version, "1.0.0")
		out = append(out, ref)
	}
	for _, ref := range base {
		add(ref)
	}
	for _, id := range recommended {
		add(protocol.SkillRef{ID: id, Source: skillhub.SourceOfficial, Version: "1.0.0"})
	}
	for _, id := range extra {
		add(protocol.SkillRef{ID: id, Source: skillhub.SourceOfficial, Version: "1.0.0"})
	}
	return out
}

func (o *Orchestrator) listOfficialGenesisSkillsForMode(cloudSandbox bool) []genesis.OfficialSkillOption {
	all := o.listOfficialGenesisSkills()
	if !cloudSandbox {
		return all
	}
	filtered := make([]genesis.OfficialSkillOption, 0, len(all))
	for _, opt := range all {
		if !skillhub.IsLocalOnlyOfficialSkill(opt.ID) {
			filtered = append(filtered, opt)
		}
	}
	return filtered
}

func (o *Orchestrator) forgeGenesisBatchItem(
	jobCtx context.Context, mgr *genesisBatchManager, st *adminGenesisBatchState, idx int,
) AdminGenesisItemResult {
	item := st.req.Items[idx]
	res := AdminGenesisItemResult{
		Index: idx, ItemID: item.ItemID,
		RequestedName: strings.TrimSpace(item.Name), RequestedRole: strings.TrimSpace(item.Role),
	}

	invoker := o.getGenesisInvoker()
	reqEngine := item.Engine
	if reqEngine == "" {
		reqEngine = st.req.Engine
	}
	engineID := o.resolveGenesisEngine(reqEngine, invoker != nil)
	if engineID == "" {
		res.Status, res.Error = GenesisItemStatusFailed, "no ready local AI engine available"
		slog.Warn("genesis batch item failed",
			"jobId", st.job.JobID,
			"itemIndex", idx,
			"itemId", item.ItemID,
			"engine", string(reqEngine),
			"status", res.Status,
			"err", res.Error,
		)
		return res
	}
	if invoker == nil {
		invoker = o.invokeEngineIsolated
	}

	cloudSandbox := isCloudSandboxMode()
	mode := genesis.ModeCreate
	if strings.TrimSpace(item.Mode) == genesis.ModeSpecialize {
		mode = genesis.ModeSpecialize
	}
	draft, err := genesis.Run(jobCtx, genesis.RunRequest{
		GenesisID: fmt.Sprintf("%s_i%d", st.job.JobID, idx+1), Mode: mode,
		Prompt: buildBatchGenesisPrompt(item), Engine: engineID, Locale: st.req.Locale,
		BasePreset: item.BasePreset, OfficialSkills: o.listOfficialGenesisSkillsForMode(cloudSandbox),
		ExistingNames: o.listBatchExistingNames(st, item.Name), Invoke: invoker,
	})
	if err != nil {
		if jobCtx.Err() != nil || errors.Is(err, context.Canceled) {
			res.Status = GenesisItemStatusCancelled
		} else {
			res.Status = GenesisItemStatusFailed
		}
		res.Error = err.Error()
		slog.Warn("genesis batch item failed",
			"jobId", st.job.JobID,
			"itemIndex", idx,
			"itemId", item.ItemID,
			"engine", string(engineID),
			"status", res.Status,
			"err", err,
		)
		return res
	}
	if jobCtx.Err() != nil {
		res.Status, res.Error = GenesisItemStatusCancelled, jobCtx.Err().Error()
		return res
	}

	recommended := skillhub.RecommendOfficialSkillsForRole(
		firstNonEmpty(item.Role, draft.Role), firstNonEmpty(item.Goal, item.Prompt, draft.Summary), cloudSandbox,
	)
	mergedRefs := mergeBatchGenesisSkillRefs(draft.SkillRefs, recommended, item.ExtraSkillIDs, cloudSandbox)
	grad := draft.Grad
	profile := &protocol.AgentProfile{
		PresetID: draft.PresetID, Grad: &grad, Summary: draft.Summary, Instructions: draft.Instructions,
		Strengths: draft.Strengths, ExamplePrompts: draft.ExamplePrompts, SkillRefs: mergedRefs,
	}

	mgr.commitMu.Lock()
	resolvedName := genesis.ResolveUniqueName(firstNonEmpty(item.Name, draft.Name), o.listBatchExistingNames(st, item.Name))
	agent := o.CreateAgentWithOptions(CreateAgentOptions{
		Name:           resolvedName,
		Role:           firstNonEmpty(draft.Role, item.Role),
		Engine:         engineID,
		WorkspacePath:  st.job.WorkspacePath,
		PermissionMode: item.PermissionMode,
		Profile:        profile,
		Greeting:       draft.Greeting,
		Source:         "admin_genesis_batch",
	})
	if agent != nil {
		st.claimReservedName(agent.Name)
	}
	mgr.commitMu.Unlock()
	if agent == nil {
		res.Status, res.Error = GenesisItemStatusFailed, "failed to persist forged agent"
		slog.Warn("genesis batch item failed",
			"jobId", st.job.JobID,
			"itemIndex", idx,
			"itemId", item.ItemID,
			"engine", string(engineID),
			"status", res.Status,
			"err", res.Error,
		)
		return res
	}

	threadID := "dm-" + agent.ID
	o.bindThreadWorkspaceID(threadID, st.job.WorkspaceID)
	customSkillID := o.attachForgedCustomSkill(agent.ID, item.IncludeCustomSkill == nil || *item.IncludeCustomSkill, draft.CustomSkill)

	boundIDs := make([]string, 0, len(mergedRefs)+1)
	for _, ref := range mergedRefs {
		boundIDs = append(boundIDs, ref.ID)
	}
	if customSkillID != "" {
		boundIDs = append(boundIDs, customSkillID)
	}
	res.Status, res.AgentID, res.ThreadID = GenesisItemStatusCompleted, agent.ID, threadID
	res.AgentName, res.Role, res.CustomSkillID, res.BoundSkillIDs = agent.Name, agent.Role, customSkillID, boundIDs
	return res
}

func (o *Orchestrator) attachForgedCustomSkill(agentID string, includeCustom bool, custom *genesis.CustomSkill) string {
	if !includeCustom || custom == nil || o.skills == nil || strings.TrimSpace(custom.Markdown) == "" {
		return ""
	}
	sk, err := o.skills.WriteAgentSkill(agentID, custom.SkillID, custom.Markdown)
	if err != nil || sk == nil {
		return ""
	}
	o.mu.Lock()
	if liveAgent := o.agents[agentID]; liveAgent != nil {
		cp := protocol.CloneAgentProfile(liveAgent.Profile)
		if cp == nil {
			cp = &protocol.AgentProfile{}
		}
		cp.SkillRefs = append(cp.SkillRefs, protocol.SkillRef{ID: sk.Name, Source: skillhub.SourceAgent, Version: "1.0.0"})
		liveAgent.Profile = protocol.NormalizeAgentProfile(cp)
		o.persistAgentLocked(liveAgent)
		snap := *liveAgent
		snap.Profile = protocol.CloneAgentProfile(liveAgent.Profile)
		o.mu.Unlock()
		o.sendEnv("agent.updated", "dm-"+agentID, agentID, map[string]any{"agent": &snap})
	} else {
		o.mu.Unlock()
	}
	o.sendEnv("skills.updated", "", "", map[string]any{"skills": o.skills.List()})
	return sk.Name
}

var genesisBatchTaskStatusMap = map[string]string{
	GenesisJobStatusQueued:    storage.TaskStatusQueued,
	GenesisJobStatusRunning:   storage.TaskStatusRunning,
	GenesisJobStatusCompleted: storage.TaskStatusDone,
	GenesisJobStatusCancelled: storage.TaskStatusCancelled,
}

func (o *Orchestrator) syncGenesisBatchTaskRun(job *AdminGenesisBatchJob) {
	if o == nil || o.store == nil || job == nil {
		return
	}
	status := genesisBatchTaskStatusMap[job.Status]
	if status == "" {
		status = storage.TaskStatusBlocked
	}
	threadID := firstNonEmpty(job.CallerThreadID, "admin-genesis-"+job.WorkspaceID)
	row := storage.TaskRunRow{
		ID: job.TaskRunID, WorkspaceID: job.WorkspaceID, ThreadID: threadID,
		Title: fmt.Sprintf("批量创生 %d 位 AI 员工", job.Total),
		Stage: fmt.Sprintf("%d/%d %s", job.Completed, job.Total, job.Status),
		OwnerAgentID: job.CallerAgentID, Status: status,
		Summary: fmt.Sprintf("status=%s completed=%d failed=%d cancelled=%d running=%d total=%d",
			job.Status, job.Completed, job.Failed, job.Cancelled, job.Running, job.Total),
		CreatedAt: job.CreatedAt, UpdatedAt: job.UpdatedAt,
	}
	if err := o.store.UpsertTaskRun(row); err == nil {
		o.sendEnv("task.updated", threadID, job.CallerAgentID, map[string]any{"task": row})
	}
}
