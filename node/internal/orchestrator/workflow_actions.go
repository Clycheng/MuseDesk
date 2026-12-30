package orchestrator

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func (o *Orchestrator) commitWorkflowRunStepLocked(th *ThreadRecord, threadID string) (uint64, *protocol.WorkflowState) {
	th.Workflow.UpdatedAt = time.Now().UnixMilli()
	o.workflowRunGen[threadID]++
	runGen := o.workflowRunGen[threadID]
	o.persistThreadLocked(th)
	return runGen, protocol.CloneWorkflowState(th.Workflow)
}

func (o *Orchestrator) advanceOrCompleteStepLocked(th *ThreadRecord, threadID string, curIdx int) (uint64, *protocol.WorkflowState, bool) {
	wf := th.Workflow
	if curIdx+1 >= len(wf.Steps) {
		wf.Status = protocol.WorkflowStatusCompleted
		wf.UpdatedAt = time.Now().UnixMilli()
		o.persistThreadLocked(th)
		return 0, protocol.CloneWorkflowState(wf), false
	}
	wf.CurrentStepIndex = curIdx + 1
	wf.Steps[wf.CurrentStepIndex].Status = protocol.WorkflowStepRunning
	wf.Status = protocol.WorkflowStatusRunning
	runGen, snap := o.commitWorkflowRunStepLocked(th, threadID)
	return runGen, snap, true
}

func (o *Orchestrator) HandleWorkflowAction(ctx context.Context, threadID, action string) {
	threadID = strings.TrimSpace(threadID)
	action = strings.ToLower(strings.TrimSpace(action))
	if threadID == "" || action == "" {
		return
	}
	o.markStartupRecoveryHandled(threadID)
	if action != "cancel" && !o.isWorkflowRecoverySystem(threadID) {
		o.clearUserStoppedLatch(threadID)
	}
	launch := func() *workflowLaunchSpec {
		wfMu := o.workflowCmdLock(threadID)
		wfMu.Lock()
		defer wfMu.Unlock()

		switch action {
		case "approve":
			return o.handleWorkflowApproveAction(threadID)
		case "retry":
			return o.handleWorkflowRetryAction(threadID)
		case "accept_blocked":
			return o.handleWorkflowAcceptBlockedAction(threadID)
		case "cancel":
			return o.handleWorkflowCancelAction(ctx, threadID)
		case "skip":
			return o.handleWorkflowSkipAction(threadID)
		}
		return nil
	}()

	if launch != nil {
		o.runWorkflowLoop(ctx, threadID, launch.runGen, launch.extraInstruction, launch.atts, launch.cited)
	}
}

func (o *Orchestrator) handleWorkflowApproveAction(threadID string) *workflowLaunchSpec {
	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok || th == nil || th.Workflow == nil || th.Workflow.Status != protocol.WorkflowStatusWaitingApproval {
		o.mu.Unlock()
		return nil
	}
	wf := th.Workflow
	curIdx := wf.CurrentStepIndex
	if curIdx >= 0 && curIdx < len(wf.Steps) {
		wf.Steps[curIdx].Status = protocol.WorkflowStepDone
	}
	runGen, snap, launched := o.advanceOrCompleteStepLocked(th, threadID, curIdx)
	o.mu.Unlock()
	o.broadcastWorkflowUpdated(threadID, snap, nil)
	if !launched {
		return nil
	}
	return &workflowLaunchSpec{runGen: runGen}
}

func (o *Orchestrator) handleWorkflowRetryAction(threadID string) *workflowLaunchSpec {
	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok || th == nil || th.Workflow == nil || th.Workflow.Status != protocol.WorkflowStatusBlocked {
		o.mu.Unlock()
		return nil
	}
	wf := th.Workflow
	curIdx := wf.CurrentStepIndex
	if curIdx < 0 || curIdx >= len(wf.Steps) {
		curIdx = 0
	}
	wf.BlockedReason = ""
	wf.BlockedDraftSummary = ""
	wf.CurrentStepIndex = curIdx
	wf.Steps[curIdx].Status = protocol.WorkflowStepRunning
	wf.Status = protocol.WorkflowStatusRunning
	runGen, snap := o.commitWorkflowRunStepLocked(th, threadID)
	o.mu.Unlock()
	o.broadcastWorkflowUpdated(threadID, snap, nil)
	return &workflowLaunchSpec{runGen: runGen}
}

