package orchestrator

import (
	"context"
	"fmt"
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

func mustWriteFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("mkdir %s: %v", filepath.Dir(path), err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
}

func makeWorkspaceFileProbeJob(id, threadID string) storage.ScheduleRow {
	return storage.ScheduleRow{
		ID:        id,
		Name:      "资料文件守夜",
		ThreadID:  threadID,
		Prompt:    "只读核查新增或修改的资料，并按需提交草案计划。",
		Kind:      "cron",
		CronExpr:  "*/5 * * * *",
		Enabled:   true,
		ProbeType: ProbeTypeWorkspaceFileChanged,
	}
}

func TestProbeGuardrailReadOnlyOverrideAndHopCap(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	wsDir := filepath.Join(tmp, "ws-hop")
	if err := os.MkdirAll(wsDir, 0o755); err != nil {
		t.Fatalf("mkdir wsDir: %v", err)
	}

	var mu sync.Mutex
	var observedPerms []protocol.PermissionMode
	var observedModes []string
	var observedChainPerms []protocol.PermissionMode
	var invokedOrder []string
	var orch *Orchestrator

	drv := &fakeA2ADriver{
		onOpen: func(opts driver.SessionOptions) *fakeA2ASession {
			mu.Lock()
			observedPerms = append(observedPerms, opts.Permission)
			mu.Unlock()
			return newFakeA2ASession(func(_ context.Context, _ string) string {
				var curAgentID string
				orch.mu.Lock()
				for _, turn := range orch.activeTurns {
					if turn != nil {
						curAgentID = turn.AgentID
						mu.Lock()
						observedModes = append(observedModes, turn.TriggerMode)
						observedChainPerms = append(observedChainPerms, turn.ChainMinPerm)
						mu.Unlock()
					}
				}
				var curName string
				if ag := orch.agents[curAgentID]; ag != nil {
					curName = ag.Name
				}
				orch.mu.Unlock()

				mu.Lock()
				invokedOrder = append(invokedOrder, curName)
				mu.Unlock()

				switch curName {
				case "分析师A":
					return "已完成初步只读核查，请 @复核员B 继续评估。"
				case "复核员B":
					return "已复核完毕，请 @审计员C 再看一轮。"
				default:
					return "审计员C不应在2跳上限后被唤醒。"
				}
			})
		},
	}

	orch = New("h_hop", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv,
	}, nil, nil)
	defer func() { _ = orch.Close() }()

	agA := orch.CreateAgent("分析师A", "分析", protocol.EngineClaude, wsDir)
	agB := orch.CreateAgent("复核员B", "复核", protocol.EngineClaude, wsDir)
	agC := orch.CreateAgent("审计员C", "审计", protocol.EngineClaude, wsDir)
	// Explicitly grant agents auto/write permissions to prove ReadOnlyOverride overrides them!
	orch.mu.Lock()
	orch.agents[agA.ID].PermissionMode = protocol.PermissionAuto
	orch.agents[agB.ID].PermissionMode = protocol.PermissionAuto
	orch.agents[agC.ID].PermissionMode = protocol.PermissionAuto
	orch.mu.Unlock()

	grp := orch.CreateGroup("资料守夜群", []string{agA.ID, agB.ID, agC.ID}, agA.ID, wsDir)

	job := makeWorkspaceFileProbeJob("sch_hop_cap", grp.ID)
	if err := orch.Store().UpsertSchedule(job); err != nil {
		t.Fatalf("UpsertSchedule: %v", err)
	}

	// Baseline tick (0-Token)
	orch.executeScheduleJob(context.Background(), job.ID, false)
	if len(invokedOrder) != 0 {
		t.Fatalf("expected 0 turns on baseline, got %v", invokedOrder)
	}

	// Trigger workspace_file_changed -> should run Analyst A -> Reviewer B and STOP at MaxProbeRelayHops (2)!
	mustWriteFile(t, filepath.Join(wsDir, "proposal.md"), "# Q1 Plan\n")
	orch.executeScheduleJob(context.Background(), job.ID, false)

	mu.Lock()
	defer mu.Unlock()
	if len(invokedOrder) != MaxProbeRelayHops {
		t.Fatalf("expected exactly %d probe relay hops (A -> B), got %d: %v", MaxProbeRelayHops, len(invokedOrder), invokedOrder)
	}
	if invokedOrder[0] != "分析师A" || invokedOrder[1] != "复核员B" {
		t.Fatalf("unexpected relay order: %v", invokedOrder)
	}
	if len(observedPerms) != MaxProbeRelayHops {
		t.Fatalf("expected %d opened sessions, got %d", MaxProbeRelayHops, len(observedPerms))
	}
	for i, perm := range observedPerms {
		if perm != protocol.PermissionReadOnly {
			t.Fatalf("hop #%d expected driver Permission=%q (ReadOnlyOverride=true), got %q", i, protocol.PermissionReadOnly, perm)
		}
	}
	for i, mode := range observedModes {
		if mode != TriggerModeSystem {
			t.Fatalf("hop #%d expected TriggerMode=%q, got %q", i, TriggerModeSystem, mode)
		}
	}
	for i, cperm := range observedChainPerms {
		if cperm != protocol.PermissionReadOnly {
			t.Fatalf("hop #%d expected ChainMinPerm=%q, got %q", i, protocol.PermissionReadOnly, cperm)
		}
	}
}

