package orchestrator

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/musedesk/musedesk/node/internal/genesis"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	GenesisBatchMaxConcurrency = 2
	GenesisBatchMaxItems       = 20

	GenesisJobStatusQueued      = "queued"
	GenesisJobStatusRunning     = "running"
	GenesisJobStatusCompleted   = "completed"
	GenesisJobStatusPartialFail = "partial_failed"
	GenesisJobStatusFailed      = "failed"
	GenesisJobStatusCancelled   = "cancelled"

	GenesisItemStatusQueued    = "queued"
	GenesisItemStatusRunning   = "running"
	GenesisItemStatusCompleted = "completed"
	GenesisItemStatusFailed    = "failed"
	GenesisItemStatusCancelled = "cancelled"
)

// AdminGenesisBatchItem describes one AI employee to forge inside a batch job.
type AdminGenesisBatchItem struct {
	ItemID             string                   `json:"itemId,omitempty"`
	Name               string                   `json:"name,omitempty"`
	Role               string                   `json:"role"`
	Goal               string                   `json:"goal,omitempty"`
	Prompt             string                   `json:"prompt,omitempty"`
	Engine             protocol.EngineID        `json:"engine,omitempty"`
	PermissionMode     protocol.PermissionMode  `json:"permissionMode,omitempty"`
	Mode               string                   `json:"mode,omitempty"`
	BasePreset         *genesis.BasePresetInput `json:"basePreset,omitempty"`
	ExtraSkillIDs      []string                 `json:"extraSkillIds,omitempty"`
	IncludeCustomSkill *bool                    `json:"includeCustomSkill,omitempty"`
}

// AdminGenesisBatchRequest enqueues an asynchronous bounded-concurrency batch forge job.
type AdminGenesisBatchRequest struct {
	WorkspaceID    string                  `json:"workspaceId"`
	WorkspacePath  string                  `json:"workspacePath"`
	CallerAgentID  string                  `json:"callerAgentId,omitempty"`
	CallerThreadID string                  `json:"callerThreadId,omitempty"`
	Locale         string                  `json:"locale,omitempty"`
	Engine         protocol.EngineID       `json:"engine,omitempty"`
	Items          []AdminGenesisBatchItem `json:"items"`
}

// AdminGenesisItemResult reports the per-item forge state and created agent metadata.
type AdminGenesisItemResult struct {
	Index         int      `json:"index"`
	ItemID        string   `json:"itemId"`
	Status        string   `json:"status"`
	RequestedName string   `json:"requestedName,omitempty"`
	RequestedRole string   `json:"requestedRole,omitempty"`
	AgentID       string   `json:"agentId,omitempty"`
	ThreadID      string   `json:"threadId,omitempty"`
	AgentName     string   `json:"agentName,omitempty"`
	Role          string   `json:"role,omitempty"`
	CustomSkillID string   `json:"customSkillId,omitempty"`
	BoundSkillIDs []string `json:"boundSkillIds,omitempty"`
	Error         string   `json:"error,omitempty"`
	StartedAt     int64    `json:"startedAt,omitempty"`
	FinishedAt    int64    `json:"finishedAt,omitempty"`
}

// AdminGenesisBatchJob is a point-in-time snapshot of an async batch genesis job.
type AdminGenesisBatchJob struct {
	JobID          string                   `json:"jobId"`
	TaskRunID      string                   `json:"taskRunId,omitempty"`
	WorkspaceID    string                   `json:"workspaceId"`
	WorkspacePath  string                   `json:"workspacePath"`
	CallerAgentID  string                   `json:"callerAgentId,omitempty"`
	CallerThreadID string                   `json:"callerThreadId,omitempty"`
	Status         string                   `json:"status"`
	Total          int                      `json:"total"`
	Completed      int                      `json:"completed"`
	Failed         int                      `json:"failed"`
	Cancelled      int                      `json:"cancelled"`
	Running        int                      `json:"running"`
	Items          []AdminGenesisItemResult `json:"items"`
	CreatedAt      int64                    `json:"createdAt"`
	UpdatedAt      int64                    `json:"updatedAt"`
	FinishedAt     int64                    `json:"finishedAt,omitempty"`
}