func workflowHasPrevDeliverable(wf *protocol.WorkflowState, curIdx int) bool {
	if curIdx <= 0 || curIdx >= len(wf.Steps) {
		return false
	}
	srcIdx := workflowRejectSourceStepIndex(&wf.Steps[curIdx], curIdx)
	return srcIdx >= 0 && srcIdx < len(wf.Steps) && len(wf.Steps[srcIdx].Deliverables) > 0
}

func promoteReworkDeliverableIfFinal(wf *protocol.WorkflowState, curIdx int) {
	if curIdx < 0 || curIdx >= len(wf.Steps) {
		return
	}
	curStep := &wf.Steps[curIdx]
	curStep.Status = protocol.WorkflowStepDone
	// Promote the latest draft from the rework target step if this review step is the final step.
	if curIdx+1 < len(wf.Steps) || len(curStep.Deliverables) > 0 {
		return
	}
	srcIdx := workflowRejectSourceStepIndex(curStep, curIdx)
	if srcIdx >= 0 && srcIdx < len(wf.Steps) && len(wf.Steps[srcIdx].Deliverables) > 0 {
		latest := wf.Steps[srcIdx].Deliverables[len(wf.Steps[srcIdx].Deliverables)-1]
		promoted := latest
		promoted.ID = fmt.Sprintf("deliv_%d", time.Now().UnixNano())
		promoted.StepID = curStep.StepID
		promoted.StepIndex = curIdx
		promoted.Title = latest.Title
		promoted.TS = time.Now().UnixMilli()
		curStep.Deliverables = append(curStep.Deliverables, promoted)
	}
}

func (o *Orchestrator) handleWorkflowAcceptBlockedAction(threadID string) *workflowLaunchSpec {
	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok || th == nil || th.Workflow == nil || th.Workflow.Status != protocol.WorkflowStatusBlocked {
		o.mu.Unlock()
		return nil
	}
	wf := th.Workflow
	curIdx := wf.CurrentStepIndex
	// Guard: if the step paused due to execution error (not a review bounce limit) and has no usable
	// deliverable to accept, never mark a failed step as done; retry the current step instead.
	if curIdx >= 0 && curIdx < len(wf.Steps) {
		curStep := &wf.Steps[curIdx]
		if !isWorkflowReviewLimitBlocked(wf, curStep) && len(curStep.Deliverables) == 0 && !workflowHasPrevDeliverable(wf, curIdx) {
			wf.BlockedReason = ""
			wf.BlockedDraftSummary = ""
			curStep.Status = protocol.WorkflowStepRunning
			wf.Status = protocol.WorkflowStatusRunning
			runGen, snap := o.commitWorkflowRunStepLocked(th, threadID)
			o.mu.Unlock()
			o.broadcastWorkflowUpdated(threadID, snap, nil)
			return &workflowLaunchSpec{runGen: runGen}
		}
	}
	wf.BlockedReason = ""
	wf.BlockedDraftSummary = ""
	promoteReworkDeliverableIfFinal(wf, curIdx)
	runGen, snap, launched := o.advanceOrCompleteStepLocked(th, threadID, curIdx)
	o.mu.Unlock()
	o.broadcastWorkflowUpdated(threadID, snap, nil)
	if !launched {
		return nil
	}
	return &workflowLaunchSpec{
		runGen:           runGen,
		extraInstruction: "老板已采纳上一阶段的当前版本，请直接基于最新稿件继续推进。",
	}
}