func TestProbeGuardrailPendingDraftsCap(t *testing.T) {
	musedeskHome := t.TempDir()
	dataDir := filepath.Join(musedeskHome, "data")
	tmp := t.TempDir()
	wsA := filepath.Join(tmp, "ws-drafts-a")
	wsB := filepath.Join(tmp, "ws-drafts-b")
	_ = os.MkdirAll(wsA, 0o755)
	_ = os.MkdirAll(wsB, 0o755)

	var llmCalls atomic.Int32
	drv := &fakeA2ADriver{
		onOpen: func(_ driver.SessionOptions) *fakeA2ASession {
			return newFakeA2ASession(func(_ context.Context, _ string) string {
				llmCalls.Add(1)
				return "已只读分析完毕"
			})
		},
	}

	orch := New("h_draftcap", dataDir, wsA, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv,
	}, nil, nil)
	defer func() { _ = orch.Close() }()

	agA := orch.CreateAgent("值守A", "分析", protocol.EngineClaude, wsA)
	agB := orch.CreateAgent("值守B", "分析", protocol.EngineClaude, wsB)
	wsAScope := orch.resolveWorkspacePathScope(wsA)

	jobA := makeWorkspaceFileProbeJob("sch_draft_a", "dm-"+agA.ID)
	jobB := makeWorkspaceFileProbeJob("sch_draft_b", "dm-"+agB.ID)
	if err := orch.Store().UpsertSchedule(jobA); err != nil {
		t.Fatalf("UpsertSchedule A: %v", err)
	}
	if err := orch.Store().UpsertSchedule(jobB); err != nil {
		t.Fatalf("UpsertSchedule B: %v", err)
	}
	// Establish silent baselines
	orch.executeScheduleJob(context.Background(), jobA.ID, false)
	orch.executeScheduleJob(context.Background(), jobB.ID, false)

	// Seed MaxPendingDraftsForAutoWake (5) pending draft_plans in wsA
	var drafts []*storage.DraftPlanRow
	for i := 0; i < MaxPendingDraftsForAutoWake; i++ {
		dr, err := orch.CreateDraftPlan(CreateDraftPlanRequest{
			WorkspaceID: wsAScope,
			Title:       fmt.Sprintf("待审批草案 #%d", i+1),
			Payload: DraftPlanPayload{
				WorkspaceID: wsAScope, WorkspacePath: wsA,
				Title:        fmt.Sprintf("待审批草案 #%d", i+1),
				CreateAgents: []AdminCreateAgentInput{{Name: fmt.Sprintf("专员%d", i+1), Role: "分析"}},
			},
		})
		if err != nil {
			t.Fatalf("CreateDraftPlan #%d: %v", i+1, err)
		}
		drafts = append(drafts, dr)
	}

	// Trigger change in wsA -> MUST be silently skipped at 0-Token due to pending_drafts_cap!
	mustWriteFile(t, filepath.Join(wsA, "incoming.md"), "new material for A\n")
	orch.executeScheduleJob(context.Background(), jobA.ID, false)
	if llmCalls.Load() != 0 {
		t.Fatalf("expected 0 LLM calls when wsA has %d pending drafts, got %d", MaxPendingDraftsForAutoWake, llmCalls.Load())
	}
	checkedA, _ := orch.Store().GetSchedule(jobA.ID)
	if checkedA == nil || checkedA.RunCount != 0 || checkedA.LastCheckedAt == 0 {
		t.Fatalf("expected RunCount=0 and LastCheckedAt set on skipped probe, got %+v", checkedA)
	}

	// Workspace isolation: wsB has 0 pending drafts -> its file change MUST wake normally!
	mustWriteFile(t, filepath.Join(wsB, "incoming_b.md"), "new material for B\n")
	orch.executeScheduleJob(context.Background(), jobB.ID, false)
	if llmCalls.Load() != 1 {
		t.Fatalf("expected wsB to wake unaffected by wsA pending drafts, got llmCalls=%d", llmCalls.Load())
	}

	// Reject 1 pending draft in wsA (drops from 5 to 4) -> preserved unacknowledged change MUST now wake wsA!
	if err := orch.RejectDraftPlan(drafts[0].ID, wsAScope, "暂缓"); err != nil {
		t.Fatalf("RejectDraftPlan: %v", err)
	}
	orch.executeScheduleJob(context.Background(), jobA.ID, false)
	if llmCalls.Load() != 2 {
		t.Fatalf("expected wsA to wake once pending drafts dropped below cap, got llmCalls=%d", llmCalls.Load())
	}
}

