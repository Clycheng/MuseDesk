package orchestrator

import (
	"context"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestWorkflowStepBlockHaltsDownstreamCascadeAndResumesOnBossReply(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	var step1Calls atomic.Int32
	var step2Calls atomic.Int32
	var step3Calls atomic.Int32

	drv := &wfMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
			switch {
			case strings.Contains(prompt, "Step: 1/3"):
				n := step1Calls.Add(1)
				if n == 1 {
					// First attempt is missing the raw video asset -> must explicitly block without running step 2/3!
					if opts.WorkflowUpdate != nil {
						_, err := opts.WorkflowUpdate(ctx, driver.WorkflowUpdateRequest{
							Action:  "block",
							Summary: "缺少原片 MP4 文件，无法执行拉片拆解",
							Reason:  "抖音链接需要刷新 Cookie，请直接拖入原片 MP4 文件后继续。",
						})
						if err != nil {
							t.Errorf("unexpected block update error: %v", err)
						}
					}
					evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "当前缺少原片 MP4，已暂停等待老板拖入视频文件。"}
					evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
					return
				}
				// Second attempt after boss supplies the file -> complete cleanly!
				if opts.WorkflowUpdate != nil {
					_, _ = opts.WorkflowUpdate(ctx, driver.WorkflowUpdateRequest{
						Action:           "complete",
						Summary:          "已基于老板上传的 MP4 完成拉片分镜表",
						DeliverableTitle: "拉片分镜表",
					})
				}
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "分镜拆解已完成，共 12 个镜头。"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			case strings.Contains(prompt, "Step: 2/3"):
				step2Calls.Add(1)
				if opts.WorkflowUpdate != nil {
					_, _ = opts.WorkflowUpdate(ctx, driver.WorkflowUpdateRequest{
						Action:           "complete",
						Summary:          "口播文案与字幕已完成",
						DeliverableTitle: "口播脚本",
					})
				}
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "口播脚本已完成。"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			case strings.Contains(prompt, "Step: 3/3"):
				step3Calls.Add(1)
				evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "成片渲染完成。"}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			}
		},
	}

	o := New("h1", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	defer func() { _ = o.Close() }()

	a1 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "拆片分析师", Role: "拆片", Engine: protocol.EngineClaude})
	a2 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "文案编剧", Role: "文案", Engine: protocol.EngineClaude})
	a3 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "视频渲染师", Role: "渲染", Engine: protocol.EngineClaude})
	th := o.CreateGroupWithWorkflow("爆款视频复刻团队", nil, a1.ID, wsDir, workflowCreateInput{
		TemplateID: "custom",
		GateMode:   protocol.WorkflowGateAuto,
		MaxBounces: 2,
		Steps: []workflowStepCreateInput{
			{StepID: "s1", Title: "拉片拆解", AgentID: a1.ID},
			{StepID: "s2", Title: "文案改写", AgentID: a2.ID},
			{StepID: "s3", Title: "渲染成片", AgentID: a3.ID},
		},
	}, nil)

	o.EnqueueUserMessage(context.Background(), th.ID, "复刻这条抖音视频", SendOptions{})

	// Workflow MUST pause immediately in blocked state at step 0 with zero downstream calls!
	wfBlocked := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusBlocked, 5*time.Second)
	if wfBlocked.CurrentStepIndex != 0 {
		t.Fatalf("expected paused at step 0, got step %d", wfBlocked.CurrentStepIndex)
	}
	if wfBlocked.Steps[0].Status != protocol.WorkflowStepBlocked {
		t.Fatalf("expected step 0 status=blocked, got %s", wfBlocked.Steps[0].Status)
	}
	if !strings.Contains(wfBlocked.BlockedReason, "拖入原片 MP4") {
		t.Fatalf("unexpected blocked reason: %q", wfBlocked.BlockedReason)
	}
	if step2Calls.Load() != 0 || step3Calls.Load() != 0 {
		t.Fatalf("downstream steps must NOT run when step 1 is blocked: step2=%d step3=%d", step2Calls.Load(), step3Calls.Load())
	}

	// Boss supplies missing file in group chat -> workflow resumes at step 0 and runs step 1 -> 2 -> 3 to completion!
	o.EnqueueUserMessage(context.Background(), th.ID, "已上传原片 ref/demo.mp4，请继续", SendOptions{})
	wfDone := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusCompleted, 5*time.Second)
	if step1Calls.Load() != 2 || step2Calls.Load() != 1 || step3Calls.Load() != 1 {
		t.Fatalf("expected step calls 2/1/1 after resume, got %d/%d/%d (status=%s)", step1Calls.Load(), step2Calls.Load(), step3Calls.Load(), wfDone.Status)
	}
}

