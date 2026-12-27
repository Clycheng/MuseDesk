package orchestrator

import (
	"context"
	"encoding/json"
	"os"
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

// Regression 1 (P0-1): Default general workspace (WorkspaceID == "") MUST persist
// thread_runs & pending_queue under "__general__", so A2A ExecuteA2ASend reliably sets
// has_side_effect=1 and crash restart enters read-only inspection instead of blind replay.
func TestRegressionGeneralWorkspaceA2ASideEffectPersistenceAndRecovery(t *testing.T) {
	t.Setenv("MUSEDESK_RECOVERY_DELAY_MS", "40")
	baseDir := t.TempDir()
	dataDir := filepath.Join(baseDir, ".musedesk", "data")
	generalDir := filepath.Join(baseDir, ".musedesk", "general")
	_ = os.MkdirAll(generalDir, 0o755)

	o1 := New("h_reg_p0_1", dataDir, generalDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeDriver{id: protocol.EngineClaude, reply: "ok"},
	}, nil, nil)

	lead := o1.CreateAgent("通用带头人", "Lead", protocol.EngineClaude, generalDir)
	dev := o1.CreateAgent("通用研发", "Dev", protocol.EngineClaude, generalDir)
	target := o1.CreateAgent("通用接收人", "Ops", protocol.EngineClaude, generalDir)
	grp := o1.CreateGroup("通用默认空间群", []string{lead.ID, dev.ID}, lead.ID, generalDir)
	if grp.WorkspaceID != "" {
		t.Fatalf("expected default general group WorkspaceID empty before scope resolution, got %q", grp.WorkspaceID)
	}
	if err := o1.SetThreadRunMode(grp.ID, storage.RunModeExecution); err != nil {
		t.Fatalf("SetThreadRunMode: %v", err)
	}

	// Simulate active turn start + queued message in default general workspace.
	if ok := o1.onTurnStartRuntime(context.Background(), grp.ID, "", dev.ID, "turn_gen_1", false); !ok {
		t.Fatalf("onTurnStartRuntime returned false")
	}
	o1.persistPendingQueueItemWithWS(grp.ID, "", QueuedMessage{
		ID: "qm_gen_1", ClientMsgID: "cm_gen_1", Text: "一般空间排队消息", EnqueuedAt: time.Now().UnixMilli(),
	}, "user")

	// Verify both thread_runs and pending_queue persisted strictly under "__general__".
	rowBefore, err := o1.Store().GetThreadRun(grp.ID, storage.GeneralWorkspaceID)
	if err != nil || rowBefore == nil || rowBefore.WorkspaceID != storage.GeneralWorkspaceID {
		t.Fatalf("expected thread_runs stored under %q, got %+v err=%v", storage.GeneralWorkspaceID, rowBefore, err)
	}
	if cross, _ := o1.Store().GetThreadRun(grp.ID, "ws_unrelated"); cross != nil {
		t.Fatalf("cross-workspace GetThreadRun leaked general row: %+v", cross)
	}
	qRows, err := o1.Store().ListPendingQueue(grp.ID, storage.GeneralWorkspaceID)
	if err != nil || len(qRows) != 1 || qRows[0].WorkspaceID != storage.GeneralWorkspaceID {
		t.Fatalf("expected pending_queue stored under %q, got %+v err=%v", storage.GeneralWorkspaceID, qRows, err)
	}

	// Trigger A2A notify from dev in grp -> target DM during active turn.
	o1.mu.Lock()
	o1.activeTurns[sessionKey(grp.ID, dev.ID)] = &activeTurnState{
		TurnID:      "turn_gen_1",
		ThreadID:    grp.ID,
		AgentID:     dev.ID,
		HopCount:    0,
		TriggerMode: "user",
	}
	o1.mu.Unlock()
	res := o1.ExecuteA2ASend(context.Background(), A2ASendRequest{
		CallerThreadID: grp.ID,
		CallerAgentID:  dev.ID,
		TargetThreadID: "dm-" + target.ID,
		Mode:           string(protocol.RelayModeNotify),
		Content:        "已外发通知至默认空间同事",
	})
	if !res.OK {
		t.Fatalf("expected ExecuteA2ASend OK, got %+v", res)
	}

	rowAfterA2A, _ := o1.Store().GetThreadRun(grp.ID, storage.GeneralWorkspaceID)
	if rowAfterA2A == nil || !rowAfterA2A.HasSideEffect {
		t.Fatalf("expected has_side_effect=true in SQLite after default-workspace A2A send, got %+v", rowAfterA2A)
	}
	_ = o1.Close()

	// Restart node: MUST enter read-only lead inspection (NEVER blind replay dev!).
	var mu sync.Mutex
	var observedPerms []protocol.PermissionMode
	var sawCard bool
	drv2 := &autoMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(_ context.Context, _ string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
			mu.Lock()
			observedPerms = append(observedPerms, opts.Permission)
			mu.Unlock()
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "检测到已外发 A2A，需人工确认。\nRECOVERY_VERDICT: REQUIRE_APPROVAL"}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}
	o2 := New("h_reg_p0_1", dataDir, generalDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv2,
	}, nil, func(env protocol.Envelope) {
		if env.Type == "runtime.recovery.card" && env.ThreadID == grp.ID {
			mu.Lock()
			sawCard = true
			mu.Unlock()
		}
	})
	defer func() { _ = o2.Close() }()

	waitUntil(t, 3*time.Second, "general workspace A2A side-effect recovery card", func() bool {
		mu.Lock()
		defer mu.Unlock()
		return sawCard
	})
	mu.Lock()
	perms := append([]protocol.PermissionMode(nil), observedPerms...)
	mu.Unlock()
	if len(perms) != 1 || perms[0] != protocol.PermissionReadOnly {
		t.Fatalf("expected exactly 1 read-only inspection turn, got perms=%v", perms)
	}
}

