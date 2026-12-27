package orchestrator

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

type wfMockSession struct {
	mu          sync.Mutex
	nativeID    string
	evCh        chan protocol.AgentEvent
	onPrompt    func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent)
	opts        driver.SessionOptions
	interrupted bool
}

func (s *wfMockSession) NativeID() string { return s.nativeID }
func (s *wfMockSession) Alive() bool      { return true }
func (s *wfMockSession) SendPrompt(ctx context.Context, text string, attachments ...driver.PromptAttachment) error {
	go func() {
		s.onPrompt(ctx, text, s.opts, s.evCh)
	}()
	return nil
}
func (s *wfMockSession) AnswerPermission(ctx context.Context, requestID string, allow bool) error {
	return nil
}
func (s *wfMockSession) Interrupt(ctx context.Context) error {
	s.mu.Lock()
	s.interrupted = true
	s.mu.Unlock()
	return nil
}
func (s *wfMockSession) Events() <-chan protocol.AgentEvent { return s.evCh }
func (s *wfMockSession) Close() error                       { return nil }

type wfMockDriver struct {
	id       protocol.EngineID
	onOpen   func(opts driver.SessionOptions) error
	onPrompt func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent)
}

func (d *wfMockDriver) ID() protocol.EngineID { return d.id }
func (d *wfMockDriver) Detect(ctx context.Context) (protocol.EngineStatus, error) {
	return protocol.EngineStatus{Engine: d.id, Installed: true, LoggedIn: true}, nil
}
func (d *wfMockDriver) Quota(ctx context.Context) (*protocol.EngineQuota, error) { return nil, nil }
func (d *wfMockDriver) OpenSession(ctx context.Context, opts driver.SessionOptions) (driver.EngineSession, error) {
	if d.onOpen != nil {
		if err := d.onOpen(opts); err != nil {
			return nil, err
		}
	}
	return &wfMockSession{
		nativeID: "wf_native_" + string(d.id),
		evCh:     make(chan protocol.AgentEvent, 32),
		onPrompt: d.onPrompt,
		opts:     opts,
	}, nil
}

func waitWorkflowStatus(t *testing.T, o *Orchestrator, threadID string, want protocol.WorkflowStatus, timeout time.Duration) *protocol.WorkflowState {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		o.mu.Lock()
		var snap *protocol.WorkflowState
		if th := o.threads[threadID]; th != nil && th.Workflow != nil {
			snap = protocol.CloneWorkflowState(th.Workflow)
		}
		o.mu.Unlock()
		if snap != nil && snap.Status == want {
			return snap
		}
		time.Sleep(20 * time.Millisecond)
	}
	o.mu.Lock()
	var cur protocol.WorkflowStatus
	if th := o.threads[threadID]; th != nil && th.Workflow != nil {
		cur = th.Workflow.Status
	}
	o.mu.Unlock()
	t.Fatalf("timed out waiting for workflow status %q, got %q", want, cur)
	return nil
}

func TestWorkflowAutoHireCreateAndRestartRestore(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	drv := &wfMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "done"}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("h1", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	// Pre-hire one curated employee ("preset-sunian") to verify idempotent reuse.
	preHired := o.CreateAgentWithOptions(CreateAgentOptions{
		Name:   "苏念",
		Role:   "商业调研分析",
		Engine: protocol.EngineClaude,
		Profile: &protocol.AgentProfile{
			PresetID: "preset-sunian",
			Summary:  "已入职的调研分析",
		},
	})

	rejectIdx := 1
	th := o.CreateGroupWithWorkflow(
		"爆款内容生产组",
		nil,
		"",
		wsDir,
		workflowCreateInput{
			TemplateID: "tpl-content-studio",
			GateMode:   protocol.WorkflowGateCheckpoint,
			MaxBounces: 2,
			Steps: []workflowStepCreateInput{
				{StepID: "step_research", Title: "选题与受众调研", PresetID: "preset-sunian"},
				{StepID: "step_draft", Title: "爆款初稿撰写", PresetID: "preset-linyue"},
				{StepID: "step_review", Title: "毒舌审稿把关", PresetID: "preset-guyan", IsReviewStep: true, RejectTargetStepIndex: &rejectIdx},
			},
		},
		[]workflowAutoHireInput{
			{PresetID: "preset-sunian", Name: "苏念", Role: "商业调研分析", Profile: &protocol.AgentProfile{PresetID: "preset-sunian"}},
			{PresetID: "preset-linyue", Name: "林悦", Role: "爆款文案主笔", Profile: &protocol.AgentProfile{PresetID: "preset-linyue"}},
			{PresetID: "preset-guyan", Name: "顾言", Role: "毒舌内容主编", Profile: &protocol.AgentProfile{PresetID: "preset-guyan"}},
		},
	)
	if th == nil || th.Workflow == nil {
		t.Fatalf("expected automated group thread with workflow")
	}
	if len(o.agents) != 3 {
		t.Fatalf("expected 3 total agents (1 reused + 2 auto-hired), got %d", len(o.agents))
	}
	if th.Workflow.Steps[0].AgentID != preHired.ID {
		t.Fatalf("expected step 0 to reuse pre-hired preset-sunian (%s), got %s", preHired.ID, th.Workflow.Steps[0].AgentID)
	}
	if th.Workflow.GateMode != protocol.WorkflowGateCheckpoint || th.Workflow.MaxBounces != 2 {
		t.Fatalf("unexpected defaults: gateMode=%s maxBounces=%d", th.Workflow.GateMode, th.Workflow.MaxBounces)
	}

	// Simulate node restart and verify workflow_json restored intact from SQLite.
	_ = o.Close()
	o2 := New("h1", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	defer o2.Close()

	restored := o2.getThread(th.ID)
	if restored == nil || restored.Workflow == nil {
		t.Fatalf("expected workflow restored after restart")
	}
	if restored.Workflow.TemplateID != "tpl-content-studio" || len(restored.Workflow.Steps) != 3 || !restored.Workflow.Steps[2].IsReviewStep {
		t.Fatalf("restored workflow mismatch: %+v", restored.Workflow)
	}
}

func TestWorkflowStrongModelCheckpointAndWeakModelFallback(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	// Create a valid deliverable file inside workspace to verify deliverablePath validation.
	sampleFile := filepath.Join(wsDir, "research-brief.md")
	if err := os.WriteFile(sampleFile, []byte("# 选题调研结论\n"), 0o644); err != nil {
		t.Fatalf("write sample file: %v", err)
	}

	drv := &wfMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
			if strings.Contains(prompt, "Step: 1/2") {
				// Step 1: strong model calls musedesk_workflow_update with deliverablePath
				if opts.WorkflowUpdate != nil {
					_, _ = opts.WorkflowUpdate(ctx, driver.WorkflowUpdateRequest{
						Action:           "complete",
						Summary:          "已完成职场新人痛点与竞品选题调研。",
						DeliverableTitle: "选题调研结论",
						DeliverablePath:  "research-brief.md",
					})
				}
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "这是完整的选题调研正文内容。"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
				return
			}
			// Step 2: weak model does NOT call musedesk_workflow_update -> orchestrator auto-fallback must advance to completed!
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "弱模型直接输出终稿正文，未调用任何工具。"}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("h1", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	defer o.Close()

	a1 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "苏念", Role: "调研", Engine: protocol.EngineClaude})
	a2 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "林悦", Role: "文案", Engine: protocol.EngineClaude})
	th := o.CreateGroupWithWorkflow("内容双人组", nil, a1.ID, wsDir, workflowCreateInput{
		TemplateID: "custom",
		GateMode:   protocol.WorkflowGateCheckpoint,
		MaxBounces: 2,
		Steps: []workflowStepCreateInput{
			{StepID: "s1", Title: "选题调研", AgentID: a1.ID},
			{StepID: "s2", Title: "文案定稿", AgentID: a2.ID},
		},
	}, nil)

	o.EnqueueUserMessage(context.Background(), th.ID, "写一篇小红书会议纪要笔记", SendOptions{})

	// Step 1 should pause at waiting_approval under checkpoint mode.
	wf1 := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusWaitingApproval, 5*time.Second)
	if len(wf1.Steps[0].Deliverables) != 1 {
		t.Fatalf("expected 1 deliverable on step 0, got %d", len(wf1.Steps[0].Deliverables))
	}
	d0 := wf1.Steps[0].Deliverables[0]
	if d0.Title != "选题调研结论" || d0.FileName != "research-brief.md" || d0.FileSize == 0 {
		t.Fatalf("unexpected step 0 deliverable: %+v", d0)
	}

	// Boss approves step 1 -> step 2 runs (weak model without tool call) and completes pipeline!
	go o.HandleWorkflowAction(context.Background(), th.ID, "approve")
	wf2 := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusCompleted, 5*time.Second)
	if len(wf2.Steps[1].Deliverables) != 1 || !strings.Contains(wf2.Steps[1].Deliverables[0].Content, "弱模型直接输出终稿正文") {
		t.Fatalf("expected weak-model auto-fallback deliverable on step 1, got %+v", wf2.Steps[1].Deliverables)
	}
}

func TestWorkflowReviewRejectCircuitBreakerAndThreeWayActions(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	var mu sync.Mutex
	reviewCalls := 0
	drv := &wfMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
			if strings.Contains(prompt, "Step: 1/2") {
				if opts.WorkflowUpdate != nil {
					_, _ = opts.WorkflowUpdate(ctx, driver.WorkflowUpdateRequest{
						Action:           "complete",
						Summary:          "已输出文案版本",
						DeliverableTitle: "爆款初稿",
					})
				}
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "爆款初稿内容正文。"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
				return
			}
			// Review step rejects until bounce limit is exceeded (maxBounces=2 -> 3rd reject triggers blocked)
			mu.Lock()
			reviewCalls++
			n := reviewCalls
			mu.Unlock()
			if opts.WorkflowUpdate != nil {
				_, _ = opts.WorkflowUpdate(ctx, driver.WorkflowUpdateRequest{
					Action:  "reject",
					Summary: fmt.Sprintf("第 %d 次审稿不通过", n),
					Reason:  fmt.Sprintf("第 %d 轮发现数据缺少来源与行动号召偏弱", n),
				})
			}
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: fmt.Sprintf("审稿打回意见 #%d", n)}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("h1", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	defer o.Close()

	a1 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "林悦", Role: "文案", Engine: protocol.EngineClaude})
	a2 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "顾言", Role: "主编", Engine: protocol.EngineClaude})
	rejectTarget := 0
	th := o.CreateGroupWithWorkflow("审稿闭环组", nil, a1.ID, wsDir, workflowCreateInput{
		TemplateID: "custom",
		GateMode:   protocol.WorkflowGateAuto,
		MaxBounces: 2,
		Steps: []workflowStepCreateInput{
			{StepID: "s_draft", Title: "初稿撰写", AgentID: a1.ID},
			{StepID: "s_review", Title: "毒舌审稿", AgentID: a2.ID, IsReviewStep: true, RejectTargetStepIndex: &rejectTarget},
		},
	}, nil)

	o.EnqueueUserMessage(context.Background(), th.ID, "写一篇公众号推文", SendOptions{})

	// Must hit circuit-breaker blocked after 2 automatic bounces (3rd reject).
	blocked := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusBlocked, 5*time.Second)
	if blocked.Steps[1].BounceCount != 2 {
		t.Fatalf("expected bounceCount=2 at circuit breaker, got %d", blocked.Steps[1].BounceCount)
	}
	if blocked.BlockedReason == "" {
		t.Fatalf("expected non-empty blockedReason")
	}

	// Verify earlier rejected drafts were marked as process/review_reject for simple-mode folding.
	o.mu.Lock()
	processCount := 0
	for _, m := range o.threads[th.ID].Messages {
		if m.WorkflowMeta != nil && (m.WorkflowMeta.Kind == "process" || m.WorkflowMeta.Kind == "review_reject") {
			processCount++
		}
	}
	o.mu.Unlock()
	if processCount < 2 {
		t.Fatalf("expected folded process/review_reject messages >= 2, got %d", processCount)
	}

	// Action 1: accept_blocked on final review step promotes draft and completes pipeline.
	go o.HandleWorkflowAction(context.Background(), th.ID, "accept_blocked")
	doneWf := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusCompleted, 5*time.Second)
	if len(doneWf.Steps[1].Deliverables) == 0 {
		t.Fatalf("expected promoted deliverable on final review step after accept_blocked")
	}
	promoted := doneWf.Steps[1].Deliverables[len(doneWf.Steps[1].Deliverables)-1]
	if promoted.StepID != "s_review" || strings.TrimSpace(promoted.Content) == "" {
		t.Fatalf("expected promoted deliverable bound to final step with content, got %+v", promoted)
	}
}

