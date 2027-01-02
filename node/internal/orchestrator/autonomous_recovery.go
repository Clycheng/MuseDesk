package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/storage"
)

var recoveryVerdictSafeRe = regexp.MustCompile(`(?i)RECOVERY_VERDICT\s*[:：]\s*SAFE_TO_RESUME\b`)

type persistedQueuePayload struct {
	Text            string               `json:"text"`
	Attachments     []IncomingAttachment `json:"attachments,omitempty"`
	CitedSessionIDs []string             `json:"citedSessionIds,omitempty"`
	ClientMsgID     string               `json:"clientMsgId,omitempty"`
	VoiceOrigin     bool                 `json:"voiceOrigin,omitempty"`
	Committed       bool                 `json:"committed,omitempty"`
}

func (o *Orchestrator) persistPendingQueueItemWithWS(threadID, wsID string, item QueuedMessage, triggerMode string) {
	if o.store == nil || strings.TrimSpace(threadID) == "" {
		return
	}
	payload, err := json.Marshal(persistedQueuePayload{
		Text:            item.Text,
		Attachments:     item.Attachments,
		CitedSessionIDs: item.CitedSessionIDs,
		ClientMsgID:     item.ClientMsgID,
		VoiceOrigin:     item.VoiceOrigin,
		Committed:       item.Committed,
	})
	if err != nil {
		return
	}
	_ = o.store.EnqueuePendingMessage(storage.PendingQueueRow{
		ID:          item.ID,
		ThreadID:    threadID,
		WorkspaceID: storage.NormalizeWorkspaceScope(wsID),
		ClientMsgID: item.ClientMsgID,
		PayloadJSON: string(payload),
		TriggerMode: triggerMode,
		CreatedAt:   item.EnqueuedAt,
	})
}

func (o *Orchestrator) markPendingQueueItemCommitted(threadID, wsID string, item QueuedMessage) {
	if o.store == nil || strings.TrimSpace(threadID) == "" || strings.TrimSpace(item.ID) == "" {
		return
	}
	payload, err := json.Marshal(persistedQueuePayload{
		Text:            item.Text,
		Attachments:     item.Attachments,
		CitedSessionIDs: item.CitedSessionIDs,
		ClientMsgID:     item.ClientMsgID,
		VoiceOrigin:     item.VoiceOrigin,
		Committed:       true,
	})
	if err != nil {
		return
	}
	_ = o.store.UpdatePendingMessagePayload(threadID, storage.NormalizeWorkspaceScope(wsID), item.ID, string(payload))
}

func (o *Orchestrator) hasCommittedQueuedUserMessage(threadID, clientMsgID, displayText string, enqueuedAt int64, isRecovery bool) bool {
	o.mu.Lock()
	defer o.mu.Unlock()
	th := o.threads[threadID]
	if th == nil || len(th.Messages) == 0 {
		return false
	}
	for i := len(th.Messages) - 1; i >= 0; i-- {
		m := th.Messages[i]
		if m.From != "user" {
			continue
		}
		if clientMsgID != "" && m.ClientMsgID == clientMsgID {
			return true
		}
		if isRecovery && enqueuedAt > 0 && m.TS >= enqueuedAt && strings.TrimSpace(m.Text) == displayText {
			return true
		}
	}
	return false
}

func (o *Orchestrator) deletePendingQueueItems(threadID, wsID string, ids []string) {
	if o.store == nil || len(ids) == 0 {
		return
	}
	_ = o.store.DeletePendingMessages(threadID, storage.NormalizeWorkspaceScope(wsID), ids)
}

func (o *Orchestrator) clearPersistedPendingQueue(threadID, wsID string) {
	if o.store == nil || strings.TrimSpace(threadID) == "" {
		return
	}
	_ = o.store.ClearPendingQueue(threadID, storage.NormalizeWorkspaceScope(wsID))
}

func decodePendingQueueRow(r storage.PendingQueueRow) QueuedMessage {
	var p persistedQueuePayload
	_ = json.Unmarshal([]byte(r.PayloadJSON), &p)
	return QueuedMessage{
		ID:              r.ID,
		ClientMsgID:     r.ClientMsgID,
		Text:            strings.TrimSpace(p.Text),
		Attachments:     p.Attachments,
		AttachmentCount: len(p.Attachments),
		CitedSessionIDs: p.CitedSessionIDs,
		VoiceOrigin:     p.VoiceOrigin,
		EnqueuedAt:      r.CreatedAt,
		Committed:       p.Committed,
	}
}

