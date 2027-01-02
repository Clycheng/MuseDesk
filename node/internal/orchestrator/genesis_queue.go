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
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	GenesisBatchMaxConcurrency  = 2
	GenesisBatchMaxItems        = 20
	GenesisBatchMaxActiveJobs   = 8
	GenesisBatchMaxRetainedJobs = 50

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
	reservedMu      sync.Mutex
	reservedNames   map[string]struct{}
}

type genesisBatchManager struct {
	mu          sync.Mutex
	commitMu    sync.Mutex
	sem         chan struct{}
	activeJobs  int
	activeItems int
	jobs        map[string]*adminGenesisBatchState
	jobOrder    []string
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
		mgr = &genesisBatchManager{
			sem:  make(chan struct{}, GenesisBatchMaxConcurrency),
			jobs: map[string]*adminGenesisBatchState{},
		}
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
		pm := strings.ToLower(strings.TrimSpace(string(it.PermissionMode)))
		if pm != "" && pm != string(protocol.PermissionAuto) && pm != string(protocol.PermissionAsk) && pm != string(protocol.PermissionReadOnly) {
			return fmt.Errorf("batch item[%d].permissionMode %q is invalid (allowed: auto, ask, readonly)", i, it.PermissionMode)
		}
	}
	return nil
}

func (m *genesisBatchManager) evictOldTerminalJobsLocked() {
	if len(m.jobs) <= GenesisBatchMaxRetainedJobs {
		return
	}
	keep := make([]string, 0, len(m.jobOrder))
	for _, id := range m.jobOrder {
		st := m.jobs[id]
		if st == nil {
			continue
		}
		if len(m.jobs) > GenesisBatchMaxRetainedJobs && isTerminalGenesisJobStatus(st.job.Status) {
			delete(m.jobs, id)
			continue
		}
		keep = append(keep, id)
	}
	m.jobOrder = keep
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

	reservedNames := make(map[string]struct{}, len(itemsCopy))
	for _, it := range itemsCopy {
		if n := strings.TrimSpace(it.Name); n != "" {
			reservedNames[n] = struct{}{}
		}
	}
	parentCtx := o.baseCtx
	if parentCtx == nil {
		parentCtx = context.Background()
	}
	jobCtx, jobCancel := context.WithCancel(parentCtx)
	state := &adminGenesisBatchState{
		req: normReq, cancel: jobCancel, reservedNames: reservedNames,
		job: AdminGenesisBatchJob{
			JobID: jobID, TaskRunID: jobID, WorkspaceID: wsScope, WorkspacePath: wsPath,
			CallerAgentID: strings.TrimSpace(req.CallerAgentID), CallerThreadID: strings.TrimSpace(req.CallerThreadID),
			Status: GenesisJobStatusQueued, Total: len(itemsCopy), Items: itemResults,
			CreatedAt: now, UpdatedAt: now,
		},
	}

	mgr := o.getGenesisBatchManager(true)
	mgr.mu.Lock()
	if mgr.activeJobs >= GenesisBatchMaxActiveJobs {
		mgr.mu.Unlock()
		return nil, fmt.Errorf("too many active batch genesis jobs (max %d)", GenesisBatchMaxActiveJobs)
	}
	mgr.jobs[jobID] = state
	mgr.jobOrder = append(mgr.jobOrder, jobID)
	mgr.activeJobs++
	mgr.evictOldTerminalJobsLocked()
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
	for i := range st.job.Items {
		if st.job.Items[i].Status == GenesisItemStatusQueued {
			st.job.Items[i].Status, st.job.Items[i].FinishedAt = GenesisItemStatusCancelled, now
			st.job.Cancelled++
		}
	}
	terminalStatus := resolveBatchTerminalStatus(st.job, st.cancelRequested || jobCtx.Err() != nil)
	finalSnap := cloneBatchJob(st.job)
	finalSnap.Status = terminalStatus
	finalSnap.UpdatedAt, finalSnap.FinishedAt = now, now
	mgr.mu.Unlock()

	// Persist durable terminal task_runs row BEFORE exposing terminal status in memory,
	// so callers polling GetAdminGenesisJobStatus always observe committed SQLite state.
	o.syncGenesisBatchTaskRun(finalSnap)

	mgr.mu.Lock()
	if mgr.activeJobs > 0 {
		mgr.activeJobs--
	}
	st.job.Status = terminalStatus
	st.job.UpdatedAt, st.job.FinishedAt = now, now
	mgr.evictOldTerminalJobsLocked()
	mgr.mu.Unlock()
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
