package orchestrator

import (
	"context"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const maxRelaySummaryItems, maxRelayExcerptRunes, maxMergedRelayPromptRunes = 5, 120, 24000

func (o *Orchestrator) emitThreadErrorEvent(threadID, code, msg string) {
	o.sendEnv(protocol.EnvelopeTypeAgentEvent, threadID, "", map[string]any{"kind": protocol.EventKindError, "code": code, "message": msg})
}

func (o *Orchestrator) effectiveGroupRelayLimit(threadID string) int {
	if raw := strings.TrimSpace(os.Getenv("MUSEDESK_MAX_GROUP_RELAY_HOPS")); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n >= 0 {
			return n
		}
	}
	if runRow, hasRun := o.getOrInitThreadRunRow(threadID); hasRun && runRow.RunMode == storage.RunModeExecution {
		return 0
	}
	o.mu.Lock()
	var maxTurns int
	if th := o.threads[threadID]; th != nil {
		maxTurns = th.RelayMaxTurns
	}
	o.mu.Unlock()
	switch maxTurns {
	case protocol.UnlimitedGroupRelayTurns:
		return 0
	case protocol.ExtendedDiscussGroupRelayTurns:
		return maxTurns
	}
	return DiscussionDefaultRelayTurns
}

func (o *Orchestrator) clearRelayCheckpointLocked(th *ThreadRecord) bool {
	if th == nil || th.RelayCheckpoint == nil {
		return false
	}
	th.RelayCheckpoint = nil
	o.persistThreadLocked(th)
	return true
}

func (o *Orchestrator) broadcastRelayCheckpointUpdated(threadID string, cp *protocol.RelayCheckpoint) {
	var pub any
	if cp != nil {
		pub = cp.PublicView()
	}
	o.sendEnv("relay.checkpoint.updated", threadID, "", map[string]any{"threadId": threadID, "checkpoint": pub})
}

func (o *Orchestrator) checkExecutionStall(ctx context.Context, threadID string, madeProgress, isWatchdogNudge bool, executedTurns int) bool {
	if madeProgress {
		_ = o.recordThreadRunProgress(threadID, true)
		return false
	}
	if (isWatchdogNudge && executedTurns == 1) || o.recordThreadRunProgress(threadID, false) < StallNoProgressTurns {
		return false
	}
	reason := fmt.Sprintf("连续 %d 轮无实质推进（无文件改动/工具交付/阶段跃迁），已自动暂停等待介入。", StallNoProgressTurns)
	o.finalizeThreadRunIfNotShutdown(ctx, threadID, storage.RunStatusStalled, reason)
	o.emitThreadErrorEvent(threadID, protocol.CodeRuntimeStalled, reason)
	return true
}

func (o *Orchestrator) resolveSenderAndNextMentions(threadID, agentID, replyText string) (string, []string) {
	o.mu.Lock()
	defer o.mu.Unlock()
	senderName := agentID
	if a := o.agents[agentID]; a != nil && strings.TrimSpace(a.Name) != "" {
		senderName = strings.TrimSpace(a.Name)
	}
	if curTh := o.threads[threadID]; curTh != nil && curTh.Type == "group" {
		return senderName, extractMentionedGroupMembers(replyText, agentID, curTh.Members, o.agents)
	}
	return senderName, nil
}

func (o *Orchestrator) checkRelayPreStepLimit(ctx context.Context, threadID string, isFreeGroup, isExecutionMode bool, executedTurns, roundLimit int, queue []relayStep, summaryList []protocol.RelaySummaryItem) bool {
	if !isFreeGroup {
		return false
	}
	if (isExecutionMode || roundLimit == 0) && executedTurns >= ExecutionSafetyValveTurns {
		reason := fmt.Sprintf("单任务连续执行已达 %d 轮安全阀上限，已自动暂停防暗循环。", ExecutionSafetyValveTurns)
		o.finalizeThreadRunIfNotShutdown(ctx, threadID, storage.RunStatusStalled, reason)
		o.emitThreadErrorEvent(threadID, protocol.CodeRuntimeSafetyValve, reason)
		return true
	}
	if !isExecutionMode && roundLimit > 0 && executedTurns >= roundLimit {
		o.pauseFreeGroupAtCheckpoint(threadID, queue, roundLimit, executedTurns, summaryList)
		return true
	}
	return false
}