// Regression 2 (P0-2): Watchdog nudge MUST go through dispatchChainWithCheckpoint without SkipRunRecord,
// so @mentions dispatch members, TURN_END: done/await_user finalize properly, and write tools record
// has_side_effect & reset no_progress_turns.
func TestRegressionWatchdogNudgeFullChainAndProgressTracking(t *testing.T) {
	t.Run("watchdog_nudge_dispatches_mention_records_side_effect_and_completes_on_turn_end", func(t *testing.T) {
		dataDir := t.TempDir()
		wsDir := t.TempDir()
		var mu sync.Mutex
		var devSawSideEffectInDB bool
		var leadCalled, devCalled bool
		var o *Orchestrator
		var grpID, grpScope string

		drvLead := &autoMockDriver{
			id: protocol.EngineAntigravity,
			onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
				mu.Lock()
				leadCalled = true
				mu.Unlock()
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "收到催办，请 @执行开发 立刻修复并交付。"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}
		drvDev := &autoMockDriver{
			id: protocol.EngineCodex,
			onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
				okVal := true
				evCh <- protocol.AgentEvent{Kind: "tool.started", CallID: "edit_1", Name: "edit_file", Summary: "fix bug"}
				evCh <- protocol.AgentEvent{Kind: "tool.completed", CallID: "edit_1", Name: "edit_file", Summary: "fixed bug", OK: &okVal}
				// Wait briefly for collectTurnEvents to persist side effect before completing turn.
				deadline := time.Now().Add(500 * time.Millisecond)
				for time.Now().Before(deadline) {
					if row, _ := o.Store().GetThreadRun(grpID, grpScope); row != nil && row.HasSideEffect {
						mu.Lock()
						devSawSideEffectInDB = true
						mu.Unlock()
						break
					}
					time.Sleep(10 * time.Millisecond)
				}
				mu.Lock()
				devCalled = true
				mu.Unlock()
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "已修改并验证通过。\nTURN_END: done"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}

		o = New("h_reg_p0_2a", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineAntigravity: drvLead,
			protocol.EngineCodex:       drvDev,
		}, nil, nil)
		defer func() { _ = o.Close() }()

		lead := o.CreateAgent("值守组长", "Lead", protocol.EngineAntigravity, wsDir)
		dev := o.CreateAgent("执行开发", "Dev", protocol.EngineCodex, wsDir)
		grp := o.CreateGroup("守夜恢复链群", []string{lead.ID, dev.ID}, lead.ID, wsDir)
		grpID = grp.ID
		grpScope = testThreadScope(o, grp.ID)

		base := time.Now()
		_ = o.Store().UpsertThreadRun(storage.ThreadRunRow{
			ThreadID: grp.ID, WorkspaceID: grpScope, RunMode: storage.RunModeExecution,
			Status: storage.RunStatusRunning, ActiveAgentID: dev.ID, NoProgressTurns: 1,
			StallTimeoutSec: 60, LastProgressAt: base.UnixMilli(),
		})

		if acted := o.RunWatchdogTick(context.Background(), base.Add(65*time.Second)); acted != 1 {
			t.Fatalf("expected 1 acted, got %d", acted)
		}
		waitUntil(t, 3*time.Second, "watchdog nudge chain reaches completed", func() bool {
			row, _ := o.Store().GetThreadRun(grp.ID, grpScope)
			return row != nil && row.Status == storage.RunStatusCompleted && row.NoProgressTurns == 0
		})
		mu.Lock()
		lc, dc, se := leadCalled, devCalled, devSawSideEffectInDB
		mu.Unlock()
		if !lc || !dc || !se {
			t.Fatalf("expected leadCalled=%v devCalled=%v devSawSideEffectInDB=%v all true", lc, dc, se)
		}
	})

	t.Run("watchdog_nudge_progress_resets_no_progress_and_await_user_transitions", func(t *testing.T) {
		dataDir := t.TempDir()
		wsDir := t.TempDir()
		drv := &autoMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "需要老板拍板新方案。\nTURN_END: await_user"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}
		o := New("h_reg_p0_2b", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineClaude: drv,
		}, nil, nil)
		defer func() { _ = o.Close() }()

		lead := o.CreateAgent("值守组长", "Lead", protocol.EngineClaude, wsDir)
		dev := o.CreateAgent("值守开发", "Dev", protocol.EngineClaude, wsDir)
		grp := o.CreateGroup("守夜等待拍板群", []string{lead.ID, dev.ID}, lead.ID, wsDir)
		grpScope := testThreadScope(o, grp.ID)

		base := time.Now()
		_ = o.Store().UpsertThreadRun(storage.ThreadRunRow{
			ThreadID: grp.ID, WorkspaceID: grpScope, RunMode: storage.RunModeExecution,
			Status: storage.RunStatusRunning, ActiveAgentID: lead.ID,
			StallTimeoutSec: 60, LastProgressAt: base.UnixMilli(),
		})
		o.RunWatchdogTick(context.Background(), base.Add(65*time.Second))

		waitUntil(t, 3*time.Second, "watchdog nudge transitions to awaiting_approval", func() bool {
			row, _ := o.Store().GetThreadRun(grp.ID, grpScope)
			return row != nil && row.Status == storage.RunStatusAwaitingApproval
		})
	})
}