func TestWorkflowEmptyTextToolCallDoesNotRetagPreviousMessage(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	var mu sync.Mutex
	s1Calls := 0
	s2Calls := 0
	drv := &wfMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
			if strings.Contains(prompt, "Step: 1/2") {
				mu.Lock()
				s1Calls++
				n := s1Calls
				mu.Unlock()
				if n == 1 {
					if opts.WorkflowUpdate != nil {
						_, _ = opts.WorkflowUpdate(ctx, driver.WorkflowUpdateRequest{
							Action:           "complete",
							Summary:          "第一轮文本初稿",
							DeliverableTitle: "初稿 v1",
						})
					}
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "第一轮的完整文本初稿消息"}
					evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
					return
				}
				// Rework round: SAME agent calls musedesk_workflow_update WITHOUT emitting any text delta.
				if opts.WorkflowUpdate != nil {
					_, _ = opts.WorkflowUpdate(ctx, driver.WorkflowUpdateRequest{
						Action:           "complete",
						Summary:          "仅通过工具直接交付的改写稿件摘要",
						DeliverableTitle: "无文本工具直出改写稿",
					})
				}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
				return
			}
			mu.Lock()
			s2Calls++
			m := s2Calls
			mu.Unlock()
			if m == 1 {
				if opts.WorkflowUpdate != nil {
					_, _ = opts.WorkflowUpdate(ctx, driver.WorkflowUpdateRequest{
						Action:  "reject",
						Summary: "需补充案例",
						Reason:  "第一轮缺少实操案例",
					})
				}
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "请补充实操案例后再交"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
				return
			}
			if opts.WorkflowUpdate != nil {
				_, _ = opts.WorkflowUpdate(ctx, driver.WorkflowUpdateRequest{
					Action:           "complete",
					Summary:          "终审通过定稿",
					DeliverableTitle: "最终定稿",
				})
			}
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "审核通过，定稿完成。"}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("h1", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	defer o.Close()

	a1 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "林悦", Role: "文案", Engine: protocol.EngineClaude})
	a2 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "顾言", Role: "主编", Engine: protocol.EngineClaude})
	rejectTarget := 0
	th := o.CreateGroupWithWorkflow("空文本工具交付测试群", nil, a1.ID, wsDir, workflowCreateInput{
		TemplateID: "custom",
		GateMode:   protocol.WorkflowGateAuto,
		MaxBounces: 2,
		Steps: []workflowStepCreateInput{
			{StepID: "s1", Title: "起草", AgentID: a1.ID},
			{StepID: "s2", Title: "审稿", AgentID: a2.ID, IsReviewStep: true, RejectTargetStepIndex: &rejectTarget},
		},
	}, nil)
	if th == nil || th.Workflow == nil {
		t.Fatalf("expected automated workflow group")
	}

	o.EnqueueUserMessage(context.Background(), th.ID, "写一篇实操干货", SendOptions{})
	doneWf := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusCompleted, 5*time.Second)

	if len(doneWf.Steps[0].Deliverables) != 2 {
		t.Fatalf("expected 2 deliverables on step 0 (v1 + tool-only v2), got %d", len(doneWf.Steps[0].Deliverables))
	}
	v2 := doneWf.Steps[0].Deliverables[1]
	if v2.Title != "无文本工具直出改写稿" || !strings.Contains(v2.Content, "仅通过工具直接交付") {
		t.Fatalf("unexpected tool-only v2 deliverable: %+v", v2)
	}

	// Critical regression assertion (CR-03D3-1): round 1's earlier message from a1 MUST stay kind="process"
	// and MUST NOT be retagged as v2's deliverable when round 2 had empty replyText!
	o.mu.Lock()
	defer o.mu.Unlock()
	foundV1Msg := false
	for _, m := range o.threads[th.ID].Messages {
		if m.From == a1.ID && strings.Contains(m.Text, "第一轮的完整文本初稿消息") {
			foundV1Msg = true
			if m.WorkflowMeta == nil || m.WorkflowMeta.Kind != "process" || m.WorkflowMeta.DeliverableID == v2.ID {
				t.Fatalf("earlier v1 message was wrongly retagged: %+v (want kind=process, not v2 deliv %s)", m.WorkflowMeta, v2.ID)
			}
		}
	}
	if !foundV1Msg {
		t.Fatalf("expected round 1 agent message to remain intact in thread history")
	}
}

func TestWorkflowIPCAuthAndPathGuard(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()
	outsideFile := filepath.Join(t.TempDir(), "secret.txt")
	_ = os.WriteFile(outsideFile, []byte("top-secret"), 0o600)
	envFile := filepath.Join(wsDir, ".env")
	_ = os.WriteFile(envFile, []byte("API_KEY=123"), 0o600)

	startedCh := make(chan struct{}, 1)
	releaseCh := make(chan struct{})
	drv := &wfMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
			select {
			case startedCh <- struct{}{}:
			default:
			}
			select {
			case <-releaseCh:
			case <-ctx.Done():
				return
			}
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "done"}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("h1", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	defer o.Close()
	if err := o.StartIPC(); err != nil {
		t.Fatalf("StartIPC: %v", err)
	}
	defer o.StopIPC()

	a1 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "成员A", Role: "执行", Engine: protocol.EngineClaude})
	a2 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "成员B", Role: "审稿", Engine: protocol.EngineClaude})
	th := o.CreateGroupWithWorkflow("安全测试群", nil, a1.ID, wsDir, workflowCreateInput{
		GateMode: protocol.WorkflowGateCheckpoint,
		Steps: []workflowStepCreateInput{
			{StepID: "s1", Title: "执行", AgentID: a1.ID},
			{StepID: "s2", Title: "审稿", AgentID: a2.ID, IsReviewStep: true},
		},
	}, nil)

	o.EnqueueUserMessage(context.Background(), th.ID, "测试任务", SendOptions{})
	select {
	case <-startedCh:
	case <-time.After(3 * time.Second):
		t.Fatalf("step 1 did not start")
	}

	network, addr, token, ok := o.IPCInfo()
	if !ok {
		t.Fatalf("IPCInfo not available")
	}
	client := &http.Client{
		Transport: &http.Transport{
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				return (&net.Dialer{}).DialContext(ctx, network, addr)
			},
		},
	}
	postUpdate := func(payload WorkflowUpdateIPCRequest) int {
		b, _ := json.Marshal(payload)
		req, _ := http.NewRequest(http.MethodPost, "http://musedesk.local/internal/workflow/update", bytes.NewReader(b))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")
		resp, err := client.Do(req)
		if err != nil {
			t.Fatalf("IPC POST failed: %v", err)
		}
		defer resp.Body.Close()
		return resp.StatusCode
	}

	// 1. Cross-thread / non-owner agent MUST be rejected with 403.
	if code := postUpdate(WorkflowUpdateIPCRequest{CallerThreadID: th.ID, CallerAgentID: a2.ID, Action: "complete", Summary: "hijack"}); code != http.StatusForbidden {
		t.Fatalf("expected 403 for non-owner step caller, got %d", code)
	}
	if code := postUpdate(WorkflowUpdateIPCRequest{CallerThreadID: "dm-" + a1.ID, CallerAgentID: a1.ID, Action: "complete", Summary: "wrong thread"}); code != http.StatusForbidden {
		t.Fatalf("expected 403 for non-workflow thread, got %d", code)
	}
	// 2. Non-review step attempting reject MUST be rejected with 400.
	if code := postUpdate(WorkflowUpdateIPCRequest{CallerThreadID: th.ID, CallerAgentID: a1.ID, Action: "reject", Summary: "nope", Reason: "nope"}); code != http.StatusBadRequest {
		t.Fatalf("expected 400 for reject on non-review step, got %d", code)
	}
	// 3. Out-of-workspace and sensitive .env deliverablePath MUST be rejected with 400.
	if code := postUpdate(WorkflowUpdateIPCRequest{CallerThreadID: th.ID, CallerAgentID: a1.ID, Action: "complete", Summary: "x", DeliverablePath: outsideFile}); code != http.StatusBadRequest {
		t.Fatalf("expected 400 for out-of-workspace deliverablePath, got %d", code)
	}
	if code := postUpdate(WorkflowUpdateIPCRequest{CallerThreadID: th.ID, CallerAgentID: a1.ID, Action: "complete", Summary: "x", DeliverablePath: ".env"}); code != http.StatusBadRequest {
		t.Fatalf("expected 400 for sensitive .env deliverablePath, got %d", code)
	}

	close(releaseCh)
	waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusWaitingApproval, 5*time.Second)
}