func (o *Orchestrator) handleRelayTerminalSignal(ctx context.Context, threadID, turnEnd string, completed bool) bool {
	if completed || turnEnd == "done" {
		o.finalizeThreadRunIfNotShutdown(ctx, threadID, storage.RunStatusCompleted, "")
		return true
	}
	if turnEnd == "await_user" {
		o.finalizeThreadRunIfNotShutdown(ctx, threadID, storage.RunStatusAwaitingApproval, "等待用户确认或补充指示")
		return true
	}
	return false
}

func (o *Orchestrator) runRelayStepTurn(ctx context.Context, threadID string, step relayStep, meta a2aTurnMeta, isFreeGroup bool) (replyText string, madeProgress bool, postPerm protocol.PermissionMode, blocked bool) {
	if st, cooling := o.checkAgentQuotaCooldown(step.agentID); cooling {
		o.emitQuotaBlockedNotice(threadID, step.agentID, st.Engine, st)
		if isFreeGroup {
			o.finalizeThreadRunIfNotShutdown(ctx, threadID, storage.RunStatusStalled, formatQuotaCooldownNotice(st, o.getQuotaBreaker().now()))
		}
		return "", false, "", true
	}
	meta.GroupRelayHop = step.hop
	if step.chainMinPerm != "" {
		meta.ChainMinPerm = minPerm(meta.ChainMinPerm, step.chainMinPerm)
	}
	replyText, madeProgress = o.runAgentTurnWithProgress(ctx, threadID, step.agentID, step.prompt, step.attachments, step.citedSessionIDs, meta)
	if replyText == "" || ctx.Err() != nil {
		return "", false, "", false
	}
	return replyText, madeProgress, o.effectiveStepChainMinPerm(meta, step.agentID), false
}

func (o *Orchestrator) resolveRelayDispatchModes(threadID string, roundLimit int) (isFreeGroup, isExecutionMode bool, resolvedLimit int) {
	o.mu.Lock()
	th := o.threads[threadID]
	isFreeGroup = th != nil && th.Type == "group" && th.Workflow == nil
	o.mu.Unlock()
	runRow, hasRun := o.getOrInitThreadRunRow(threadID)
	isExecutionMode = hasRun && runRow.RunMode == storage.RunModeExecution
	if roundLimit < 0 {
		roundLimit = o.effectiveGroupRelayLimit(threadID)
	}
	return isFreeGroup, isExecutionMode, roundLimit
}