type adminGenesisBatchState struct {
	job             AdminGenesisBatchJob
	req             AdminGenesisBatchRequest
	cancel          context.CancelFunc
	cancelRequested bool
}

type genesisBatchManager struct {
	mu          sync.Mutex
	commitMu    sync.Mutex
	activeJobs  int
	activeItems int
	jobs        map[string]*adminGenesisBatchState
}

var (
	genesisBatchRegMu sync.Mutex
	genesisBatchRegs  = map[*Orchestrator]*genesisBatchManager{}
)

func (o *Orchestrator) getGenesisBatchManager(create bool) *genesisBatchManager {
	if o == nil {
		return nil
	}
	genesisBatchRegMu.Lock()
	mgr := genesisBatchRegs[o]
	if mgr == nil && create {
		mgr = &genesisBatchManager{jobs: map[string]*adminGenesisBatchState{}}
		genesisBatchRegs[o] = mgr
		if o.baseCtx != nil {
			o.bgWG.Add(1)
			go func(orch *Orchestrator) {
				defer orch.bgWG.Done()
				<-orch.baseCtx.Done()
				genesisBatchRegMu.Lock()
				delete(genesisBatchRegs, orch)
				genesisBatchRegMu.Unlock()
			}(o)
		}
	}
	genesisBatchRegMu.Unlock()
	return mgr
}

func (o *Orchestrator) activeGenesisBatchRunningCount() int {
	mgr := o.getGenesisBatchManager(false)
	if mgr == nil {
		return 0
	}
	mgr.mu.Lock()
	n := max(mgr.activeItems, mgr.activeJobs)
	mgr.mu.Unlock()
	return n
}

func (o *Orchestrator) getGenesisInvoker() genesis.EngineInvoker {
	o.genesisMu.Lock()
	inv := o.genesisInvoker
	o.genesisMu.Unlock()
	return inv
}

func cloneBatchJob(src AdminGenesisBatchJob) *AdminGenesisBatchJob {
	cp := src
	cp.Items = make([]AdminGenesisItemResult, len(src.Items))
	for i, it := range src.Items {
		if len(it.BoundSkillIDs) > 0 {
			it.BoundSkillIDs = append([]string(nil), it.BoundSkillIDs...)
		}
		cp.Items[i] = it
	}
	return &cp
}

func isTerminalGenesisJobStatus(status string) bool {
	return status == GenesisJobStatusCompleted || status == GenesisJobStatusPartialFail ||
		status == GenesisJobStatusFailed || status == GenesisJobStatusCancelled
}

func (o *Orchestrator) resolveBatchWorkspace(rawID, rawPath string) (string, string, error) {
	id := strings.TrimSpace(rawID)
	if id == "" {
		return "", "", errors.New("workspaceId is required")
	}
	wsScope := storage.NormalizeWorkspaceScope(id)
	wsPath := strings.TrimSpace(rawPath)
	if wsPath == "" {
		if storage.IsGeneralWorkspaceID(wsScope) {
			wsPath = GeneralWorkspaceKey
		} else if o.store != nil {
			if row, err := o.store.GetWorkspace(wsScope); err == nil && row != nil {
				wsPath = strings.TrimSpace(row.RootPath)
			}
		}
	}
	if wsPath == "" {
		return "", "", fmt.Errorf("workspacePath is required for workspace %q", wsScope)
	}
	if isCloudSandboxMode() && !storage.IsGeneralWorkspaceID(wsScope) {
		validated, err := validateCloudSandboxWorkspaceDir(wsPath)
		if err != nil {
			return "", "", err
		}
		wsPath = validated
	}
	return wsScope, wsPath, nil
}

func validateBatchItems(items []AdminGenesisBatchItem) error {
	if len(items) < 1 || len(items) > GenesisBatchMaxItems {
		return fmt.Errorf("batch item count must be between 1 and %d (got %d)", GenesisBatchMaxItems, len(items))
	}
	for i, it := range items {
		if strings.TrimSpace(it.Prompt) == "" && strings.TrimSpace(it.Role) == "" &&
			strings.TrimSpace(it.Goal) == "" && strings.TrimSpace(it.Name) == "" {
			return fmt.Errorf("batch item[%d] must specify prompt, role, goal, or name", i)
		}
	}
	return nil
}