func TestWorkflowMidRunBossSteeringInterruptsWithoutRace(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	firstTurnStarted := make(chan struct{}, 1)
	drv := &wfMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
			if strings.Contains(prompt, "老板插话纠偏") {
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "已按老板插话的新角度改写完成！"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
				return
			}
			// First slow turn waits to be interrupted by boss steering
			select {
			case firstTurnStarted <- struct{}{}:
			default:
			}
			<-ctx.Done()
		},
	}

	o := New("h1", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	defer o.Close()

	a1 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "苏念", Role: "调研", Engine: protocol.EngineClaude})
	a2 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "林悦", Role: "文案", Engine: protocol.EngineClaude})
	th := o.CreateGroupWithWorkflow("插话测试群", nil, a1.ID, wsDir, workflowCreateInput{
		GateMode: protocol.WorkflowGateCheckpoint,
		Steps: []workflowStepCreateInput{
			{StepID: "s1", Title: "调研", AgentID: a1.ID},
			{StepID: "s2", Title: "写作", AgentID: a2.ID},
		},
	}, nil)

	o.EnqueueUserMessage(context.Background(), th.ID, "先按旧方向写", SendOptions{})
	select {
	case <-firstTurnStarted:
	case <-time.After(3 * time.Second):
		t.Fatalf("initial turn did not start")
	}

	// Boss sends steering message mid-run!
	o.EnqueueUserMessage(context.Background(), th.ID, "改一下方向，面向大学生群体写", SendOptions{})

	wf := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusWaitingApproval, 5*time.Second)
	if len(wf.Steps[0].Deliverables) != 1 || !strings.Contains(wf.Steps[0].Deliverables[0].Content, "老板插话的新角度") {
		t.Fatalf("expected steered deliverable content, got %+v", wf.Steps[0].Deliverables)
	}

	// Verify steer system message persisted
	o.mu.Lock()
	foundSteer := false
	for _, m := range o.threads[th.ID].Messages {
		if m.WorkflowMeta != nil && m.WorkflowMeta.Kind == "steer" {
			foundSteer = true
			break
		}
	}
	o.mu.Unlock()
	if !foundSteer {
		t.Fatalf("expected steer system notice message in thread history")
	}
}

func TestWorkflowBlockedSupplementResetsBounceAndCancelEndsTask(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	var mu sync.Mutex
	allowPass := false
	drv := &wfMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
			if strings.Contains(prompt, "Step: 1/2") {
				if strings.Contains(prompt, "老板补充的新要求") {
					mu.Lock()
					allowPass = true
					mu.Unlock()
				}
				if opts.WorkflowUpdate != nil {
					_, _ = opts.WorkflowUpdate(ctx, driver.WorkflowUpdateRequest{
						Action:           "complete",
						Summary:          "初稿更新版",
						DeliverableTitle: "爆款初稿",
					})
				}
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "初稿正文内容"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
				return
			}
			mu.Lock()
			okPass := allowPass
			mu.Unlock()
			if okPass {
				if opts.WorkflowUpdate != nil {
					_, _ = opts.WorkflowUpdate(ctx, driver.WorkflowUpdateRequest{
						Action:           "complete",
						Summary:          "审稿通过定稿",
						DeliverableTitle: "最终稿",
					})
				}
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "审稿通过终稿"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
				return
			}
			if opts.WorkflowUpdate != nil {
				_, _ = opts.WorkflowUpdate(ctx, driver.WorkflowUpdateRequest{
					Action:  "reject",
					Summary: "仍需补充案例",
					Reason:  "缺少真实用户案例",
				})
			}
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "退回意见"}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("h1", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	defer o.Close()

	a1 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "林悦", Role: "文案", Engine: protocol.EngineClaude})
	a2 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "顾言", Role: "主编", Engine: protocol.EngineClaude})
	rejectTarget := 0
	th := o.CreateGroupWithWorkflow("补充要求测试群", nil, a1.ID, wsDir, workflowCreateInput{
		GateMode:   protocol.WorkflowGateAuto,
		MaxBounces: 1,
		Steps: []workflowStepCreateInput{
			{StepID: "s1", Title: "起草", AgentID: a1.ID},
			{StepID: "s2", Title: "审稿", AgentID: a2.ID, IsReviewStep: true, RejectTargetStepIndex: &rejectTarget},
		},
	}, nil)

	o.EnqueueUserMessage(context.Background(), th.ID, "写一篇推文", SendOptions{})
	waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusBlocked, 5*time.Second)

	// Boss sends supplemental instruction -> resets bounceCount to 0, reruns step 1, passes step 2 -> completed!
	o.EnqueueUserMessage(context.Background(), th.ID, "补上真实客户访谈数据", SendOptions{})
	doneWf := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusCompleted, 5*time.Second)
	if doneWf.Steps[1].BounceCount != 0 {
		t.Fatalf("expected bounceCount reset to 0 after boss supplement, got %d", doneWf.Steps[1].BounceCount)
	}

	// Verify cancel action sets status to cancelled while preserving history/deliverables.
	go o.HandleWorkflowAction(context.Background(), th.ID, "cancel")
	cancelWf := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusCancelled, 5*time.Second)
	if len(cancelWf.Steps[1].Deliverables) == 0 {
		t.Fatalf("expected existing deliverables preserved on cancel")
	}
}

func TestWorkflowUserMessagesCommittedAndLegacyCompat(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	var steerGateMu sync.Mutex
	var steerGate chan struct{}
	var step1Started chan struct{}

	drv := &wfMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
			if strings.Contains(prompt, "Step: 1/2") {
				steerGateMu.Lock()
				gate := steerGate
				started := step1Started
				steerGateMu.Unlock()
				if started != nil {
					select {
					case started <- struct{}{}:
					default:
					}
				}
				if gate != nil {
					select {
					case <-gate:
					case <-ctx.Done():
						evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "interrupted"}
						return
					}
				}
				if opts.WorkflowUpdate != nil {
					_, _ = opts.WorkflowUpdate(ctx, driver.WorkflowUpdateRequest{
						Action:           "complete",
						Summary:          "第一步初稿完成",
						DeliverableTitle: "初稿",
					})
				}
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "初稿正文"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
				return
			}
			if opts.WorkflowUpdate != nil {
				_, _ = opts.WorkflowUpdate(ctx, driver.WorkflowUpdateRequest{
					Action:           "complete",
					Summary:          "终审定稿完成",
					DeliverableTitle: "定稿",
				})
			}
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "定稿正文"}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	var evMu sync.Mutex
	var events []protocol.Envelope
	o := New("h_wf_cid", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, func(env protocol.Envelope) {
		evMu.Lock()
		events = append(events, env)
		evMu.Unlock()
	})
	defer o.Close()

	a1 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "林悦", Role: "文案", Engine: protocol.EngineClaude})
	a2 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "顾言", Role: "主编", Engine: protocol.EngineClaude})
	th := o.CreateGroupWithWorkflow("工作流回执测试群", nil, a1.ID, wsDir, workflowCreateInput{
		GateMode:   protocol.WorkflowGateAuto,
		MaxBounces: 2,
		Steps: []workflowStepCreateInput{
			{StepID: "s1", Title: "起草", AgentID: a1.ID},
			{StepID: "s2", Title: "终审", AgentID: a2.ID},
		},
	}, nil)

	// 1. Legacy client without clientMsgId: completes normally and MUST NOT emit committed.
	o.EnqueueUserMessage(context.Background(), th.ID, "老前端启动任务", SendOptions{})
	waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusCompleted, 5*time.Second)

	evMu.Lock()
	legacyBatches := extractCommittedRecords(t, events)
	evMu.Unlock()
	if len(legacyBatches) != 0 {
		t.Fatalf("legacy workflow message without clientMsgId must NOT emit committed, got %+v", legacyBatches)
	}

	// 2. New client with clientMsgId starts round 2 and then steers mid-run with another clientMsgId.
	gate := make(chan struct{})
	started := make(chan struct{}, 2)
	steerGateMu.Lock()
	steerGate = gate
	step1Started = started
	steerGateMu.Unlock()

	o.EnqueueUserMessage(context.Background(), th.ID, "新前端启动第二轮", SendOptions{ClientMsgID: "cm_wf_start_2"})
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatalf("timed out waiting for step 1 to start")
	}

	// Unblock subsequent runs before boss sends mid-run steer.
	steerGateMu.Lock()
	steerGate = nil
	steerGateMu.Unlock()
	o.EnqueueUserMessage(context.Background(), th.ID, "老板运行中插话纠偏", SendOptions{ClientMsgID: "cm_wf_steer_2"})
	close(gate)

	waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusCompleted, 5*time.Second)

	evMu.Lock()
	batches := extractCommittedRecords(t, events)
	evMu.Unlock()
	if len(batches) != 2 {
		t.Fatalf("expected 2 workflow committed batches (start + steer), got %d: %+v", len(batches), batches)
	}
	if batches[0][0].ClientMsgID != "cm_wf_start_2" || batches[1][0].ClientMsgID != "cm_wf_steer_2" {
		t.Fatalf("unexpected workflow committed clientMsgIds: %+v", batches)
	}
}

func TestWorkflowInvalidWorkspaceAutoFallbackAndSucceeds(t *testing.T) {
	baseDir := t.TempDir()
	dataDir := filepath.Join(baseDir, "data")
	missingDir := filepath.Join(baseDir, "deleted-macmini-restore")

	drv := &wfMockDriver{
		id: protocol.EngineClaude,
		onOpen: func(opts driver.SessionOptions) error {
			info, err := os.Stat(opts.WorkspacePath)
			if err != nil || !info.IsDir() {
				return fmt.Errorf("chdir %s: no such file or directory", opts.WorkspacePath)
			}
			return nil
		},
		onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "产出内容：" + filepath.Base(opts.WorkspacePath)}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("hst_wf_missing_ws", dataDir, missingDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv,
	}, nil, func(protocol.Envelope) {})
	defer o.Close()

	a1 := o.CreateAgent("苏念", "选题调研", protocol.EngineClaude, missingDir)
	a2 := o.CreateAgent("林悦", "初稿撰写", protocol.EngineClaude, missingDir)
	th := o.CreateGroupWithWorkflow("爆款内容生产组", nil, a1.ID, missingDir, workflowCreateInput{
		GateMode: protocol.WorkflowGateAuto,
		Steps: []workflowStepCreateInput{
			{StepID: "s1", Title: "选题调研", AgentID: a1.ID},
			{StepID: "s2", Title: "初稿撰写", AgentID: a2.ID},
		},
	}, nil)
	if th == nil {
		t.Fatalf("expected workflow group to be created even with missing default workspace")
	}
	// Also simulate a legacy persisted thread whose workspace was deleted after creation.
	o.mu.Lock()
	o.threads[th.ID].WorkspacePath = missingDir
	o.mu.Unlock()

	o.EnqueueUserMessage(context.Background(), th.ID, "写一篇小红书笔记", SendOptions{})
	doneWf := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusCompleted, 5*time.Second)

	if len(doneWf.Steps[0].Deliverables) == 0 || len(doneWf.Steps[1].Deliverables) == 0 {
		t.Fatalf("expected both steps to produce deliverables after workspace fallback: %+v", doneWf.Steps)
	}
	o.mu.Lock()
	repairedWS := o.threads[th.ID].WorkspacePath
	o.mu.Unlock()
	if info, err := os.Stat(repairedWS); err != nil || !info.IsDir() {
		t.Fatalf("expected repaired workspace to exist on disk, got %q (err=%v)", repairedWS, err)
	}
}