func (o *Orchestrator) dispatchChainWithCheckpoint(ctx context.Context, threadID string, initialQueue []relayStep, initialExecutedTurns, roundLimit int, seedSummary []protocol.RelaySummaryItem, meta a2aTurnMeta) {
	queue := append([]relayStep(nil), initialQueue...)
	isFreeGroup, isExecutionMode, roundLimit := o.resolveRelayDispatchModes(threadID, roundLimit)
	executedTurns, summaryList := initialExecutedTurns, seedRelaySummary(seedSummary)
	var lastSpeakerID, lastSpeakerName, lastReplyText, lastTurnEnd string
	var lastCompleted, anyProgress bool
	for len(queue) > 0 {
		if ctx.Err() != nil {
			return
		}
		step := queue[0]
		if isFreeGroup {
			apHandled, apBlocked := o.CheckAutopilotPreStep(ctx, threadID, step.agentID)
			if apBlocked {
				return
			}
			if !apHandled && o.checkRelayPreStepLimit(ctx, threadID, isFreeGroup, isExecutionMode, executedTurns, roundLimit, queue, summaryList) {
				return
			}
		} else if o.checkRelayPreStepLimit(ctx, threadID, isFreeGroup, isExecutionMode, executedTurns, roundLimit, queue, summaryList) {
			return
		}
		queue = queue[1:]
		replyText, madeProgress, postPerm, blocked := o.runRelayStepTurn(ctx, threadID, step, meta, isFreeGroup)
		if blocked {
			return
		}
		if replyText == "" {
			if ctx.Err() == nil && isFreeGroup && !o.isTargetThreadUserStopped(threadID) {
				if _, tripped := o.RecordAutopilotFailure(ctx, threadID, "模型本轮未返回有效输出"); tripped {
					return
				}
			}
			continue
		}
		executedTurns++
		senderName, next := o.resolveSenderAndNextMentions(threadID, step.agentID, replyText)
		prevSummary := summaryList
		summaryList = recordRelaySummaryItem(summaryList, step.agentID, senderName, replyText)
		lastSpeakerID, lastSpeakerName, lastReplyText = step.agentID, senderName, replyText
		lastTurnEnd, lastCompleted = parseTurnEndSignal(replyText), hasCompletionMarker(replyText)
		waveDone := HasWaveDoneMarker(replyText)
		hasQueuedNext := len(queue) > 0 || len(next) > 0
		if isFreeGroup && (waveDone || (lastTurnEnd == "done" && hasQueuedNext)) {
			if apHandled, _, waveReset := o.RecordAutopilotTurnOutcome(ctx, threadID, ProgressSubstantive, true); apHandled && waveReset {
				executedTurns = 0
				anyProgress = true
				if lastCompleted || lastTurnEnd == "await_user" || (lastTurnEnd == "done" && !hasQueuedNext) {
					o.handleRelayTerminalSignal(ctx, threadID, lastTurnEnd, lastCompleted)
					return
				}
				if !hasQueuedNext {
					o.handleAutopilotWaveDoneIdle(ctx, threadID)
					return
				}
				for _, mid := range next {
					queue = enqueueOrMergeRelayStepWithPerm(queue, mid, senderName, replyText, step.hop+1, postPerm)
				}
				continue
			}
		}
		if o.handleRelayTerminalSignal(ctx, threadID, lastTurnEnd, lastCompleted) {
			return
		}
		anyProgress = anyProgress || madeProgress
		if isFreeGroup {
			kind, _ := ClassifyRelayTurnProgress(RelayProgressInput{
				AgentID: step.agentID, ReplyText: replyText, MadeSideEffectOrSignal: madeProgress,
				NextMentionIDs: next, RecentSummaries: prevSummary,
			})
			apHandled, apStalled, _ := o.RecordAutopilotTurnOutcome(ctx, threadID, kind, false)
			if apStalled {
				return
			}
			if !apHandled && isExecutionMode && o.checkExecutionStall(ctx, threadID, madeProgress, meta.IsWatchdogNudge, executedTurns) {
				return
			}
		}
		for _, mid := range next {
			queue = enqueueOrMergeRelayStepWithPerm(queue, mid, senderName, replyText, step.hop+1, postPerm)
		}
	}
	if ctx.Err() != nil {
		return
	}
	if meta.IsWatchdogNudge && !anyProgress && lastTurnEnd == "" && !lastCompleted {
		o.clearActiveTurnPreserveRunning(threadID)
		return
	}
	o.finalizeOrThrowbackChain(ctx, threadID, isFreeGroup, lastSpeakerID, lastSpeakerName, lastReplyText, executedTurns, roundLimit, summaryList, meta)
}