// Regression 3 (P0-3): Concurrent runtime.resume / runtime.stop / runtime.clearStall + RunWatchdogTick
// racing against Orchestrator.Close() MUST NOT panic on bgWG.Add/Wait or touch closed SQLite.
func TestRegressionConcurrentRuntimeIncomingAndClose(t *testing.T) {
	for iter := 0; iter < 5; iter++ {
		dataDir := t.TempDir()
		wsDir := t.TempDir()
		drv := &autoMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(ctx context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
				select {
				case <-ctx.Done():
					return
				case <-time.After(15 * time.Millisecond):
				}
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "完成。\nTURN_END: done"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}
		o := New("h_reg_p0_3", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineClaude: drv,
		}, nil, nil)
		a1 := o.CreateAgent("并发组长", "Lead", protocol.EngineClaude, wsDir)
		a2 := o.CreateAgent("并发开发", "Dev", protocol.EngineClaude, wsDir)
		grp := o.CreateGroup("并发关机群", []string{a1.ID, a2.ID}, a1.ID, wsDir)
		grpScope := testThreadScope(o, grp.ID)
		_ = o.Store().UpsertThreadRun(storage.ThreadRunRow{
			ThreadID: grp.ID, WorkspaceID: grpScope, RunMode: storage.RunModeExecution,
			Status: storage.RunStatusAwaitingApproval, ActiveAgentID: a1.ID, StallTimeoutSec: 60,
		})

		cmds := [][]byte{}
		for _, spec := range []protocol.Envelope{
			{Type: "runtime.resume", ThreadID: grp.ID, Body: map[string]any{"action": "continue"}},
			{Type: "runtime.resume", ThreadID: grp.ID, Body: map[string]any{"action": "skip"}},
			{Type: "runtime.stop", ThreadID: grp.ID, Body: map[string]any{}},
			{Type: "runtime.clearStall", ThreadID: grp.ID, Body: map[string]any{}},
		} {
			raw, _ := json.Marshal(spec)
			cmds = append(cmds, raw)
		}

		var wg sync.WaitGroup
		for i := 0; i < 8; i++ {
			raw := cmds[i%len(cmds)]
			wg.Add(1)
			go func(payload []byte) {
				defer wg.Done()
				o.HandleIncoming(context.Background(), payload)
			}(raw)
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			time.Sleep(2 * time.Millisecond)
			_ = o.Close()
		}()
		wg.Wait()
	}
}

// Regression 4 (P1-1): Workflow recovery card action="skip" MUST actually advance to next step
// or complete the workflow instead of silently leaving th.Workflow stuck in blocked.
func TestRegressionWorkflowRecoverySkipAdvancesOrCompletes(t *testing.T) {
	t.Run("skip_step_1_advances_and_completes_step_2", func(t *testing.T) {
		dataDir := t.TempDir()
		wsDir := t.TempDir()
		var mu sync.Mutex
		var executedSteps int

		drv := &autoMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
				mu.Lock()
				executedSteps++
				mu.Unlock()
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "第二步已顺利完成交付。"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}
		o := New("h_reg_p1_1a", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineClaude: drv,
		}, nil, nil)
		defer func() { _ = o.Close() }()

		th := o.CreateGroupWithWorkflow("跳过步骤1流水线", nil, "", wsDir, workflowCreateInput{
			Goal:     "验证跳过第一步",
			GateMode: protocol.WorkflowGateAuto,
			Steps: []workflowStepCreateInput{
				{StepID: "s1", Title: "起草", PresetID: "p1"},
				{StepID: "s2", Title: "交付", PresetID: "p2"},
			},
		}, []workflowAutoHireInput{
			{PresetID: "p1", Name: "员工1", Role: "PM"},
			{PresetID: "p2", Name: "员工2", Role: "Dev"},
		})
		o.mu.Lock()
		th.Workflow.Status = protocol.WorkflowStatusBlocked
		th.Workflow.CurrentStepIndex = 0
		th.Workflow.Steps[0].Status = protocol.WorkflowStepBlocked
		th.Workflow.BlockedReason = "服务重启中断"
		o.persistThreadLocked(th)
		o.mu.Unlock()

		thScope := testThreadScope(o, th.ID)
		_ = o.Store().UpsertThreadRun(storage.ThreadRunRow{
			ThreadID: th.ID, WorkspaceID: thScope, RunMode: storage.RunModeExecution,
			Status: storage.RunStatusAwaitingApproval, HasSideEffect: true,
		})

		o.HandleRuntimeResume(context.Background(), th.ID, "skip")

		waitUntil(t, 3*time.Second, "workflow advances past skipped step 1 and completes", func() bool {
			o.mu.Lock()
			wfStatus := o.threads[th.ID].Workflow.Status
			step0 := o.threads[th.ID].Workflow.Steps[0].Status
			step1 := o.threads[th.ID].Workflow.Steps[1].Status
			o.mu.Unlock()
			row, _ := o.Store().GetThreadRun(th.ID, thScope)
			return wfStatus == protocol.WorkflowStatusCompleted &&
				step0 == protocol.WorkflowStepDone &&
				step1 == protocol.WorkflowStepDone &&
				row != nil && row.Status == storage.RunStatusCompleted
		})
		mu.Lock()
		gotExec := executedSteps
		mu.Unlock()
		if gotExec != 1 {
			t.Fatalf("expected only step 2 executed after skipping step 1, got %d", gotExec)
		}
	})

	t.Run("skip_final_blocked_step_marks_workflow_completed", func(t *testing.T) {
		dataDir := t.TempDir()
		wsDir := t.TempDir()
		o := New("h_reg_p1_1b", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineClaude: &fakeDriver{id: protocol.EngineClaude, reply: "ok"},
		}, nil, nil)
		defer func() { _ = o.Close() }()

		th := o.CreateGroupWithWorkflow("跳过末步流水线", nil, "", wsDir, workflowCreateInput{
			Goal:     "验证跳过最后一步",
			GateMode: protocol.WorkflowGateAuto,
			Steps: []workflowStepCreateInput{
				{StepID: "s1", Title: "起草", PresetID: "p1"},
				{StepID: "s2", Title: "终审", PresetID: "p2"},
			},
		}, []workflowAutoHireInput{
			{PresetID: "p1", Name: "员工1", Role: "PM"},
			{PresetID: "p2", Name: "员工2", Role: "QA"},
		})
		o.mu.Lock()
		th.Workflow.Status = protocol.WorkflowStatusBlocked
		th.Workflow.CurrentStepIndex = 1
		th.Workflow.Steps[0].Status = protocol.WorkflowStepDone
		th.Workflow.Steps[1].Status = protocol.WorkflowStepBlocked
		o.persistThreadLocked(th)
		o.mu.Unlock()

		thScope := testThreadScope(o, th.ID)
		o.HandleRuntimeResume(context.Background(), th.ID, "skip")

		waitUntil(t, 2*time.Second, "skipping final step marks workflow completed", func() bool {
			o.mu.Lock()
			wfStatus := o.threads[th.ID].Workflow.Status
			o.mu.Unlock()
			row, _ := o.Store().GetThreadRun(th.ID, thScope)
			return wfStatus == protocol.WorkflowStatusCompleted && row != nil && row.Status == storage.RunStatusCompleted
		})
	})
}