func TestProbeGuardrailDailyWakeCapAndUTCRollover(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	wsDir := filepath.Join(tmp, "ws-daily")
	_ = os.MkdirAll(wsDir, 0o755)

	var llmCalls atomic.Int32
	drv := &fakeA2ADriver{
		onOpen: func(_ driver.SessionOptions) *fakeA2ASession {
			return newFakeA2ASession(func(_ context.Context, _ string) string {
				llmCalls.Add(1)
				return "每日守夜处理完成"
			})
		},
	}

	orch := New("h_daily", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv,
	}, nil, nil)
	defer func() { _ = orch.Close() }()

	var clockMu sync.Mutex
	curNow := time.Date(2026, 12, 28, 10, 0, 0, 0, time.UTC)
	orch.setProbeNowFn(func() time.Time {
		clockMu.Lock()
		defer clockMu.Unlock()
		return curNow
	})

	ag := orch.CreateAgent("值守专员", "分析", protocol.EngineClaude, wsDir)
	job := makeWorkspaceFileProbeJob("sch_daily", "dm-"+ag.ID)
	if err := orch.Store().UpsertSchedule(job); err != nil {
		t.Fatalf("UpsertSchedule: %v", err)
	}
	// Baseline tick (0-Token)
	orch.executeScheduleJob(context.Background(), job.ID, false)

	// 6 distinct changes on 2026-12-28 UTC -> all 6 allowed!
	for i := 1; i <= MaxDailyAutoWakesPerWorkspace; i++ {
		mustWriteFile(t, filepath.Join(wsDir, fmt.Sprintf("doc_%d.md", i)), fmt.Sprintf("content %d\n", i))
		orch.executeScheduleJob(context.Background(), job.ID, false)
		if got := int(llmCalls.Load()); got != i {
			t.Fatalf("wake #%d expected llmCalls=%d, got %d", i, i, got)
		}
	}

	// 7th change on the SAME UTC day -> MUST be silently skipped (0-Token)!
	mustWriteFile(t, filepath.Join(wsDir, "doc_7.md"), "content 7\n")
	orch.executeScheduleJob(context.Background(), job.ID, false)
	if got := int(llmCalls.Load()); got != MaxDailyAutoWakesPerWorkspace {
		t.Fatalf("7th wake on same UTC day should be skipped (0-Token), got llmCalls=%d", got)
	}

	// Verify persisted count equals 6 for 2026-12-28
	wsScope := orch.resolveWorkspacePathScope(wsDir)
	cnt, err := orch.Store().GetProbeDailyWakeCount(wsScope, "2026-12-28")
	if err != nil || cnt != MaxDailyAutoWakesPerWorkspace {
		t.Fatalf("expected persisted daily wake count=%d, got %d (err=%v)", MaxDailyAutoWakesPerWorkspace, cnt, err)
	}

	// Advance clock to next UTC day (2026-12-29 00:00:05 UTC) -> daily cap resets and doc_7.md wakes agent!
	clockMu.Lock()
	curNow = time.Date(2026, 12, 29, 0, 0, 5, 0, time.UTC)
	clockMu.Unlock()

	orch.executeScheduleJob(context.Background(), job.ID, false)
	if got := int(llmCalls.Load()); got != MaxDailyAutoWakesPerWorkspace+1 {
		t.Fatalf("expected daily cap reset on next UTC day to allow wake #%d, got %d", MaxDailyAutoWakesPerWorkspace+1, got)
	}
}