func (o *Orchestrator) pauseFreeGroupAtCheckpoint(threadID string, queue []relayStep, roundLimit, executedTurns int, summaryList []protocol.RelaySummaryItem) {
	pendingSteps, pendingNames, seen := make([]protocol.RelayPendingStep, 0, len(queue)), make([]string, 0, len(queue)), map[string]bool{}
	o.mu.Lock()
	for _, st := range queue {
		pendingSteps = append(pendingSteps, protocol.RelayPendingStep{AgentID: st.agentID, Prompt: st.prompt, Hop: st.hop, ChainMinPerm: st.chainMinPerm})
		name := st.agentID
		if a := o.agents[st.agentID]; a != nil && strings.TrimSpace(a.Name) != "" {
			name = strings.TrimSpace(a.Name)
		}
		if !seen[name] {
			seen[name] = true
			pendingNames = append(pendingNames, name)
		}
	}
	cp := &protocol.RelayCheckpoint{
		Status: protocol.RelayCheckpointPaused, RoundLimit: roundLimit, ExecutedTurns: executedTurns, NextContinueBonus: protocol.DefaultRelayContinueBonus,
		PendingQueue: pendingSteps, PendingAgentNames: pendingNames, SummaryItems: append([]protocol.RelaySummaryItem(nil), summaryList...), PausedAt: time.Now().UnixMilli(),
	}
	if curTh := o.threads[threadID]; curTh != nil {
		curTh.RelayCheckpoint = cp
		o.persistThreadLocked(curTh)
	}
	o.mu.Unlock()
	o.broadcastRelayCheckpointUpdated(threadID, cp)
	o.finalizeThreadRunIfNotShutdown(context.Background(), threadID, storage.RunStatusAwaitingApproval, fmt.Sprintf("讨论已执行 %d 轮并暂停等待确认", executedTurns))
	o.emitThreadErrorEvent(threadID, protocol.CodeRelayLimitReached, fmt.Sprintf("群聊自动接力已执行 %d 轮并暂停，等待你确认是否继续。", executedTurns))
}

func (o *Orchestrator) finalizeOrThrowbackChain(ctx context.Context, threadID string, isFreeGroup bool, lastSpeakerID, lastSpeakerName, lastReplyText string, executedTurns, roundLimit int, summaryList []protocol.RelaySummaryItem, meta a2aTurnMeta) {
	if isFreeGroup && lastSpeakerID != "" {
		o.mu.Lock()
		leadID := ""
		if th := o.threads[threadID]; th != nil && th.LeadAgentID != "" && o.agents[th.LeadAgentID] != nil {
			leadID = th.LeadAgentID
		}
		o.mu.Unlock()
		if leadID != "" && lastSpeakerID != leadID && meta.BrokenChainNudges < MaxBrokenChainNudges {
			o.scheduleBrokenChainThrowback(threadID, leadID, lastSpeakerName, lastReplyText, executedTurns, roundLimit, summaryList, meta.BrokenChainNudges)
			return
		}
	}
	o.finalizeThreadRunIfNotShutdown(ctx, threadID, storage.RunStatusIdle, "")
	if isFreeGroup && executedTurns >= 2 && strings.TrimSpace(lastReplyText) != "" && ctx.Err() == nil && !o.isTargetThreadUserStopped(threadID) {
		o.sendEnv(protocol.EnvelopeTypeAgentEvent, threadID, lastSpeakerID, map[string]any{"kind": protocol.EventKindGroupConcluded, "code": protocol.CodeGroupConcluded, "summary": lastReplyText, "executedTurns": executedTurns})
	}
}

func (o *Orchestrator) collectValidResumedStepsLocked(th *ThreadRecord, cp *protocol.RelayCheckpoint) []relayStep {
	memberSet := make(map[string]bool, len(th.Members))
	for _, m := range th.Members {
		memberSet[m] = true
	}
	var validSteps []relayStep
	for _, ps := range cp.PendingQueue {
		if !memberSet[ps.AgentID] || o.agents[ps.AgentID] == nil {
			continue
		}
		stepHop := ps.Hop
		if stepHop == 0 && ps.ChainMinPerm != "" {
			stepHop = 1
		}
		validSteps = append(validSteps, relayStep{agentID: ps.AgentID, prompt: ps.Prompt, hop: stepHop, chainMinPerm: ps.ChainMinPerm})
	}
	return validSteps
}