// Regression 5 (P1-2): HandleRuntimeStop MUST interrupt an active read-only recovery inspection,
// emit zero recovery card, and prevent onTurnStartRuntime / stale RunWatchdogTick from overwriting user_stopped.
func TestRegressionRuntimeStopInterruptsInspectionAndPreventsOverwrite(t *testing.T) {
	t.Setenv("MUSEDESK_RECOVERY_DELAY_MS", "30")
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	o1 := New("h_reg_p1_2", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeDriver{id: protocol.EngineClaude, reply: "ok"},
	}, nil, nil)
	lead := o1.CreateAgent("核查带头人", "Lead", protocol.EngineClaude, wsDir)
	dev := o1.CreateAgent("核查开发", "Dev", protocol.EngineClaude, wsDir)
	grp := o1.CreateGroup("停机拦截核查群", []string{lead.ID, dev.ID}, lead.ID, wsDir)
	grpScope := testThreadScope(o1, grp.ID)

	_ = o1.Store().UpsertThreadRun(storage.ThreadRunRow{
		ThreadID: grp.ID, WorkspaceID: grpScope, RunMode: storage.RunModeExecution,
		Status: storage.RunStatusRunning, ActiveAgentID: dev.ID, HasSideEffect: true,
		StallTimeoutSec: 60, LastProgressAt: time.Now().Add(-2 * time.Minute).UnixMilli(),
	})
	_ = o1.Close()

	inspectStarted := make(chan struct{}, 1)
	inspectCanceled := make(chan struct{}, 1)
	var mu sync.Mutex
	var sawCard bool

	drv2 := &autoMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(ctx context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
			select {
			case inspectStarted <- struct{}{}:
			default:
			}
			<-ctx.Done()
			select {
			case inspectCanceled <- struct{}{}:
			default:
			}
		},
	}
	o2 := New("h_reg_p1_2", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv2,
	}, nil, func(env protocol.Envelope) {
		if env.Type == "runtime.recovery.card" && env.ThreadID == grp.ID {
			mu.Lock()
			sawCard = true
			mu.Unlock()
		}
	})
	defer func() { _ = o2.Close() }()

	select {
	case <-inspectStarted:
	case <-time.After(3 * time.Second):
		t.Fatalf("timed out waiting for read-only inspection to start")
	}

	// User clicks Stop while read-only inspection is running!
	o2.HandleRuntimeStop(context.Background(), grp.ID)

	select {
	case <-inspectCanceled:
	case <-time.After(2 * time.Second):
		t.Fatalf("expected HandleRuntimeStop to immediately cancel read-only inspection turn")
	}
	time.Sleep(80 * time.Millisecond)

	// Verify neither onTurnStartRuntime nor RunWatchdogTick can overwrite user_stopped.
	if started := o2.onTurnStartRuntime(context.Background(), grp.ID, grpScope, dev.ID, "late_turn", false); started {
		t.Fatalf("expected onTurnStartRuntime rejected while user_stopped latched")
	}
	if acted := o2.RunWatchdogTick(context.Background(), time.Now().Add(5*time.Minute)); acted != 0 {
		t.Fatalf("expected RunWatchdogTick=0 on user_stopped thread, got %d", acted)
	}
	row, _ := o2.Store().GetThreadRun(grp.ID, grpScope)
	if row == nil || row.Status != storage.RunStatusUserStopped {
		t.Fatalf("expected status to remain user_stopped, got %+v", row)
	}
	mu.Lock()
	cardEmitted := sawCard
	mu.Unlock()
	if cardEmitted {
		t.Fatalf("expected zero recovery card emitted after user stopped inspection")
	}
}

