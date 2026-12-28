package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

type autoMockSession struct {
	id       string
	opts     driver.SessionOptions
	onPrompt func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent)
	evCh     chan protocol.AgentEvent
}

func (s *autoMockSession) NativeID() string { return s.id }
func (s *autoMockSession) Alive() bool      { return true }
func (s *autoMockSession) Events() <-chan protocol.AgentEvent {
	return s.evCh
}
func (s *autoMockSession) SendPrompt(ctx context.Context, prompt string, _ ...driver.PromptAttachment) error {
	go s.onPrompt(ctx, prompt, s.opts, s.evCh)
	return nil
}
func (s *autoMockSession) AnswerPermission(context.Context, string, bool) error { return nil }
func (s *autoMockSession) Interrupt(context.Context) error                      { return nil }
func (s *autoMockSession) Close() error                                         { return nil }

type autoMockDriver struct {
	id       protocol.EngineID
	onPrompt func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent)
}

func (d *autoMockDriver) ID() protocol.EngineID { return d.id }
func (d *autoMockDriver) Detect(context.Context) (protocol.EngineStatus, error) {
	return protocol.EngineStatus{Engine: d.id, Installed: true, LoggedIn: true}, nil
}
func (d *autoMockDriver) Quota(context.Context) (*protocol.EngineQuota, error) {
	return &protocol.EngineQuota{Engine: d.id, LoggedIn: true}, nil
}
func (d *autoMockDriver) OpenSession(_ context.Context, opts driver.SessionOptions) (driver.EngineSession, error) {
	return &autoMockSession{
		id:       fmt.Sprintf("auto_%d", time.Now().UnixNano()),
		opts:     opts,
		onPrompt: d.onPrompt,
		evCh:     make(chan protocol.AgentEvent, 32),
	}, nil
}

func testThreadScope(o *Orchestrator, threadID string) string {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.resolveThreadWorkspaceIDLocked(o.threads[threadID])
}

func waitUntil(t *testing.T, timeout time.Duration, desc string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(15 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for: %s", desc)
}

// AC-1: running + has_side_effect=0 + 2 pending_queue items -> restart auto-resumes FIFO with TriggerMode="system";
// user_stopped thread receives ZERO wakeups.
func TestAutonomousCrashRecoveryNoSideEffectAndUserStoppedZeroWakeup(t *testing.T) {
	t.Setenv("MUSEDESK_RECOVERY_DELAY_MS", "40")
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	o1 := New("h_ac1", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeDriver{id: protocol.EngineClaude, reply: "ok"},
	}, nil, nil)
	a1 := o1.CreateAgent("执行开发", "后端工程师", protocol.EngineClaude, wsDir)
	a2 := o1.CreateAgent("辅助测试", "测试验收", protocol.EngineClaude, wsDir)
	execGrp := o1.CreateGroup("执行群", []string{a1.ID, a2.ID}, a1.ID, wsDir)
	stoppedGrp := o1.CreateGroup("已手停群", []string{a1.ID, a2.ID}, a1.ID, wsDir)

	if err := o1.SetThreadRunMode(execGrp.ID, storage.RunModeExecution); err != nil {
		t.Fatalf("SetThreadRunMode: %v", err)
	}
	execScope := testThreadScope(o1, execGrp.ID)
	// Seed running + has_side_effect=0 and 2 FIFO pending_queue items directly in SQLite (simulating mid-run crash).
	if err := o1.Store().UpsertThreadRun(storage.ThreadRunRow{
		ThreadID:        execGrp.ID,
		WorkspaceID:     execScope,
		RunMode:         storage.RunModeExecution,
		Status:          storage.RunStatusRunning,
		ActiveAgentID:   a1.ID,
		HasSideEffect:   false,
		StallTimeoutSec: storage.DefaultStallTimeoutSec,
		LastProgressAt:  time.Now().UnixMilli(),
	}); err != nil {
		t.Fatalf("seed exec thread_runs: %v", err)
	}
	p1, _ := json.Marshal(persistedQueuePayload{Text: "FIFO消息一：实现核心逻辑", ClientMsgID: "c_1"})
	p2, _ := json.Marshal(persistedQueuePayload{Text: "FIFO消息二：补齐单测", ClientMsgID: "c_2"})
	_ = o1.Store().EnqueuePendingMessage(storage.PendingQueueRow{
		ID: "qm_1", ThreadID: execGrp.ID, WorkspaceID: execScope,
		ClientMsgID: "c_1", PayloadJSON: string(p1), TriggerMode: "user", CreatedAt: 1000,
	})
	_ = o1.Store().EnqueuePendingMessage(storage.PendingQueueRow{
		ID: "qm_2", ThreadID: execGrp.ID, WorkspaceID: execScope,
		ClientMsgID: "c_2", PayloadJSON: string(p2), TriggerMode: "user", CreatedAt: 2000,
	})

	// Seed a user_stopped thread that MUST NOT wake up after restart.
	o1.HandleRuntimeStop(context.Background(), stoppedGrp.ID)
	_ = o1.Close()

	var mu sync.Mutex
	var recoveredPrompt string
	var observedTriggerMode string
	var totalCalls int
	var o2 *Orchestrator

	drv2 := &autoMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(_ context.Context, prompt string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
			mu.Lock()
			totalCalls++
			recoveredPrompt = prompt
			if o2 != nil {
				o2.mu.Lock()
				if st := o2.activeTurns[sessionKey(execGrp.ID, a1.ID)]; st != nil {
					observedTriggerMode = st.TriggerMode
				}
				o2.mu.Unlock()
			}
			mu.Unlock()
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "已按序完成两条排队消息。\nTURN_END: done"}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o2 = New("h_ac1", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv2,
	}, nil, nil)
	defer func() { _ = o2.Close() }()

	waitUntil(t, 3*time.Second, "FIFO startup recovery completion", func() bool {
		mu.Lock()
		defer mu.Unlock()
		return totalCalls >= 1 && observedTriggerMode != ""
	})
	// Give brief settle time to prove stoppedGrp never wakes up and pending_queue is cleared.
	time.Sleep(100 * time.Millisecond)

	mu.Lock()
	gotPrompt := recoveredPrompt
	gotTrigger := observedTriggerMode
	gotCalls := totalCalls
	mu.Unlock()

	if gotCalls != 1 {
		t.Fatalf("expected exactly 1 recovered coalesced call (0 for user_stopped), got %d", gotCalls)
	}
	if gotTrigger != TriggerModeSystem {
		t.Fatalf("expected TriggerMode=%q on startup recovery, got %q", TriggerModeSystem, gotTrigger)
	}
	idx1 := strings.Index(gotPrompt, "FIFO消息一")
	idx2 := strings.Index(gotPrompt, "FIFO消息二")
	if idx1 < 0 || idx2 < 0 || idx1 >= idx2 {
		t.Fatalf("expected strict FIFO order in recovered prompt, got: %s", gotPrompt)
	}

	waitUntil(t, 2*time.Second, "pending_queue drained in SQLite", func() bool {
		rem, _ := o2.Store().ListPendingQueue(execGrp.ID, testThreadScope(o2, execGrp.ID))
		return len(rem) == 0
	})

	stoppedRow, _ := o2.Store().GetThreadRun(stoppedGrp.ID, testThreadScope(o2, stoppedGrp.ID))
	if stoppedRow == nil || stoppedRow.Status != storage.RunStatusUserStopped {
		t.Fatalf("expected stoppedGrp to remain user_stopped, got %+v", stoppedRow)
	}
}