func TestWorkflowStepErrorBlocksWithoutFakeDoneAndSupportsRetry(t *testing.T) {
	baseDir := t.TempDir()
	dataDir := filepath.Join(baseDir, "data")
	wsDir := filepath.Join(baseDir, "ws")
	_ = os.MkdirAll(wsDir, 0o755)

	var mu sync.Mutex
	failNext := true

	drv := &wfMockDriver{
		id: protocol.EngineClaude,
		onOpen: func(opts driver.SessionOptions) error {
			mu.Lock()
			shouldFail := failNext
			failNext = false
			mu.Unlock()
			if shouldFail {
				return fmt.Errorf("simulated engine launch failure")
			}
			return nil
		},
		onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "重试成功产出：" + filepath.Base(opts.WorkspacePath)}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("hst_wf_err_retry", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: drv,
	}, nil, func(protocol.Envelope) {})
	defer o.Close()

	a1 := o.CreateAgent("苏念", "选题调研", protocol.EngineClaude, wsDir)
	a2 := o.CreateAgent("林悦", "初稿撰写", protocol.EngineClaude, wsDir)
	th := o.CreateGroupWithWorkflow("重试保护组", nil, a1.ID, wsDir, workflowCreateInput{
		GateMode: protocol.WorkflowGateAuto,
		Steps: []workflowStepCreateInput{
			{StepID: "s1", Title: "选题调研", AgentID: a1.ID},
			{StepID: "s2", Title: "初稿撰写", AgentID: a2.ID},
		},
	}, nil)

	o.EnqueueUserMessage(context.Background(), th.ID, "启动测试", SendOptions{})
	blockedWf := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusBlocked, 5*time.Second)

	if blockedWf.CurrentStepIndex != 0 || blockedWf.Steps[0].Status != protocol.WorkflowStepBlocked {
		t.Fatalf("expected step 0 blocked without advancing, got idx=%d status=%s", blockedWf.CurrentStepIndex, blockedWf.Steps[0].Status)
	}
	if !strings.Contains(blockedWf.BlockedReason, "simulated engine launch failure") {
		t.Fatalf("expected real error in BlockedReason, got %q", blockedWf.BlockedReason)
	}

	// Trigger retry; step 0 must re-run and complete cleanly, followed by step 1.
	o.HandleWorkflowAction(context.Background(), th.ID, "retry")
	doneWf := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusCompleted, 5*time.Second)
	if len(doneWf.Steps[0].Deliverables) == 0 || len(doneWf.Steps[1].Deliverables) == 0 {
		t.Fatalf("expected both steps to produce real deliverables after retry: %+v", doneWf.Steps)
	}
}

func TestWorkflowRestartRestoresRunningToBlocked(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	step2Started := make(chan struct{}, 1)
	allowStep2Complete := make(chan struct{})
	var mu sync.Mutex
	restartedPhase := false

	drv := &wfMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
			if strings.Contains(prompt, "Step: 1/3") {
				if opts.WorkflowUpdate != nil {
					_, _ = opts.WorkflowUpdate(ctx, driver.WorkflowUpdateRequest{
						Action:           "complete",
						Summary:          "第一步已完成需求拆解",
						DeliverableTitle: "需求规格说明书",
					})
				}
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "第一步完整交付内容"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
				return
			}
			if strings.Contains(prompt, "Step: 2/3") {
				mu.Lock()
				isAfterRestart := restartedPhase
				mu.Unlock()
				if !isAfterRestart {
					select {
					case step2Started <- struct{}{}:
					default:
					}
					select {
					case <-allowStep2Complete:
					case <-ctx.Done():
						return
					}
				}
				// Verify previous deliverable survived restart and was injected into step 2 prompt.
				if !strings.Contains(prompt, "第一步完整交付内容") {
					evCh <- protocol.AgentEvent{Kind: "error", Message: "missing step 1 deliverable after restart"}
					evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
					return
				}
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "重启恢复后的第二步完整方案"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
				return
			}
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "第三步最终验收通过"}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o1 := New("h_restart", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	a1 := o1.CreateAgentWithOptions(CreateAgentOptions{Name: "许知", Role: "PM", Engine: protocol.EngineClaude})
	a2 := o1.CreateAgentWithOptions(CreateAgentOptions{Name: "周航", Role: "全栈", Engine: protocol.EngineClaude})
	a3 := o1.CreateAgentWithOptions(CreateAgentOptions{Name: "陈默", Role: "审查", Engine: protocol.EngineClaude})
	rejectTarget := 1
	th := o1.CreateGroupWithWorkflow("重启自愈测试群", nil, a1.ID, wsDir, workflowCreateInput{
		GateMode:   protocol.WorkflowGateAuto,
		MaxBounces: 2,
		Steps: []workflowStepCreateInput{
			{StepID: "s1", Title: "需求拆解", AgentID: a1.ID},
			{StepID: "s2", Title: "实现方案", AgentID: a2.ID},
			{StepID: "s3", Title: "边界审查", AgentID: a3.ID, IsReviewStep: true, RejectTargetStepIndex: &rejectTarget},
		},
	}, nil)

	o1.EnqueueUserMessage(context.Background(), th.ID, "开发一个报表导出模块", SendOptions{})
	select {
	case <-step2Started:
	case <-time.After(5 * time.Second):
		t.Fatalf("timed out waiting for step 2 to enter running state")
	}

	// Simulate an existing bounceCount on step 3 persisted before crash to prove it is preserved on heal.
	o1.mu.Lock()
	o1.threads[th.ID].Workflow.Steps[2].BounceCount = 1
	o1.persistThreadLocked(o1.threads[th.ID])
	o1.mu.Unlock()

	// Simulate abrupt node restart: Close() FIRST so baseCancel interrupts <-ctx.Done() before releasing any helper channel.
	_ = o1.Close()
	close(allowStep2Complete)

	mu.Lock()
	restartedPhase = true
	mu.Unlock()

	o2 := New("h_restart", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	defer o2.Close()

	restored := o2.getThread(th.ID)
	if restored == nil || restored.Workflow == nil {
		t.Fatalf("expected workflow restored after restart")
	}
	if restored.Workflow.Status != protocol.WorkflowStatusBlocked {
		t.Fatalf("expected orphan running workflow healed to blocked, got %s", restored.Workflow.Status)
	}
	if restored.Workflow.CurrentStepIndex != 1 || restored.Workflow.Steps[1].Status != protocol.WorkflowStepBlocked {
		t.Fatalf("expected step 1 blocked after restart heal, got idx=%d status=%s", restored.Workflow.CurrentStepIndex, restored.Workflow.Steps[1].Status)
	}
	if !strings.Contains(restored.Workflow.BlockedReason, "本机服务已重启") {
		t.Fatalf("expected restart blockedReason, got %q", restored.Workflow.BlockedReason)
	}
	if restored.Workflow.Steps[0].Status != protocol.WorkflowStepDone || len(restored.Workflow.Steps[0].Deliverables) != 1 {
		t.Fatalf("expected step 0 done & deliverable preserved, got %+v", restored.Workflow.Steps[0])
	}
	if restored.Workflow.Steps[2].BounceCount != 1 {
		t.Fatalf("expected bounceCount=1 preserved across restart heal, got %d", restored.Workflow.Steps[2].BounceCount)
	}

	// Verify SQLite itself was persisted with healed blocked status (re-opening DB reflects blocked).
	_, dbThreads, _, err := o2.store.LoadAll()
	if err != nil {
		t.Fatalf("store.LoadAll failed: %v", err)
	}
	foundDB := false
	for _, row := range dbThreads {
		if row.ID == th.ID {
			foundDB = true
			dbWf := protocol.UnmarshalWorkflowState(row.WorkflowJSON)
			if dbWf == nil || dbWf.Status != protocol.WorkflowStatusBlocked || dbWf.Steps[1].Status != protocol.WorkflowStepBlocked {
				t.Fatalf("expected healed blocked state persisted to SQLite, got %+v", dbWf)
			}
		}
	}
	if !foundDB {
		t.Fatalf("thread not found in SQLite")
	}

	// Trigger retry from healed blocked state -> must resume from step 2 and complete pipeline.
	go o2.HandleWorkflowAction(context.Background(), th.ID, "retry")
	doneWf := waitWorkflowStatus(t, o2, th.ID, protocol.WorkflowStatusCompleted, 5*time.Second)
	if len(doneWf.Steps[0].Deliverables) != 1 || len(doneWf.Steps[1].Deliverables) != 1 || len(doneWf.Steps[2].Deliverables) != 1 {
		t.Fatalf("expected all 3 steps to have deliverables after restart retry, got %+v", doneWf.Steps)
	}
}

func TestWorkflowPartialReplyWithErrorNeverCompletes(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	var mu sync.Mutex
	step1Attempts := 0
	drv := &wfMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
			if strings.Contains(prompt, "Step: 1/2") {
				mu.Lock()
				step1Attempts++
				attempt := step1Attempts
				mu.Unlock()
				if attempt == 1 {
					// Emit partial streamed reply THEN an engine error containing a secret token + stack trace.
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "先分析第一点，但网络即将中断……"}
					evCh <- protocol.AgentEvent{Kind: "error", Message: "upstream failed Bearer eyJhbGciOiJIUzI1NiJ9.secret with key sk-1234567890abcdef\ngoroutine 42 [running]:\nmain.boom()"}
					evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
					return
				}
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "重试后的第一步完整正文"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
				return
			}
			// Step 2: explicitly calls musedesk_workflow_update THEN emits harmless trailing error noise.
			// Because gotCapture.Received == true, trailing noise MUST NOT falsely block the step.
			if opts.WorkflowUpdate != nil {
				_, _ = opts.WorkflowUpdate(ctx, driver.WorkflowUpdateRequest{
					Action:           "complete",
					Summary:          "第二步已通过工具显式交付",
					DeliverableTitle: "最终稿件",
				})
			}
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "第二步完整交付正文"}
			evCh <- protocol.AgentEvent{Kind: "error", Message: "harmless stderr shutdown warning"}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("h_partial_err", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	defer o.Close()

	a1 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "苏念", Role: "调研", Engine: protocol.EngineClaude})
	a2 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "林悦", Role: "文案", Engine: protocol.EngineClaude})
	th := o.CreateGroupWithWorkflow("半截报错防护群", nil, a1.ID, wsDir, workflowCreateInput{
		GateMode: protocol.WorkflowGateAuto,
		Steps: []workflowStepCreateInput{
			{StepID: "s1", Title: "调研", AgentID: a1.ID},
			{StepID: "s2", Title: "成稿", AgentID: a2.ID},
		},
	}, nil)

	o.EnqueueUserMessage(context.Background(), th.ID, "开始调研", SendOptions{})
	blockedWf := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusBlocked, 5*time.Second)

	if blockedWf.CurrentStepIndex != 0 || blockedWf.Steps[0].Status != protocol.WorkflowStepBlocked {
		t.Fatalf("expected step 0 blocked on partial reply + error, got idx=%d status=%s", blockedWf.CurrentStepIndex, blockedWf.Steps[0].Status)
	}
	if len(blockedWf.Steps[0].Deliverables) != 0 {
		t.Fatalf("partial error turn MUST NOT produce deliverables, got %+v", blockedWf.Steps[0].Deliverables)
	}
	if strings.Contains(blockedWf.BlockedReason, "sk-1234567890") || strings.Contains(blockedWf.BlockedReason, "eyJhbGciOiJIUzI1NiJ9") || strings.Contains(blockedWf.BlockedReason, "goroutine") {
		t.Fatalf("BlockedReason leaked secret or stack trace: %q", blockedWf.BlockedReason)
	}
	if !strings.Contains(blockedWf.BlockedReason, "sk-***") || !strings.Contains(blockedWf.BlockedReason, "Bearer ***") {
		t.Fatalf("expected sanitized credentials in BlockedReason, got %q", blockedWf.BlockedReason)
	}

	// Retry step 1 -> succeeds, then step 2 calls tool + trailing error noise -> still completes cleanly!
	go o.HandleWorkflowAction(context.Background(), th.ID, "retry")
	doneWf := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusCompleted, 5*time.Second)
	if len(doneWf.Steps[0].Deliverables) != 1 || len(doneWf.Steps[1].Deliverables) != 1 {
		t.Fatalf("expected deliverables for both steps after retry, got %+v", doneWf.Steps)
	}
}

