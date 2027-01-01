package orchestrator

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func (o *Orchestrator) isWorkflowRunCurrent(threadID string, runGen uint64) bool {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.closed {
		return false
	}
	return o.workflowRunGen[threadID] == runGen
}

type workflowStepTurnPrep struct {
	wfSnap         *protocol.WorkflowState
	stepIdx        int
	step           protocol.WorkflowStep
	agentName      string
	agentNames     []string
	capture        *workflowTurnCapture
	msgCountBefore int
	wsPath         string
	turnCtx        context.Context
	cancel         context.CancelFunc
}

func (o *Orchestrator) beginWorkflowStepTurn(parentCtx context.Context, threadID string, runGen uint64) *workflowStepTurnPrep {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.closed || o.workflowRunGen[threadID] != runGen || parentCtx.Err() != nil {
		return nil
	}
	th, ok := o.threads[threadID]
	if !ok || th == nil || th.Workflow == nil || th.Workflow.Status != protocol.WorkflowStatusRunning {
		return nil
	}
	wfSnap := protocol.CloneWorkflowState(th.Workflow)
	stepIdx := wfSnap.CurrentStepIndex
	if stepIdx < 0 || stepIdx >= len(wfSnap.Steps) {
		return nil
	}
	step := wfSnap.Steps[stepIdx]
	agentName := step.AgentID
	if agentRec := o.agents[step.AgentID]; agentRec != nil {
		agentName = agentRec.Name
	}
	agentNames := make([]string, len(wfSnap.Steps))
	for i, st := range wfSnap.Steps {
		if a := o.agents[st.AgentID]; a != nil {
			agentNames[i] = a.Name
		} else {
			agentNames[i] = st.AgentID
		}
	}
	capture := &workflowTurnCapture{RunGen: runGen, StepIndex: stepIdx, AgentID: step.AgentID}
	if o.workflowTurnUpdates == nil {
		o.workflowTurnUpdates = map[string]*workflowTurnCapture{}
	}
	o.workflowTurnUpdates[threadID] = capture
	wsPath := th.WorkspacePath
	if strings.TrimSpace(wsPath) == "" {
		wsPath = o.defaultWorkspace
	}
	turnCtx, cancel := context.WithCancel(parentCtx)
	o.turnCancels[threadID] = cancel
	return &workflowStepTurnPrep{
		wfSnap: wfSnap, stepIdx: stepIdx, step: step, agentName: agentName, agentNames: agentNames,
		capture: capture, msgCountBefore: len(th.Messages), wsPath: wsPath, turnCtx: turnCtx, cancel: cancel,
	}
}

func (o *Orchestrator) pauseWorkflowStepOnExecError(threadID string, runGen uint64, stepIdx int, lastErr string) {
	// Engine failed (even with partial streamed text) or produced empty output;
	// pause safely in blocked state instead of marking a corrupted/empty output complete.
	o.mu.Lock()
	th := o.threads[threadID]
	if th == nil || th.Workflow == nil || o.workflowRunGen[threadID] != runGen {
		o.mu.Unlock()
		return
	}
	th.Workflow.Status = protocol.WorkflowStatusBlocked
	if stepIdx >= 0 && stepIdx < len(th.Workflow.Steps) {
		th.Workflow.Steps[stepIdx].Status = protocol.WorkflowStepBlocked
	}
	if lastErr != "" {
		th.Workflow.BlockedReason = fmt.Sprintf("步骤执行出错：%s", lastErr)
	} else {
		th.Workflow.BlockedReason = "当前步骤未收到有效输出，请确认模型引擎状态后重试或补充说明。"
	}
	th.Workflow.UpdatedAt = time.Now().UnixMilli()
	o.persistThreadLocked(th)
	snap := protocol.CloneWorkflowState(th.Workflow)
	o.mu.Unlock()
	o.broadcastWorkflowUpdated(threadID, snap, nil)
}