func TestProbeGuardrailUserStoppedEmergencyStop(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	wsDir := filepath.Join(tmp, "ws-stop")
	_ = os.MkdirAll(wsDir, 0o755)

	var llmCalls atomic.Int32
	drv := &fakeA2ADriver{
		onOpen: func(_ driver.SessionOptions) *fakeA2ASession {
			return newFakeA2ASession(func(_ context.Context, _ string) string {
				llmCalls.Add(1)
				return "已恢复运行"
			})
		},
	}

	orch := New("h_stop", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv,
	}, nil, nil)
	defer func() { _ = orch.Close() }()

	ag := orch.CreateAgent("急停测试员", "分析", protocol.EngineClaude, wsDir)
	threadID := "dm-" + ag.ID
	job := makeWorkspaceFileProbeJob("sch_stop", threadID)
	if err := orch.Store().UpsertSchedule(job); err != nil {
		t.Fatalf("UpsertSchedule: %v", err)
	}
	// Baseline
	orch.executeScheduleJob(context.Background(), job.ID, false)

	// Engage emergency user_stopped latch
	orch.persistUserStopped(threadID, "Owner emergency stop")
	mustWriteFile(t, filepath.Join(wsDir, "urgent.md"), "should not wake while stopped\n")
	orch.executeScheduleJob(context.Background(), job.ID, false)
	if llmCalls.Load() != 0 {
		t.Fatalf("expected 0 LLM calls when thread is user_stopped, got %d", llmCalls.Load())
	}

	// Defense-in-depth: direct dispatchSystemScheduleTurn also respects user_stopped
	orch.dispatchSystemScheduleTurn(context.Background(), threadID, "direct probe turn")
	if llmCalls.Load() != 0 {
		t.Fatalf("expected 0 LLM calls from direct dispatchSystemScheduleTurn while user_stopped, got %d", llmCalls.Load())
	}

	// Clear stop latch -> next tick wakes agent for urgent.md
	orch.clearUserStoppedLatch(threadID)
	orch.executeScheduleJob(context.Background(), job.ID, false)
	if llmCalls.Load() != 1 {
		t.Fatalf("expected 1 LLM call after clearing user_stopped latch, got %d", llmCalls.Load())
	}
}