// AC-2: running + has_side_effect=1 -> NEVER blindly replays; wakes lead in read-only mode
// (both REQUIRE_APPROVAL recovery card & SAFE_TO_RESUME paths + no-lead direct card),
// and enforces TriggerMode="system" write/handoff/admin restrictions.
func TestAutonomousCrashRecoverySideEffectGuardAndSystemRestrictions(t *testing.T) {
	t.Run("lead_readonly_require_approval_and_no_blind_replay", func(t *testing.T) {
		t.Setenv("MUSEDESK_RECOVERY_DELAY_MS", "40")
		dataDir := t.TempDir()
		wsDir := t.TempDir()

		o1 := New("h_ac2a", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineClaude: &fakeDriver{id: protocol.EngineClaude, reply: "ok"},
		}, nil, nil)
		lead := o1.CreateAgent("带头人", "Tech Lead", protocol.EngineClaude, wsDir)
		dev := o1.CreateAgent("开发小张", "后端", protocol.EngineClaude, wsDir)
		grp := o1.CreateGroup("副作用群", []string{lead.ID, dev.ID}, lead.ID, wsDir)

		_ = o1.Store().UpsertThreadRun(storage.ThreadRunRow{
			ThreadID:        grp.ID,
			WorkspaceID:     testThreadScope(o1, grp.ID),
			RunMode:         storage.RunModeExecution,
			Status:          storage.RunStatusRunning,
			ActiveAgentID:   dev.ID,
			HasSideEffect:   true,
			StallTimeoutSec: storage.DefaultStallTimeoutSec,
			LastProgressAt:  time.Now().UnixMilli(),
		})
		_ = o1.Close()

		var mu sync.Mutex
		var seenPerms []protocol.PermissionMode
		var seenAgents []string
		var sawRecoveryCard bool
		var o2 *Orchestrator

		drv2 := &autoMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(_ context.Context, _ string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
				mu.Lock()
				seenPerms = append(seenPerms, opts.Permission)
				if o2 != nil {
					o2.mu.Lock()
					for k := range o2.activeTurns {
						seenAgents = append(seenAgents, k)
					}
					o2.mu.Unlock()
				}
				mu.Unlock()
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "检测到未提交写入，请人工确认。\nRECOVERY_VERDICT: REQUIRE_APPROVAL"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}
		o2 = New("h_ac2a", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineClaude: drv2,
		}, nil, func(env protocol.Envelope) {
			if env.Type == "runtime.recovery.card" && env.ThreadID == grp.ID {
				mu.Lock()
				sawRecoveryCard = true
				mu.Unlock()
			}
		})
		defer func() { _ = o2.Close() }()

		waitUntil(t, 3*time.Second, "runtime.recovery.card emitted", func() bool {
			mu.Lock()
			defer mu.Unlock()
			return sawRecoveryCard
		})

		mu.Lock()
		perms := append([]protocol.PermissionMode(nil), seenPerms...)
		agents := append([]string(nil), seenAgents...)
		mu.Unlock()

		if len(perms) != 1 || perms[0] != protocol.PermissionReadOnly {
			t.Fatalf("expected exactly 1 read-only lead inspection turn, got perms=%v", perms)
		}
		if len(agents) != 1 || !strings.HasSuffix(agents[0], ":"+lead.ID) {
			t.Fatalf("expected only lead agent to inspect (never replay dev %s), got %v", dev.ID, agents)
		}
		row, _ := o2.Store().GetThreadRun(grp.ID, testThreadScope(o2, grp.ID))
		if row == nil || row.Status != storage.RunStatusAwaitingApproval {
			t.Fatalf("expected awaiting_approval after REQUIRE_APPROVAL, got %+v", row)
		}
	})

	t.Run("lead_readonly_safe_to_resume_and_dm_direct_card", func(t *testing.T) {
		t.Setenv("MUSEDESK_RECOVERY_DELAY_MS", "40")
		dataDir := t.TempDir()
		wsDir := t.TempDir()

		o1 := New("h_ac2b", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineClaude: &fakeDriver{id: protocol.EngineClaude, reply: "ok"},
		}, nil, nil)
		lead := o1.CreateAgent("带头人", "Tech Lead", protocol.EngineClaude, wsDir)
		dev := o1.CreateAgent("开发小李", "后端", protocol.EngineClaude, wsDir)
		grp := o1.CreateGroup("安全续跑群", []string{lead.ID, dev.ID}, lead.ID, wsDir)
		dmID := "dm-" + dev.ID

		_ = o1.Store().UpsertThreadRun(storage.ThreadRunRow{
			ThreadID: grp.ID, WorkspaceID: testThreadScope(o1, grp.ID), RunMode: storage.RunModeExecution,
			Status: storage.RunStatusRunning, ActiveAgentID: dev.ID, HasSideEffect: true,
			StallTimeoutSec: 900, LastProgressAt: time.Now().UnixMilli(),
		})
		_ = o1.Store().UpsertThreadRun(storage.ThreadRunRow{
			ThreadID: dmID, WorkspaceID: testThreadScope(o1, dmID), RunMode: storage.RunModeExecution,
			Status: storage.RunStatusRunning, ActiveAgentID: dev.ID, HasSideEffect: true,
			StallTimeoutSec: 900, LastProgressAt: time.Now().UnixMilli(),
		})
		_ = o1.Close()

		var mu sync.Mutex
		var groupPrompts []string
		var sawDMCard bool

		drv2 := &autoMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(_ context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
				mu.Lock()
				groupPrompts = append(groupPrompts, prompt)
				mu.Unlock()
				if opts.Permission == protocol.PermissionReadOnly {
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "现场幂等安全。\nRECOVERY_VERDICT: SAFE_TO_RESUME"}
				} else {
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "已续跑交付完成。\nTURN_END: done"}
				}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}
		o2 := New("h_ac2b", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineClaude: drv2,
		}, nil, func(env protocol.Envelope) {
			if env.Type == "runtime.recovery.card" && env.ThreadID == dmID {
				mu.Lock()
				sawDMCard = true
				mu.Unlock()
			}
		})
		defer func() { _ = o2.Close() }()

		waitUntil(t, 3*time.Second, "group SAFE_TO_RESUME + DM direct recovery card", func() bool {
			mu.Lock()
			defer mu.Unlock()
			return sawDMCard && len(groupPrompts) >= 2
		})

		dmRow, _ := o2.Store().GetThreadRun(dmID, testThreadScope(o2, dmID))
		if dmRow == nil || dmRow.Status != storage.RunStatusAwaitingApproval {
			t.Fatalf("expected DM without lead to go straight to awaiting_approval, got %+v", dmRow)
		}
	})

	t.Run("system_trigger_blocks_admin_apply_and_requires_handoff_approval", func(t *testing.T) {
		dataDir := filepath.Join(t.TempDir(), "musedesk", "data")
		wsDir := filepath.Join(t.TempDir(), "proj")
		_ = os.MkdirAll(wsDir, 0o755)
		var mu sync.Mutex
		var permReqID string

		o := New("h_ac2c", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineClaude: &fakeDriver{id: protocol.EngineClaude, reply: "ok"},
		}, nil, func(env protocol.Envelope) {
			if env.Type == "agent.event" && env.Body["kind"] == "permission.requested" {
				if rid, ok := env.Body["requestId"].(string); ok {
					mu.Lock()
					permReqID = rid
					mu.Unlock()
				}
			}
		})
		defer func() { _ = o.Close() }()

		sec := o.CreateAgent("平台秘书", "秘书", protocol.EngineClaude, wsDir)
		target := o.CreateAgent("目标同事", "研发", protocol.EngineClaude, wsDir)
		_ = o.SetAgentPlatformAdmin(context.Background(), sec.ID, true)
		// Even if target is pre-trusted, TriggerMode="system" MUST still require explicit user approval!
		targetThreadID := "dm-" + target.ID
		_ = o.UpdateAgentProfileWithOptions(sec.ID, sec.Name, sec.Role, nil, false, []string{targetThreadID}, true)

		callerThreadID := "dm-" + sec.ID
		o.mu.Lock()
		o.activeTurns[sessionKey(callerThreadID, sec.ID)] = &activeTurnState{
			TurnID:      "sys_turn_1",
			ThreadID:    callerThreadID,
			AgentID:     sec.ID,
			HopCount:    0,
			TriggerMode: TriggerModeSystem,
		}
		o.mu.Unlock()

		// 1. Platform admin apply_plan under TriggerMode="system" routes to immutable draft_plans
		//    (zero direct creation, zero synchronous permission.requested blocking).
		planPayload := []byte(`{"summary":"试图在 system 回合建群","createAgents":[{"name":"待审员工","role":"开发"}]}`)
		statusCode, adminRes := o.ExecuteAdminApplyPlan(context.Background(), planPayload, callerThreadID, sec.ID)
		if statusCode != 200 || !adminRes.OK || adminRes.Status != "draft_created" || adminRes.DraftID == "" || adminRes.PayloadHash == "" {
			t.Fatalf("expected system turn routed to draft_created from ExecuteAdminApplyPlan, got code=%d res=%+v", statusCode, adminRes)
		}
		if len(adminRes.CreatedAgents) != 0 || len(adminRes.CreatedGroups) != 0 {
			t.Fatalf("system turn must NOT create agents/groups directly before owner approval: %+v", adminRes)
		}

		// 2. A2A handoff MUST NOT bypass approval via TrustedRelayTargets under TriggerMode="system".
		doneCh := make(chan A2ASendResult, 1)
		go func() {
			doneCh <- o.ExecuteA2ASend(context.Background(), A2ASendRequest{
				CallerThreadID: callerThreadID,
				CallerAgentID:  sec.ID,
				TargetThreadID: targetThreadID,
				Mode:           string(protocol.RelayModeHandoff),
				Content:        "系统唤醒尝试静默外发",
			})
		}()

		waitUntil(t, 2*time.Second, "system handoff forces permission.requested", func() bool {
			mu.Lock()
			defer mu.Unlock()
			return permReqID != ""
		})
		mu.Lock()
		rid := permReqID
		mu.Unlock()
		_ = o.AnswerPermissionWithOptions(context.Background(), rid, false, true)
		res := <-doneCh
		if res.OK || res.Status != "rejected_by_user" {
			t.Fatalf("expected rejected_by_user after declining system handoff, got %+v", res)
		}
	})
}