func (o *Orchestrator) hydrateThreadRunsAndQueuesLocked() {
	if o.store == nil {
		return
	}
	if o.auto.startupRecoveryPending == nil {
		o.auto.startupRecoveryPending = map[string]bool{}
	}
	if o.auto.userStoppedLatch == nil {
		o.auto.userStoppedLatch = map[string]bool{}
	}
	for tid, th := range o.threads {
		if th == nil {
			continue
		}
		wsID := o.resolveThreadWorkspaceIDLocked(th)
		row, err := o.store.GetThreadRun(tid, wsID)
		if err == nil && row != nil {
			o.syncThreadRunToMemoryLocked(tid, *row)
			if ap, aerr := o.store.GetThreadRunAutopilot(tid, wsID, o.autopilotNow()); aerr == nil && ap != nil {
				o.syncThreadAutopilotToMemoryLocked(tid, ap.ToProtocol())
				if ap.Enabled && ap.CooldownUntilMs > 0 && th.Type == "group" && th.Workflow == nil && row.Status != storage.RunStatusUserStopped {
					if o.auto.autopilotRecoveredCooldowns == nil {
						o.auto.autopilotRecoveredCooldowns = map[string]int64{}
					}
					o.auto.autopilotRecoveredCooldowns[tid] = ap.CooldownUntilMs
				}
			}
			if row.Status == storage.RunStatusUserStopped {
				o.auto.userStoppedLatch[tid] = true
			}
			if row.Status == storage.RunStatusRunning {
				o.auto.startupRecoveryPending[tid] = true
			}
		} else {
			th.RunMode = o.defaultRunModeLocked(th)
			th.RunStatus = storage.RunStatusIdle
		}

		pendingRows, perr := o.store.ListPendingQueue(tid, wsID)
		if perr == nil && len(pendingRows) > 0 {
			if o.queues == nil {
				o.queues = map[string]*threadQueue{}
			}
			items := make([]QueuedMessage, 0, len(pendingRows))
			for _, pr := range pendingRows {
				items = append(items, decodePendingQueueRow(pr))
			}
			o.queues[tid] = &threadQueue{pending: items}
			if th.RunStatus != storage.RunStatusUserStopped &&
				th.RunStatus != storage.RunStatusCompleted &&
				th.RunStatus != storage.RunStatusAwaitingApproval &&
				th.RunStatus != storage.RunStatusStalled {
				o.auto.startupRecoveryPending[tid] = true
			}
		}
	}
}

func effectiveRecoveryDelay(configured time.Duration) time.Duration {
	if raw := strings.TrimSpace(os.Getenv("MUSEDESK_RECOVERY_DELAY_MS")); raw != "" {
		if ms, err := strconv.Atoi(raw); err == nil && ms > 0 {
			return time.Duration(ms) * time.Millisecond
		}
	}
	if configured > 0 {
		return configured
	}
	return DefaultRecoveryDelay
}

func (o *Orchestrator) scheduleStartupRecovery() {
	o.mu.Lock()
	if o.closed || len(o.auto.startupRecoveryPending) == 0 {
		o.mu.Unlock()
		return
	}
	delay := effectiveRecoveryDelay(o.auto.recoveryDelay)
	targets := make([]string, 0, len(o.auto.startupRecoveryPending))
	for tid := range o.auto.startupRecoveryPending {
		targets = append(targets, tid)
	}
	ctx := o.baseCtx
	o.mu.Unlock()

	o.spawnBG(func() {
		timer := time.NewTimer(delay)
		defer timer.Stop()
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
		for _, tid := range targets {
			if ctx.Err() != nil {
				return
			}
			o.recoverSingleThread(ctx, tid)
		}
	})
}