func (o *Orchestrator) handleWorkflowCancelAction(ctx context.Context, threadID string) *workflowLaunchSpec {
	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok || th == nil || th.Workflow == nil {
		o.mu.Unlock()
		return nil
	}
	o.workflowRunGen[threadID]++
	delete(o.workflowTurnUpdates, threadID)
	o.mu.Unlock()

	o.InterruptThread(ctx, threadID)

	o.mu.Lock()
	th, ok = o.threads[threadID]
	if !ok || th == nil || th.Workflow == nil {
		o.mu.Unlock()
		return nil
	}
	th.Workflow.Status = protocol.WorkflowStatusCancelled
	th.Workflow.BlockedReason = ""
	for i := range th.Workflow.Steps {
		if th.Workflow.Steps[i].Status == protocol.WorkflowStepRunning ||
			th.Workflow.Steps[i].Status == protocol.WorkflowStepWaitingApproval ||
			th.Workflow.Steps[i].Status == protocol.WorkflowStepBlocked {
			th.Workflow.Steps[i].Status = protocol.WorkflowStepPending
		}
	}
	th.Workflow.UpdatedAt = time.Now().UnixMilli()
	o.persistThreadLocked(th)
	snap := protocol.CloneWorkflowState(th.Workflow)
	o.mu.Unlock()
	o.broadcastWorkflowUpdated(threadID, snap, nil)
	return nil
}

func (o *Orchestrator) handleWorkflowUserMessage(ctx context.Context, threadID, text string, opts SendOptions) {
	o.clearUserStoppedLatch(threadID)
	launch := func() *workflowLaunchSpec {
		wfMu := o.workflowCmdLock(threadID)
		wfMu.Lock()
		defer wfMu.Unlock()

		savedAtts, promptAtts := o.persistIncomingAttachments(opts.Attachments)
		displayText := strings.TrimSpace(text)
		if displayText == "" && len(savedAtts) > 0 {
			displayText = "请查看我发送的截图/附件并处理。"
		}
		clientMsgID := sanitizeClientMsgID(opts.ClientMsgID)
		userMsg := MessageRecord{
			From: "user", Text: displayText, Attachments: savedAtts, ClientMsgID: clientMsgID,
			SenderUserID: opts.SenderUserID, SenderName: opts.SenderName, SenderRole: opts.SenderRole,
			TS: time.Now().UnixMilli(),
		}
		if id := o.appendMessage(threadID, userMsg); id > 0 {
			userMsg.ID = id
		}
		if clientMsgID != "" || opts.MemberOrigin || opts.SenderUserID != "" {
			o.sendEnv("thread.userMessages.committed", threadID, "", map[string]any{
				"threadId": threadID, "messages": []MessageRecord{userMsg},
			})
		}

		o.mu.Lock()
		th, ok := o.threads[threadID]
		if !ok || th == nil || th.Workflow == nil || len(th.Workflow.Steps) < 2 {
			o.mu.Unlock()
			return nil
		}
		status := th.Workflow.Status
		o.mu.Unlock()

		switch status {
		case protocol.WorkflowStatusIdle, protocol.WorkflowStatusCompleted, protocol.WorkflowStatusCancelled:
			return o.handleWorkflowStartNewRound(threadID, displayText, promptAtts, opts.CitedSessionIDs)
		case protocol.WorkflowStatusRunning:
			return o.handleWorkflowSteerRunning(ctx, threadID, displayText, promptAtts, opts.CitedSessionIDs)
		case protocol.WorkflowStatusWaitingApproval:
			return o.handleWorkflowReviseWaitingApproval(threadID, displayText, promptAtts, opts.CitedSessionIDs)
		case protocol.WorkflowStatusBlocked:
			return o.handleWorkflowResumeBlocked(threadID, displayText, opts, promptAtts)
		}
		return nil
	}()

	if launch != nil {
		isMember := opts.MemberOrigin || strings.EqualFold(opts.SenderRole, protocol.ActorRoleMember)
		o.runWorkflowLoop(ctx, threadID, launch.runGen, launch.extraInstruction, launch.atts, launch.cited, opts.VoiceOrigin || hasVoiceSafetyPrefix(text), isMember)
	}
}

