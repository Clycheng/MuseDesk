package orchestrator

import (
	"context"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) handleIncomingRuntime(ctx context.Context, env protocol.Envelope) bool {
	tid := resolveEnvelopeThreadID(env)
	switch env.Type {
	case "runtime.setMode":
		mode, _ := env.Body["runMode"].(string)
		if mode == "" {
			mode, _ = env.Body["mode"].(string)
		}
		_ = o.SetThreadRunMode(tid, mode)
	case protocol.EnvelopeTypeRuntimeSetAutopilot:
		enabled, _ := env.Body["enabled"].(bool)
		cfg, err := parseAutopilotConfigBody(env.Body)
		if err != nil {
			o.emitThreadErrorEvent(tid, "invalid_autopilot_config", err.Error())
			o.broadcastAutopilotAuthoritativeState(tid)
			return true
		}
		if err := o.SetThreadAutopilot(tid, enabled, cfg); err != nil {
			o.emitThreadErrorEvent(tid, "invalid_autopilot_config", err.Error())
			o.broadcastAutopilotAuthoritativeState(tid)
		}
	case protocol.EnvelopeTypeRuntimeInitAutopilotConstitution:
		var rawPath string
		if rawVal, hasPath := env.Body["constitutionPath"]; hasPath {
			s, ok := rawVal.(string)
			if !ok {
				o.emitThreadErrorEvent(tid, "init_autopilot_constitution_failed", "constitutionPath must be a string")
				o.broadcastAutopilotAuthoritativeState(tid)
				return true
			}
			rawPath = s
		}
		if err := o.InitAutopilotConstitution(tid, rawPath); err != nil {
			o.emitThreadErrorEvent(tid, "init_autopilot_constitution_failed", err.Error())
			o.broadcastAutopilotAuthoritativeState(tid)
		}
	case protocol.EnvelopeTypeRuntimeReadAutopilotConstitution:
		rawPath, ok := env.Body["constitutionPath"].(string)
		if _, hasPath := env.Body["constitutionPath"]; hasPath && !ok {
			o.emitAutopilotConstitutionPayload(protocol.AutopilotConstitutionPayload{
				ThreadID: tid, Action: "read", ErrorCode: protocol.ErrCodeConstitutionInvalidPath, Error: "constitutionPath must be a string",
			})
			return true
		}
		o.ReadAutopilotConstitution(tid, rawPath)
	case protocol.EnvelopeTypeRuntimeSaveAutopilotConstitution:
		rawPath, okPath := env.Body["constitutionPath"].(string)
		content, okContent := env.Body["content"].(string)
		expectedSha, okSha := env.Body["expectedSha256"].(string)
		_, hasPath := env.Body["constitutionPath"]
		_, hasSha := env.Body["expectedSha256"]
		if (hasPath && !okPath) || !okContent || (hasSha && !okSha) {
			o.emitAutopilotConstitutionPayload(protocol.AutopilotConstitutionPayload{
				ThreadID: tid, ConstitutionPath: rawPath, Action: "save", ErrorCode: protocol.ErrCodeConstitutionInvalidPath, Error: "invalid save payload types",
			})
			return true
		}
		o.SaveAutopilotConstitution(tid, rawPath, content, expectedSha)
	case protocol.EnvelopeTypeRuntimeTriggerAutopilotWave:
		resetBreakers, _ := env.Body["resetBreakers"].(bool)
		resetOnly, _ := env.Body["resetOnly"].(bool)
		o.spawnBG(func() {
			runCtx, cancel := o.withBaseContext(ctx)
			defer cancel()
			o.TriggerAutopilotWave(runCtx, tid, resetBreakers, resetOnly)
		})
	case protocol.EnvelopeTypeRuntimePreviewAutopilotSignals:
		o.spawnBG(func() {
			runCtx, cancel := o.withBaseContext(ctx)
			defer cancel()
			o.PreviewAutopilotSignals(runCtx, tid)
		})
	case "runtime.resume":
		action, _ := env.Body["action"].(string)
		if action == "" {
			action = "continue"
		}
		o.spawnBG(func() {
			runCtx, cancel := o.withBaseContext(ctx)
			defer cancel()
			o.HandleRuntimeResume(runCtx, tid, action)
		})
	case "runtime.stop":
		o.spawnBG(func() {
			runCtx, cancel := o.withBaseContext(ctx)
			defer cancel()
			o.HandleRuntimeStop(runCtx, tid)
		})
	case "runtime.clearStall":
		o.spawnBG(func() {
			runCtx, cancel := o.withBaseContext(ctx)
			defer cancel()
			o.HandleRuntimeClearStall(runCtx, tid)
		})
	default:
		return false
	}
	return true
}

func (o *Orchestrator) cancelThreadAutonomousLocked(threadID string) {
	if o.auto.startupRecoveryPending != nil {
		delete(o.auto.startupRecoveryPending, threadID)
	}
	if o.auto.workflowRecoverySystem != nil {
		delete(o.auto.workflowRecoverySystem, threadID)
	}
	if o.auto.brokenChainGen == nil {
		o.auto.brokenChainGen = map[string]uint64{}
	}
	o.auto.brokenChainGen[threadID]++
	if o.auto.brokenChainCancels != nil {
		if cancel := o.auto.brokenChainCancels[threadID]; cancel != nil {
			cancel()
		}
		delete(o.auto.brokenChainCancels, threadID)
	}
}