// AC-3: dual-track stopping (execution > 15 turns, no-progress stall=2, safety valve=30;
// discussion default 15 turns), buildRelayExcerpt fix, 3s broken-chain throwback (max 2, no self-recursion),
// and 0-Token stall watchdog.
func TestAutonomousDualTrackStoppingExcerptBrokenChainAndWatchdog(t *testing.T) {
	t.Run("buildRelayExcerpt_preserves_backticks_and_skips_headers", func(t *testing.T) {
		raw := "### 【工作产出物】\n\n#### 1. 核心交付\n**状态摘要**\n\n已完成 `Biome`、`Vitest` 与 `scripts/size-ratchet.mjs` 门禁接入（[spec](file:///tmp/spec.md)）。\n\n```go\nfmt.Println(\"ignored\")\n```"
		got := buildRelayExcerpt(raw, 120)
		if !strings.Contains(got, "Biome") || !strings.Contains(got, "Vitest") || !strings.Contains(got, "scripts/size-ratchet.mjs") {
			t.Fatalf("expected backticked filenames/commands preserved, got: %q", got)
		}
		if strings.Contains(got, "【工作产出物】") || strings.Contains(got, "核心交付") || strings.Contains(got, "状态摘要") {
			t.Fatalf("expected pure header lines skipped, got: %q", got)
		}
		if strings.Contains(got, "（）") || strings.Contains(got, "、、") || strings.Contains(got, "`") {
			t.Fatalf("unexpected corruption/backticks in excerpt: %q", got)
		}
	})

	t.Run("execution_passes_15_turns_and_hits_30_safety_valve", func(t *testing.T) {
		dataDir := t.TempDir()
		wsDir := t.TempDir()
		var mu sync.Mutex
		turns := 0

		drv := &autoMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
				mu.Lock()
				turns++
				n := turns
				mu.Unlock()
				okVal := true
				evCh <- protocol.AgentEvent{Kind: "tool.completed", CallID: fmt.Sprintf("c_%d", n), Name: "edit_file", Summary: "updated module", OK: &okVal}
				if n%2 == 1 {
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: fmt.Sprintf("第 %d 轮推进完成，交棒 @成员B 继续。", n)}
				} else {
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: fmt.Sprintf("第 %d 轮推进完成，交棒 @成员A 继续。", n)}
				}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}
		o := New("h_ac3a", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
		defer func() { _ = o.Close() }()

		a1 := o.CreateAgent("成员A", "开发", protocol.EngineClaude, wsDir)
		a2 := o.CreateAgent("成员B", "测试", protocol.EngineClaude, wsDir)
		grp := o.CreateGroup("执行长跑群", []string{a1.ID, a2.ID}, a1.ID, wsDir)
		_ = o.SetThreadRunMode(grp.ID, storage.RunModeExecution)

		o.HandleUserMessage(context.Background(), grp.ID, "开始持续交付")

		mu.Lock()
		gotTurns := turns
		mu.Unlock()
		if gotTurns != ExecutionSafetyValveTurns {
			t.Fatalf("expected execution mode to run past 8 & 15 and halt at %d safety valve, got %d", ExecutionSafetyValveTurns, gotTurns)
		}
		row, _ := o.Store().GetThreadRun(grp.ID, testThreadScope(o, grp.ID))
		if row == nil || row.Status != storage.RunStatusStalled {
			t.Fatalf("expected stalled status at safety valve, got %+v", row)
		}
	})

	t.Run("execution_stalls_after_2_no_progress_turns", func(t *testing.T) {
		dataDir := t.TempDir()
		wsDir := t.TempDir()
		var mu sync.Mutex
		turns := 0

		drv := &autoMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
				mu.Lock()
				turns++
				n := turns
				mu.Unlock()
				// Pure chatter: zero tools, zero file edits, zero stage markers.
				if n%2 == 1 {
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "我觉得可以再想想 @成员B"}
				} else {
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "我也觉得再看看 @成员A"}
				}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}
		o := New("h_ac3b", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
		defer func() { _ = o.Close() }()

		a1 := o.CreateAgent("成员A", "开发", protocol.EngineClaude, wsDir)
		a2 := o.CreateAgent("成员B", "测试", protocol.EngineClaude, wsDir)
		grp := o.CreateGroup("空转检测群", []string{a1.ID, a2.ID}, a1.ID, wsDir)
		_ = o.SetThreadRunMode(grp.ID, storage.RunModeExecution)

		o.HandleUserMessage(context.Background(), grp.ID, "推进任务")
		if turns != StallNoProgressTurns {
			t.Fatalf("expected execution mode to stall after %d no-progress turns, got %d", StallNoProgressTurns, turns)
		}
		row, _ := o.Store().GetThreadRun(grp.ID, testThreadScope(o, grp.ID))
		if row == nil || row.Status != storage.RunStatusStalled {
			t.Fatalf("expected stalled status, got %+v", row)
		}
	})

	t.Run("discussion_defaults_to_15_turn_checkpoint", func(t *testing.T) {
		dataDir := t.TempDir()
		wsDir := t.TempDir()
		var mu sync.Mutex
		turns := 0

		drv := &autoMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
				mu.Lock()
				turns++
				n := turns
				mu.Unlock()
				if n%2 == 1 {
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: fmt.Sprintf("观点 %d，问问 @成员B", n)}
				} else {
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: fmt.Sprintf("反驳 %d，交回 @成员A", n)}
				}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}
		o := New("h_ac3c", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
		defer func() { _ = o.Close() }()

		a1 := o.CreateAgent("成员A", "PM", protocol.EngineClaude, wsDir)
		a2 := o.CreateAgent("成员B", "设计", protocol.EngineClaude, wsDir)
		grp := o.CreateGroup("脑暴讨论群", []string{a1.ID, a2.ID}, a1.ID, wsDir)

		o.HandleUserMessage(context.Background(), grp.ID, "开始头脑风暴")
		if turns != DiscussionDefaultRelayTurns {
			t.Fatalf("expected discussion default checkpoint pause at %d turns, got %d", DiscussionDefaultRelayTurns, turns)
		}
		o.mu.Lock()
		cp := o.threads[grp.ID].RelayCheckpoint
		o.mu.Unlock()
		if cp == nil || cp.ExecutedTurns != 15 || cp.RoundLimit != 15 {
			t.Fatalf("expected persisted 15-turn checkpoint, got %+v", cp)
		}
	})

	t.Run("broken_chain_3s_throwback_max_2_and_no_self_recursion", func(t *testing.T) {
		dataDir := t.TempDir()
		wsDir := t.TempDir()
		var mu sync.Mutex
		var leadNudgeTriggers []string
		var leadTurns, memberTurns int
		var o *Orchestrator

		drvLead := &autoMockDriver{
			id: protocol.EngineAntigravity,
			onPrompt: func(_ context.Context, prompt string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
				mu.Lock()
				leadTurns++
				lt := leadTurns
				if strings.Contains(prompt, "系统断链兜底回抛") && o != nil {
					o.mu.Lock()
					for _, st := range o.activeTurns {
						leadNudgeTriggers = append(leadNudgeTriggers, st.TriggerMode)
					}
					o.mu.Unlock()
				}
				mu.Unlock()
				switch lt {
				case 1:
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "请 @执行成员 产出方案。"}
				case 2:
					// First throwback: lead delegates again to member (who forgets @ again)
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "收到，再请 @执行成员 补充细节。"}
				default:
					// Second throwback: lead wraps up WITHOUT @ and WITHOUT TURN_END -> must NOT self-recurse!
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "好了，我已综合各方意见并完成收口。"}
				}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}
		drvMember := &autoMockDriver{
			id: protocol.EngineCodex,
			onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
				mu.Lock()
				memberTurns++
				mu.Unlock()
				// Forgot to @ lead and forgot TURN_END!
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "我已修改完代码，功能准备好了。"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}

		o = New("h_ac3d", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineAntigravity: drvLead,
			protocol.EngineCodex:       drvMember,
		}, nil, nil)
		defer func() { _ = o.Close() }()
		o.SetBrokenChainDelay(35 * time.Millisecond)

		lead := o.CreateAgent("带头人", "Lead", protocol.EngineAntigravity, wsDir)
		member := o.CreateAgent("执行成员", "Dev", protocol.EngineCodex, wsDir)
		grp := o.CreateGroup("防漏接棒群", []string{lead.ID, member.ID}, lead.ID, wsDir)
		_ = o.SetThreadRunMode(grp.ID, storage.RunModeExecution)

		o.HandleUserMessage(context.Background(), grp.ID, "开始协作")

		waitUntil(t, 3*time.Second, "2 broken-chain throwbacks completed", func() bool {
			mu.Lock()
			defer mu.Unlock()
			return leadTurns == 3 && memberTurns == 2
		})
		// Ensure NO 3rd throwback / NO self-recursion happens!
		time.Sleep(150 * time.Millisecond)

		mu.Lock()
		finalLead, finalMember := leadTurns, memberTurns
		triggers := append([]string(nil), leadNudgeTriggers...)
		mu.Unlock()

		if finalLead != 3 || finalMember != 2 {
			t.Fatalf("expected 3 lead turns (1 initial + 2 nudges) and 2 member turns with 0 self-recursion, got lead=%d member=%d", finalLead, finalMember)
		}
		if len(triggers) != 2 || triggers[0] != TriggerModeSystem || triggers[1] != TriggerModeSystem {
			t.Fatalf("expected both broken-chain throwbacks to use TriggerMode=system, got %v", triggers)
		}
	})

	t.Run("zero_token_watchdog_scans_silently_nudges_and_stalls_at_2", func(t *testing.T) {
		dataDir := t.TempDir()
		wsDir := t.TempDir()
		var mu sync.Mutex
		var nudgeCalls int
		var stallEventSeen bool

		drv := &autoMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
				mu.Lock()
				nudgeCalls++
				mu.Unlock()
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "正在排查中"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}
		o := New("h_ac3e", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, func(env protocol.Envelope) {
			if env.Type == "agent.event" && env.Body["code"] == "runtime_stalled" {
				mu.Lock()
				stallEventSeen = true
				mu.Unlock()
			}
		})
		defer func() { _ = o.Close() }()

		lead := o.CreateAgent("值守组长", "Lead", protocol.EngineClaude, wsDir)
		dev := o.CreateAgent("值守开发", "Dev", protocol.EngineClaude, wsDir)
		grp := o.CreateGroup("守夜群", []string{lead.ID, dev.ID}, lead.ID, wsDir)

		grpScope := testThreadScope(o, grp.ID)
		baseTime := time.Now()
		_ = o.Store().UpsertThreadRun(storage.ThreadRunRow{
			ThreadID:        grp.ID,
			WorkspaceID:     grpScope,
			RunMode:         storage.RunModeExecution,
			Status:          storage.RunStatusRunning,
			ActiveAgentID:   dev.ID,
			StallTimeoutSec: 60,
			LastProgressAt:  baseTime.UnixMilli(),
		})

		// 1. Healthy tick (< 60s): 0 actions, 0 LLM calls (0-Token scan!)
		if acted := o.RunWatchdogTick(context.Background(), baseTime.Add(30*time.Second)); acted != 0 {
			t.Fatalf("expected 0 acted when healthy, got %d", acted)
		}
		time.Sleep(40 * time.Millisecond)
		mu.Lock()
		if nudgeCalls != 0 {
			mu.Unlock()
			t.Fatalf("expected 0 LLM calls on healthy watchdog tick, got %d", nudgeCalls)
		}
		mu.Unlock()

		// 2. First timeout tick (> 60s): 1st nudge
		if acted := o.RunWatchdogTick(context.Background(), baseTime.Add(65*time.Second)); acted != 1 {
			t.Fatalf("expected 1 acted on 1st timeout, got %d", acted)
		}
		waitUntil(t, 2*time.Second, "1st watchdog nudge settled", func() bool {
			mu.Lock()
			calls := nudgeCalls
			mu.Unlock()
			row, _ := o.Store().GetThreadRun(grp.ID, grpScope)
			return calls == 1 && row != nil && row.Status == storage.RunStatusRunning && row.ActiveTurnID == ""
		})

		// 3. Second timeout tick (> 60s after 1st nudge): 2nd nudge
		if acted := o.RunWatchdogTick(context.Background(), baseTime.Add(135*time.Second)); acted != 1 {
			t.Fatalf("expected 1 acted on 2nd timeout, got %d", acted)
		}
		waitUntil(t, 2*time.Second, "2nd watchdog nudge settled", func() bool {
			mu.Lock()
			calls := nudgeCalls
			mu.Unlock()
			row, _ := o.Store().GetThreadRun(grp.ID, grpScope)
			return calls == 2 && row != nil && row.Status == storage.RunStatusRunning && row.ActiveTurnID == ""
		})

		// 4. Third timeout tick (> 60s after 2nd nudge, noProgressTurns == 2): transitions to stalled!
		if acted := o.RunWatchdogTick(context.Background(), baseTime.Add(205*time.Second)); acted != 1 {
			t.Fatalf("expected 1 acted on 3rd timeout (stall transition), got %d", acted)
		}
		row, _ := o.Store().GetThreadRun(grp.ID, grpScope)
		if row == nil || row.Status != storage.RunStatusStalled {
			t.Fatalf("expected thread transitioned to stalled after 2 nudges, got %+v", row)
		}
		mu.Lock()
		stalled := stallEventSeen
		mu.Unlock()
		if !stalled {
			t.Fatalf("expected runtime_stalled event emitted")
		}
	})
}