func (o *Orchestrator) runWorkflowLoopStep(parentCtx context.Context, threadID string, runGen uint64, pendingNote string, atts []driver.PromptAttachment, cited []string, voiceOrigin []bool) (string, bool) {
	turnMu := o.getThreadTurnMutex(threadID)
	turnMu.Lock()
	defer turnMu.Unlock()

	if !o.isWorkflowRunCurrent(threadID, runGen) || parentCtx.Err() != nil {
		return "", false
	}
	prep := o.beginWorkflowStepTurn(parentCtx, threadID, runGen)
	if prep == nil {
		return "", false
	}

	stepPrompt := buildWorkflowStepPrompt(prep.wfSnap, prep.stepIdx, prep.agentNames, prep.wsPath, pendingNote)
	meta := withVoiceOrigin(o.workflowTurnMeta(threadID), len(voiceOrigin) > 0 && voiceOrigin[0])
	meta = withMemberOrigin(meta, len(voiceOrigin) > 1 && voiceOrigin[1])
	replyText := o.runAgentTurnWithMeta(prep.turnCtx, threadID, prep.step.AgentID, stepPrompt, atts, cited, meta)

	turnCanceled := prep.turnCtx.Err() != nil
	prep.cancel()
	o.mu.Lock()
	isCurrent := !o.closed && o.workflowRunGen[threadID] == runGen
	if isCurrent {
		delete(o.turnCancels, threadID)
	}
	if o.workflowTurnUpdates[threadID] == prep.capture {
		delete(o.workflowTurnUpdates, threadID)
	}
	gotCapture := *prep.capture
	o.mu.Unlock()

	if !isCurrent || turnCanceled || parentCtx.Err() != nil {
		return "", false
	}

	trimmedReply := strings.TrimSpace(replyText)
	lastErr := sanitizeWorkflowErrorMessage(gotCapture.LastError)
	if !gotCapture.Received && (lastErr != "" || trimmedReply == "") {
		o.pauseWorkflowStepOnExecError(threadID, runGen, prep.stepIdx, lastErr)
		return "", false
	}

	// Weak-model / no-tool / plugin-CLI fallback:
	// - Honor structured footer WORKFLOW_DECISION: BLOCK on any step, and REJECT|COMPLETE on review steps.
	// - Strip machine footer lines from deliverables so end users never see raw control directives.
	action := strings.ToLower(strings.TrimSpace(gotCapture.Action))
	effectiveReply := trimmedReply
	if !gotCapture.Received {
		action, effectiveReply = resolveWorkflowFallbackDecision(prep.step.IsReviewStep, trimmedReply, prep.step.Title, &gotCapture)
	}
	switch action {
	case "block":
		return "", o.applyWorkflowStepBlock(threadID, runGen, prep.stepIdx, gotCapture, effectiveReply)
	case "reject":
		return o.applyWorkflowStepReject(threadID, runGen, prep.stepIdx, prep.agentName, prep.msgCountBefore, gotCapture, effectiveReply)
	default:
		return "", o.applyWorkflowStepComplete(threadID, runGen, prep.stepIdx, prep.agentName, prep.msgCountBefore, gotCapture, effectiveReply)
	}
}

func (o *Orchestrator) runWorkflowLoop(parentCtx context.Context, threadID string, runGen uint64, extraInstruction string, initialAtts []driver.PromptAttachment, initialCited []string, voiceOrigin ...bool) {
	atts := initialAtts
	cited := initialCited
	pendingNote := strings.TrimSpace(extraInstruction)

	for {
		nextNote, shouldContinue := o.runWorkflowLoopStep(parentCtx, threadID, runGen, pendingNote, atts, cited, voiceOrigin)
		atts = nil
		cited = nil
		if !shouldContinue {
			return
		}
		pendingNote = nextNote
	}
}