func TestWorkflowReviewFooterFallbackParsing(t *testing.T) {
	// 1. Direct unit tests for parseWorkflowReviewFooter edge cases.
	t.Run("UnitParserMatrix", func(t *testing.T) {
		// Case A: standard REJECT + REASON
		dec, reason, cleaned := parseWorkflowReviewFooter("请补充单元测试覆盖率。\n\nWORKFLOW_DECISION: REJECT\nWORKFLOW_REASON: 缺少边界测试说明")
		if dec != "reject" || reason != "缺少边界测试说明" || strings.Contains(cleaned, "WORKFLOW_DECISION") || strings.Contains(cleaned, "WORKFLOW_REASON") || cleaned != "请补充单元测试覆盖率。" {
			t.Fatalf("Case A mismatch: dec=%q reason=%q cleaned=%q", dec, reason, cleaned)
		}

		// Case B: bold / Chinese colon / backticks / list prefix
		dec, reason, cleaned = parseWorkflowReviewFooter("整体逻辑扎实，允许定稿。\n- **WORKFLOW_DECISION：** **COMPLETE**!\n")
		if dec != "complete" || reason != "" || strings.Contains(cleaned, "WORKFLOW_DECISION") || cleaned != "整体逻辑扎实，允许定稿。" {
			t.Fatalf("Case B mismatch: dec=%q reason=%q cleaned=%q", dec, reason, cleaned)
		}

		// Case C: fenced code block example MUST NOT trigger reject
		codeBlockReply := "我们在文档中说明审稿尾标格式如下：\n```text\nWORKFLOW_DECISION: REJECT\nWORKFLOW_REASON: 这只是代码块里的示例\n```\n本稿已满足要求，直接通过。"
		dec, reason, cleaned = parseWorkflowReviewFooter(codeBlockReply)
		if dec != "" || reason != "" || !strings.Contains(cleaned, "WORKFLOW_DECISION: REJECT") {
			t.Fatalf("Case C fenced block wrongly parsed: dec=%q reason=%q cleaned=%q", dec, reason, cleaned)
		}

		// Case D: tilde fenced block + multiple decisions -> last valid outside fence wins
		multiReply := "审核意见：\n~~~md\nWORKFLOW_DECISION: COMPLETE\n~~~\n初看有问题：\nWORKFLOW_DECISION: COMPLETE\n复核发现仍有硬伤：\n**WORKFLOW_DECISION: REJECT**\n**WORKFLOW_REASON：** 指标口径前后不一致"
		dec, reason, cleaned = parseWorkflowReviewFooter(multiReply)
		if dec != "reject" || reason != "指标口径前后不一致" || strings.Contains(cleaned, "WORKFLOW_DECISION: REJECT") || !strings.Contains(cleaned, "~~~md") {
			t.Fatalf("Case D mismatch: dec=%q reason=%q cleaned=%q", dec, reason, cleaned)
		}

		// Case E: directive buried > 6 non-empty lines from bottom MUST NOT trigger
		buried := "WORKFLOW_DECISION: REJECT\nLine 1\nLine 2\nLine 3\nLine 4\nLine 5\nLine 6"
		dec, _, _ = parseWorkflowReviewFooter(buried)
		if dec != "" {
			t.Fatalf("Case E buried directive wrongly triggered: dec=%q", dec)
		}

		// Case F (CR-03I2-4): inline code at end of WORKFLOW_REASON MUST preserve trailing backtick, and bold value unwraps cleanly
		dec, reason, cleaned = parseWorkflowReviewFooter("Please fix.\nWORKFLOW_DECISION: REJECT\nWORKFLOW_REASON: Missing test for `foo`")
		if dec != "reject" || reason != "Missing test for `foo`" || cleaned != "Please fix." {
			t.Fatalf("Case F1 inline code corrupted: dec=%q reason=%q cleaned=%q", dec, reason, cleaned)
		}
		dec, reason, cleaned = parseWorkflowReviewFooter("请修改。\nWORKFLOW_DECISION: REJECT\nWORKFLOW_REASON: **缺少边界测试**")
		if dec != "reject" || reason != "缺少边界测试" || cleaned != "请修改。" {
			t.Fatalf("Case F2 bold value mismatch: dec=%q reason=%q cleaned=%q", dec, reason, cleaned)
		}

		// Case G (CR-03I2-4): bare directive-only complete returns empty cleaned body cleanly
		dec, reason, cleaned = parseWorkflowReviewFooter("WORKFLOW_DECISION: COMPLETE")
		if dec != "complete" || reason != "" || cleaned != "" {
			t.Fatalf("Case G bare complete mismatch: dec=%q reason=%q cleaned=%q", dec, reason, cleaned)
		}
	})

	// 1b. Direct regression test for CR-03I2-1: free-form review reason containing "restarted" MUST NOT be misclassified as service restart.
	t.Run("ReviewReasonWithRestartedWordStaysReviewLimit", func(t *testing.T) {
		reviewStep := &protocol.WorkflowStep{StepID: "s_rev", IsReviewStep: true, BounceCount: 2}
		wfReview := &protocol.WorkflowState{
			MaxBounces:    2,
			BlockedReason: "Worker loses jobs when restarted",
		}
		if !isWorkflowReviewLimitBlocked(wfReview, reviewStep) {
			t.Fatalf("CR-03I2-1 regression: review reason containing 'restarted' was wrongly treated as service restart")
		}
		for _, sysReason := range []string{
			workflowRestartBlockedReason,
			"Local service restarted. Workflow paused safely.",
			"Service restarted while running.",
			"步骤执行出错：API 503 overloaded",
			"当前步骤未收到有效输出，请确认模型引擎状态后重试或补充说明。",
		} {
			wfSys := &protocol.WorkflowState{MaxBounces: 2, BlockedReason: sysReason}
			if isWorkflowReviewLimitBlocked(wfSys, reviewStep) {
				t.Fatalf("system blockedReason %q should NOT be classified as review_limit", sysReason)
			}
		}
	})

	// 1c. Bare WORKFLOW_DECISION: COMPLETE without prose must never leak raw directive into deliverable.
	t.Run("OrchestratorBareCompleteDirectiveNeverLeaks", func(t *testing.T) {
		dataDir := t.TempDir()
		wsDir := t.TempDir()
		drv := &wfMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
				if strings.Contains(prompt, "Step: 1/2") {
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "初稿已完成"}
				} else {
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "WORKFLOW_DECISION: COMPLETE"}
				}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}
		o := New("h_bare_complete", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
		defer o.Close()
		a1 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "甲", Role: "起草", Engine: protocol.EngineClaude})
		a2 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "乙", Role: "审稿", Engine: protocol.EngineClaude})
		rejectTarget := 0
		th := o.CreateGroupWithWorkflow("裸指令防泄漏群", nil, a1.ID, wsDir, workflowCreateInput{
			GateMode: protocol.WorkflowGateAuto,
			Steps: []workflowStepCreateInput{
				{StepID: "s1", Title: "起草", AgentID: a1.ID},
				{StepID: "s2", Title: "审稿", AgentID: a2.ID, IsReviewStep: true, RejectTargetStepIndex: &rejectTarget},
			},
		}, nil)
		o.EnqueueUserMessage(context.Background(), th.ID, "测试裸指令", SendOptions{})
		doneWf := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusCompleted, 5*time.Second)
		if len(doneWf.Steps[1].Deliverables) != 1 {
			t.Fatalf("expected 1 deliverable on step 2")
		}
		d := doneWf.Steps[1].Deliverables[0]
		if strings.Contains(d.Content, "WORKFLOW_DECISION") || strings.Contains(d.Summary, "WORKFLOW_DECISION") {
			t.Fatalf("CR-03I2-4 regression: bare WORKFLOW_DECISION leaked into deliverable: %+v", d)
		}
	})

	// 2. End-to-end orchestrator test: non-review step outputting WORKFLOW_DECISION: REJECT does NOT reject;
	// review step without tool call triggers real reject -> rework -> bounce limit circuit breaker, AND
	// complete strips machine footer from deliverables.
	t.Run("OrchestratorNoToolReviewRejectAndCleanDeliverable", func(t *testing.T) {
		dataDir := t.TempDir()
		wsDir := t.TempDir()

		var mu sync.Mutex
		reviewCount := 0
		drv := &wfMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
				if strings.Contains(prompt, "Step: 1/2") {
					// Non-review step outputs WORKFLOW_DECISION: REJECT literally -> MUST NOT reject!
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "初稿正文，提及 WORKFLOW_DECISION: REJECT 示例。\nWORKFLOW_DECISION: REJECT"}
					evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
					return
				}
				mu.Lock()
				reviewCount++
				n := reviewCount
				mu.Unlock()
				if n == 1 {
					// First review rejects via structured footer (no tool call).
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "请补齐异常处理章节。\nWORKFLOW_DECISION: REJECT\nWORKFLOW_REASON: 缺少超时与空值处理说明"}
					evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
					return
				}
				// Second review approves via structured footer (no tool call).
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "复审通过，交付物质量达标。\n**WORKFLOW_DECISION: COMPLETE**"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}

		o := New("h_footer", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
		defer o.Close()

		a1 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "林悦", Role: "主笔", Engine: protocol.EngineClaude})
		a2 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "顾言", Role: "审稿", Engine: protocol.EngineClaude})
		rejectTarget := 0
		th := o.CreateGroupWithWorkflow("弱模型尾标审稿群", nil, a1.ID, wsDir, workflowCreateInput{
			GateMode:   protocol.WorkflowGateAuto,
			MaxBounces: 2,
			Steps: []workflowStepCreateInput{
				{StepID: "s1", Title: "撰写", AgentID: a1.ID},
				{StepID: "s2", Title: "审稿", AgentID: a2.ID, IsReviewStep: true, RejectTargetStepIndex: &rejectTarget},
			},
		}, nil)

		o.EnqueueUserMessage(context.Background(), th.ID, "写一份功能说明", SendOptions{})
		doneWf := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusCompleted, 5*time.Second)

		if doneWf.Steps[1].BounceCount != 1 {
			t.Fatalf("expected exactly 1 bounce from footer REJECT, got %d", doneWf.Steps[1].BounceCount)
		}
		if doneWf.Steps[1].LastRejectReason != "缺少超时与空值处理说明" {
			t.Fatalf("unexpected LastRejectReason: %q", doneWf.Steps[1].LastRejectReason)
		}
		if len(doneWf.Steps[1].Deliverables) != 1 {
			t.Fatalf("expected 1 final deliverable on step 2, got %d", len(doneWf.Steps[1].Deliverables))
		}
		finalDeliv := doneWf.Steps[1].Deliverables[0]
		if strings.Contains(finalDeliv.Content, "WORKFLOW_DECISION") || strings.Contains(finalDeliv.Summary, "WORKFLOW_DECISION") {
			t.Fatalf("machine footer leaked into final deliverable: %+v", finalDeliv)
		}
		if !strings.Contains(finalDeliv.Content, "复审通过，交付物质量达标。") {
			t.Fatalf("expected cleaned body preserved, got %q", finalDeliv.Content)
		}
	})
}