func TestWorkflowBlockFooterFallbackAndEmptyReasonValidation(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	var step2Calls atomic.Int32
	drv := &wfMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(ctx context.Context, prompt string, opts driver.SessionOptions, evCh chan protocol.AgentEvent) {
			if strings.Contains(prompt, "Step: 1/2") {
				// Simulate weak/no-tool engine using structured WORKFLOW_DECISION: BLOCK footer on a non-review step.
				evCh <- protocol.AgentEvent{
					Kind:  "message.delta",
					Delta: "缺少目标客户名单，请先补充。\nWORKFLOW_DECISION: BLOCK\nWORKFLOW_REASON: 请上传目标客户 CSV 名单后再继续",
				}
				evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
				return
			}
			step2Calls.Add(1)
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "不该执行"}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
		},
	}

	o := New("h1", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, nil)
	defer func() { _ = o.Close() }()

	a1 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "调研员", Role: "调研", Engine: protocol.EngineClaude})
	a2 := o.CreateAgentWithOptions(CreateAgentOptions{Name: "写手", Role: "文案", Engine: protocol.EngineClaude})
	th := o.CreateGroupWithWorkflow("外联小组", nil, a1.ID, wsDir, workflowCreateInput{
		TemplateID: "custom",
		GateMode:   protocol.WorkflowGateAuto,
		MaxBounces: 1,
		Steps: []workflowStepCreateInput{
			{StepID: "s1", Title: "名单核验", AgentID: a1.ID},
			{StepID: "s2", Title: "撰写外联信", AgentID: a2.ID},
		},
	}, nil)

	// Verify empty reason+summary on action="block" is rejected with HTTP 400 when workflow is running.
	o.mu.Lock()
	th.Workflow.Status = protocol.WorkflowStatusRunning
	th.Workflow.CurrentStepIndex = 0
	o.mu.Unlock()
	code, res := o.ExecuteWorkflowUpdate(context.Background(), WorkflowUpdateIPCRequest{
		CallerThreadID: th.ID,
		CallerAgentID:  a1.ID,
		Action:         "block",
	})
	if code != http.StatusBadRequest || res.OK {
		t.Fatalf("expected HTTP 400 for empty block reason/summary, got code=%d res=%+v", code, res)
	}
	o.mu.Lock()
	th.Workflow.Status = protocol.WorkflowStatusIdle
	o.mu.Unlock()

	o.EnqueueUserMessage(context.Background(), th.ID, "开始准备外联方案", SendOptions{})
	wfBlocked := waitWorkflowStatus(t, o, th.ID, protocol.WorkflowStatusBlocked, 5*time.Second)
	if !strings.Contains(wfBlocked.BlockedReason, "CSV") {
		t.Fatalf("expected footer WORKFLOW_REASON in BlockedReason, got %q", wfBlocked.BlockedReason)
	}
	if step2Calls.Load() != 0 {
		t.Fatalf("expected step 2 never called when step 1 emitted WORKFLOW_DECISION: BLOCK, got %d", step2Calls.Load())
	}
}