// EnqueueAdminGenesisBatch validates and enqueues a bounded async batch forge job
// (max concurrency 2, max items 20) without blocking interactive UI genesis sessions.
func (o *Orchestrator) EnqueueAdminGenesisBatch(ctx context.Context, req AdminGenesisBatchRequest) (*AdminGenesisBatchJob, error) {
	if o == nil {
		return nil, errors.New("orchestrator unavailable")
	}
	if ctx != nil && ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if err := validateBatchItems(req.Items); err != nil {
		return nil, err
	}
	wsScope, wsPath, err := o.resolveBatchWorkspace(req.WorkspaceID, req.WorkspacePath)
	if err != nil {
		return nil, err
	}
	defaultEngine := o.resolveGenesisEngine(req.Engine, o.getGenesisInvoker() != nil)
	if defaultEngine == "" {
		return nil, errors.New("no ready local AI engine available on this host")
	}

	now := time.Now().UnixMilli()
	jobID := fmt.Sprintf("genbatch_%d_%d", time.Now().UnixNano(), o.seq.Add(1))
	itemsCopy := make([]AdminGenesisBatchItem, len(req.Items))
	itemResults := make([]AdminGenesisItemResult, len(req.Items))
	for i, it := range req.Items {
		if strings.TrimSpace(it.ItemID) == "" {
			it.ItemID = fmt.Sprintf("item_%d", i+1)
		} else {
			it.ItemID = strings.TrimSpace(it.ItemID)
		}
		itemsCopy[i] = it
		itemResults[i] = AdminGenesisItemResult{
			Index: i, ItemID: it.ItemID, Status: GenesisItemStatusQueued,
			RequestedName: strings.TrimSpace(it.Name), RequestedRole: strings.TrimSpace(it.Role),
		}
	}

	normReq := req
	normReq.WorkspaceID, normReq.WorkspacePath = wsScope, wsPath
	normReq.Locale = firstNonEmpty(req.Locale, "zh-CN")
	normReq.Engine, normReq.Items = defaultEngine, itemsCopy

	parentCtx := o.baseCtx
	if parentCtx == nil {
		parentCtx = context.Background()
	}
	jobCtx, jobCancel := context.WithCancel(parentCtx)
	state := &adminGenesisBatchState{
		req: normReq, cancel: jobCancel,
		job: AdminGenesisBatchJob{
			JobID: jobID, TaskRunID: jobID, WorkspaceID: wsScope, WorkspacePath: wsPath,
			CallerAgentID: strings.TrimSpace(req.CallerAgentID), CallerThreadID: strings.TrimSpace(req.CallerThreadID),
			Status: GenesisJobStatusQueued, Total: len(itemsCopy), Items: itemResults,
			CreatedAt: now, UpdatedAt: now,
		},
	}

	mgr := o.getGenesisBatchManager(true)
	mgr.mu.Lock()
	mgr.jobs[jobID] = state
	mgr.activeJobs++
	initialSnap := cloneBatchJob(state.job)
	mgr.mu.Unlock()

	o.syncGenesisBatchTaskRun(initialSnap)
	o.bgWG.Add(1)
	go o.runGenesisBatchCoordinator(jobCtx, jobCancel, mgr, state)
	return initialSnap, nil
}

// GetAdminGenesisJobStatus returns a snapshot of jobID strictly scoped to workspaceID.
func (o *Orchestrator) GetAdminGenesisJobStatus(jobID, workspaceID string) (*AdminGenesisBatchJob, bool) {
	jid, ws := strings.TrimSpace(jobID), strings.TrimSpace(workspaceID)
	mgr := o.getGenesisBatchManager(false)
	if mgr == nil || jid == "" || ws == "" {
		return nil, false
	}
	wsScope := storage.NormalizeWorkspaceScope(ws)
	mgr.mu.Lock()
	defer mgr.mu.Unlock()
	st, ok := mgr.jobs[jid]
	if !ok || st == nil || st.job.WorkspaceID != wsScope {
		return nil, false
	}
	return cloneBatchJob(st.job), true
}