func TestWorkspaceFileChangedProbeLifecycleAndSelfWriteImmunity(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	wsDir := filepath.Join(tmp, "ws-materials")
	_ = os.MkdirAll(wsDir, 0o755)

	// Seed initial workspace files including ignored paths
	mustWriteFile(t, filepath.Join(wsDir, "notes.md"), "initial notes\n")
	mustWriteFile(t, filepath.Join(wsDir, ".git", "HEAD"), "ref: refs/heads/main\n")
	mustWriteFile(t, filepath.Join(wsDir, "node_modules", "pkg", "README.md"), "pkg readme\n")
	mustWriteFile(t, filepath.Join(wsDir, ".musedesk", "state.json"), `{"v":1}`)
	mustWriteFile(t, filepath.Join(wsDir, ".hidden.md"), "secret\n")
	mustWriteFile(t, filepath.Join(wsDir, "main.go"), "package main\n")
	mustWriteFile(t, filepath.Join(wsDir, "d1", "d2", "d3", "d4", "too_deep.md"), "depth 4 ignored\n")

	var mu sync.Mutex
	var capturedPrompts []string
	drv := &fakeA2ADriver{
		onOpen: func(_ driver.SessionOptions) *fakeA2ASession {
			return newFakeA2ASession(func(_ context.Context, prompt string) string {
				mu.Lock()
				capturedPrompts = append(capturedPrompts, prompt)
				mu.Unlock()
				return "已基于真实文件变更完成只读核查"
			})
		},
	}

	orch := New("h_files", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv,
	}, nil, nil)
	defer func() { _ = orch.Close() }()

	var clockMu sync.Mutex
	curNow := time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)
	orch.setProbeNowFn(func() time.Time {
		clockMu.Lock()
		defer clockMu.Unlock()
		return curNow
	})

	// Verify normalizeScheduleProbeType accepts workspace_file_changed
	norm, err := normalizeScheduleProbeType("  WORKSPACE_FILE_CHANGED ")
	if err != nil || norm != ProbeTypeWorkspaceFileChanged {
		t.Fatalf("normalizeScheduleProbeType failed: norm=%q err=%v", norm, err)
	}

	ag := orch.CreateAgent("资料助手", "研究", protocol.EngineClaude, wsDir)
	job := makeWorkspaceFileProbeJob("sch_ws_files", "dm-"+ag.ID)
	if err := orch.Store().UpsertSchedule(job); err != nil {
		t.Fatalf("UpsertSchedule: %v", err)
	}

	// 1. First run establishes baseline silently (0-Token, no spurious wake)
	orch.executeScheduleJob(context.Background(), job.ID, false)
	// 2. Unchanged second run -> 0-Token silent skip
	orch.executeScheduleJob(context.Background(), job.ID, false)
	if len(capturedPrompts) != 0 {
		t.Fatalf("expected 0 wakes on baseline + unchanged scan, got %d", len(capturedPrompts))
	}

	// 3. Mutations in ignored locations / extensions / depth > 3 -> 0-Token silent skip!
	mustWriteFile(t, filepath.Join(wsDir, ".git", "FETCH_HEAD"), "abc123\n")
	mustWriteFile(t, filepath.Join(wsDir, "node_modules", "pkg", "CHANGELOG.md"), "v2\n")
	mustWriteFile(t, filepath.Join(wsDir, ".musedesk", "cache.json"), `{"k":"v"}`)
	mustWriteFile(t, filepath.Join(wsDir, ".dotfile.txt"), "hidden\n")
	mustWriteFile(t, filepath.Join(wsDir, "app.go"), "package main\nfunc main(){}\n")
	mustWriteFile(t, filepath.Join(wsDir, "d1", "d2", "d3", "d4", "another_deep.md"), "depth 4\n")
	orch.executeScheduleJob(context.Background(), job.ID, false)
	if len(capturedPrompts) != 0 {
		t.Fatalf("expected 0 wakes for ignored dirs/dotfiles/code/depth>3, got %d", len(capturedPrompts))
	}

	// 4. AI self-write immunity: AI creates ai_summary.md AND modifies notes.md with RecordSelfWrite
	aiNewPath := filepath.Join(wsDir, "ai_summary.md")
	notesPath := filepath.Join(wsDir, "notes.md")
	mustWriteFile(t, aiNewPath, "# AI generated summary\n")
	orch.RecordSelfWrite(aiNewPath)
	mustWriteFile(t, notesPath, "initial notes\n+ AI appended line\n")
	orch.RecordSelfWrite(notesPath)

	orch.executeScheduleJob(context.Background(), job.ID, false)
	if len(capturedPrompts) != 0 {
		t.Fatalf("expected 0 wakes for AI self-written files, got %d", len(capturedPrompts))
	}

	// Even after SelfWriteTTL (15m) expires (+16m), absorbed self-writes MUST NOT spuriously wake!
	clockMu.Lock()
	curNow = curNow.Add(SelfWriteTTL + time.Minute)
	clockMu.Unlock()
	orch.executeScheduleJob(context.Background(), job.ID, false)
	if len(capturedPrompts) != 0 {
		t.Fatalf("expected 0 wakes after TTL expiry for absorbed self-writes, got %d", len(capturedPrompts))
	}

	// 5. Human drops client_brief.md AND edits notes.md (no RecordSelfWrite) -> wakes ONCE with concrete filenames!
	mustWriteFile(t, filepath.Join(wsDir, "client_brief.md"), "# Client Q1 Brief\n")
	mustWriteFile(t, notesPath, "initial notes\n+ AI appended line\n+ Human edit with extra bytes!\n")
	orch.executeScheduleJob(context.Background(), job.ID, false)
	if len(capturedPrompts) != 1 {
		t.Fatalf("expected 1 wake for human-added/modified markdown files, got %d", len(capturedPrompts))
	}
	if !strings.Contains(capturedPrompts[0], "client_brief.md") || !strings.Contains(capturedPrompts[0], "notes.md") {
		t.Fatalf("expected wake prompt to include concrete filenames client_brief.md & notes.md, got:\n%s", capturedPrompts[0])
	}

	// 6. Unchanged next tick -> 0-Token silent skip
	orch.executeScheduleJob(context.Background(), job.ID, false)
	if len(capturedPrompts) != 1 {
		t.Fatalf("expected 0 extra wakes on unchanged tick after human diff, got %d", len(capturedPrompts))
	}

	// 7. Depth-3 material file (d1/d2/d3/ok.csv) IS within MaxWorkspaceFileScanDepth (<= 3) -> wakes with path!
	mustWriteFile(t, filepath.Join(wsDir, "d1", "d2", "d3", "ok.csv"), "col1,col2\n1,2\n")
	orch.executeScheduleJob(context.Background(), job.ID, false)
	if len(capturedPrompts) != 2 {
		t.Fatalf("expected depth-3 CSV file to trigger wake #2, got %d", len(capturedPrompts))
	}
	if !strings.Contains(capturedPrompts[1], "d1/d2/d3/ok.csv") {
		t.Fatalf("expected wake prompt #2 to cite d1/d2/d3/ok.csv, got:\n%s", capturedPrompts[1])
	}
}