func (o *Orchestrator) handleWorkflowStartNewRound(threadID, displayText string, promptAtts []driver.PromptAttachment, cited []string) *workflowLaunchSpec {
	// Scenario A: Start a brand new workflow round.
	o.mu.Lock()
	th := o.threads[threadID]
	if th == nil || th.Workflow == nil {
		o.mu.Unlock()
		return nil
	}
	wf := th.Workflow
	resetWorkflowToIdle(wf)
	wf.ActiveRound++
	wf.Goal = displayText
	wf.Status = protocol.WorkflowStatusRunning
	wf.Steps[0].Status = protocol.WorkflowStepRunning
	runGen, snap := o.commitWorkflowRunStepLocked(th, threadID)
	o.mu.Unlock()

	o.broadcastWorkflowUpdated(threadID, snap, nil)
	return &workflowLaunchSpec{runGen: runGen, atts: promptAtts, cited: cited}
}

func (o *Orchestrator) resolveWorkflowSteerTargetLocked(wf *protocol.WorkflowState, displayText string) int {
	targetStepIdx := wf.CurrentStepIndex
	// If boss explicitly @-mentioned a step owner in this workflow, route steering to that step.
	if strings.Contains(displayText, "@") {
		lowText := strings.ToLower(displayText)
		for i, st := range wf.Steps {
			if a := o.agents[st.AgentID]; a != nil && strings.TrimSpace(a.Name) != "" {
				if strings.Contains(lowText, "@"+strings.ToLower(strings.TrimSpace(a.Name))) {
					targetStepIdx = i
					break
				}
			}
		}
	}
	if targetStepIdx < 0 || targetStepIdx >= len(wf.Steps) {
		targetStepIdx = 0
	}
	return targetStepIdx
}

func (o *Orchestrator) handleWorkflowSteerRunning(ctx context.Context, threadID, displayText string, promptAtts []driver.PromptAttachment, cited []string) *workflowLaunchSpec {
	// Scenario B: Boss interjects mid-run (WeChat-style steering).
	// Invalidate the previous loop generation FIRST so any exiting goroutine cannot overwrite state.
	o.mu.Lock()
	o.workflowRunGen[threadID]++
	runGen := o.workflowRunGen[threadID]
	delete(o.workflowTurnUpdates, threadID)
	o.mu.Unlock()

	o.InterruptThread(ctx, threadID)

	o.mu.Lock()
	th := o.threads[threadID]
	if th == nil || th.Workflow == nil {
		o.mu.Unlock()
		return nil
	}
	wf := th.Workflow
	targetStepIdx := o.resolveWorkflowSteerTargetLocked(wf, displayText)
	wf.CurrentStepIndex = targetStepIdx
	wf.Status = protocol.WorkflowStatusRunning
	for i := range wf.Steps {
		if i == targetStepIdx {
			wf.Steps[i].Status = protocol.WorkflowStepRunning
		} else if i > targetStepIdx && wf.Steps[i].Status == protocol.WorkflowStepRunning {
			wf.Steps[i].Status = protocol.WorkflowStepPending
		}
	}
	wf.UpdatedAt = time.Now().UnixMilli()
	targetStep := wf.Steps[targetStepIdx]
	targetName := targetStep.AgentID
	if a, exists := o.agents[targetStep.AgentID]; exists && a != nil {
		targetName = a.Name
	}
	round := max(1, wf.ActiveRound)
	o.persistThreadLocked(th)
	snap := protocol.CloneWorkflowState(wf)
	o.mu.Unlock()

	steerText := fmt.Sprintf("已收到你的插话指令，正由 %s 按新要求调整", targetName)
	steerMeta := &protocol.MessageWorkflowMeta{
		RunRound: round, StepID: targetStep.StepID, StepIndex: targetStepIdx,
		StepTitle: targetStep.Title, Kind: "steer", TargetAgentName: targetName,
	}
	o.appendMessage(threadID, MessageRecord{
		From: "system", Text: steerText, WorkflowMeta: steerMeta, TS: time.Now().UnixMilli(),
	})
	o.sendEnv("agent.event", threadID, "", map[string]any{
		"kind": "system.notice", "message": steerText, "workflowMeta": steerMeta,
	})
	o.broadcastWorkflowUpdated(threadID, snap, nil)
	return &workflowLaunchSpec{
		runGen:           runGen,
		extraInstruction: "【老板插话纠偏（最高优先级，请立即按此新要求调整当前步骤产出）】：\n" + displayText,
		atts:             promptAtts,
		cited:            cited,
	}
}