func (o *Orchestrator) clearWorkflowRecoverySystem(threadID string) {
	o.mu.Lock()
	if o.auto.workflowRecoverySystem != nil {
		delete(o.auto.workflowRecoverySystem, threadID)
	}
	o.mu.Unlock()
}

func (o *Orchestrator) isWorkflowRecoverySystem(threadID string) bool {
	o.mu.Lock()
	isSys := o.auto.workflowRecoverySystem != nil && o.auto.workflowRecoverySystem[threadID]
	o.mu.Unlock()
	return isSys
}

func (o *Orchestrator) workflowTurnMeta(threadID string) a2aTurnMeta {
	if o.isWorkflowRecoverySystem(threadID) {
		return a2aTurnMeta{TriggerMode: TriggerModeSystem, HopCount: 1}
	}
	return a2aTurnMeta{TriggerMode: "user"}
}

func (o *Orchestrator) resumeWorkflowAsSystem(ctx context.Context, threadID string) {
	o.mu.Lock()
	if o.closed {
		o.mu.Unlock()
		return
	}
	if o.auto.workflowRecoverySystem == nil {
		o.auto.workflowRecoverySystem = map[string]bool{}
	}
	o.auto.workflowRecoverySystem[threadID] = true
	o.mu.Unlock()
	o.spawnBG(func() {
		runCtx, cancel := o.withBaseContext(ctx)
		defer cancel()
		if runCtx.Err() != nil || o.isUserStoppedLatched(threadID) || !o.isWorkflowRecoverySystem(threadID) {
			return
		}
		o.HandleWorkflowAction(runCtx, threadID, "retry")
	})
}

func (o *Orchestrator) handleWorkflowSkipAction(threadID string) *workflowLaunchSpec {
	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok || th == nil || th.Workflow == nil || len(th.Workflow.Steps) == 0 {
		o.mu.Unlock()
		return nil
	}
	wf := th.Workflow
	switch wf.Status {
	case protocol.WorkflowStatusBlocked, protocol.WorkflowStatusWaitingApproval, protocol.WorkflowStatusRunning:
	default:
		o.mu.Unlock()
		return nil
	}
	curIdx := wf.CurrentStepIndex
	if curIdx < 0 {
		curIdx = 0
	}
	if curIdx >= len(wf.Steps) {
		curIdx = len(wf.Steps) - 1
	}
	wf.BlockedReason = ""
	wf.BlockedDraftSummary = ""
	wf.Steps[curIdx].Status = protocol.WorkflowStepDone
	if curIdx+1 >= len(wf.Steps) {
		wf.Status = protocol.WorkflowStatusCompleted
		wf.UpdatedAt = time.Now().UnixMilli()
		o.persistThreadLocked(th)
		snap := protocol.CloneWorkflowState(wf)
		o.mu.Unlock()
		o.broadcastWorkflowUpdated(threadID, snap, nil)
		return nil
	}
	wf.CurrentStepIndex = curIdx + 1
	wf.Steps[wf.CurrentStepIndex].Status = protocol.WorkflowStepRunning
	wf.Status = protocol.WorkflowStatusRunning
	wf.UpdatedAt = time.Now().UnixMilli()
	o.workflowRunGen[threadID]++
	runGen := o.workflowRunGen[threadID]
	o.persistThreadLocked(th)
	snap := protocol.CloneWorkflowState(wf)
	o.mu.Unlock()

	o.broadcastWorkflowUpdated(threadID, snap, nil)
	return &workflowLaunchSpec{
		runGen:           runGen,
		extraInstruction: "用户已确认跳过上一中断步骤，请直接从当前步骤继续推进。",
	}
}

func (o *Orchestrator) syncThreadRunFromWorkflow(threadID string, wf *protocol.WorkflowState) {
	if wf == nil || strings.TrimSpace(threadID) == "" {
		return
	}
	o.syncTaskRunFromWorkflow(threadID, wf)
	switch wf.Status {
	case protocol.WorkflowStatusCompleted:
		o.clearWorkflowRecoverySystem(threadID)
		o.finalizeThreadRunIfNotShutdown(context.Background(), threadID, storage.RunStatusCompleted, "")
	case protocol.WorkflowStatusWaitingApproval:
		o.finalizeThreadRunIfNotShutdown(context.Background(), threadID, storage.RunStatusAwaitingApproval, "流水线等待人工确认继续")
	case protocol.WorkflowStatusBlocked:
		o.finalizeThreadRunIfNotShutdown(context.Background(), threadID, storage.RunStatusStalled, wf.BlockedReason)
	case protocol.WorkflowStatusCancelled:
		o.clearWorkflowRecoverySystem(threadID)
		o.persistUserStopped(threadID, "流水线已取消")
	}
}