// HandleRelayCheckpointAction handles user "continue" or "stop" on a paused checkpoint (idempotent).
func (o *Orchestrator) HandleRelayCheckpointAction(ctx context.Context, threadID, action string) {
	threadID, action = strings.TrimSpace(threadID), strings.ToLower(strings.TrimSpace(action))
	if threadID == "" || (action != "continue" && action != "stop") {
		return
	}
	o.mu.Lock()
	th := o.threads[threadID]
	if th == nil || th.Type != "group" || th.Workflow != nil || th.RelayCheckpoint == nil || th.RelayCheckpoint.Status != protocol.RelayCheckpointPaused {
		o.mu.Unlock()
		return
	}
	cp := protocol.CloneRelayCheckpoint(th.RelayCheckpoint)
	th.RelayCheckpoint = nil
	o.persistThreadLocked(th)
	var validSteps []relayStep
	if action == "continue" {
		validSteps = o.collectValidResumedStepsLocked(th, cp)
	}
	o.mu.Unlock()
	o.broadcastRelayCheckpointUpdated(threadID, nil)
	if action == "stop" {
		o.persistUserStopped(threadID, "用户已停止继续讨论")
		return
	}
	o.clearUserStoppedLatch(threadID)
	if len(validSteps) == 0 {
		o.finalizeThreadRunIfNotShutdown(ctx, threadID, storage.RunStatusIdle, "")
		return
	}
	o.startResumedRelayWorker(ctx, threadID, cp, validSteps)
}

func (o *Orchestrator) startResumedRelayWorker(ctx context.Context, threadID string, cp *protocol.RelayCheckpoint, steps []relayStep) {
	o.queueMu.Lock()
	if o.queues == nil {
		o.queues = map[string]*threadQueue{}
	}
	if o.queues[threadID] == nil {
		o.queues[threadID] = &threadQueue{}
	}
	q := o.queues[threadID]
	if q.running {
		o.queueMu.Unlock()
		return
	}
	q.running = true
	o.queueMu.Unlock()
	bonus := protocol.DefaultRelayContinueBonus
	if cp.NextContinueBonus > 0 {
		bonus = cp.NextContinueBonus
	}
	nextLimit := cp.ExecutedTurns + bonus
	if strings.TrimSpace(os.Getenv("MUSEDESK_MAX_GROUP_RELAY_HOPS")) == "0" {
		nextLimit = 0
	}
	if !o.spawnBG(func() {
		runCtx, cancelBase := o.withBaseContext(ctx)
		defer cancelBase()
		thMu := o.getThreadTurnMutex(threadID)
		thMu.Lock()
		turnCtx, cancel := context.WithCancel(runCtx)
		gen := o.setTurnCancel(threadID, cancel)
		o.dispatchChainWithCheckpoint(turnCtx, threadID, steps, cp.ExecutedTurns, nextLimit, cp.SummaryItems, a2aTurnMeta{TriggerMode: "user"})
		cancel()
		o.clearTurnCancelIfMatch(threadID, gen)
		thMu.Unlock()
		o.drainPendingQueueTail(runCtx, threadID)
	}) {
		o.queueMu.Lock()
		q.running = false
		o.queueMu.Unlock()
	}
}

// SetGroupRelayLimit switches a free group's relay checkpoint threshold between 15, 30, or -1.
func (o *Orchestrator) SetGroupRelayLimit(threadID string, maxTurns int) error {
	if threadID = strings.TrimSpace(threadID); threadID == "" {
		return fmt.Errorf("threadId required")
	}
	if maxTurns == protocol.DefaultGroupRelayTurns {
		maxTurns = protocol.DeepDiscussGroupRelayTurns
	}
	if maxTurns != protocol.DeepDiscussGroupRelayTurns && maxTurns != protocol.ExtendedDiscussGroupRelayTurns && maxTurns != protocol.UnlimitedGroupRelayTurns {
		return fmt.Errorf("invalid relay max turns: %d (must be 15, 30, or -1)", maxTurns)
	}
	o.mu.Lock()
	th := o.threads[threadID]
	if th == nil || th.Type != "group" || th.Workflow != nil {
		o.mu.Unlock()
		return fmt.Errorf("free group %s not found", threadID)
	}
	th.RelayMaxTurns = maxTurns
	o.persistThreadLocked(th)
	o.mu.Unlock()
	o.MarkSyncDirty()
	o.sendEnv("group.relayLimit.updated", threadID, "", map[string]any{"threadId": threadID, "relayMaxTurns": maxTurns})
	return nil
}