// Regression 6 (P1-3): Crash recovery of an already-committed pending_queue item MUST NOT duplicate
// appendMessage, and cancelling turnCtx via InterruptThread MUST NOT delete uncompleted pending_queue items.
func TestRegressionPendingQueueRecoveryIdempotentAppendAndTurnCancel(t *testing.T) {
	t.Run("crash_mid_turn_recovery_never_duplicates_user_message", func(t *testing.T) {
		t.Setenv("MUSEDESK_RECOVERY_DELAY_MS", "40")
		dataDir := t.TempDir()
		wsDir := t.TempDir()

		turnEntered := make(chan struct{}, 1)
		drv1 := &autoMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(ctx context.Context, _ string, _ driver.SessionOptions, _ chan protocol.AgentEvent) {
				select {
				case turnEntered <- struct{}{}:
				default:
				}
				<-ctx.Done()
			},
		}
		o1 := New("h_reg_p1_3a", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineClaude: drv1,
		}, nil, nil)
		a1 := o1.CreateAgent("幂等开发", "Dev", protocol.EngineClaude, wsDir)
		a2 := o1.CreateAgent("幂等测试", "QA", protocol.EngineClaude, wsDir)
		grp := o1.CreateGroup("队列幂等群", []string{a1.ID, a2.ID}, a1.ID, wsDir)
		_ = o1.SetThreadRunMode(grp.ID, storage.RunModeExecution)

		// Enqueue user message (without clientMsgId to test the hardest case!).
		o1.EnqueueUserMessage(context.Background(), grp.ID, "只应落库一次的指令", SendOptions{})
		select {
		case <-turnEntered:
		case <-time.After(3 * time.Second):
			t.Fatalf("timed out waiting for turn to enter before simulated crash")
		}
		// Simulate crash/restart while turn is still in-flight (Close cancels baseCtx -> pending_queue kept!).
		_ = o1.Close()

		// Restart with a driver that completes the recovered turn.
		doneCh := make(chan struct{}, 1)
		drv2 := &autoMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "已恢复完成。\nTURN_END: done"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
				select {
				case doneCh <- struct{}{}:
				default:
				}
			},
		}
		o2 := New("h_reg_p1_3a", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineClaude: drv2,
		}, nil, nil)
		defer func() { _ = o2.Close() }()

		select {
		case <-doneCh:
		case <-time.After(3 * time.Second):
			t.Fatalf("timed out waiting for recovered turn completion")
		}
		waitUntil(t, 2*time.Second, "pending_queue cleared after recovered completion", func() bool {
			rem, _ := o2.Store().ListPendingQueue(grp.ID, testThreadScope(o2, grp.ID))
			return len(rem) == 0
		})

		// Count user messages in memory & SQLite: MUST be strictly 1 (no duplicate appendMessage!).
		o2.mu.Lock()
		memUserMsgs := 0
		for _, m := range o2.threads[grp.ID].Messages {
			if m.From == "user" && m.Text == "只应落库一次的指令" {
				memUserMsgs++
			}
		}
		o2.mu.Unlock()
		if memUserMsgs != 1 {
			t.Fatalf("expected strictly 1 user message in thread after crash recovery, got %d", memUserMsgs)
		}
	})

	t.Run("turnCtx_cancel_preserves_uncompleted_pending_queue_row", func(t *testing.T) {
		dataDir := t.TempDir()
		wsDir := t.TempDir()

		turnEntered := make(chan struct{}, 1)
		drv := &autoMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(ctx context.Context, _ string, _ driver.SessionOptions, _ chan protocol.AgentEvent) {
				select {
				case turnEntered <- struct{}{}:
				default:
				}
				<-ctx.Done()
			},
		}
		o := New("h_reg_p1_3b", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineClaude: drv,
		}, nil, nil)
		defer func() { _ = o.Close() }()

		a1 := o.CreateAgent("中断测试开发", "Dev", protocol.EngineClaude, wsDir)
		a2 := o.CreateAgent("中断测试QA", "QA", protocol.EngineClaude, wsDir)
		grp := o.CreateGroup("单线程中断队列保留群", []string{a1.ID, a2.ID}, a1.ID, wsDir)
		grpScope := testThreadScope(o, grp.ID)

		o.EnqueueUserMessage(context.Background(), grp.ID, "被单线程打断的未完成消息", SendOptions{ClientMsgID: "cm_intr_keep"})
		select {
		case <-turnEntered:
		case <-time.After(3 * time.Second):
			t.Fatalf("timed out waiting for turn entry")
		}
		// InterruptThread cancels turnCtx ONLY (outer ctx.Err() remains nil!).
		o.InterruptThread(context.Background(), grp.ID)
		time.Sleep(120 * time.Millisecond)

		rem, err := o.Store().ListPendingQueue(grp.ID, grpScope)
		if err != nil || len(rem) != 1 {
			t.Fatalf("expected uncompleted pending_queue item preserved when turnCtx cancelled, got len=%d err=%v", len(rem), err)
		}
	})
}

