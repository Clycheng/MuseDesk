package orchestrator

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func waitForBatchJobTerminal(t *testing.T, o *Orchestrator, jobID, wsID string, timeout time.Duration) *AdminGenesisBatchJob {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		snap, ok := o.GetAdminGenesisJobStatus(jobID, wsID)
		if ok && isTerminalGenesisJobStatus(snap.Status) {
			return snap
		}
		time.Sleep(15 * time.Millisecond)
	}
	snap, _ := o.GetAdminGenesisJobStatus(jobID, wsID)
	t.Fatalf("timed out waiting for batch genesis job %s (last=%+v)", jobID, snap)
	return nil
}

func makeUnifiedGenesisJSON(name, role string) string {
	return fmt.Sprintf(
		`{"identity":{"name":%q,"role":%q,"summary":"专注交付","strengths":["执行稳"],"redLines":["绝不编造"],"instructions":"按事实推进","greeting":"你好，我是%s。","examplePrompts":["开始任务"],"grad":2},"skills":{"matchedOfficialSkillIds":["social-copywriting"],"customSkill":{"skillId":"custom-%s","displayName":"专属工作流","description":"专属方法论","trigger":"接到任务时","steps":["拆解目标"],"antiPatterns":["空话"],"checklist":["核对结果"]}},"rehearsal":{"challenge":"异常如何处理？","blindSpot":"遗漏边界","reinforcedRule":"先校验边界再交付"}}`,
		name, role, name, strings.ToLower(strings.ReplaceAll(name, " ", "-")),
	)
}