func (o *Orchestrator) applyWorkflowStepComplete(threadID string, runGen uint64, stepIdx int, agentName string, msgCountBefore int, cap workflowTurnCapture, replyText string) bool {
	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok || th == nil || th.Workflow == nil || o.workflowRunGen[threadID] != runGen {
		o.mu.Unlock()
		return false
	}
	wf := th.Workflow
	if stepIdx < 0 || stepIdx >= len(wf.Steps) {
		o.mu.Unlock()
		return false
	}
	step := &wf.Steps[stepIdx]
	now := time.Now().UnixMilli()

	title := strings.TrimSpace(cap.DeliverableTitle)
	if title == "" {
		title = step.Title
	}
	content := strings.TrimSpace(replyText)
	if content == "" {
		content = strings.TrimSpace(cap.Summary)
	}
	summary := strings.TrimSpace(cap.Summary)
	if summary == "" {
		summary = compactWorkflowSummary(content, 240)
	} else {
		summary = truncateRunesWorkflow(summary, 400)
	}

	attempt := len(step.Deliverables) + 1
	deliv := protocol.WorkflowDeliverable{
		ID: fmt.Sprintf("deliv_%d", time.Now().UnixNano()), StepID: step.StepID, StepIndex: stepIdx,
		AgentID: step.AgentID, AgentName: agentName, Title: truncateRunesWorkflow(title, 120),
		Summary: summary, Content: content, FilePath: cap.DeliverablePath, FileName: cap.DeliverableName,
		FileSize: cap.DeliverableSize, Round: attempt, TS: now,
	}
	step.Deliverables = append(step.Deliverables, deliv)

	// Demote previous drafts of the same step in this round to "process" so simple mode collapses them.
	metaUpdates := o.markStepDeliverablesAsProcessLocked(th, wf.ActiveRound, step.StepID)

	// Tag the just-appended agent message (strictly within this turn's appended range) with deliverable workflowMeta.
	if upd := o.tagLatestAgentMessageLocked(th, step.AgentID, msgCountBefore, &protocol.MessageWorkflowMeta{
		RunRound: wf.ActiveRound, StepID: step.StepID, StepIndex: stepIdx, StepTitle: step.Title,
		Kind: "deliverable", Attempt: attempt, DeliverableID: deliv.ID,
	}); upd != nil {
		metaUpdates = append(metaUpdates, *upd)
	}

	shouldContinue := false
	if stepIdx >= len(wf.Steps)-1 {
		step.Status = protocol.WorkflowStepDone
		wf.Status = protocol.WorkflowStatusCompleted
	} else if wf.GateMode == protocol.WorkflowGateCheckpoint {
		step.Status = protocol.WorkflowStepWaitingApproval
		wf.Status = protocol.WorkflowStatusWaitingApproval
	} else {
		step.Status = protocol.WorkflowStepDone
		wf.CurrentStepIndex = stepIdx + 1
		wf.Steps[wf.CurrentStepIndex].Status = protocol.WorkflowStepRunning
		wf.Status = protocol.WorkflowStatusRunning
		shouldContinue = true
	}
	wsScope, stepAgentID := o.resolveThreadWorkspaceScopeLocked(th), step.AgentID
	wf.UpdatedAt = now
	o.persistThreadLocked(th)
	snap := protocol.CloneWorkflowState(wf)
	o.mu.Unlock()

	if attempt == 1 {
		o.recordEvolutionWorkflowTelemetry(wsScope, stepAgentID, "first_pass")
	} else {
		o.recordEvolutionWorkflowTelemetry(wsScope, stepAgentID, "rework_pass")
	}
	o.MarkSyncDirty()
	o.broadcastWorkflowUpdated(threadID, snap, metaUpdates)
	return shouldContinue
}