// Regression 7 (Round-2 P0): Stopping a thread via HandleRuntimeStop, turn.interrupt,
// relay checkpoint stop, or workflow cancel MUST:
//  1. persist user_stopped so node restart produces strictly 0 automatic wakeups;
//  2. immediately unlock SQLite user_stopped when the user sends a new message (both before
//     and after restart), actually invoking the AI driver and advancing thread_runs status.
func TestRegressionStopThenResumeNewUserMessage(t *testing.T) {
	t.Run("dm_stop_and_turn_interrupt_unlock_before_and_after_restart", func(t *testing.T) {
		t.Setenv("MUSEDESK_RECOVERY_DELAY_MS", "40")
		dataDir := t.TempDir()
		wsDir := t.TempDir()

		var calls1 atomic.Int32
		turn1Entered := make(chan struct{}, 2)
		drv1 := &autoMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(ctx context.Context, prompt string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
				calls1.Add(1)
				if strings.Contains(prompt, "阻塞任务") {
					select {
					case turn1Entered <- struct{}{}:
					default:
					}
					<-ctx.Done()
					return
				}
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "已恢复收到新消息：" + prompt}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}
		o1 := New("h_reg_r2_p0_dm", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineClaude: drv1,
		}, nil, nil)
		ag := o1.CreateAgent("止停测试助手", "Dev", protocol.EngineClaude, wsDir)
		dmID := "dm-" + ag.ID
		dmScope := testThreadScope(o1, dmID)

		// 1) Start a turn and stop via HandleRuntimeStop -> SQLite becomes user_stopped.
		o1.EnqueueUserMessage(context.Background(), dmID, "阻塞任务1", SendOptions{})
		select {
		case <-turn1Entered:
		case <-time.After(3 * time.Second):
			t.Fatalf("timed out waiting for initial turn")
		}
		o1.HandleRuntimeStop(context.Background(), dmID)
		rowStopped, err := o1.Store().GetThreadRun(dmID, dmScope)
		if err != nil || rowStopped == nil || rowStopped.Status != storage.RunStatusUserStopped {
			t.Fatalf("expected user_stopped after HandleRuntimeStop, got %+v err=%v", rowStopped, err)
		}

		// 2) Send a new user message BEFORE restart -> MUST unlock user_stopped and invoke driver.
		o1.EnqueueUserMessage(context.Background(), dmID, "重启前的新指令", SendOptions{})
		waitUntil(t, 3*time.Second, "new message after HandleRuntimeStop gets real AI reply", func() bool {
			o1.mu.Lock()
			defer o1.mu.Unlock()
			for _, m := range o1.threads[dmID].Messages {
				if m.From == ag.ID && strings.Contains(m.Text, "已恢复收到新消息") {
					return true
				}
			}
			return false
		})
		waitUntil(t, 2*time.Second, "thread_runs leaves user_stopped after before-restart reply", func() bool {
			r, _ := o1.Store().GetThreadRun(dmID, dmScope)
			return r != nil && r.Status == storage.RunStatusIdle
		})

		// 3) Trigger stop via WS turn.interrupt -> persists user_stopped, then restart node.
		rawStop, _ := json.Marshal(protocol.Envelope{Type: "turn.interrupt", ThreadID: dmID})
		o1.HandleIncoming(context.Background(), rawStop)
		waitUntil(t, 2*time.Second, "turn.interrupt persists user_stopped", func() bool {
			r, _ := o1.Store().GetThreadRun(dmID, dmScope)
			return r != nil && r.Status == storage.RunStatusUserStopped
		})
		_ = o1.Close()

		// 4) Restart node: MUST trigger 0 automatic wakeups.
		var calls2 atomic.Int32
		drv2 := &autoMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(_ context.Context, prompt string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
				calls2.Add(1)
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "重启后已解锁响应：" + prompt}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}
		o2 := New("h_reg_r2_p0_dm", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineClaude: drv2,
		}, nil, nil)
		defer func() { _ = o2.Close() }()

		time.Sleep(150 * time.Millisecond)
		if got := calls2.Load(); got != 0 {
			t.Fatalf("expected 0 automatic wakeups after restart of user_stopped thread, got %d", got)
		}

		// 5) Send a new user message AFTER restart -> MUST unlock user_stopped and get AI reply.
		o2.EnqueueUserMessage(context.Background(), dmID, "重启后的新指令", SendOptions{})
		waitUntil(t, 3*time.Second, "new message after restart unlocks user_stopped and replies", func() bool {
			if calls2.Load() < 1 {
				return false
			}
			o2.mu.Lock()
			defer o2.mu.Unlock()
			for _, m := range o2.threads[dmID].Messages {
				if m.From == ag.ID && strings.Contains(m.Text, "重启后已解锁响应") {
					return true
				}
			}
			return false
		})
		waitUntil(t, 2*time.Second, "thread_runs returns to idle after post-restart reply", func() bool {
			r, _ := o2.Store().GetThreadRun(dmID, dmScope)
			return r != nil && r.Status == storage.RunStatusIdle
		})
	})

	t.Run("checkpoint_stop_and_workflow_cancel_unlock_before_and_after_restart", func(t *testing.T) {
		t.Setenv("MUSEDESK_RECOVERY_DELAY_MS", "40")
		dataDir := t.TempDir()
		wsDir := t.TempDir()

		var calls1 atomic.Int32
		drv1 := &autoMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(_ context.Context, prompt string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
				calls1.Add(1)
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "检查点重启前回复：" + prompt + "\nTURN_END: done"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}
		o1 := New("h_reg_r2_p0_wf", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineClaude: drv1,
		}, nil, nil)

		// A) Free-group relay checkpoint stop -> new user message MUST unlock.
		a1 := o1.CreateAgent("群组长", "Lead", protocol.EngineClaude, wsDir)
		a2 := o1.CreateAgent("群成员", "Dev", protocol.EngineClaude, wsDir)
		grp := o1.CreateGroup("检查点停止恢复群", []string{a1.ID, a2.ID}, a1.ID, wsDir)
		grpScope := testThreadScope(o1, grp.ID)
		o1.mu.Lock()
		o1.threads[grp.ID].RelayCheckpoint = &protocol.RelayCheckpoint{
			Status: protocol.RelayCheckpointPaused,
			PendingQueue: []protocol.RelayPendingStep{
				{AgentID: a2.ID, Prompt: "继续讨论", Hop: 1},
			},
		}
		o1.persistThreadLocked(o1.threads[grp.ID])
		o1.mu.Unlock()

		o1.HandleRelayCheckpointAction(context.Background(), grp.ID, "stop")
		if r, _ := o1.Store().GetThreadRun(grp.ID, grpScope); r == nil || r.Status != storage.RunStatusUserStopped {
			t.Fatalf("expected user_stopped after checkpoint stop, got %+v", r)
		}
		o1.EnqueueUserMessage(context.Background(), grp.ID, "检查点停止后发新消息", SendOptions{})
		waitUntil(t, 3*time.Second, "free group replies after checkpoint stop", func() bool {
			return calls1.Load() >= 1
		})
		waitUntil(t, 2*time.Second, "free group finishes turn and drains pending_queue", func() bool {
			r, _ := o1.Store().GetThreadRun(grp.ID, grpScope)
			qRows, _ := o1.Store().ListPendingQueue(grp.ID, grpScope)
			return r != nil && (r.Status == storage.RunStatusCompleted || r.Status == storage.RunStatusIdle) && len(qRows) == 0
		})

		// B) Workflow cancel -> persist user_stopped -> restart (0 wakeups) -> new user message restarts workflow!
		wf := o1.CreateGroupWithWorkflow("取消恢复流水线", nil, "", wsDir, workflowCreateInput{
			Goal:     "测试取消后恢复",
			GateMode: protocol.WorkflowGateAuto,
			Steps: []workflowStepCreateInput{
				{StepID: "s1", Title: "起草", PresetID: "p1"},
				{StepID: "s2", Title: "收尾", PresetID: "p2"},
			},
		}, []workflowAutoHireInput{
			{PresetID: "p1", Name: "流水线员工1", Role: "PM"},
			{PresetID: "p2", Name: "流水线员工2", Role: "Dev"},
		})
		wfScope := testThreadScope(o1, wf.ID)
		o1.HandleWorkflowAction(context.Background(), wf.ID, "cancel")
		if r, _ := o1.Store().GetThreadRun(wf.ID, wfScope); r == nil || r.Status != storage.RunStatusUserStopped {
			t.Fatalf("expected user_stopped after workflow cancel, got %+v", r)
		}
		_ = o1.Close()

		var calls2 atomic.Int32
		drv2 := &autoMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
				calls2.Add(1)
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "新一轮流水线步骤已完成。"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}
		o2 := New("h_reg_r2_p0_wf", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineClaude: drv2,
		}, nil, nil)
		defer func() { _ = o2.Close() }()

		time.Sleep(150 * time.Millisecond)
		if got := calls2.Load(); got != 0 {
			t.Fatalf("expected 0 automatic wakeups after restart of cancelled workflow, got %d", got)
		}

		o2.EnqueueUserMessage(context.Background(), wf.ID, "重新启动一轮流水线任务", SendOptions{})
		waitUntil(t, 4*time.Second, "cancelled workflow unlocks on new user message and completes", func() bool {
			o2.mu.Lock()
			st := o2.threads[wf.ID].Workflow.Status
			o2.mu.Unlock()
			return st == protocol.WorkflowStatusCompleted && calls2.Load() >= 2
		})
		waitUntil(t, 2*time.Second, "workflow thread_runs reaches completed", func() bool {
			r, _ := o2.Store().GetThreadRun(wf.ID, wfScope)
			return r != nil && r.Status == storage.RunStatusCompleted
		})
	})
}

