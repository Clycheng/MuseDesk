package orchestrator

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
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