func TestWorkflowDeliverableRelativePathHandoff(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	// Create nested file inside workspace.
	docsDir := filepath.Join(wsDir, "docs")
	if err := os.MkdirAll(docsDir, 0o755); err != nil {
		t.Fatalf("mkdir docs: %v", err)
	}
	designFile := filepath.Join(docsDir, "design.md")
	if err := os.WriteFile(designFile, []byte("# Design Spec\n"), 0o644); err != nil {
		t.Fatalf("write design.md: %v", err)
	}
	// Verify helper rejects out-of-workspace & sensitive paths.
	outsideFile := filepath.Join(t.TempDir(), "escape.md")
	_ = os.WriteFile(outsideFile, []byte("secret"), 0o600)
	envFile := filepath.Join(wsDir, ".env")
	_ = os.WriteFile(envFile, []byte("TOKEN=abc"), 0o600)

	if rel := safeWorkflowDeliverableRelPath(wsDir, designFile); rel != "docs/design.md" {
		t.Fatalf("expected POSIX rel path docs/design.md, got %q", rel)
	}
	if rel := safeWorkflowDeliverableRelPath(wsDir, outsideFile); rel != "" {
		t.Fatalf("expected empty rel path for outside file, got %q", rel)
	}
	if rel := safeWorkflowDeliverableRelPath(wsDir, envFile); rel != "" {
		t.Fatalf("expected empty rel path for sensitive .env, got %q", rel)
	}

	var step2Prompt string
	var promptMu sync.Mutex
	drv := &wfMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
			if strings.Contains(prompt, "Step: 1/2") {
				if opts.WorkflowUpdate != nil {
					_, _ = opts.WorkflowUpdate(ctx, driver.WorkflowUpdateRequest{
						Action:           "complete",
						Summary:          "已输出技术设计文档",
						DeliverableTitle: "技术设计文档",
						DeliverablePath:  "docs/design.md",
					})
				}
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "设计文档已写入 docs/design.md"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
				return
			}
			promptMu.Lock()
			step2Prompt = prompt
			promptMu.Unlock()
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "已按 docs/design.md 完成实现与审查"}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("h_relpath", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	defer o.Close()

	a1 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "周航", Role: "设计", Engine: protocol.EngineClaude})
	a2 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "陈默", Role: "审查", Engine: protocol.EngineClaude})
	th := o.CreateGroupWithWorkflow("文件接力测试群", nil, a1.ID, wsDir, workflowCreateInput{
		GateMode: protocol.WorkflowGateAuto,
		Steps: []workflowStepCreateInput{
			{StepID: "s1", Title: "方案设计", AgentID: a1.ID},
			{StepID: "s2", Title: "边界审查", AgentID: a2.ID, IsReviewStep: true},
		},
	}, nil)

	o.EnqueueUserMessage(context.Background(), th.ID, "完成模块设计与审查", SendOptions{})
	waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusCompleted, 5*time.Second)

	promptMu.Lock()
	gotPrompt := step2Prompt
	promptMu.Unlock()

	if !strings.Contains(gotPrompt, "File: docs/design.md") {
		t.Fatalf("expected step 2 prompt to include 'File: docs/design.md', got:\n%s", gotPrompt)
	}
	wsAbs, _ := filepath.Abs(wsDir)
	wsReal := wsAbs
	if r, err := filepath.EvalSymlinks(wsAbs); err == nil {
		wsReal = r
	}
	if strings.Contains(gotPrompt, wsAbs) || strings.Contains(gotPrompt, wsReal) {
		t.Fatalf("step 2 prompt MUST NOT leak host absolute workspace path (%s / %s):\n%s", wsAbs, wsReal, gotPrompt)
	}
}

func TestWorkflowCreateGroup2To5StepsAndFailureEvents(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	var evMu sync.Mutex
	var events []protocol.Envelope
	clearEvents := func() {
		evMu.Lock()
		events = nil
		evMu.Unlock()
	}
	snapshotEvents := func() []protocol.Envelope {
		evMu.Lock()
		defer evMu.Unlock()
		cp := make([]protocol.Envelope, len(events))
		copy(cp, events)
		return cp
	}

	drv := &wfMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "ok"}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("h_steps", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, func(env protocol.Envelope) {
		evMu.Lock()
		events = append(events, env)
		evMu.Unlock()
	})
	defer o.Close()

	// 1. 4-step template auto-hire with duplicate owner (周航 owns step 2 & 3) MUST NOT emit intermediate agent.created.
	clearEvents()
	rejectIdx2 := 2
	th4 := o.CreateGroupWithWorkflow(
		"个人需求交付组",
		nil,
		"",
		wsDir,
		workflowCreateInput{
			TemplateID: "tpl-dev-delivery",
			GateMode:   protocol.WorkflowGateCheckpoint,
			MaxBounces: 2,
			Steps: []workflowStepCreateInput{
				{StepID: "step_spec", Title: "需求拆解与验收标准", PresetID: "preset-xuzhi"},
				{StepID: "step_design", Title: "技术方案与接口设计", PresetID: "preset-zhouhang"},
				{StepID: "step_impl", Title: "核心实现与自测说明", PresetID: "preset-zhouhang"},
				{StepID: "step_verify", Title: "边界审查与交付验收", PresetID: "preset-chenmo", IsReviewStep: true, RejectTargetStepIndex: &rejectIdx2},
			},
		},
		[]workflowAutoHireInput{
			{PresetID: "preset-xuzhi", Name: "许知", Role: "产品经理", Profile: &protocol.AgentProfile{PresetID: "preset-xuzhi"}},
			{PresetID: "preset-zhouhang", Name: "周航", Role: "全栈开发", Profile: &protocol.AgentProfile{PresetID: "preset-zhouhang"}},
			{PresetID: "preset-chenmo", Name: "陈默", Role: "代码审查", Profile: &protocol.AgentProfile{PresetID: "preset-chenmo"}},
		},
	)
	if th4 == nil || th4.Workflow == nil || len(th4.Workflow.Steps) != 4 {
		t.Fatalf("expected 4-step workflow persisted without truncation, got %+v", th4)
	}
	if len(th4.Members) != 3 {
		t.Fatalf("expected 3 deduplicated members for 4-step dev template, got %d", len(th4.Members))
	}
	if th4.Workflow.Steps[3].RejectTargetStepIndex == nil || *th4.Workflow.Steps[3].RejectTargetStepIndex != 2 {
		t.Fatalf("expected step 4 rejectTargetStepIndex=2, got %+v", th4.Workflow.Steps[3].RejectTargetStepIndex)
	}
	evs := snapshotEvents()
	groupCreatedCount := 0
	for _, ev := range evs {
		if ev.Type == "agent.created" {
			t.Fatalf("auto-hire inside CreateGroupWithWorkflow MUST NOT emit agent.created (causes modal early close)")
		}
		if ev.Type == "group.created" {
			groupCreatedCount++
		}
	}
	if groupCreatedCount != 1 {
		t.Fatalf("expected exactly 1 group.created event, got %d", groupCreatedCount)
	}

	// 2. 5-step custom lineup persists all 5 steps intact.
	a4 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "苏念", Role: "调研", Engine: protocol.EngineClaude})
	a5 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "林悦", Role: "文案", Engine: protocol.EngineClaude})
	th5 := o.CreateGroupWithWorkflow(
		"五步深度交付组",
		nil,
		"",
		wsDir,
		workflowCreateInput{
			TemplateID: "custom",
			GateMode:   protocol.WorkflowGateAuto,
			Steps: []workflowStepCreateInput{
				{StepID: "s1", Title: "调研与拆解", AgentID: th4.Members[0]},
				{StepID: "s2", Title: "方案与设计", AgentID: th4.Members[1]},
				{StepID: "s3", Title: "核心执行", AgentID: a4.ID},
				{StepID: "s4", Title: "润色与补全", AgentID: a5.ID},
				{StepID: "s5", Title: "审核与定稿", AgentID: th4.Members[2], IsReviewStep: true},
			},
		},
		nil,
	)
	if th5 == nil || th5.Workflow == nil || len(th5.Workflow.Steps) != 5 {
		t.Fatalf("expected 5-step workflow persisted intact, got %+v", th5)
	}

	expectFailedCode := func(label, wantCode string) {
		t.Helper()
		for _, ev := range snapshotEvents() {
			if ev.Type == "group.create.failed" {
				code, _ := ev.Body["code"].(string)
				errMsg, _ := ev.Body["error"].(string)
				if code == wantCode && strings.TrimSpace(errMsg) != "" {
					return
				}
				t.Fatalf("%s: expected code=%q with non-empty error, got code=%q error=%q", label, wantCode, code, errMsg)
			}
		}
		t.Fatalf("%s: expected group.create.failed event (code=%q), got none", label, wantCode)
	}

	// 3. > 5 steps emits invalid_workflow_steps instead of silently truncating.
	clearEvents()
	if got := o.CreateGroupWithWorkflow("六步超限", nil, "", wsDir, workflowCreateInput{
		Steps: []workflowStepCreateInput{
			{AgentID: th4.Members[0]}, {AgentID: th4.Members[1]}, {AgentID: th4.Members[2]},
			{AgentID: a4.ID}, {AgentID: a5.ID}, {AgentID: th4.Members[0]},
		},
	}, nil); got != nil {
		t.Fatalf("expected >5 steps to fail")
	}
	expectFailedCode(">5 steps", "invalid_workflow_steps")

	// 4. < 2 steps via handleCreateGroupWithWorkflow emits invalid_workflow_steps (never silently degrades to free group).
	clearEvents()
	o.handleCreateGroupWithWorkflow(map[string]any{
		"workflow": map[string]any{
			"gateMode": "checkpoint",
			"steps":    []map[string]any{{"stepId": "s1", "title": "单步", "agentId": th4.Members[0]}},
		},
	}, "单步非法", []string{th4.Members[0], th4.Members[1]}, th4.Members[0], wsDir)
	expectFailedCode("<2 steps envelope", "invalid_workflow_steps")

	// 5. Missing member emits member_not_found.
	clearEvents()
	if got := o.CreateGroupWithWorkflow("缺人测试", nil, "", wsDir, workflowCreateInput{
		Steps: []workflowStepCreateInput{
			{AgentID: th4.Members[0]},
			{AgentID: "non_existent_agent"},
		},
	}, nil); got != nil {
		t.Fatalf("expected missing member to fail")
	}
	expectFailedCode("member_not_found", "member_not_found")

	// 6. All steps assigned to same single member emits insufficient_members.
	clearEvents()
	if got := o.CreateGroupWithWorkflow("单人两步", nil, "", wsDir, workflowCreateInput{
		Steps: []workflowStepCreateInput{
			{AgentID: th4.Members[0]},
			{AgentID: th4.Members[0]},
		},
	}, nil); got != nil {
		t.Fatalf("expected single distinct member to fail")
	}
	expectFailedCode("single member workflow", "insufficient_members")

	// 7. Plain free group with < 2 members emits insufficient_members.
	clearEvents()
	if got := o.CreateGroup("单人普通群", []string{th4.Members[0]}, th4.Members[0], wsDir); got != nil {
		t.Fatalf("expected plain group with <2 members to fail")
	}
	expectFailedCode("plain group <2 members", "insufficient_members")

	// 8. Auto-hire with zero ready engines emits no_ready_engine.
	clearEvents()
	oNoEng := New("h_no_eng", t.TempDir(), wsDir, map[protocol.EngineID]driver.EngineDriver{}, nil, func(env protocol.Envelope) {
		evMu.Lock()
		events = append(events, env)
		evMu.Unlock()
	})
	defer oNoEng.Close()
	if got := oNoEng.CreateGroupWithWorkflow("无引擎模板群", nil, "", wsDir, workflowCreateInput{
		Steps: []workflowStepCreateInput{
			{StepID: "s1", PresetID: "preset-xuzhi"},
			{StepID: "s2", PresetID: "preset-zhouhang"},
		},
	}, []workflowAutoHireInput{
		{PresetID: "preset-xuzhi", Name: "许知", Role: "产品"},
		{PresetID: "preset-zhouhang", Name: "周航", Role: "研发"},
	}); got != nil {
		t.Fatalf("expected no_ready_engine failure")
	}
	expectFailedCode("no_ready_engine", "no_ready_engine")
}