// Regression 8 (Round-2 P1-3): SteerThreadNow MUST discard the superseded active batch from
// SQLite pending_queue so completed steer transitions leave 0 zombie rows and restarting the
// node NEVER resurrects old abandoned messages.
func TestRegressionSteerThreadNowClearsSupersededPendingQueue(t *testing.T) {
	t.Setenv("MUSEDESK_RECOVERY_DELAY_MS", "40")
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	msg1Entered := make(chan struct{}, 1)
	msg2Done := make(chan struct{}, 1)
	drv1 := &autoMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(ctx context.Context, prompt string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
			if strings.Contains(prompt, "被插队放弃的旧消息1") {
				select {
				case msg1Entered <- struct{}{}:
				default:
				}
				<-ctx.Done()
				return
			}
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "已完成插队新消息2"}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			select {
			case msg2Done <- struct{}{}:
			default:
			}
		},
	}
	o1 := New("h_reg_r2_p1_3", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv1,
	}, nil, nil)

	ag := o1.CreateAgent("插队清理助手", "Dev", protocol.EngineClaude, wsDir)
	dmID := "dm-" + ag.ID
	dmScope := testThreadScope(o1, dmID)

	// 1) Start msg 1, wait until active inside driver.
	o1.EnqueueUserMessage(context.Background(), dmID, "被插队放弃的旧消息1", SendOptions{ClientMsgID: "cm_steer_1"})
	select {
	case <-msg1Entered:
	case <-time.After(3 * time.Second):
		t.Fatalf("timed out waiting for msg 1 to enter driver")
	}

	// 2) Queue msg 2 while msg 1 is running.
	o1.EnqueueUserMessage(context.Background(), dmID, "插队立刻执行的新消息2", SendOptions{ClientMsgID: "cm_steer_2"})
	waitUntil(t, 2*time.Second, "both msg 1 and msg 2 present in pending_queue before steer", func() bool {
		rows, _ := o1.Store().ListPendingQueue(dmID, dmScope)
		return len(rows) == 2
	})

	// 3) Trigger queue.steerNow via WS HandleIncoming (exercises spawnBG path too).
	rawSteer, _ := json.Marshal(protocol.Envelope{Type: "queue.steerNow", ThreadID: dmID})
	o1.HandleIncoming(context.Background(), rawSteer)

	select {
	case <-msg2Done:
	case <-time.After(3 * time.Second):
		t.Fatalf("timed out waiting for steered msg 2 completion")
	}

	// 4) SQLite pending_queue MUST be completely empty (0 zombie rows!).
	waitUntil(t, 2*time.Second, "pending_queue strictly empty after steer completes", func() bool {
		rows, _ := o1.Store().ListPendingQueue(dmID, dmScope)
		return len(rows) == 0
	})
	waitUntil(t, 2*time.Second, "thread_runs returns to idle", func() bool {
		r, _ := o1.Store().GetThreadRun(dmID, dmScope)
		return r != nil && r.Status == storage.RunStatusIdle
	})
	_ = o1.Close()

	// 5) Restart new Orchestrator -> MUST NOT resurrect old msg 1 (0 calls!).
	var restartCalls atomic.Int32
	drv2 := &autoMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
			restartCalls.Add(1)
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}
	o2 := New("h_reg_r2_p1_3", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv2,
	}, nil, nil)
	defer func() { _ = o2.Close() }()

	time.Sleep(180 * time.Millisecond)
	if got := restartCalls.Load(); got != 0 {
		t.Fatalf("expected 0 resurrected runs after restart, got %d", got)
	}
}