func (o *Orchestrator) recoverSingleThread(ctx context.Context, threadID string) {
	o.mu.Lock()
	if o.closed || o.auto.startupRecoveryPending == nil || !o.auto.startupRecoveryPending[threadID] {
		o.mu.Unlock()
		return
	}
	delete(o.auto.startupRecoveryPending, threadID)
	th := o.threads[threadID]
	if th == nil {
		o.mu.Unlock()
		return
	}
	wsID := o.resolveThreadWorkspaceIDLocked(th)
	isWorkflow := th.Workflow != nil
	leadID := th.LeadAgentID
	leadName := ""
	if leadID != "" {
		if a, ok := o.agents[leadID]; ok && a != nil {
			leadName = a.Name
		} else {
			leadID = ""
		}
	}
	o.mu.Unlock()

	if o.isUserStoppedLatched(threadID) {
		return
	}
	row, ok := o.getOrInitThreadRunRow(threadID)
	if !ok {
		return
	}
	switch row.Status {
	case storage.RunStatusUserStopped, storage.RunStatusCompleted, storage.RunStatusAwaitingApproval, storage.RunStatusStalled:
		return
	}

	if row.Status == storage.RunStatusRunning && row.HasSideEffect {
		o.recoverSideEffectThread(ctx, row, leadID, leadName, isWorkflow)
		return
	}

	if o.drainRecoveredPendingQueue(ctx, threadID, wsID) {
		return
	}
	if row.Status != storage.RunStatusRunning {
		return
	}
	if row.RunMode == storage.RunModeDiscussion {
		o.finalizeThreadRunIfNotShutdown(ctx, threadID, storage.RunStatusIdle, "")
		return
	}
	o.resumeCleanInterruptedRun(ctx, row, isWorkflow)
}

func (o *Orchestrator) recoverSideEffectThread(ctx context.Context, row storage.ThreadRunRow, leadID, leadName string, isWorkflow bool) {
	if ctx.Err() != nil || o.isUserStoppedLatched(row.ThreadID) {
		return
	}
	reason := "上次执行已产生写操作/外部副作用后服务重启，需核验现场后决定是否继续。"
	if leadID != "" {
		inspectPrompt := "【系统断电核验指令（只读模式）】节点在上一轮执行期间重启，且上一轮已产生文件写入/命令执行/外发等副作用。" +
			"请你以只读方式核查当前工作区现场（文件状态、Git diff、已完成产物），严禁直接重放破坏性写入。" +
			"若确认幂等安全可直接续跑，请在回复末尾输出 `RECOVERY_VERDICT: SAFE_TO_RESUME`；" +
			"否则请简述当前现场风险并输出 `RECOVERY_VERDICT: REQUIRE_APPROVAL` 交由用户拍板。"
		thMu := o.getThreadTurnMutex(row.ThreadID)
		thMu.Lock()
		if ctx.Err() != nil || o.isUserStoppedLatched(row.ThreadID) {
			thMu.Unlock()
			return
		}
		turnCtx, cancel := context.WithCancel(ctx)
		gen := o.setTurnCancel(row.ThreadID, cancel)
		reply := o.runAgentTurnWithMeta(turnCtx, row.ThreadID, leadID, inspectPrompt, nil, nil, a2aTurnMeta{
			TriggerMode:      TriggerModeSystem,
			HopCount:         1,
			ReadOnlyOverride: true,
			SkipRunRecord:    true,
		})
		wasCanceled := turnCtx.Err() != nil
		cancel()
		o.clearTurnCancelIfMatch(row.ThreadID, gen)
		thMu.Unlock()

		if ctx.Err() != nil || wasCanceled || o.isUserStoppedLatched(row.ThreadID) {
			return
		}
		if recoveryVerdictSafeRe.MatchString(reply) {
			o.auto.runtimeMu.Lock()
			if o.auto.userStoppedLatch[row.ThreadID] {
				o.auto.runtimeMu.Unlock()
				return
			}
			cur, ok := o.getOrInitThreadRunRow(row.ThreadID)
			if !ok || cur.Status == storage.RunStatusUserStopped || cur.Status == storage.RunStatusCompleted {
				o.auto.runtimeMu.Unlock()
				return
			}
			cur.HasSideEffect = false
			saved := o.persistThreadRunRow(cur)
			o.auto.runtimeMu.Unlock()
			o.broadcastRuntimeState(saved)
			if !o.drainRecoveredPendingQueue(ctx, saved.ThreadID, saved.WorkspaceID) {
				o.resumeCleanInterruptedRun(ctx, saved, isWorkflow)
			}
			return
		}
		if excerpt := buildRelayExcerpt(reply, 140); excerpt != "" {
			reason = fmt.Sprintf("带头人（%s）只读核查后建议人工确认：%s", leadName, excerpt)
		}
	}

	o.auto.runtimeMu.Lock()
	if o.auto.userStoppedLatch[row.ThreadID] {
		o.auto.runtimeMu.Unlock()
		return
	}
	cur, ok := o.getOrInitThreadRunRow(row.ThreadID)
	if !ok || cur.Status == storage.RunStatusUserStopped || cur.Status == storage.RunStatusCompleted {
		o.auto.runtimeMu.Unlock()
		return
	}
	cur.Status = storage.RunStatusAwaitingApproval
	cur.PausedReason = reason
	saved := o.persistThreadRunRow(cur)
	o.auto.runtimeMu.Unlock()

	o.broadcastRuntimeState(saved)
	o.broadcastRecoveryCard(saved, leadName, reason)
}

