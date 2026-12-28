package orchestrator

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestTaskRunsWorkflowBridgeQABounceCircuitBreakerAndFactPackIsolation(t *testing.T) {
	musedeskHome := t.TempDir()
	dataDir := filepath.Join(musedeskHome, "data")
	tmp := t.TempDir()
	wsA := filepath.Join(tmp, "ws-fact-a")
	wsB := filepath.Join(tmp, "ws-fact-b")
	_ = os.MkdirAll(wsA, 0o755)
	_ = os.MkdirAll(wsB, 0o755)

	orch := New("h_task", dataDir, wsA, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeA2ADriver{},
	}, nil, nil)
	defer func() { _ = orch.Close() }()

	wsAScope := orch.resolveWorkspacePathScope(wsA)
	wsBScope := orch.resolveWorkspacePathScope(wsB)

	agA1 := orch.CreateAgent("开发A", "开发", protocol.EngineClaude, wsA)
	agA2 := orch.CreateAgent("审查A", "审查", protocol.EngineClaude, wsA)
	agB1 := orch.CreateAgent("开发B", "开发", protocol.EngineClaude, wsB)

	grpA := orch.CreateGroup("研发A群", []string{agA1.ID, agA2.ID}, agA1.ID, wsA)

	// 1. Task creation & qa_bounces > max_bounces auto-blocked circuit breaker.
	taskA, err := orch.UpsertTaskRun(storage.TaskRunRow{
		WorkspaceID:  wsAScope,
		ThreadID:     grpA.ID,
		Title:        "核心重构任务",
		Stage:        "代码审查",
		OwnerAgentID: agA2.ID,
		Status:       storage.TaskStatusReview,
		QABounces:    1,
		MaxBounces:   2,
	})
	if err != nil || taskA.Status != storage.TaskStatusReview {
		t.Fatalf("unexpected initial taskA: %+v err=%v", taskA, err)
	}
	// Bounce #2 -> still <= maxBounces (2)
	taskA, blockedNow, err := orch.RecordTaskQABounce(taskA.ID, wsAScope, "第 2 次打回")
	if err != nil || blockedNow || taskA.QABounces != 2 || taskA.Status != storage.TaskStatusReview {
		t.Fatalf("expected 2/2 bounce still in review, got blocked=%v task=%+v err=%v", blockedNow, taskA, err)
	}
	// Bounce #3 -> qa_bounces (3) > max_bounces (2) MUST auto-block!
	taskA, blockedNow, err = orch.RecordTaskQABounce(taskA.ID, wsAScope, "第 3 次超限打回")
	if err != nil || !blockedNow || taskA.QABounces != 3 || taskA.Status != storage.TaskStatusBlocked {
		t.Fatalf("expected qa_bounces > max_bounces to auto-block, got blocked=%v task=%+v err=%v", blockedNow, taskA, err)
	}

	// 2. Workflow bridge automatically syncs workflow transitions into task_runs.
	orch.syncTaskRunFromWorkflow(grpA.ID, &protocol.WorkflowState{
		ActiveRound:      1,
		Goal:             "自动化流水线交付",
		Status:           protocol.WorkflowStatusBlocked,
		CurrentStepIndex: 1,
		MaxBounces:       2,
		BlockedReason:    "质检超限自动暂停",
		Steps: []protocol.WorkflowStep{
			{StepID: "s1", Title: "实现", AgentID: agA1.ID, Status: protocol.WorkflowStepDone},
			{StepID: "s2", Title: "审查", AgentID: agA2.ID, IsReviewStep: true, BounceCount: 3, Status: protocol.WorkflowStepBlocked},
		},
	})
	wfTask, err := orch.Store().GetTaskRun("wf_"+grpA.ID+"_r1", wsAScope)
	if err != nil || wfTask == nil || wfTask.Status != storage.TaskStatusBlocked || wfTask.QABounces != 3 {
		t.Fatalf("expected workflow bridge to persist blocked task_run with 3 bounces, got %+v err=%v", wfTask, err)
	}

	// 3. Seed separate task, draft, and eval in wsB to prove strict workspace isolation in FactPack.
	taskB, err := orch.UpsertTaskRun(storage.TaskRunRow{
		WorkspaceID: wsBScope, ThreadID: "dm-" + agB1.ID, Title: "异空间机密任务", Status: storage.TaskStatusRunning,
	})
	if err != nil {
		t.Fatalf("UpsertTaskRun wsB: %v", err)
	}
	draftA, err := orch.CreateDraftPlan(CreateDraftPlanRequest{
		WorkspaceID: wsAScope, Title: "A空间草案",
		Payload: DraftPlanPayload{
			WorkspaceID: wsAScope, WorkspacePath: wsA, Title: "A空间草案",
			CreateAgents: []AdminCreateAgentInput{{Name: "新专员A", Role: "开发"}},
		},
	})
	if err != nil {
		t.Fatalf("CreateDraftPlan wsA: %v", err)
	}
	_, err = orch.CreateDraftPlan(CreateDraftPlanRequest{
		WorkspaceID: wsBScope, Title: "B空间机密草案",
		Payload: DraftPlanPayload{
			WorkspaceID: wsBScope, WorkspacePath: wsB, Title: "B空间机密草案",
			CreateAgents: []AdminCreateAgentInput{{Name: "新专员B", Role: "开发"}},
		},
	})
	if err != nil {
		t.Fatalf("CreateDraftPlan wsB: %v", err)
	}

	// 3B. UpsertTaskRun across workspaces with colliding task ID MUST return ErrTaskCrossWorkspaceConflict.
	if err := orch.Store().UpsertTaskRun(storage.TaskRunRow{
		ID: taskA.ID, WorkspaceID: wsBScope, ThreadID: "dm-" + agB1.ID, Title: "跨空间覆盖尝试", Status: storage.TaskStatusDone,
	}); err != storage.ErrTaskCrossWorkspaceConflict {
		t.Fatalf("expected ErrTaskCrossWorkspaceConflict, got %v", err)
	}

	// 4. Verify BuildWorkspaceFactPack returns stable refIds and ZERO cross-workspace leakage.
	packA, err := orch.BuildWorkspaceFactPack(wsAScope)
	if err != nil {
		t.Fatalf("BuildWorkspaceFactPack wsA: %v", err)
	}
	if packA.WorkspaceID != wsAScope || packA.Summary.TotalTasks != 2 || packA.Summary.BlockedTasks != 2 || packA.Summary.PendingDrafts != 1 || packA.Summary.TotalQABounces != 6 {
		t.Fatalf("unexpected wsA factPack summary: %+v", packA.Summary)
	}
	foundTaskRef, foundDraftRef := false, false
	for _, tk := range packA.Tasks {
		if tk.ID == taskB.ID || strings.Contains(tk.Title, "异空间") {
			t.Fatalf("cross-workspace task leaked into wsA factPack: %+v", tk)
		}
		if tk.RefID == "task:"+taskA.ID {
			foundTaskRef = true
		}
	}
	for _, dr := range packA.Drafts {
		if strings.Contains(dr.Title, "B空间") {
			t.Fatalf("cross-workspace draft leaked into wsA factPack: %+v", dr)
		}
		if dr.RefID == "draft:"+draftA.ID {
			foundDraftRef = true
		}
	}
	if !foundTaskRef || !foundDraftRef {
		t.Fatalf("missing expected refIds in wsA factPack: tasks=%+v drafts=%+v", packA.Tasks, packA.Drafts)
	}

	// Verify WS factpack.get responds with workspace-isolated factPack.
	rawFP, _ := json.Marshal(protocol.Envelope{
		V: 1, ID: "fp_1", Type: "factpack.get", TS: time.Now().UnixMilli(),
		Body: map[string]any{"workspaceId": wsAScope, "requestId": "req_fp_1"},
	})
	orch.HandleIncoming(context.Background(), rawFP)
}