// AC-4: WS runtime handlers (runtime.setMode / runtime.stop / runtime.resume / runtime.clearStall)
// and host.state runtime fields exposure.
func TestAutonomousRuntimeWSHandlersAndHostState(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()
	var mu sync.Mutex
	var lastHostState *protocol.Envelope

	o := New("h_ac4", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &fakeDriver{id: protocol.EngineClaude, reply: "已完成。\nTURN_END: done"},
	}, nil, func(env protocol.Envelope) {
		if env.Type == "host.state" {
			cp := env
			mu.Lock()
			lastHostState = &cp
			mu.Unlock()
		}
	})
	defer func() { _ = o.Close() }()

	a1 := o.CreateAgent("成员A", "Lead", protocol.EngineClaude, wsDir)
	a2 := o.CreateAgent("成员B", "Dev", protocol.EngineClaude, wsDir)
	grp := o.CreateGroup("协议测试群", []string{a1.ID, a2.ID}, a1.ID, wsDir)

	sendCmd := func(typ string, body map[string]any) {
		raw, _ := json.Marshal(protocol.Envelope{Type: typ, ThreadID: grp.ID, Body: body})
		o.HandleIncoming(context.Background(), raw)
	}

	grpScope := testThreadScope(o, grp.ID)

	// 1. runtime.setMode -> execution
	sendCmd("runtime.setMode", map[string]any{"runMode": "execution"})
	if row, _ := o.Store().GetThreadRun(grp.ID, grpScope); row == nil || row.RunMode != storage.RunModeExecution {
		t.Fatalf("expected execution mode after runtime.setMode, got %+v", row)
	}

	// 2. runtime.stop -> user_stopped + clears pending_queue
	_ = o.Store().EnqueuePendingMessage(storage.PendingQueueRow{
		ID: "qm_stop_1", ThreadID: grp.ID, WorkspaceID: grpScope,
		PayloadJSON: `{"text":"should be cleared"}`, CreatedAt: 100,
	})
	sendCmd("runtime.stop", map[string]any{})
	waitUntil(t, 2*time.Second, "runtime.stop persisted user_stopped", func() bool {
		row, _ := o.Store().GetThreadRun(grp.ID, grpScope)
		rem, _ := o.Store().ListPendingQueue(grp.ID, grpScope)
		return row != nil && row.Status == storage.RunStatusUserStopped && len(rem) == 0
	})

	// 3. host.sync exposes runMode & runStatus on ThreadRecord
	sendCmd("host.sync", map[string]any{})
	mu.Lock()
	hs := lastHostState
	mu.Unlock()
	if hs == nil {
		t.Fatalf("expected host.state envelope")
	}
	rawHS, _ := json.Marshal(hs.Body)
	if !strings.Contains(string(rawHS), `"runMode":"execution"`) || !strings.Contains(string(rawHS), `"runStatus":"user_stopped"`) {
		t.Fatalf("expected host.state to expose runMode & runStatus, got: %s", string(rawHS))
	}

	// 4. runtime.clearStall resets stalled thread to idle
	_ = o.Store().UpsertThreadRun(storage.ThreadRunRow{
		ThreadID: grp.ID, WorkspaceID: grpScope, RunMode: storage.RunModeExecution,
		Status: storage.RunStatusStalled, NoProgressTurns: 2, PausedReason: "stalled",
	})
	sendCmd("runtime.clearStall", map[string]any{})
	waitUntil(t, 2*time.Second, "runtime.clearStall resets to idle", func() bool {
		row, _ := o.Store().GetThreadRun(grp.ID, grpScope)
		return row != nil && row.Status == storage.RunStatusIdle && row.NoProgressTurns == 0
	})

	// 5. runtime.resume(action="skip") transitions awaiting_approval to idle
	_ = o.Store().UpsertThreadRun(storage.ThreadRunRow{
		ThreadID: grp.ID, WorkspaceID: grpScope, RunMode: storage.RunModeExecution,
		Status: storage.RunStatusAwaitingApproval, HasSideEffect: true, PausedReason: "need check",
	})
	sendCmd("runtime.resume", map[string]any{"action": "skip"})
	waitUntil(t, 2*time.Second, "runtime.resume skip clears awaiting_approval", func() bool {
		row, _ := o.Store().GetThreadRun(grp.ID, grpScope)
		return row != nil && row.Status == storage.RunStatusIdle && !row.HasSideEffect
	})

	// 6. Legacy turn.interrupt also persists user_stopped and clears pending_queue
	_ = o.Store().EnqueuePendingMessage(storage.PendingQueueRow{
		ID: "qm_intr_1", ThreadID: grp.ID, WorkspaceID: grpScope,
		PayloadJSON: `{"text":"must clear on interrupt"}`, CreatedAt: 200,
	})
	sendCmd("turn.interrupt", map[string]any{})
	waitUntil(t, 2*time.Second, "turn.interrupt persists user_stopped and clears queue", func() bool {
		row, _ := o.Store().GetThreadRun(grp.ID, grpScope)
		rem, _ := o.Store().ListPendingQueue(grp.ID, grpScope)
		return row != nil && row.Status == storage.RunStatusUserStopped && len(rem) == 0
	})
}