// CancelAdminGenesisJob cancels an active batch genesis job strictly scoped to workspaceID.
func (o *Orchestrator) CancelAdminGenesisJob(jobID, workspaceID string) bool {
	jid, ws := strings.TrimSpace(jobID), strings.TrimSpace(workspaceID)
	mgr := o.getGenesisBatchManager(false)
	if mgr == nil || jid == "" || ws == "" {
		return false
	}
	wsScope := storage.NormalizeWorkspaceScope(ws)
	mgr.mu.Lock()
	st, ok := mgr.jobs[jid]
	if !ok || st == nil || st.job.WorkspaceID != wsScope || isTerminalGenesisJobStatus(st.job.Status) {
		mgr.mu.Unlock()
		return false
	}
	st.cancelRequested = true
	cancelFn := st.cancel
	mgr.mu.Unlock()
	if cancelFn != nil {
		cancelFn()
	}
	return true
}

func (o *Orchestrator) runGenesisBatchCoordinator(
	jobCtx context.Context, jobCancel context.CancelFunc, mgr *genesisBatchManager, st *adminGenesisBatchState,
) {
	defer o.bgWG.Done()
	defer jobCancel()

	total := len(st.req.Items)
	workCh := make(chan int, total)
	for i := 0; i < total; i++ {
		workCh <- i
	}
	close(workCh)

	workers := min(GenesisBatchMaxConcurrency, total)
	var wg sync.WaitGroup
	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for idx := range workCh {
				o.processGenesisBatchItem(jobCtx, mgr, st, idx)
			}
		}()
	}
	wg.Wait()

	now := time.Now().UnixMilli()
	mgr.mu.Lock()
	if mgr.activeJobs > 0 {
		mgr.activeJobs--
	}
	for i := range st.job.Items {
		if st.job.Items[i].Status == GenesisItemStatusQueued {
			st.job.Items[i].Status, st.job.Items[i].FinishedAt = GenesisItemStatusCancelled, now
			st.job.Cancelled++
		}
	}
	st.job.Status = resolveBatchTerminalStatus(st.job, st.cancelRequested || jobCtx.Err() != nil)
	st.job.UpdatedAt, st.job.FinishedAt = now, now
	finalSnap := cloneBatchJob(st.job)
	mgr.mu.Unlock()
	o.syncGenesisBatchTaskRun(finalSnap)
}

func resolveBatchTerminalStatus(job AdminGenesisBatchJob, cancelled bool) string {
	switch {
	case cancelled:
		if job.Completed == job.Total {
			return GenesisJobStatusCompleted
		}
		return GenesisJobStatusCancelled
	case job.Failed == 0 && job.Cancelled == 0:
		return GenesisJobStatusCompleted
	case job.Completed > 0:
		return GenesisJobStatusPartialFail
	default:
		return GenesisJobStatusFailed
	}
}

func (o *Orchestrator) processGenesisBatchItem(
	jobCtx context.Context, mgr *genesisBatchManager, st *adminGenesisBatchState, idx int,
) {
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
	if n := strings.TrimSpace(item.Name); n != "" && len(parts) == 0 {
		parts = append(parts, "Name: "+n)
	}
	return strings.Join(parts, "\n")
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
		ExistingNames: o.listExistingAgentNames(), Invoke: invoker,
	})
	if err != nil {
		if jobCtx.Err() != nil || errors.Is(err, context.Canceled) {
			res.Status = GenesisItemStatusCancelled
		} else {
			res.Status = GenesisItemStatusFailed
		}
		res.Error = err.Error()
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
	agent := o.CreateAgentWithOptions(CreateAgentOptions{
		Name:           genesis.ResolveUniqueName(firstNonEmpty(draft.Name, item.Name), o.listExistingAgentNames()),
		Role:           firstNonEmpty(draft.Role, item.Role),
		Engine:         engineID,
		WorkspacePath:  st.job.WorkspacePath,
		PermissionMode: item.PermissionMode,
		Profile:        profile,
		Greeting:       draft.Greeting,
		Source:         "admin_genesis_batch",
	})
	mgr.commitMu.Unlock()
	if agent == nil {
		res.Status, res.Error = GenesisItemStatusFailed, "failed to persist forged agent"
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