func (o *Orchestrator) handleWorkflowReviseWaitingApproval(threadID, displayText string, promptAtts []driver.PromptAttachment, cited []string) *workflowLaunchSpec {
	// Scenario C: Boss requests revisions on the step currently awaiting sign-off.
	o.mu.Lock()
	th := o.threads[threadID]
	if th == nil || th.Workflow == nil {
		o.mu.Unlock()
		return nil
	}
	wf := th.Workflow
	curIdx := wf.CurrentStepIndex
	if curIdx < 0 || curIdx >= len(wf.Steps) {
		curIdx = 0
	}
	curStep := &wf.Steps[curIdx]
	metaUpdates := o.markStepDeliverablesAsProcessLocked(th, wf.ActiveRound, curStep.StepID)
	curStep.Status = protocol.WorkflowStepRunning
	wf.Status = protocol.WorkflowStatusRunning
	runGen, snap := o.commitWorkflowRunStepLocked(th, threadID)
	o.mu.Unlock()

	o.broadcastWorkflowUpdated(threadID, snap, metaUpdates)
	return &workflowLaunchSpec{
		runGen:           runGen,
		extraInstruction: "【老板对当前步骤提出的修改意见，请按此重新产出本步交付物】：\n" + displayText,
		atts:             promptAtts,
		cited:            cited,
	}
}

func (o *Orchestrator) handleWorkflowResumeBlocked(threadID, displayText string, opts SendOptions, promptAtts []driver.PromptAttachment) *workflowLaunchSpec {
	// Scenario D: Boss provides supplemental instructions after bounce limit or execution error pause.
	o.mu.Lock()
	th := o.threads[threadID]
	if th == nil || th.Workflow == nil {
		o.mu.Unlock()
		return nil
	}
	wf := th.Workflow
	curIdx := wf.CurrentStepIndex
	if curIdx < 0 || curIdx >= len(wf.Steps) {
		curIdx = len(wf.Steps) - 1
	}
	curStep := &wf.Steps[curIdx]
	targetIdx := curIdx
	instructionPrefix := "【步骤暂停后老板补充的新说明，请按此重新完成当前步骤并交付】：\n"
	if isWorkflowReviewLimitBlocked(wf, curStep) {
		curStep.BounceCount = 0
		curStep.Status = protocol.WorkflowStepPending
		targetIdx = max(0, workflowRejectSourceStepIndex(curStep, curIdx))
		instructionPrefix = "【质检超限后老板补充的新要求（打回次数已清零），请按老板指示修改并交付】：\n"
	}
	wf.BlockedReason = ""
	wf.BlockedDraftSummary = ""
	wf.CurrentStepIndex = targetIdx
	wf.Steps[targetIdx].Status = protocol.WorkflowStepRunning
	wf.Status = protocol.WorkflowStatusRunning
	runGen, snap := o.commitWorkflowRunStepLocked(th, threadID)
	o.mu.Unlock()

	o.broadcastWorkflowUpdated(threadID, snap, nil)
	promptBody := displayText
	if opts.MemberOrigin || strings.EqualFold(opts.SenderRole, protocol.ActorRoleMember) {
		promptBody = protocol.FormatMemberPromptText(opts.SenderName, displayText)
	}
	return &workflowLaunchSpec{
		runGen:           runGen,
		extraInstruction: instructionPrefix + promptBody,
		atts:             promptAtts,
		cited:            opts.CitedSessionIDs,
	}
}