func TestWorkflowConcurrentActionsIdempotent(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	var mu sync.Mutex
	step2Runs := 0
	step3Runs := 0
	failStep2First := true

	drv := &wfMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
			if strings.Contains(prompt, "Step: 1/3") {
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "步骤 1 完成"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
				return
			}
			if strings.Contains(prompt, "Step: 2/3") {
				mu.Lock()
				step2Runs++
				shouldFail := failStep2First
				failStep2First = false
				mu.Unlock()
				time.Sleep(40 * time.Millisecond)
				if shouldFail {
					evCh <- protocol.AgentEvent{Kind: "error", Message: "transient rate limit"}
					evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
					return
				}
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "步骤 2 重试完成"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
				return
			}
			mu.Lock()
			step3Runs++
			mu.Unlock()
			time.Sleep(40 * time.Millisecond)
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "步骤 3 审稿不通过\nWORKFLOW_DECISION: REJECT\nWORKFLOW_REASON: 需继续打磨"}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("h_idem", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	defer o.Close()

	a1 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "甲", Role: "步骤1", Engine: protocol.EngineClaude})
	a2 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "乙", Role: "步骤2", Engine: protocol.EngineClaude})
	a3 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "丙", Role: "审稿", Engine: protocol.EngineClaude})
	rejectIdx := 1
	th := o.CreateGroupWithWorkflow("并发幂等压测群", nil, a1.ID, wsDir, workflowCreateInput{
		GateMode:   protocol.WorkflowGateCheckpoint,
		MaxBounces: 1,
		Steps: []workflowStepCreateInput{
			{StepID: "s1", Title: "步1", AgentID: a1.ID},
			{StepID: "s2", Title: "步2", AgentID: a2.ID},
			{StepID: "s3", Title: "步3", AgentID: a3.ID, IsReviewStep: true, RejectTargetStepIndex: &rejectIdx},
		},
	}, nil)

	// Wait for step 1 waiting_approval, then fire two concurrent approve calls.
	o.EnqueueUserMessage(context.Background(), th.ID, "并发幂等任务", SendOptions{})
	waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusWaitingApproval, 5*time.Second)

	var wg sync.WaitGroup
	wg.Add(2)
	go func() { defer wg.Done(); o.HandleWorkflowAction(context.Background(), th.ID, "approve") }()
	go func() { defer wg.Done(); o.HandleWorkflowAction(context.Background(), th.ID, "approve") }()
	wg.Wait()

	// Step 2 fails on first try -> blocked. Ensure step 2 ran ONLY ONCE.
	waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusBlocked, 5*time.Second)
	mu.Lock()
	if step2Runs != 1 {
		t.Fatalf("concurrent double approve ran step 2 %d times, want 1", step2Runs)
	}
	mu.Unlock()

	// Fire two concurrent retry calls -> step 2 runs ONLY ONCE more (total=2) and hits waiting_approval.
	wg.Add(2)
	go func() { defer wg.Done(); o.HandleWorkflowAction(context.Background(), th.ID, "retry") }()
	go func() { defer wg.Done(); o.HandleWorkflowAction(context.Background(), th.ID, "retry") }()
	wg.Wait()

	waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusWaitingApproval, 5*time.Second)
	mu.Lock()
	if step2Runs != 2 {
		t.Fatalf("concurrent double retry ran step 2 %d times, want 2", step2Runs)
	}
	mu.Unlock()

	// Switch to auto and approve step 2 -> step 3 rejects twice (maxBounces=1) -> blocked (review_limit).
	o.SetWorkflowGateMode(th.ID, protocol.WorkflowGateAuto)
	go o.HandleWorkflowAction(context.Background(), th.ID, "approve")
	waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusBlocked, 5*time.Second)

	// Fire two concurrent accept_blocked calls -> completes cleanly with exactly 1 promoted deliverable.
	wg.Add(2)
	go func() { defer wg.Done(); o.HandleWorkflowAction(context.Background(), th.ID, "accept_blocked") }()
	go func() { defer wg.Done(); o.HandleWorkflowAction(context.Background(), th.ID, "accept_blocked") }()
	wg.Wait()

	doneWf := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusCompleted, 5*time.Second)
	if len(doneWf.Steps[2].Deliverables) != 1 {
		t.Fatalf("concurrent double accept_blocked produced %d deliverables on final step, want 1", len(doneWf.Steps[2].Deliverables))
	}
}