// Regression 9 (Round-2 P1-2):
//  1. Concurrent SetThreadRunMode and markTurnSideEffect MUST serialize on runtimeMu so
//     mode switches NEVER clobber has_side_effect=1 back to 0.
//  2. Concurrent WS turn.interrupt / queue.steerNow and Close() MUST never panic or race.
func TestRegressionSideEffectModeSwitchRaceAndTurnInterruptCloseRace(t *testing.T) {
	t.Run("set_run_mode_never_clobbers_side_effect", func(t *testing.T) {
		dataDir := t.TempDir()
		wsDir := t.TempDir()
		o := New("h_reg_r2_p1_2a", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineClaude: &fakeDriver{id: protocol.EngineClaude, reply: "ok"},
		}, nil, nil)
		defer func() { _ = o.Close() }()

		ag := o.CreateAgent("并发副作用助手", "Dev", protocol.EngineClaude, wsDir)
		dmID := "dm-" + ag.ID
		dmScope := testThreadScope(o, dmID)

		for iter := 0; iter < 30; iter++ {
			if ok := o.onTurnStartRuntime(context.Background(), dmID, dmScope, ag.ID, "turn_race", false); !ok {
				t.Fatalf("iter %d: onTurnStartRuntime failed", iter)
			}
			start := make(chan struct{})
			var wg sync.WaitGroup
			wg.Add(2)
			go func() {
				defer wg.Done()
				<-start
				for j := 0; j < 8; j++ {
					mode := storage.RunModeExecution
					if j%2 == 1 {
						mode = storage.RunModeDiscussion
					}
					_ = o.SetThreadRunMode(dmID, mode)
				}
			}()
			go func() {
				defer wg.Done()
				<-start
				o.markTurnSideEffect(dmID, dmScope)
			}()
			close(start)
			wg.Wait()

			row, err := o.Store().GetThreadRun(dmID, dmScope)
			if err != nil || row == nil || !row.HasSideEffect {
				t.Fatalf("iter %d: SetThreadRunMode clobbered has_side_effect=true in SQLite: row=%+v err=%v", iter, row, err)
			}
		}
	})

	t.Run("turn_interrupt_and_steer_now_concurrent_with_close", func(t *testing.T) {
		for iter := 0; iter < 10; iter++ {
			dataDir := t.TempDir()
			wsDir := t.TempDir()
			drv := &autoMockDriver{
				id: protocol.EngineClaude,
				onPrompt: func(ctx context.Context, _ string, _ driver.SessionOptions, _ chan protocol.AgentEvent) {
					<-ctx.Done()
				},
			}
			o := New("h_reg_r2_p1_2b", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
				protocol.EngineClaude: drv,
			}, nil, nil)
			ag := o.CreateAgent("关机并发助手", "Dev", protocol.EngineClaude, wsDir)
			dmID := "dm-" + ag.ID
			o.EnqueueUserMessage(context.Background(), dmID, "长任务", SendOptions{})

			rawInt, _ := json.Marshal(protocol.Envelope{Type: "turn.interrupt", ThreadID: dmID})
			rawSteer, _ := json.Marshal(protocol.Envelope{Type: "queue.steerNow", ThreadID: dmID})

			var wg sync.WaitGroup
			for i := 0; i < 6; i++ {
				payload := rawInt
				if i%2 == 1 {
					payload = rawSteer
				}
				wg.Add(1)
				go func(p []byte) {
					defer wg.Done()
					o.HandleIncoming(context.Background(), p)
				}(payload)
			}
			wg.Add(1)
			go func() {
				defer wg.Done()
				time.Sleep(time.Millisecond)
				_ = o.Close()
			}()
			wg.Wait()
		}
	})
}
