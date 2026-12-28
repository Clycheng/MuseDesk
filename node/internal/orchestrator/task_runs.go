package orchestrator

import (
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

type workflowStepSummary struct {
	stage          string
	ownerAgentID   string
	artifactPath   string
	summary        string
	totalBounces   int
	isReviewActive bool
}

func summarizeWorkflowSteps(wf *protocol.WorkflowState) workflowStepSummary {
	curIdx := wf.CurrentStepIndex
	if curIdx < 0 {
		curIdx = 0
	}
	if curIdx >= len(wf.Steps) && len(wf.Steps) > 0 {
		curIdx = len(wf.Steps) - 1
	}
	var res workflowStepSummary
	for i, st := range wf.Steps {
		if st.BounceCount > res.totalBounces {
			res.totalBounces = st.BounceCount
		}
		if i == curIdx {
			res.stage = st.Title
			res.ownerAgentID = st.AgentID
			res.isReviewActive = st.IsReviewStep
		}
		if len(st.Deliverables) > 0 {
			last := st.Deliverables[len(st.Deliverables)-1]
			if strings.TrimSpace(last.FilePath) != "" {
				res.artifactPath = last.FilePath
			}
			if strings.TrimSpace(last.Summary) != "" {
				res.summary = last.Summary
			}
		}
	}
	return res
}

// syncTaskRunFromWorkflow bridges workflow state transitions (including musedesk_workflow_update)
// into the unified workspace-scoped task_runs table.
func (o *Orchestrator) syncTaskRunFromWorkflow(threadID string, wf *protocol.WorkflowState) {
	if o.store == nil || wf == nil || strings.TrimSpace(threadID) == "" {
		return
	}
	o.mu.Lock()
	th := o.threads[threadID]
	if th == nil {
		o.mu.Unlock()
		return
	}
	wsScope := o.resolveThreadWorkspaceScopeLocked(th)
	threadName := strings.TrimSpace(th.Name)
	o.mu.Unlock()

	round := wf.ActiveRound
	if round < 1 {
		round = 1
	}
	taskID := fmt.Sprintf("wf_%s_r%d", threadID, round)
	stepSum := summarizeWorkflowSteps(wf)

	status := mapWorkflowStatusToTaskStatus(wf.Status, stepSum.isReviewActive)
	summary := stepSum.summary
	if strings.TrimSpace(wf.BlockedReason) != "" {
		summary = strings.TrimSpace(wf.BlockedReason)
	}
	maxBounces := wf.MaxBounces
	if maxBounces <= 0 {
		maxBounces = storage.DefaultTaskMaxBounces
	}
	if stepSum.totalBounces > maxBounces && status != storage.TaskStatusDone && status != storage.TaskStatusCancelled {
		status = storage.TaskStatusBlocked
	}

	title := firstNonEmpty(wf.Goal, threadName, threadID)
	now := time.Now().UnixMilli()
	row := storage.TaskRunRow{
		ID:           taskID,
		WorkspaceID:  wsScope,
		ThreadID:     threadID,
		Title:        truncateRunes(title, 120),
		Stage:        stepSum.stage,
		OwnerAgentID: stepSum.ownerAgentID,
		Status:       status,
		QABounces:    stepSum.totalBounces,
		MaxBounces:   maxBounces,
		ArtifactPath: stepSum.artifactPath,
		Summary:      truncateRunes(summary, 320),
		UpdatedAt:    now,
	}
	if existing, err := o.store.GetTaskRun(taskID, wsScope); err == nil && existing != nil {
		row.CreatedAt = existing.CreatedAt
		row.AnchorMsgID = existing.AnchorMsgID
	} else {
		row.CreatedAt = now
	}
	if err := o.store.UpsertTaskRun(row); err == nil {
		o.sendEnv("task.updated", threadID, stepSum.ownerAgentID, map[string]any{"task": row})
	}
}

func mapWorkflowStatusToTaskStatus(wfStatus protocol.WorkflowStatus, isReviewActive bool) string {
	switch wfStatus {
	case protocol.WorkflowStatusRunning:
		if isReviewActive {
			return storage.TaskStatusReview
		}
		return storage.TaskStatusRunning
	case protocol.WorkflowStatusWaitingApproval:
		return storage.TaskStatusReview
	case protocol.WorkflowStatusBlocked:
		return storage.TaskStatusBlocked
	case protocol.WorkflowStatusCompleted:
		return storage.TaskStatusDone
	case protocol.WorkflowStatusCancelled:
		return storage.TaskStatusCancelled
	default:
		return storage.TaskStatusQueued
	}
}

// UpsertTaskRun creates or updates a workspace-scoped task run, automatically enforcing
// the qa_bounces > max_bounces circuit breaker into blocked status.
func (o *Orchestrator) UpsertTaskRun(row storage.TaskRunRow) (*storage.TaskRunRow, error) {
	if o.store == nil {
		return nil, fmt.Errorf("store unavailable")
	}
	row.ThreadID = strings.TrimSpace(row.ThreadID)
	row.Title = strings.TrimSpace(row.Title)
	if row.ThreadID == "" || row.Title == "" {
		return nil, fmt.Errorf("threadId and title are required")
	}
	if strings.TrimSpace(row.WorkspaceID) == "" {
		o.mu.Lock()
		row.WorkspaceID = o.resolveThreadWorkspaceScopeLocked(o.threads[row.ThreadID])
		o.mu.Unlock()
	} else {
		row.WorkspaceID = storage.NormalizeWorkspaceScope(row.WorkspaceID)
	}
	now := time.Now().UnixMilli()
	if strings.TrimSpace(row.ID) == "" {
		row.ID = fmt.Sprintf("task_%d_%d", now, o.seq.Add(1))
	}
	if row.MaxBounces <= 0 {
		row.MaxBounces = storage.DefaultTaskMaxBounces
	}
	row.Status = storage.NormalizeTaskStatus(row.Status)
	if row.QABounces > row.MaxBounces && row.Status != storage.TaskStatusDone && row.Status != storage.TaskStatusCancelled {
		row.Status = storage.TaskStatusBlocked
	}
	if row.CreatedAt == 0 {
		row.CreatedAt = now
	}
	row.UpdatedAt = now

	if err := o.store.UpsertTaskRun(row); err != nil {
		return nil, err
	}
	saved, err := o.store.GetTaskRun(row.ID, row.WorkspaceID)
	if err != nil || saved == nil {
		saved = &row
	}
	o.sendEnv("task.updated", saved.ThreadID, saved.OwnerAgentID, map[string]any{"task": saved})
	return saved, nil
}

// RecordTaskQABounce increments qa_bounces on a task run. When qa_bounces exceeds max_bounces,
// it automatically forces status="blocked" and pauses automatic rework.
func (o *Orchestrator) RecordTaskQABounce(taskID, workspaceID, reason string) (*storage.TaskRunRow, bool, error) {
	if o.store == nil {
		return nil, false, fmt.Errorf("store unavailable")
	}
	ws := storage.NormalizeWorkspaceScope(workspaceID)
	existing, err := o.store.GetTaskRun(strings.TrimSpace(taskID), ws)
	if err != nil {
		return nil, false, err
	}
	if existing == nil {
		return nil, false, fmt.Errorf("task run %s not found in workspace %s", taskID, ws)
	}
	existing.QABounces++
	if strings.TrimSpace(reason) != "" {
		existing.Summary = truncateRunes(strings.TrimSpace(reason), 320)
	}
	blockedNow := false
	if existing.MaxBounces <= 0 {
		existing.MaxBounces = storage.DefaultTaskMaxBounces
	}
	if existing.QABounces > existing.MaxBounces {
		existing.Status = storage.TaskStatusBlocked
		blockedNow = true
	}
	existing.UpdatedAt = time.Now().UnixMilli()
	if err := o.store.UpsertTaskRun(*existing); err != nil {
		return nil, false, err
	}
	o.sendEnv("task.updated", existing.ThreadID, existing.OwnerAgentID, map[string]any{"task": existing})
	return existing, blockedNow, nil
}

// ListTaskRuns returns workspace-isolated task runs.
func (o *Orchestrator) ListTaskRuns(workspaceID, status string, limit int) ([]storage.TaskRunRow, error) {
	if o.store == nil {
		return []storage.TaskRunRow{}, nil
	}
	return o.store.ListTaskRuns(storage.NormalizeWorkspaceScope(workspaceID), status, limit)
}

// BuildWorkspaceFactPack directly queries SQLite for workspace-isolated task_runs, draft_plans,
// eval_runs, and thread_runs, attaching stable refIds ("task:<id>", "draft:<id>", "eval:<id>",
// "thread_run:<threadId>") so clients bind directly to authoritative Go metrics.
func (o *Orchestrator) BuildWorkspaceFactPack(workspaceID string) (*protocol.WorkspaceFactPack, error) {
	if o.store == nil {
		return nil, fmt.Errorf("store unavailable")
	}
	ws := storage.NormalizeWorkspaceScope(workspaceID)
	tasks, err := o.store.ListTaskRuns(ws, "all", 200)
	if err != nil {
		return nil, err
	}
	drafts, err := o.store.ListDraftPlans(ws, "all", 100)
	if err != nil {
		return nil, err
	}
	evals, err := o.store.ListEvalRuns(ws, 100)
	if err != nil {
		return nil, err
	}
	threadRuns, err := o.store.ListThreadRuns(ws)
	if err != nil {
		return nil, err
	}

	pack := &protocol.WorkspaceFactPack{
		WorkspaceID: ws,
		GeneratedAt: time.Now().UnixMilli(),
		Tasks:       make([]protocol.FactPackTaskItem, 0, len(tasks)),
		Drafts:      make([]protocol.FactPackDraftItem, 0, len(drafts)),
		Evals:       make([]protocol.FactPackEvalItem, 0, len(evals)),
		ThreadRuns:  make([]protocol.FactPackThreadRunItem, 0, len(threadRuns)),
	}

	populateFactPackTasks(pack, tasks)
	populateFactPackDraftsAndEvals(pack, drafts, evals, threadRuns)
	return pack, nil
}

func populateFactPackTasks(pack *protocol.WorkspaceFactPack, tasks []storage.TaskRunRow) {
	for _, t := range tasks {
		pack.Summary.TotalTasks++
		pack.Summary.TotalQABounces += t.QABounces
		switch t.Status {
		case storage.TaskStatusQueued:
			pack.Summary.QueuedTasks++
		case storage.TaskStatusRunning:
			pack.Summary.RunningTasks++
		case storage.TaskStatusReview:
			pack.Summary.ReviewTasks++
		case storage.TaskStatusBlocked:
			pack.Summary.BlockedTasks++
		case storage.TaskStatusDone:
			pack.Summary.DoneTasks++
		case storage.TaskStatusCancelled:
			pack.Summary.CancelledTasks++
		}
		pack.Tasks = append(pack.Tasks, protocol.FactPackTaskItem{
			RefID:        "task:" + t.ID,
			ID:           t.ID,
			ThreadID:     t.ThreadID,
			Title:        t.Title,
			Stage:        t.Stage,
			OwnerAgentID: t.OwnerAgentID,
			Status:       t.Status,
			QABounces:    t.QABounces,
			MaxBounces:   t.MaxBounces,
			ArtifactPath: t.ArtifactPath,
			AnchorMsgID:  t.AnchorMsgID,
			Summary:      t.Summary,
			UpdatedAt:    t.UpdatedAt,
		})
	}
}

func populateFactPackDraftsAndEvals(
	pack *protocol.WorkspaceFactPack,
	drafts []storage.DraftPlanRow,
	evals []storage.EvalRunRow,
	threadRuns []storage.ThreadRunRow,
) {
	for _, d := range drafts {
		switch d.Status {
		case storage.DraftStatusPending:
			pack.Summary.PendingDrafts++
		case storage.DraftStatusApproved:
			pack.Summary.ApprovedDrafts++
		}
		pack.Drafts = append(pack.Drafts, protocol.FactPackDraftItem{
			RefID:             "draft:" + d.ID,
			ID:                d.ID,
			Title:             d.Title,
			Status:            d.Status,
			PayloadHash:       d.PayloadHash,
			KickoffDispatched: d.KickoffDispatched,
			CreatedGroupID:    d.CreatedGroupID,
			CreatedAt:         d.CreatedAt,
			DecidedAt:         d.DecidedAt,
		})
	}
	for _, ev := range evals {
		pack.Summary.TotalEvals++
		if ev.Status == storage.EvalStatusRunning {
			pack.Summary.RunningEvals++
		}
		pack.Evals = append(pack.Evals, protocol.FactPackEvalItem{
			RefID:      "eval:" + ev.ID,
			ID:         ev.ID,
			ThreadID:   ev.ThreadID,
			Topic:      ev.Topic,
			Status:     ev.Status,
			RoundCount: ev.RoundCount,
			Summary:    ev.Summary,
			UpdatedAt:  ev.UpdatedAt,
		})
	}
	for _, tr := range threadRuns {
		switch tr.Status {
		case storage.RunStatusRunning:
			pack.Summary.RunningThreads++
		case storage.RunStatusStalled:
			pack.Summary.StalledThreads++
		}
		pack.ThreadRuns = append(pack.ThreadRuns, protocol.FactPackThreadRunItem{
			RefID:           "thread_run:" + tr.ThreadID,
			ThreadID:        tr.ThreadID,
			RunMode:         tr.RunMode,
			Status:          tr.Status,
			ActiveAgentID:   tr.ActiveAgentID,
			NoProgressTurns: tr.NoProgressTurns,
			PausedReason:    tr.PausedReason,
			UpdatedAt:       tr.UpdatedAt,
		})
	}
}