func TestGenesisBatchBoundedConcurrencyAndPersistence(t *testing.T) {
	home := t.TempDir()
	wsDir := filepath.Join(home, "ws-video")
	if err := os.MkdirAll(wsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	hub := &skillhub.Hub{HomeDir: home}
	if err := hub.EnsureOfficialSkills(); err != nil {
		t.Fatal(err)
	}

	o := New("host_batch_conc", filepath.Join(home, "data"), wsDir, nil, hub, func(protocol.Envelope) {})
	defer func() { _ = o.Close() }()

	wsID := "ws_video_studio"
	if err := o.store.UpsertWorkspace(storage.WorkspaceRow{
		ID:       wsID,
		Name:     "Video Studio",
		RootPath: wsDir,
	}); err != nil {
		t.Fatal(err)
	}

	var curConcurrent atomic.Int32
	var maxConcurrent atomic.Int32
	var seq atomic.Int32

	o.SetGenesisInvoker(func(ctx context.Context, _ protocol.EngineID, _, userPrompt string) (string, error) {
		cur := curConcurrent.Add(1)
		for {
			prev := maxConcurrent.Load()
			if cur <= prev || maxConcurrent.CompareAndSwap(prev, cur) {
				break
			}
		}
		defer curConcurrent.Add(-1)

		select {
		case <-ctx.Done():
			return "", ctx.Err()
		case <-time.After(45 * time.Millisecond):
		}

		n := seq.Add(1)
		role := "内容专员"
		if strings.Contains(userPrompt, "短视频编导") {
			role = "短视频编导"
		}
		return makeUnifiedGenesisJSON(fmt.Sprintf("员工%d", n), role), nil
	})

	items := []AdminGenesisBatchItem{
		{Name: "编导A", Role: "短视频编导", Goal: "抖音小红书爆款复刻与拉片"},
		{Name: "编导B", Role: "视频运营", Goal: "短视频拆片与脚本改写"},
		{Name: "文案C", Role: "新媒体文案", Goal: "公众号与小红书图文"},
		{Name: "调研D", Role: "市场调研", Goal: "竞品分析"},
		{Name: "审查E", Role: "代码审查", Goal: "Go 并发代码检查"},
		{Name: "助理F", Role: "项目助理", Goal: "会议纪要与周报"},
	}

	initial, err := o.EnqueueAdminGenesisBatch(context.Background(), AdminGenesisBatchRequest{
		WorkspaceID:    wsID,
		WorkspacePath:  wsDir,
		CallerAgentID:  "platform_admin",
		CallerThreadID: "dm-admin",
		Locale:         "zh-CN",
		Items:          items,
	})
	if err != nil {
		t.Fatalf("EnqueueAdminGenesisBatch failed: %v", err)
	}
	if initial.JobID == "" || initial.Total != 6 {
		t.Fatalf("unexpected initial job: %+v", initial)
	}

	// Must report active genesis running while executing so web self-upgrade won't interrupt.
	if got := o.activeGenesisRunningCount(); got <= 0 {
		t.Fatalf("expected activeGenesisRunningCount() > 0 during batch forge, got %d", got)
	}

	finalJob := waitForBatchJobTerminal(t, o, initial.JobID, wsID, 10*time.Second)
	if finalJob.Status != GenesisJobStatusCompleted {
		t.Fatalf("expected completed status, got %s (items=%+v)", finalJob.Status, finalJob.Items)
	}
	if finalJob.Completed != 6 || finalJob.Failed != 0 || finalJob.Cancelled != 0 {
		t.Fatalf("unexpected counts: %+v", finalJob)
	}
	if maxC := maxConcurrent.Load(); maxC > GenesisBatchMaxConcurrency {
		t.Fatalf("max concurrent invocations = %d, exceeded cap %d", maxC, GenesisBatchMaxConcurrency)
	} else if maxC < 2 {
		t.Fatalf("expected bounded concurrency to reach 2 workers, got max=%d", maxC)
	}

	// Must return to 0 after completion.
	if got := o.activeGenesisRunningCount(); got != 0 {
		t.Fatalf("expected activeGenesisRunningCount() == 0 after completion, got %d", got)
	}

	// Verify all 6 agents are persisted in target workspace, and video director received short-video skills.
	hasFetch, hasDeconstruct := false, false
	for idx, it := range finalJob.Items {
		if it.AgentID == "" {
			t.Fatalf("item[%d] missing agentId: %+v", idx, it)
		}
		o.mu.Lock()
		ag := o.agents[it.AgentID]
		th := o.threads["dm-"+it.AgentID]
		o.mu.Unlock()
		if ag == nil || ag.WorkspacePath != wsDir {
			t.Fatalf("agent %s not scoped to target workspace %s: %+v", it.AgentID, wsDir, ag)
		}
		if th == nil || th.WorkspaceID != wsID {
			t.Fatalf("thread dm-%s not bound to workspaceId %s: %+v", it.AgentID, wsID, th)
		}
		if idx == 0 {
			for _, ref := range ag.Profile.SkillRefs {
				if ref.ID == "short-video-fetch" {
					hasFetch = true
				}
				if ref.ID == "short-video-deconstruct" {
					hasDeconstruct = true
				}
			}
		}
	}
	if !hasFetch || !hasDeconstruct {
		t.Fatalf("expected local short-video role to auto-bind short-video-fetch & short-video-deconstruct, got fetch=%v deconstruct=%v", hasFetch, hasDeconstruct)
	}

	// Verify durable task_runs record updated to done.
	taskRow, err := o.store.GetTaskRun(finalJob.TaskRunID, wsID)
	if err != nil || taskRow == nil || taskRow.Status != storage.TaskStatusDone {
		t.Fatalf("expected durable task_runs row done, got row=%+v err=%v", taskRow, err)
	}
}

func TestGenesisBatchPartialFailureDoesNotAbortOtherItems(t *testing.T) {
	home := t.TempDir()
	wsDir := filepath.Join(home, "ws-partial")
	_ = os.MkdirAll(wsDir, 0o755)
	hub := &skillhub.Hub{HomeDir: home}
	_ = hub.EnsureOfficialSkills()

	o := New("host_batch_partial", filepath.Join(home, "data"), wsDir, nil, hub, func(protocol.Envelope) {})
	defer func() { _ = o.Close() }()

	o.SetGenesisInvoker(func(_ context.Context, _ protocol.EngineID, _, userPrompt string) (string, error) {
		if strings.Contains(userPrompt, "FAIL_ME") {
			return "", errors.New("simulated engine failure")
		}
		return makeUnifiedGenesisJSON("稳定员工", "执行专员"), nil
	})

	job, err := o.EnqueueAdminGenesisBatch(context.Background(), AdminGenesisBatchRequest{
		WorkspaceID:   "ws_partial",
		WorkspacePath: wsDir,
		Items: []AdminGenesisBatchItem{
			{Role: "专员1", Prompt: "OK_1"},
			{Role: "专员2", Prompt: "FAIL_ME"},
			{Role: "专员3", Prompt: "OK_3"},
			{Role: "专员4", Prompt: "OK_4"},
		},
	})
	if err != nil {
		t.Fatalf("EnqueueAdminGenesisBatch failed: %v", err)
	}

	finalJob := waitForBatchJobTerminal(t, o, job.JobID, "ws_partial", 10*time.Second)
	if finalJob.Status != GenesisJobStatusPartialFail {
		t.Fatalf("expected partial_failed, got %s (%+v)", finalJob.Status, finalJob)
	}
	if finalJob.Completed != 3 || finalJob.Failed != 1 {
		t.Fatalf("expected completed=3 failed=1, got %+v", finalJob)
	}
	if finalJob.Items[1].Status != GenesisItemStatusFailed || !strings.Contains(finalJob.Items[1].Error, "simulated engine failure") {
		t.Fatalf("expected item[1] failed with error detail, got %+v", finalJob.Items[1])
	}
	for _, okIdx := range []int{0, 2, 3} {
		if finalJob.Items[okIdx].Status != GenesisItemStatusCompleted || finalJob.Items[okIdx].AgentID == "" {
			t.Fatalf("expected item[%d] completed despite sibling failure, got %+v", okIdx, finalJob.Items[okIdx])
		}
	}
}

func TestGenesisBatchWorkspaceIsolation(t *testing.T) {
	home := t.TempDir()
	wsDir := filepath.Join(home, "ws-alpha")
	_ = os.MkdirAll(wsDir, 0o755)
	hub := &skillhub.Hub{HomeDir: home}
	_ = hub.EnsureOfficialSkills()

	o := New("host_batch_iso", filepath.Join(home, "data"), wsDir, nil, hub, func(protocol.Envelope) {})
	defer func() { _ = o.Close() }()

	o.SetGenesisInvoker(func(_ context.Context, _ protocol.EngineID, _, _ string) (string, error) {
		return makeUnifiedGenesisJSON("隔离员工", "分析师"), nil
	})

	job, err := o.EnqueueAdminGenesisBatch(context.Background(), AdminGenesisBatchRequest{
		WorkspaceID:   "ws_alpha",
		WorkspacePath: wsDir,
		Items:         []AdminGenesisBatchItem{{Role: "分析师", Goal: "数据复盘"}},
	})
	if err != nil {
		t.Fatalf("EnqueueAdminGenesisBatch failed: %v", err)
	}

	if snap, ok := o.GetAdminGenesisJobStatus(job.JobID, "ws_beta"); ok || snap != nil {
		t.Fatalf("cross-workspace GetAdminGenesisJobStatus must return false, got %+v", snap)
	}
	if cancelled := o.CancelAdminGenesisJob(job.JobID, "ws_beta"); cancelled {
		t.Fatal("cross-workspace CancelAdminGenesisJob must return false")
	}

	finalJob := waitForBatchJobTerminal(t, o, job.JobID, "ws_alpha", 5*time.Second)
	if finalJob.Status != GenesisJobStatusCompleted {
		t.Fatalf("expected ws_alpha job completed, got %+v", finalJob)
	}
}

func TestGenesisBatchCancellationCleanlyReleasesWorkers(t *testing.T) {
	home := t.TempDir()
	wsDir := filepath.Join(home, "ws-cancel")
	_ = os.MkdirAll(wsDir, 0o755)
	hub := &skillhub.Hub{HomeDir: home}
	_ = hub.EnsureOfficialSkills()

	o := New("host_batch_cancel", filepath.Join(home, "data"), wsDir, nil, hub, func(protocol.Envelope) {})
	defer func() { _ = o.Close() }()

	startedCh := make(chan struct{}, 6)
	o.SetGenesisInvoker(func(ctx context.Context, _ protocol.EngineID, _, _ string) (string, error) {
		select {
		case startedCh <- struct{}{}:
		default:
		}
		<-ctx.Done()
		return "", ctx.Err()
	})

	items := make([]AdminGenesisBatchItem, 6)
	for i := range items {
		items[i] = AdminGenesisBatchItem{Role: fmt.Sprintf("角色%d", i+1), Goal: "测试取消"}
	}
	job, err := o.EnqueueAdminGenesisBatch(context.Background(), AdminGenesisBatchRequest{
		WorkspaceID:   "ws_cancel",
		WorkspacePath: wsDir,
		Items:         items,
	})
	if err != nil {
		t.Fatalf("EnqueueAdminGenesisBatch failed: %v", err)
	}

	// Wait until both bounded workers are in-flight.
	for i := 0; i < 2; i++ {
		select {
		case <-startedCh:
		case <-time.After(3 * time.Second):
			t.Fatal("timed out waiting for batch workers to start")
		}
	}

	if ok := o.CancelAdminGenesisJob(job.JobID, "ws_cancel"); !ok {
		t.Fatal("CancelAdminGenesisJob expected true")
	}

	finalJob := waitForBatchJobTerminal(t, o, job.JobID, "ws_cancel", 5*time.Second)
	if finalJob.Status != GenesisJobStatusCancelled {
		t.Fatalf("expected cancelled status, got %s (%+v)", finalJob.Status, finalJob)
	}
	if finalJob.Completed != 0 || finalJob.Cancelled != 6 {
		t.Fatalf("expected 0 completed and 6 cancelled items, got %+v", finalJob)
	}
	if got := o.activeGenesisRunningCount(); got != 0 {
		t.Fatalf("expected activeGenesisRunningCount() == 0 after cancel, got %d", got)
	}
}

func TestGenesisBatchLimitAndValidationEnforcement(t *testing.T) {
	home := t.TempDir()
	wsDir := filepath.Join(home, "ws-limits")
	_ = os.MkdirAll(wsDir, 0o755)

	o := New("host_batch_limits", filepath.Join(home, "data"), wsDir, nil, nil, func(protocol.Envelope) {})
	defer func() { _ = o.Close() }()

	o.SetGenesisInvoker(func(_ context.Context, _ protocol.EngineID, _, _ string) (string, error) {
		return makeUnifiedGenesisJSON("测试", "专员"), nil
	})

	if _, err := o.EnqueueAdminGenesisBatch(context.Background(), AdminGenesisBatchRequest{
		WorkspaceID:   "ws_limits",
		WorkspacePath: wsDir,
		Items:         nil,
	}); err == nil {
		t.Fatal("expected 0 items to be rejected")
	}

	tooMany := make([]AdminGenesisBatchItem, GenesisBatchMaxItems+1)
	for i := range tooMany {
		tooMany[i] = AdminGenesisBatchItem{Role: "专员"}
	}
	if _, err := o.EnqueueAdminGenesisBatch(context.Background(), AdminGenesisBatchRequest{
		WorkspaceID:   "ws_limits",
		WorkspacePath: wsDir,
		Items:         tooMany,
	}); err == nil {
		t.Fatal("expected >20 items to be rejected")
	}

	if _, err := o.EnqueueAdminGenesisBatch(context.Background(), AdminGenesisBatchRequest{
		WorkspaceID:   "",
		WorkspacePath: wsDir,
		Items:         []AdminGenesisBatchItem{{Role: "专员"}},
	}); err == nil {
		t.Fatal("expected empty workspaceId to be rejected")
	}

	if _, err := o.EnqueueAdminGenesisBatch(context.Background(), AdminGenesisBatchRequest{
		WorkspaceID:   "ws_limits",
		WorkspacePath: wsDir,
		Items:         []AdminGenesisBatchItem{{}},
	}); err == nil {
		t.Fatal("expected blank batch item to be rejected")
	}
}

func TestGenesisBatchCloudSandboxOmitsLocalVideoSkills(t *testing.T) {
	home := t.TempDir()
	cloudRoot := filepath.Join(home, "tenant-workspaces")
	wsDir := filepath.Join(cloudRoot, "proj-1")
	if err := os.MkdirAll(wsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLOUD_SANDBOX_MODE", "1")
	t.Setenv("MUSEDESK_CLOUD_WORKSPACE_ROOT", cloudRoot)

	hub := &skillhub.Hub{HomeDir: home}
	if err := hub.EnsureOfficialSkills(); err != nil {
		t.Fatal(err)
	}

	o := New("host_batch_cloud", filepath.Join(home, "data"), wsDir, nil, hub, func(protocol.Envelope) {})
	defer func() { _ = o.Close() }()

	o.SetGenesisInvoker(func(_ context.Context, _ protocol.EngineID, _, _ string) (string, error) {
		// Even if an engine tries to pick local-only short-video skills in cloud mode, they must be stripped.
		return `{"identity":{"name":"云端编导","role":"短视频编导","summary":"云端脚本文案","strengths":["脚本结构"],"redLines":["不编造"],"instructions":"输出文本脚本","greeting":"你好。","examplePrompts":["写脚本"],"grad":1},"skills":{"matchedOfficialSkillIds":["short-video-fetch","short-video-deconstruct","social-copywriting"]},"rehearsal":{"challenge":"无视频工具如何工作？","blindSpot":"依赖本机工具","reinforcedRule":"只做文本拆解"}}`, nil
	})

	job, err := o.EnqueueAdminGenesisBatch(context.Background(), AdminGenesisBatchRequest{
		WorkspaceID:   "ws_cloud_1",
		WorkspacePath: wsDir,
		Items: []AdminGenesisBatchItem{
			{Role: "短视频编导", Goal: "抖音小红书爆款复刻与拆片"},
		},
	})
	if err != nil {
		t.Fatalf("EnqueueAdminGenesisBatch failed: %v", err)
	}
	finalJob := waitForBatchJobTerminal(t, o, job.JobID, "ws_cloud_1", 5*time.Second)
	if finalJob.Status != GenesisJobStatusCompleted {
		t.Fatalf("expected completed, got %+v", finalJob)
	}
	agID := finalJob.Items[0].AgentID
	o.mu.Lock()
	ag := o.agents[agID]
	o.mu.Unlock()
	if ag == nil || ag.Profile == nil {
		t.Fatalf("expected created agent with profile, got %+v", ag)
	}
	hasCopy := false
	for _, ref := range ag.Profile.SkillRefs {
		if ref.ID == "short-video-fetch" || ref.ID == "short-video-deconstruct" {
			t.Fatalf("cloud sandbox must NEVER bind local-CLI video skill %q", ref.ID)
		}
		if ref.ID == "social-copywriting" {
			hasCopy = true
		}
	}
	if !hasCopy {
		t.Fatalf("expected cloud sandbox video director to keep social-copywriting, got %+v", ag.Profile.SkillRefs)
	}
}

func TestGenesisBatchExplicitNamePreservedInPromptAndAgent(t *testing.T) {
	home := t.TempDir()
	wsDir := filepath.Join(home, "ws-explicit-name")
	if err := os.MkdirAll(wsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	hub := &skillhub.Hub{HomeDir: home}
	_ = hub.EnsureOfficialSkills()

	o := New("host_batch_name", filepath.Join(home, "data"), wsDir, nil, hub, func(protocol.Envelope) {})
	defer func() { _ = o.Close() }()

	// Unit check buildBatchGenesisPrompt always includes explicit item.Name even when prompt/role/goal exist.
	prompt := buildBatchGenesisPrompt(AdminGenesisBatchItem{
		Name:   "周明",
		Role:   "短视频编导",
		Goal:   "爆款脚本拆解",
		Prompt: "擅长拆解热门短视频结构",
	})
	if !strings.Contains(prompt, "Name: 周明") || !strings.Contains(prompt, "must keep this exact name") {
		t.Fatalf("expected explicit Name instruction in prompt, got %q", prompt)
	}

	var seenPrompts []string
	var promptMu atomic.Int32
	promptCh := make(chan string, 4)
	o.SetGenesisInvoker(func(_ context.Context, _ protocol.EngineID, _, userPrompt string) (string, error) {
		promptCh <- userPrompt
		n := promptMu.Add(1)
		// Deliberately return a DIFFERENT LLM-generated name to verify item.Name takes precedence.
		return makeUnifiedGenesisJSON(fmt.Sprintf("模型乱起名%d", n), "增长策划"), nil
	})

	job, err := o.EnqueueAdminGenesisBatch(context.Background(), AdminGenesisBatchRequest{
		WorkspaceID:   "ws_explicit",
		WorkspacePath: wsDir,
		Items: []AdminGenesisBatchItem{
			{Name: "周明", Role: "增长策划", Goal: "负责拉新增长"},
			{Name: "林悦", Role: "内容主编", Prompt: "负责公众号与小红书"},
		},
	})
	if err != nil {
		t.Fatalf("EnqueueAdminGenesisBatch failed: %v", err)
	}
	finalJob := waitForBatchJobTerminal(t, o, job.JobID, "ws_explicit", 5*time.Second)
	if finalJob.Status != GenesisJobStatusCompleted {
		t.Fatalf("expected completed, got %+v", finalJob)
	}
	close(promptCh)
	for p := range promptCh {
		seenPrompts = append(seenPrompts, p)
	}
	combinedPrompts := strings.Join(seenPrompts, "\n---\n")
	if !strings.Contains(combinedPrompts, "Name: 周明") || !strings.Contains(combinedPrompts, "Name: 林悦") {
		t.Fatalf("expected explicit names forwarded to model prompts, got:\n%s", combinedPrompts)
	}

	if finalJob.Items[0].AgentName != "周明" {
		t.Fatalf("expected item[0] to keep explicit requested name '周明', got %q", finalJob.Items[0].AgentName)
	}
	if finalJob.Items[1].AgentName != "林悦" {
		t.Fatalf("expected item[1] to keep explicit requested name '林悦', got %q", finalJob.Items[1].AgentName)
	}
}

func TestGenesisBatchConcurrentUnnamedWorkersShareReservedNames(t *testing.T) {
	home := t.TempDir()
	wsDir := filepath.Join(home, "ws-concurrent-names")
	if err := os.MkdirAll(wsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	hub := &skillhub.Hub{HomeDir: home}
	_ = hub.EnsureOfficialSkills()

	o := New("host_batch_reserved", filepath.Join(home, "data"), wsDir, nil, hub, func(protocol.Envelope) {})
	defer func() { _ = o.Close() }()

	// Pre-seed an existing agent "周衡" so concurrent unnamed workers colliding on "周衡"
	// must assign clean sequential names ("周衡 2", "周衡 3", "周衡 4", "周衡 5") and NEVER stack ("周衡 2 2").
	o.CreateAgent("周衡", "顾问", protocol.EngineClaude, wsDir)

	var seenExplicitReserved atomic.Bool
	o.SetGenesisInvoker(func(_ context.Context, _ protocol.EngineID, _, userPrompt string) (string, error) {
		if strings.Contains(userPrompt, "专属预留名") && !strings.Contains(userPrompt, "Name: 专属预留名") {
			seenExplicitReserved.Store(true)
		}
		time.Sleep(25 * time.Millisecond)
		// Every worker stubbornly tries to generate "周衡" to stress concurrent collision handling.
		return makeUnifiedGenesisJSON("周衡", "研究员"), nil
	})

	job, err := o.EnqueueAdminGenesisBatch(context.Background(), AdminGenesisBatchRequest{
		WorkspaceID:   "ws_reserved",
		WorkspacePath: wsDir,
		Items: []AdminGenesisBatchItem{
			{Role: "研究员1", Goal: "方向1"},
			{Role: "研究员2", Goal: "方向2"},
			{Role: "研究员3", Goal: "方向3"},
			{Role: "研究员4", Goal: "方向4"},
			{Name: "专属预留名", Role: "总监", Goal: "统筹"},
		},
	})
	if err != nil {
		t.Fatalf("EnqueueAdminGenesisBatch failed: %v", err)
	}
	finalJob := waitForBatchJobTerminal(t, o, job.JobID, "ws_reserved", 10*time.Second)
	if finalJob.Status != GenesisJobStatusCompleted {
		t.Fatalf("expected completed, got %+v", finalJob)
	}
	if !seenExplicitReserved.Load() {
		t.Fatalf("expected unnamed workers to see pre-seeded explicit batch name in ExistingNames prompt")
	}

	seenNames := map[string]bool{}
	for _, it := range finalJob.Items {
		if it.AgentName == "" {
			t.Fatalf("missing agentName on item %+v", it)
		}
		if seenNames[it.AgentName] {
			t.Fatalf("duplicate agent name produced across batch: %q (items=%+v)", it.AgentName, finalJob.Items)
		}
		seenNames[it.AgentName] = true
		if strings.Contains(it.AgentName, " 2 2") || strings.Contains(it.AgentName, " 3 2") || strings.Contains(it.AgentName, " 4 2") {
			t.Fatalf("stacked duplicate numeric suffix detected: %q", it.AgentName)
		}
	}
	if finalJob.Items[4].AgentName != "专属预留名" {
		t.Fatalf("expected explicit reserved item to keep exact name '专属预留名', got %q", finalJob.Items[4].AgentName)
	}
	for _, want := range []string{"周衡 2", "周衡 3", "周衡 4", "周衡 5"} {
		if !seenNames[want] {
			t.Fatalf("expected clean sequential name %q in batch results, got %v", want, seenNames)
		}
	}
}