func (o *Orchestrator) drainRecoveredPendingQueue(ctx context.Context, threadID, wsID string) bool {
	if o.store == nil || o.isUserStoppedLatched(threadID) {
		return false
	}
	rows, err := o.store.ListPendingQueue(threadID, storage.NormalizeWorkspaceScope(wsID))
	if err != nil || len(rows) == 0 {
		return false
	}
	batch := make([]QueuedMessage, 0, len(rows))
	for _, r := range rows {
		batch = append(batch, decodePendingQueueRow(r))
	}

	o.queueMu.Lock()
	if o.queues == nil {
		o.queues = map[string]*threadQueue{}
	}
	q := o.queues[threadID]
	if q == nil {
		q = &threadQueue{}
		o.queues[threadID] = q
	}
	if q.running {
		o.queueMu.Unlock()
		return true
	}
	q.running = true
	q.pending = nil
	q.activeBatchIDs = queuedMessageIDs(batch)
	q.steered = false
	o.queueMu.Unlock()

	o.sendEnv("thread.queue.updated", threadID, "", map[string]any{
		"threadId": threadID,
		"items":    []QueuedMessage{},
	})

	if !o.spawnBG(func() {
		runCtx, cancel := o.withBaseContext(ctx)
		defer cancel()
		o.runThreadQueueWorkerWithMeta(runCtx, threadID, batch, a2aTurnMeta{TriggerMode: TriggerModeSystem, HopCount: 1})
	}) {
		o.queueMu.Lock()
		q.running = false
		q.activeBatchIDs = nil
		q.steered = false
		o.queueMu.Unlock()
		return false
	}
	return true
}

func (o *Orchestrator) resumeCleanInterruptedRun(ctx context.Context, row storage.ThreadRunRow, isWorkflow bool) {
	if o.isUserStoppedLatched(row.ThreadID) {
		return
	}
	if isWorkflow {
		o.resumeWorkflowAsSystem(ctx, row.ThreadID)
		return
	}
	targetAgent := strings.TrimSpace(row.ActiveAgentID)
	o.mu.Lock()
	th := o.threads[row.ThreadID]
	if th != nil {
		if targetAgent == "" || o.agents[targetAgent] == nil {
			if th.Type == "dm" {
				targetAgent = th.AgentID
			} else if th.LeadAgentID != "" {
				targetAgent = th.LeadAgentID
			} else if len(th.Members) > 0 {
				targetAgent = th.Members[0]
			}
		}
	}
	o.mu.Unlock()
	if targetAgent == "" {
		return
	}
	resumePrompt := "【系统断电自动续跑】本机节点在上一轮无副作用执行期间重启，已自动恢复上下文。请从中断处继续完成当前任务，完成后明确收口。"
	o.spawnBG(func() {
		runCtx, cancelBase := o.withBaseContext(ctx)
		defer cancelBase()
		thMu := o.getThreadTurnMutex(row.ThreadID)
		thMu.Lock()
		defer thMu.Unlock()
		if runCtx.Err() != nil || o.isUserStoppedLatched(row.ThreadID) {
			return
		}
		turnCtx, cancel := context.WithCancel(runCtx)
		gen := o.setTurnCancel(row.ThreadID, cancel)
		defer func() {
			cancel()
			o.clearTurnCancelIfMatch(row.ThreadID, gen)
		}()
		o.dispatchChainWithMeta(turnCtx, row.ThreadID, resumePrompt, []string{targetAgent}, 0, nil, nil, a2aTurnMeta{
			TriggerMode: TriggerModeSystem,
			HopCount:    1,
		})
	})
}