func TestSelfWriteTrackerTTLExpiryAndConcurrency(t *testing.T) {
	tmp := t.TempDir()
	fPath := filepath.Join(tmp, "report.md")
	mustWriteFile(t, fPath, "version 1\n")

	var mu sync.Mutex
	now := time.Date(2026, 12, 28, 15, 0, 0, 0, time.UTC)
	tracker := newSelfWriteTracker(SelfWriteTTL, func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		return now
	})

	info, err := os.Stat(fPath)
	if err != nil {
		t.Fatalf("stat: %v", err)
	}
	sig := fileStatSignature(info)

	tracker.RecordSelfWrite(fPath)
	if !tracker.IsSelfWrite(fPath, sig) {
		t.Fatalf("expected IsSelfWrite=true for exact signature")
	}
	if !tracker.IsSelfWrite(fPath, "") {
		t.Fatalf("expected IsSelfWrite=true when sig omitted and file unchanged")
	}
	if tracker.IsSelfWrite(fPath, "999999:12345") {
		t.Fatalf("expected IsSelfWrite=false for mismatched signature")
	}

	// Concurrent readers & writers under -race
	var wg sync.WaitGroup
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			p := filepath.Join(tmp, fmt.Sprintf("c_%d.md", idx%4))
			_ = os.WriteFile(p, []byte(fmt.Sprintf("v-%d", idx)), 0o600)
			tracker.RecordSelfWrite(p)
			_ = tracker.IsSelfWrite(p, "")
		}(i)
	}
	wg.Wait()

	// Expire TTL (+16 min) -> IsSelfWrite must return false!
	mu.Lock()
	now = now.Add(SelfWriteTTL + time.Minute)
	mu.Unlock()
	if tracker.IsSelfWrite(fPath, sig) {
		t.Fatalf("expected IsSelfWrite=false after TTL expiry")
	}
}