func (o *Orchestrator) applyWorkflowStepReject(threadID string, runGen uint64, stepIdx int, reviewerName string, msgCountBefore int, cap workflowTurnCapture, replyText string) (string, bool) {
	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok || th == nil || th.Workflow == nil || o.workflowRunGen[threadID] != runGen {
		o.mu.Unlock()
		return "", false
	}
	wf := th.Workflow
	if stepIdx < 0 || stepIdx >= len(wf.Steps) {
		o.mu.Unlock()
		return "", false
	}
	reviewStep := &wf.Steps[stepIdx]
	targetIdx := max(0, workflowRejectSourceStepIndex(reviewStep, stepIdx))
	targetStep := &wf.Steps[targetIdx]

	reason := strings.TrimSpace(cap.Reason)
	if reason == "" {
		reason = strings.TrimSpace(cap.Summary)
	}
	if reason == "" {
		reason = compactWorkflowSummary(replyText, 240)
	}
	reason = truncateRunesWorkflow(reason, 400)

	// Mark the target step's previous draft AND this review rejection message (strictly within this turn) for folding.
	metaUpdates := o.markStepDeliverablesAsProcessLocked(th, wf.ActiveRound, targetStep.StepID)
	if upd := o.tagLatestAgentMessageLocked(th, reviewStep.AgentID, msgCountBefore, &protocol.MessageWorkflowMeta{
		RunRound: wf.ActiveRound, StepID: reviewStep.StepID, StepIndex: stepIdx, StepTitle: reviewStep.Title,
		Kind: "review_reject", Attempt: reviewStep.BounceCount + 1,
	}); upd != nil {
		metaUpdates = append(metaUpdates, *upd)
	}

	now := time.Now().UnixMilli()
	wsScope, targetAgentID, reviewStepTitle := o.resolveThreadWorkspaceScopeLocked(th), targetStep.AgentID, reviewStep.Title
	reviewStep.LastRejectReason = reason

	// Circuit-breaker: if bounceCount has reached maxBounces, pause into blocked for boss 3-way decision.
	if reviewStep.BounceCount >= wf.MaxBounces {
		reviewStep.Status = protocol.WorkflowStepBlocked
		wf.Status = protocol.WorkflowStatusBlocked
		wf.BlockedReason = reason
		if len(targetStep.Deliverables) > 0 {
			wf.BlockedDraftSummary = targetStep.Deliverables[len(targetStep.Deliverables)-1].Summary
		} else {
			wf.BlockedDraftSummary = ""
		}
		wf.UpdatedAt = now
		o.persistThreadLocked(th)
		snap := protocol.CloneWorkflowState(wf)
		o.mu.Unlock()

		o.recordEvolutionWorkflowTelemetry(wsScope, targetAgentID, "rejected")
		o.recordEvolutionWorkflowRejectFeedback(wsScope, reviewStepTitle, reason)
		o.MarkSyncDirty()
		o.broadcastWorkflowUpdated(threadID, snap, metaUpdates)
		return "", false
	}

	reviewStep.BounceCount++
	reviewStep.Status = protocol.WorkflowStepPending
	wf.CurrentStepIndex = targetIdx
	targetStep.Status = protocol.WorkflowStepRunning
	wf.Status = protocol.WorkflowStatusRunning
	wf.UpdatedAt = now
	bounceNow, maxBounces := reviewStep.BounceCount, wf.MaxBounces
	o.persistThreadLocked(th)
	snap := protocol.CloneWorkflowState(wf)
	o.mu.Unlock()

	o.recordEvolutionWorkflowTelemetry(wsScope, targetAgentID, "rejected")
	o.recordEvolutionWorkflowRejectFeedback(wsScope, reviewStepTitle, reason)
	o.MarkSyncDirty()
	o.broadcastWorkflowUpdated(threadID, snap, metaUpdates)
	note := fmt.Sprintf("【质检打回返工（第 %d/%d 次）· 来自 %s（%s）】：\n%s\n请逐条落实以上修改意见，输出改进后的完整新版本。",
		bounceNow, maxBounces, reviewerName, reviewStep.Title, reason)
	return note, true
}

func (o *Orchestrator) markStepDeliverablesAsProcessLocked(th *ThreadRecord, runRound int, stepID string) []workflowMessageMetaUpdate {
	if th == nil || stepID == "" {
		return nil
	}
	var updates []workflowMessageMetaUpdate
	for i := range th.Messages {
		m := &th.Messages[i]
		if m.WorkflowMeta == nil {
			continue
		}
		if m.WorkflowMeta.RunRound == runRound && m.WorkflowMeta.StepID == stepID && m.WorkflowMeta.Kind == "deliverable" {
			nextMeta := *m.WorkflowMeta
			nextMeta.Kind = "process"
			m.WorkflowMeta = &nextMeta
			if o.store != nil {
				_ = o.store.UpdateMessageWorkflowMeta(th.ID, m.From, m.TS, protocol.MarshalMessageWorkflowMeta(&nextMeta))
			}
			updates = append(updates, workflowMessageMetaUpdate{From: m.From, TS: m.TS, WorkflowMeta: &nextMeta})
		}
	}
	return updates
}

func (o *Orchestrator) tagLatestAgentMessageLocked(th *ThreadRecord, agentID string, minIndex int, meta *protocol.MessageWorkflowMeta) *workflowMessageMetaUpdate {
	if th == nil || meta == nil {
		return nil
	}
	if minIndex < 0 {
		minIndex = 0
	}
	for i := len(th.Messages) - 1; i >= minIndex; i-- {
		m := &th.Messages[i]
		if m.From == agentID {
			cp := *meta
			m.WorkflowMeta = &cp
			if o.store != nil {
				_ = o.store.UpdateMessageWorkflowMeta(th.ID, m.From, m.TS, protocol.MarshalMessageWorkflowMeta(&cp))
			}
			return &workflowMessageMetaUpdate{From: m.From, TS: m.TS, WorkflowMeta: &cp}
		}
	}
	return nil
}