func TestSideEffectToolClassificationAndWorkflowSystemRecovery(t *testing.T) {
	t.Run("side_effect_tool_classifier", func(t *testing.T) {
		readOnlyCases := []string{
			"read_file", "grep", "list_dir", "musedesk_get_working_memory",
			"mcp__musedesk__musedesk_read_session", "mcp__musedesk__musedesk_admin_list_resources",
			"workspace.lease",
		}
		for _, tc := range readOnlyCases {
			if isSideEffectToolEvent(tc, "") {
				t.Fatalf("expected read-only tool %q to have hasSideEffect=false", tc)
			}
		}
		sideEffectCases := []string{
			"write_file", "edit_file", "run_command", "bash",
			"mcp__musedesk__musedesk_send_message", "mcp__musedesk__musedesk_admin_apply_plan",
		}
		for _, tc := range sideEffectCases {
			if !isSideEffectToolEvent(tc, "") {
				t.Fatalf("expected side-effect tool %q to have hasSideEffect=true", tc)
			}
		}
	})

	t.Run("workflow_clean_restart_resumes_as_system_and_syncs_completed", func(t *testing.T) {
		t.Setenv("MUSEDESK_RECOVERY_DELAY_MS", "40")
		dataDir := t.TempDir()
		wsDir := t.TempDir()

		o1 := New("h_wf_rec", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineClaude: &fakeDriver{id: protocol.EngineClaude, reply: "ok"},
		}, nil, nil)
		th := o1.CreateGroupWithWorkflow("流水线恢复群", nil, "", wsDir, workflowCreateInput{
			Goal:     "验证断电续跑身份",
			GateMode: protocol.WorkflowGateAuto,
			Steps: []workflowStepCreateInput{
				{StepID: "s1", Title: "起草方案", PresetID: "p1"},
				{StepID: "s2", Title: "审核交付", PresetID: "p2"},
			},
		}, []workflowAutoHireInput{
			{PresetID: "p1", Name: "策划A", Role: "PM"},
			{PresetID: "p2", Name: "审核B", Role: "QA"},
		})
		if th == nil {
			t.Fatalf("CreateGroupWithWorkflow returned nil")
		}
		// Simulate clean crash during step 1 (running, has_side_effect=0)
		o1.mu.Lock()
		th.Workflow.Status = protocol.WorkflowStatusRunning
		th.Workflow.CurrentStepIndex = 0
		th.Workflow.Steps[0].Status = protocol.WorkflowStepRunning
		o1.persistThreadLocked(th)
		o1.mu.Unlock()
		_ = o1.Store().UpsertThreadRun(storage.ThreadRunRow{
			ThreadID: th.ID, WorkspaceID: testThreadScope(o1, th.ID), RunMode: storage.RunModeExecution,
			Status: storage.RunStatusRunning, ActiveAgentID: th.Workflow.Steps[0].AgentID,
			HasSideEffect: false, StallTimeoutSec: storage.DefaultStallTimeoutSec, LastProgressAt: time.Now().UnixMilli(),
		})
		_ = o1.Close()

		var mu sync.Mutex
		var observedTriggers []string
		var o2 *Orchestrator
		drv2 := &autoMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(_ context.Context, _ string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
				if o2 != nil {
					o2.mu.Lock()
					for _, st := range o2.activeTurns {
						if st.ThreadID == th.ID {
							mu.Lock()
							observedTriggers = append(observedTriggers, st.TriggerMode)
							mu.Unlock()
						}
					}
					o2.mu.Unlock()
				}
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "本步骤交付完成。"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}
		o2 = New("h_wf_rec", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineClaude: drv2,
		}, nil, nil)
		defer func() { _ = o2.Close() }()

		waitUntil(t, 4*time.Second, "recovered workflow reaches completed in thread_runs", func() bool {
			row, _ := o2.Store().GetThreadRun(th.ID, testThreadScope(o2, th.ID))
			return row != nil && row.Status == storage.RunStatusCompleted
		})

		mu.Lock()
		trigs := append([]string(nil), observedTriggers...)
		mu.Unlock()
		if len(trigs) < 2 {
			t.Fatalf("expected both workflow steps executed during system recovery, got triggers=%v", trigs)
		}
		for i, tr := range trigs {
			if tr != TriggerModeSystem {
				t.Fatalf("step %d expected TriggerMode=%q, got %q", i, TriggerModeSystem, tr)
			}
		}
	})
}