func TestWorkflowThreeBenchmarkPipelinesE2E(t *testing.T) {
	// Benchmark 1: 3-step content production (checkpoint mode) with auto-hire -> approve x2 -> completed.
	t.Run("Benchmark1_ContentStudioCheckpoint", func(t *testing.T) {
		dataDir := t.TempDir()
		wsDir := t.TempDir()
		drv := &wfMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
				switch {
				case strings.Contains(prompt, "Step: 1/3"):
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "受众痛点与 3 个选题切入点"}
				case strings.Contains(prompt, "Step: 2/3"):
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "小红书初稿全文与配图建议"}
				default:
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "终审润色定稿与 3 个标题候选\nWORKFLOW_DECISION: COMPLETE"}
				}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}
		o := New("h_b1", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
		defer o.Close()

		rejectIdx := 1
		th := o.CreateGroupWithWorkflow("爆款内容生产组", nil, "", wsDir, workflowCreateInput{
			TemplateID: "tpl-content-studio",
			GateMode:   protocol.WorkflowGateCheckpoint,
			MaxBounces: 2,
			Steps: []workflowStepCreateInput{
				{StepID: "step_research", Title: "选题与受众调研", PresetID: "preset-sunian"},
				{StepID: "step_draft", Title: "爆款初稿撰写", PresetID: "preset-linyue"},
				{StepID: "step_review", Title: "毒舌审稿把关", PresetID: "preset-guyan", IsReviewStep: true, RejectTargetStepIndex: &rejectIdx},
			},
		}, []workflowAutoHireInput{
			{PresetID: "preset-sunian", Name: "苏念", Role: "商业调研"},
			{PresetID: "preset-linyue", Name: "林悦", Role: "爆款文案"},
			{PresetID: "preset-guyan", Name: "顾言", Role: "毒舌主编"},
		})
		o.EnqueueUserMessage(context.Background(), th.ID, "写一篇会议纪要小红书笔记", SendOptions{})
		wf1 := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusWaitingApproval, 5*time.Second)
		if wf1.CurrentStepIndex != 0 {
			t.Fatalf("expected step 0 waiting approval, got %d", wf1.CurrentStepIndex)
		}
		o.HandleWorkflowAction(context.Background(), th.ID, "approve")
		wf2 := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusWaitingApproval, 5*time.Second)
		if wf2.CurrentStepIndex != 1 {
			t.Fatalf("expected step 1 waiting approval, got %d", wf2.CurrentStepIndex)
		}
		o.HandleWorkflowAction(context.Background(), th.ID, "approve")
		wf3 := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusCompleted, 5*time.Second)
		if len(wf3.Steps[2].Deliverables) != 1 || strings.Contains(wf3.Steps[2].Deliverables[0].Content, "WORKFLOW_DECISION") {
			t.Fatalf("unexpected final deliverable in Benchmark 1: %+v", wf3.Steps[2].Deliverables)
		}
	})

	// Benchmark 2: 3-step no-tool weak model review reject -> bounce 0->1->2 -> circuit breaker -> 3-way actions.
	t.Run("Benchmark2_WeakModelRejectBounceCircuitBreaker", func(t *testing.T) {
		dataDir := t.TempDir()
		wsDir := t.TempDir()
		var mu sync.Mutex
		reviewRound := 0
		allowPassAfterSupplement := false
		drv := &wfMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
				switch {
				case strings.Contains(prompt, "Step: 1/3"):
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "选题大纲"}
				case strings.Contains(prompt, "Step: 2/3"):
					if strings.Contains(prompt, "老板补充的新要求") {
						mu.Lock()
						allowPassAfterSupplement = true
						mu.Unlock()
					}
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "修改后的文案版本"}
				default:
					mu.Lock()
					canPass := allowPassAfterSupplement
					reviewRound++
					n := reviewRound
					mu.Unlock()
					if canPass {
						evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "补充要求落实到位，终审通过。\nWORKFLOW_DECISION: COMPLETE"}
					} else {
						// Include the word "restarted" in round 3 to simultaneously prove CR-03I2-1 never misclassifies it!
						evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: fmt.Sprintf("第 %d 轮审稿意见：数据支撑不足。\nWORKFLOW_DECISION: REJECT\nWORKFLOW_REASON: 第 %d 轮缺少具体数据案例 (worker state when restarted)", n, n)}
					}
				}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}
		o := New("h_b2", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
		defer o.Close()

		a1 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "苏念", Role: "调研", Engine: protocol.EngineClaude})
		a2 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "林悦", Role: "文案", Engine: protocol.EngineClaude})
		a3 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "顾言", Role: "审稿", Engine: protocol.EngineClaude})
		rejectIdx := 1
		th := o.CreateGroupWithWorkflow("弱模型质检组", nil, a1.ID, wsDir, workflowCreateInput{
			GateMode:   protocol.WorkflowGateAuto,
			MaxBounces: 2,
			Steps: []workflowStepCreateInput{
				{StepID: "s1", Title: "调研", AgentID: a1.ID},
				{StepID: "s2", Title: "初稿", AgentID: a2.ID},
				{StepID: "s3", Title: "审稿", AgentID: a3.ID, IsReviewStep: true, RejectTargetStepIndex: &rejectIdx},
			},
		}, nil)

		o.EnqueueUserMessage(context.Background(), th.ID, "写一篇行业趋势稿", SendOptions{})
		blocked := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusBlocked, 5*time.Second)
		if blocked.Steps[2].BounceCount != 2 || !strings.Contains(blocked.BlockedReason, "第 3 轮缺少具体数据案例") {
			t.Fatalf("unexpected circuit breaker state: bounce=%d reason=%q", blocked.Steps[2].BounceCount, blocked.BlockedReason)
		}
		if strings.Contains(blocked.BlockedReason, "WORKFLOW_DECISION") || strings.Contains(blocked.BlockedReason, "WORKFLOW_REASON") {
			t.Fatalf("machine footer leaked into blockedReason: %q", blocked.BlockedReason)
		}

		// Branch A: boss supplement resets bounceCount to 0 (proving CR-03I2-1 did NOT misclassify 'restarted'), reruns step 2, passes step 3 -> completed.
		o.EnqueueUserMessage(context.Background(), th.ID, "请补上真实客户增长案例与数据来源", SendOptions{})
		suppDone := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusCompleted, 5*time.Second)
		if suppDone.Steps[2].BounceCount != 0 {
			t.Fatalf("expected bounceCount reset to 0 after supplement on review_limit containing 'restarted', got %d", suppDone.Steps[2].BounceCount)
		}

		// Branch B: trigger a fresh circuit-breaker round and verify accept_blocked promotes latest draft and completes.
		mu.Lock()
		allowPassAfterSupplement = false
		mu.Unlock()
		o.EnqueueUserMessage(context.Background(), th.ID, "再来一轮测试采纳定稿", SendOptions{})
		waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusBlocked, 5*time.Second)
		o.HandleWorkflowAction(context.Background(), th.ID, "accept_blocked")
		doneWf := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusCompleted, 5*time.Second)
		if len(doneWf.Steps[2].Deliverables) == 0 {
			t.Fatalf("expected promoted deliverable on final step")
		}

		// Branch C: trigger blocked again and verify cancel cleanly ends task while preserving deliverables.
		o.EnqueueUserMessage(context.Background(), th.ID, "再测一轮取消结束", SendOptions{})
		waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusBlocked, 5*time.Second)
		o.HandleWorkflowAction(context.Background(), th.ID, "cancel")
		cancelWf := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusCancelled, 5*time.Second)
		if len(cancelWf.Steps[1].Deliverables) == 0 {
			t.Fatalf("expected existing deliverables preserved on cancel")
		}
	})

	// Benchmark 3: 4-step dev delivery (same employee 周航 owns step 2 & 3) + file handoff +
	// partial-error block & retry + restart heal + mid-run boss steering -> completed!
	t.Run("Benchmark3_FourStepDevFileHandoffErrorRestartAndSteer", func(t *testing.T) {
		dataDir := t.TempDir()
		wsDir := t.TempDir()
		_ = os.MkdirAll(filepath.Join(wsDir, "docs"), 0o755)
		_ = os.WriteFile(filepath.Join(wsDir, "docs", "prd.md"), []byte("# Monthly Export PRD\n"), 0o644)
		_ = os.WriteFile(filepath.Join(wsDir, "docs", "design.md"), []byte("# Monthly Export Design\n"), 0o644)

		var mu sync.Mutex
		step2FailedOnce := false
		step3HoldForRestart := true
		step3StartedCh := make(chan struct{}, 1)
		step3ReleaseCh := make(chan struct{})
		step4StartedForSteer := make(chan struct{}, 1)
		step2SawPRDFile := false
		step3SawDesignFile := false

		drv := &wfMockDriver{
			id: protocol.EngineClaude,
			onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
				switch {
				case strings.Contains(prompt, "Step: 1/4"):
					if opts.WorkflowUpdate != nil {
						_, _ = opts.WorkflowUpdate(ctx, driver.WorkflowUpdateRequest{
							Action:           "complete",
							Summary:          "需求拆解完成",
							DeliverableTitle: "月度筛选 PRD",
							DeliverablePath:  "docs/prd.md",
						})
					}
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "步骤1需求文档"}
				case strings.Contains(prompt, "Step: 2/4"):
					mu.Lock()
					if strings.Contains(prompt, "File: docs/prd.md") {
						step2SawPRDFile = true
					}
					needFail := !step2FailedOnce
					step2FailedOnce = true
					mu.Unlock()
					if needFail {
						evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "开始写接口设计但遇到错误"}
						evCh <- protocol.AgentEvent{Kind: "error", Message: "API 503 overloaded"}
						evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
						return
					}
					if opts.WorkflowUpdate != nil {
						_, _ = opts.WorkflowUpdate(ctx, driver.WorkflowUpdateRequest{
							Action:           "complete",
							Summary:          "技术方案完成",
							DeliverableTitle: "接口设计文档",
							DeliverablePath:  "docs/design.md",
						})
					}
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "步骤2方案设计正文"}
				case strings.Contains(prompt, "Step: 3/4"):
					mu.Lock()
					if strings.Contains(prompt, "File: docs/design.md") {
						step3SawDesignFile = true
					}
					hold := step3HoldForRestart
					mu.Unlock()
					if hold {
						select {
						case step3StartedCh <- struct{}{}:
						default:
						}
						select {
						case <-step3ReleaseCh:
						case <-ctx.Done():
							return
						}
					}
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "步骤3实现与自测完成"}
				default:
					// Step 4: first run pauses for boss mid-run steering, steered run completes!
					if !strings.Contains(prompt, "老板插话纠偏") {
						select {
						case step4StartedForSteer <- struct{}{}:
						default:
						}
						<-ctx.Done()
						return
					}
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "已按老板插话补充跨年边界用例，审查通过。\nWORKFLOW_DECISION: COMPLETE"}
				}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			},
		}

		o1 := New("h_b3", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
		rejectIdx := 2
		th := o1.CreateGroupWithWorkflow("个人需求交付组", nil, "", wsDir, workflowCreateInput{
			TemplateID: "tpl-dev-delivery",
			GateMode:   protocol.WorkflowGateAuto,
			MaxBounces: 2,
			Steps: []workflowStepCreateInput{
				{StepID: "step_spec", Title: "需求拆解与验收标准", PresetID: "preset-xuzhi"},
				{StepID: "step_design", Title: "技术方案与接口设计", PresetID: "preset-zhouhang"},
				{StepID: "step_impl", Title: "核心实现与自测说明", PresetID: "preset-zhouhang"},
				{StepID: "step_verify", Title: "边界审查与交付验收", PresetID: "preset-chenmo", IsReviewStep: true, RejectTargetStepIndex: &rejectIdx},
			},
		}, []workflowAutoHireInput{
			{PresetID: "preset-xuzhi", Name: "许知", Role: "产品经理"},
			{PresetID: "preset-zhouhang", Name: "周航", Role: "全栈开发"},
			{PresetID: "preset-chenmo", Name: "陈默", Role: "代码审查"},
		})

		// Start pipeline -> Step 1 succeeds -> Step 2 hits partial reply + error -> blocked.
		o1.EnqueueUserMessage(context.Background(), th.ID, "导出报表支持按月份筛选", SendOptions{})
		b2 := waitWorkflowStatus(t, o1, th.ID, protocol.WorkflowStatusBlocked, 5*time.Second)
		if b2.CurrentStepIndex != 1 || len(b2.Steps[1].Deliverables) != 0 {
			t.Fatalf("expected step 2 blocked with 0 deliverables, got idx=%d delivs=%d", b2.CurrentStepIndex, len(b2.Steps[1].Deliverables))
		}

		// Retry step 2 -> Step 2 succeeds -> Step 3 starts and holds so we can simulate restart!
		go o1.HandleWorkflowAction(context.Background(), th.ID, "retry")
		select {
		case <-step3StartedCh:
		case <-time.After(5 * time.Second):
			t.Fatalf("timed out waiting for step 3 to start")
		}

		// Simulate node restart while step 3 is running: Close() FIRST to avoid racing the mock release channel.
		_ = o1.Close()
		close(step3ReleaseCh)

		mu.Lock()
		step3HoldForRestart = false
		mu.Unlock()

		o2 := New("h_b3", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
		defer o2.Close()

		healed := o2.getThread(th.ID)
		if healed == nil || healed.Workflow == nil || healed.Workflow.Status != protocol.WorkflowStatusBlocked || healed.Workflow.CurrentStepIndex != 2 {
			t.Fatalf("expected step 3 healed to blocked after restart, got %+v", healed)
		}
		if len(healed.Workflow.Steps[0].Deliverables) != 1 || len(healed.Workflow.Steps[1].Deliverables) != 1 {
			t.Fatalf("expected step 1 & 2 deliverables preserved across restart")
		}

		// Retry step 3 -> Step 3 succeeds -> Step 4 starts -> Boss steers mid-run -> Pipeline completes!
		go o2.HandleWorkflowAction(context.Background(), th.ID, "retry")
		select {
		case <-step4StartedForSteer:
		case <-time.After(5 * time.Second):
			t.Fatalf("timed out waiting for step 4 to start")
		}
		o2.EnqueueUserMessage(context.Background(), th.ID, "额外检查跨年月份 2025-12 到 2026-01 边界", SendOptions{})
		finalWf := waitWorkflowStatus(t, o2, th.ID, protocol.WorkflowStatusCompleted, 5*time.Second)

		// Verify 周航's step 2 & step 3 deliverables stayed completely independent and both file handoffs worked.
		if len(finalWf.Steps[1].Deliverables) != 1 || len(finalWf.Steps[2].Deliverables) != 1 || len(finalWf.Steps[3].Deliverables) != 1 {
			t.Fatalf("expected independent deliverables across all 4 steps, got %+v", finalWf.Steps)
		}
		if finalWf.Steps[1].Deliverables[0].StepID != "step_design" || finalWf.Steps[2].Deliverables[0].StepID != "step_impl" {
			t.Fatalf("same-employee steps overwrote each other: s2=%+v s3=%+v", finalWf.Steps[1].Deliverables[0], finalWf.Steps[2].Deliverables[0])
		}
		mu.Lock()
		okPRD, okDesign := step2SawPRDFile, step3SawDesignFile
		mu.Unlock()
		if !okPRD || !okDesign {
			t.Fatalf("expected relative file handoffs okPRD=%v okDesign=%v", okPRD, okDesign)
		}
	})
}