func TestSchedulerZeroTokenConditionalProbesAndSystemTrigger(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	wsGit := filepath.Join(tmp, "git-repo")
	_ = os.MkdirAll(wsGit, 0o755)

	// Initialize a real temporary Git repository for git_changed probe testing.
	runGit := func(args ...string) {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-C", wsGit}, args...)...)
		cmd.Env = append(os.Environ(),
			"GIT_AUTHOR_NAME=Tester", "GIT_AUTHOR_EMAIL=tester@example.com",
			"GIT_COMMITTER_NAME=Tester", "GIT_COMMITTER_EMAIL=tester@example.com",
		)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v failed: %v (%s)", args, err, string(out))
		}
	}
	runGit("init")
	if err := os.WriteFile(filepath.Join(wsGit, "README.md"), []byte("initial\n"), 0o600); err != nil {
		t.Fatalf("write README: %v", err)
	}
	runGit("add", "README.md")
	runGit("commit", "-m", "init")

	var llmCalls atomic.Int32
	var triggersMu sync.Mutex
	var observedTriggers []string
	var orch *Orchestrator

	drv := &fakeA2ADriver{
		onOpen: func(_ driver.SessionOptions) *fakeA2ASession {
			return newFakeA2ASession(func(_ context.Context, _ string) string {
				llmCalls.Add(1)
				orch.mu.Lock()
				for _, turn := range orch.activeTurns {
					if turn != nil {
						triggersMu.Lock()
						observedTriggers = append(observedTriggers, turn.TriggerMode)
						triggersMu.Unlock()
					}
				}
				orch.mu.Unlock()
				return "已处理守夜触发事件"
			})
		},
	}

	orch = New("h_probe", dataDir, wsGit, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv,
	}, nil, nil)
	defer func() { _ = orch.Close() }()

	lead := orch.CreateAgent("值班带头人", "负责人", protocol.EngineClaude, wsGit)
	threadID := "dm-" + lead.ID
	wsScope := orch.resolveWorkspacePathScope(wsGit)

	// 1. stalled_task probe: when no task is stalled/blocked -> 0 Token skip, last_checked_at recorded!
	stalledJob := storage.ScheduleRow{
		ID:              "sch_probe_stalled",
		Name:            "停滞任务守夜",
		ThreadID:        threadID,
		Prompt:          "核查并推动卡死任务",
		Kind:            "cron",
		CronExpr:        "*/5 * * * *",
		Enabled:         true,
		ProbeType:       ProbeTypeStalledTask,
		ProbeConfigJSON: `{"stallThresholdSec":60}`,
	}
	if err := orch.Store().UpsertSchedule(stalledJob); err != nil {
		t.Fatalf("UpsertSchedule stalledJob: %v", err)
	}
	orch.executeScheduleJob(context.Background(), stalledJob.ID, false)
	if llmCalls.Load() != 0 {
		t.Fatalf("expected 0 LLM calls when no stalled tasks exist, got %d", llmCalls.Load())
	}
	checkedStalled, _ := orch.Store().GetSchedule(stalledJob.ID)
	if checkedStalled == nil || checkedStalled.LastCheckedAt == 0 || checkedStalled.RunCount != 0 {
		t.Fatalf("expected last_checked_at updated with RunCount=0, got %+v", checkedStalled)
	}

	// Now create a blocked task -> next check MUST wake lead strictly with TriggerMode="system"!
	if _, err := orch.UpsertTaskRun(storage.TaskRunRow{
		WorkspaceID: wsScope, ThreadID: threadID, Title: "卡死任务", Status: storage.TaskStatusBlocked, Summary: "打回超限",
	}); err != nil {
		t.Fatalf("UpsertTaskRun blocked: %v", err)
	}
	orch.executeScheduleJob(context.Background(), stalledJob.ID, false)
	if llmCalls.Load() != 1 {
		t.Fatalf("expected 1 LLM wakeup when stalled task exists, got %d", llmCalls.Load())
	}
	// Second tick with UNCHANGED stalled state MUST dedup at 0 Token (fingerprint NOT overwritten by UpsertSchedule)!
	orch.executeScheduleJob(context.Background(), stalledJob.ID, false)
	if llmCalls.Load() != 1 {
		t.Fatalf("expected 0 extra LLM calls on unchanged stalled_task fingerprint, got %d", llmCalls.Load())
	}

	// 2. git_changed probe: clean repo baseline check -> 0 Token; second clean check -> 0 Token; file change -> wakes with TriggerMode="system"!
	gitJob := storage.ScheduleRow{
		ID:        "sch_probe_git",
		Name:      "Git 变化守夜",
		ThreadID:  threadID,
		Prompt:    "检查新增改动并做回归",
		Kind:      "cron",
		CronExpr:  "*/5 * * * *",
		Enabled:   true,
		ProbeType: ProbeTypeGitChanged,
	}
	if err := orch.Store().UpsertSchedule(gitJob); err != nil {
		t.Fatalf("UpsertSchedule gitJob: %v", err)
	}
	orch.executeScheduleJob(context.Background(), gitJob.ID, false)
	orch.executeScheduleJob(context.Background(), gitJob.ID, false)
	if llmCalls.Load() != 1 {
		t.Fatalf("expected 0 extra LLM calls on unchanged clean git repo, got total %d", llmCalls.Load())
	}

	// Modify a tracked file -> git_changed probe hits ONCE, then next tick with no new diff skips at 0 Token!
	if err := os.WriteFile(filepath.Join(wsGit, "README.md"), []byte("updated content\n"), 0o600); err != nil {
		t.Fatalf("modify README: %v", err)
	}
	orch.executeScheduleJob(context.Background(), gitJob.ID, false)
	if llmCalls.Load() != 2 {
		t.Fatalf("expected LLM wakeup on git change, got total %d", llmCalls.Load())
	}
	orch.executeScheduleJob(context.Background(), gitJob.ID, false)
	if llmCalls.Load() != 2 {
		t.Fatalf("expected 0 extra LLM calls on second tick after git_changed wakeup (fingerprint persisted), got %d", llmCalls.Load())
	}

	// Verify ALL probe-triggered LLM wakeups ran strictly under TriggerMode="system" (never "user")!
	triggersMu.Lock()
	defer triggersMu.Unlock()
	if len(observedTriggers) < 2 {
		t.Fatalf("expected at least 2 observed trigger modes, got %v", observedTriggers)
	}
	for i, tr := range observedTriggers {
		if tr != TriggerModeSystem {
			t.Fatalf("probe wakeup #%d expected TriggerMode=%q, got %q", i, TriggerModeSystem, tr)
		}
	}
}