func TestProbeSubPathSymlinkAndTraversalFailClosed(t *testing.T) {
	wsA := t.TempDir()
	wsB := t.TempDir()
	if err := os.WriteFile(filepath.Join(wsB, "secret.md"), []byte("other workspace secret"), 0o600); err != nil {
		t.Fatalf("write wsB secret: %v", err)
	}
	if err := os.WriteFile(filepath.Join(wsA, "local.md"), []byte("wsA doc"), 0o600); err != nil {
		t.Fatalf("write wsA doc: %v", err)
	}
	linkOut := filepath.Join(wsA, "link_out")
	if err := os.Symlink(wsB, linkOut); err != nil {
		t.Skipf("symlink unsupported: %v", err)
	}

	o := New("host_probe_sym", filepath.Join(t.TempDir(), "data"), wsA, nil, nil, func(protocol.Envelope) {})
	defer func() { _ = o.Close() }()

	// 1. Symlink escaping to wsB must fail closed (never leak secret.md and never fall back to wsA root).
	if trig, fp, sum, snap := o.probeWorkspaceFileChanged("job_sym", wsA, scheduleProbeConfig{SubPath: "link_out"}, "prev"); trig || fp != "prev" || sum != "" || snap != "" {
		t.Fatalf("expected symlink subPath to fail closed, got trig=%v fp=%q sum=%q snap=%q", trig, fp, sum, snap)
	}
	// 2. Lexical ../ escape must fail closed (never fall back to wsA root).
	if trig, fp, sum, snap := o.probeWorkspaceFileChanged("job_dotdot", wsA, scheduleProbeConfig{SubPath: "../" + filepath.Base(wsB)}, "prev"); trig || fp != "prev" || sum != "" || snap != "" {
		t.Fatalf("expected ../ subPath to fail closed, got trig=%v fp=%q sum=%q snap=%q", trig, fp, sum, snap)
	}
	// 3. probeGitChanged must also fail closed on external symlink subPath.
	if trig, fp, sum := o.probeGitChanged(context.Background(), wsA, scheduleProbeConfig{SubPath: "link_out"}, "prev_git"); trig || fp != "prev_git" || sum != "" {
		t.Fatalf("expected git probe symlink subPath to fail closed, got trig=%v fp=%q sum=%q", trig, fp, sum)
	}
}

func TestHandleTurnToolEventRecordsSelfWriteAndSuppressesProbeWake(t *testing.T) {
	wsDir := t.TempDir()
	o := New("host_probe_sw", filepath.Join(t.TempDir(), "data"), wsDir, nil, nil, func(protocol.Envelope) {})
	defer func() { _ = o.Close() }()

	// Baseline scan (empty workspace -> silent).
	trig, fp1, _, snap1 := o.probeWorkspaceFileChanged("job_tool_sw", wsDir, scheduleProbeConfig{}, "")
	if trig || fp1 == "" {
		t.Fatalf("expected silent baseline, got trig=%v fp=%q", trig, fp1)
	}
	_ = o.store.SaveProbeSnapshot("job_tool_sw", snap1, time.Now().UnixMilli())

	// Simulate an AI tool writing a deliverable markdown file and emitting tool.completed through handleTurnToolEvent.
	aiFile := filepath.Join(wsDir, "ai-deliverable.md")
	if err := os.WriteFile(aiFile, []byte("# AI Deliverable\n"), 0o600); err != nil {
		t.Fatalf("write ai file: %v", err)
	}
	okTrue := true
	liveSnap := &liveTurnSnapshot{}
	res := &turnStreamResult{}
	o.handleTurnToolEvent(
		"dm-a1", "ws_test", wsDir, "a1",
		protocol.AgentEvent{
			Kind:    "tool.completed",
			CallID:  "call_1",
			Name:    "write_file",
			Summary: "wrote ai-deliverable.md",
			OK:      &okTrue,
		},
		liveSnap, res, map[string]bool{}, func(_, _, _, _ string) {}, nil,
	)

	// Next workspace_file_changed probe must suppress wake via self-write fingerprint immunity.
	trig2, fp2, sum2, _ := o.probeWorkspaceFileChanged("job_tool_sw", wsDir, scheduleProbeConfig{}, fp1)
	if trig2 || sum2 != "" || fp2 == fp1 {
		t.Fatalf("expected tool.completed self-write to suppress wake and advance fp, got trig=%v fp=%q sum=%q", trig2, fp2, sum2)
	}
}
