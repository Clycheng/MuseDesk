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

const (
	DefaultRecoveryDelay    = 3 * time.Second
	DefaultBrokenChainDelay = 3 * time.Second
	DefaultWatchdogInterval = 60 * time.Second

	RecoveryVerdictSafe            = "SAFE_TO_RESUME"
	RecoveryVerdictRequireApproval = "REQUIRE_APPROVAL"
)

var recoveryVerdictSafeRe = regexp.MustCompile(`(?i)RECOVERY_VERDICT\s*[:：]\s*SAFE_TO_RESUME\b`)

type persistedQueuePayload struct {
	Text            string               `json:"text"`
	Attachments     []IncomingAttachment `json:"attachments,omitempty"`
	CitedSessionIDs []string             `json:"citedSessionIds,omitempty"`
	ClientMsgID     string               `json:"clientMsgId,omitempty"`
}

func (o *Orchestrator) SetRecoveryDelay(d time.Duration) {
	o.mu.Lock()
	o.recoveryDelay = d
	o.mu.Unlock()
}

func (o *Orchestrator) SetBrokenChainDelay(d time.Duration) {
	o.mu.Lock()
	o.brokenChainDelay = d
	o.mu.Unlock()
}

func (o *Orchestrator) SetWatchdogInterval(d time.Duration) {
	o.mu.Lock()
	o.watchdogInterval = d
	o.mu.Unlock()
}

func (o *Orchestrator) defaultRunModeLocked(th *ThreadRecord) string {
	if th != nil && th.Workflow != nil {
		return storage.RunModeExecution
	}
	return storage.RunModeDiscussion
}

func (o *Orchestrator) resolveThreadWorkspaceIDLocked(th *ThreadRecord) string {
	if th == nil {
		return ""
	}
	if strings.TrimSpace(th.WorkspaceID) != "" {
		return strings.TrimSpace(th.WorkspaceID)
	}
	return ""
}

func (o *Orchestrator) syncThreadRunToMemoryLocked(threadID string, row storage.ThreadRunRow) {
	if th, ok := o.threads[threadID]; ok && th != nil {
		th.RunMode = row.RunMode
		th.RunStatus = row.Status
		th.RunPausedReason = row.PausedReason
		th.RunHasSideEffect = row.HasSideEffect
	}
}

func (o *Orchestrator) getOrInitThreadRunRow(threadID string) (storage.ThreadRunRow, bool) {
	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok || th == nil {
		o.mu.Unlock()
		return storage.ThreadRunRow{}, false
	}
	wsID := o.resolveThreadWorkspaceIDLocked(th)
	defMode := o.defaultRunModeLocked(th)
	o.mu.Unlock()

	if o.store != nil {
		if existing, err := o.store.GetThreadRun(threadID, wsID); err == nil && existing != nil {
			return *existing, true
		}
	}
	return storage.ThreadRunRow{
		ThreadID:        threadID,
		WorkspaceID:     wsID,
		RunMode:         defMode,
		Status:          storage.RunStatusIdle,
		StallTimeoutSec: storage.DefaultStallTimeoutSec,
		UpdatedAt:       time.Now().UnixMilli(),
	}, true
}

func (o *Orchestrator) saveAndBroadcastThreadRun(row storage.ThreadRunRow) {
	row.RunMode = storage.NormalizeRunMode(row.RunMode)
	row.Status = storage.NormalizeRunStatus(row.Status)
	row.UpdatedAt = time.Now().UnixMilli()
	if o.store != nil {
		_ = o.store.UpsertThreadRun(row)
	}
	o.mu.Lock()
	o.syncThreadRunToMemoryLocked(row.ThreadID, row)
	o.mu.Unlock()
	o.broadcastRuntimeState(row)
}

func (o *Orchestrator) broadcastRuntimeState(row storage.ThreadRunRow) {
	o.sendEnv("runtime.state.updated", row.ThreadID, row.ActiveAgentID, map[string]any{
		"threadId":        row.ThreadID,
		"workspaceId":     row.WorkspaceID,
		"runMode":         row.RunMode,
		"runStatus":       row.Status,
		"status":          row.Status,
		"activeAgentId":   row.ActiveAgentID,
		"activeTurnId":    row.ActiveTurnID,
		"hasSideEffect":   row.HasSideEffect,
		"noProgressTurns": row.NoProgressTurns,
		"stallTimeoutSec": row.StallTimeoutSec,
		"lastProgressAt":  row.LastProgressAt,
		"lastNudgeAt":     row.LastNudgeAt,
		"pausedReason":    row.PausedReason,
		"updatedAt":       row.UpdatedAt,
	})
}

func (o *Orchestrator) broadcastRecoveryCard(row storage.ThreadRunRow, leadName, reason string) {
	o.sendEnv("runtime.recovery.card", row.ThreadID, row.ActiveAgentID, map[string]any{
		"threadId":      row.ThreadID,
		"workspaceId":   row.WorkspaceID,
		"runMode":       row.RunMode,
		"status":        row.Status,
		"hasSideEffect": row.HasSideEffect,
		"leadAgentName": leadName,
		"pausedReason":  reason,
		"actions":       []string{"continue", "skip", "stop"},
	})
}

func (o *Orchestrator) markStartupRecoveryHandled(threadID string) {
	o.mu.Lock()
	if o.startupRecoveryPending != nil {
		delete(o.startupRecoveryPending, threadID)
	}
	o.mu.Unlock()
}

func (o *Orchestrator) onTurnStartRuntime(threadID, wsID, agentID, turnID string) {
	o.markStartupRecoveryHandled(threadID)
	row, ok := o.getOrInitThreadRunRow(threadID)
	if !ok {
		return
	}
	now := time.Now().UnixMilli()
	if wsID != "" {
		row.WorkspaceID = wsID
	}
	row.Status = storage.RunStatusRunning
	row.ActiveAgentID = agentID
	row.ActiveTurnID = turnID
	row.HasSideEffect = false
	row.LastProgressAt = now
	row.PausedReason = ""
	o.saveAndBroadcastThreadRun(row)
}

func (o *Orchestrator) markTurnSideEffect(threadID, wsID string) {
	if strings.TrimSpace(threadID) == "" {
		return
	}
	if o.store != nil {
		_ = o.store.MarkThreadRunSideEffect(threadID, wsID)
	}
	o.mu.Lock()
	if th, ok := o.threads[threadID]; ok && th != nil {
		th.RunHasSideEffect = true
	}
	o.mu.Unlock()
}

func (o *Orchestrator) recordThreadRunProgress(threadID string, madeProgress bool) int {
	row, ok := o.getOrInitThreadRunRow(threadID)
	if !ok {
		return 0
	}
	now := time.Now().UnixMilli()
	if madeProgress {
		row.NoProgressTurns = 0
		row.LastProgressAt = now
	} else {
		row.NoProgressTurns++
	}
	o.saveAndBroadcastThreadRun(row)
	return row.NoProgressTurns
}

func (o *Orchestrator) finalizeThreadRunIfNotShutdown(ctx context.Context, threadID, status, pausedReason string) {
	if ctx != nil && ctx.Err() != nil {
		// Interrupted by shutdown/restart or explicit cancel: preserve durable running state (user stop sets user_stopped explicitly).
		return
	}
	o.mu.Lock()
	closed := o.closed
	o.mu.Unlock()
	if closed {
		return
	}
	row, ok := o.getOrInitThreadRunRow(threadID)
	if !ok {
		return
	}
	if row.Status == storage.RunStatusUserStopped || row.Status == storage.RunStatusAwaitingApproval {
		return
	}
	row.Status = storage.NormalizeRunStatus(status)
	row.ActiveAgentID = ""
	row.ActiveTurnID = ""
	row.HasSideEffect = false
	row.PausedReason = pausedReason
	if row.Status == storage.RunStatusCompleted || row.Status == storage.RunStatusIdle {
		row.NoProgressTurns = 0
	}
	o.saveAndBroadcastThreadRun(row)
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
	})
	if err != nil {
		return
	}
	_ = o.store.EnqueuePendingMessage(storage.PendingQueueRow{
		ID:          item.ID,
		ThreadID:    threadID,
		WorkspaceID: wsID,
		ClientMsgID: item.ClientMsgID,
		PayloadJSON: string(payload),
		TriggerMode: triggerMode,
		CreatedAt:   item.EnqueuedAt,
	})
}

func (o *Orchestrator) deletePendingQueueItems(threadID, wsID string, ids []string) {
	if o.store == nil || len(ids) == 0 {
		return
	}
	_ = o.store.DeletePendingMessages(threadID, wsID, ids)
}

func (o *Orchestrator) clearPersistedPendingQueue(threadID, wsID string) {
	if o.store == nil || strings.TrimSpace(threadID) == "" {
		return
	}
	_ = o.store.ClearPendingQueue(threadID, wsID)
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
		EnqueuedAt:      r.CreatedAt,
	}
}

func (o *Orchestrator) hydrateThreadRunsAndQueuesLocked() {
	if o.store == nil {
		return
	}
	if o.startupRecoveryPending == nil {
		o.startupRecoveryPending = map[string]bool{}
	}
	for tid, th := range o.threads {
		if th == nil {
			continue
		}
		wsID := o.resolveThreadWorkspaceIDLocked(th)
		row, err := o.store.GetThreadRun(tid, wsID)
		if err == nil && row != nil {
			o.syncThreadRunToMemoryLocked(tid, *row)
			if row.Status == storage.RunStatusRunning {
				o.startupRecoveryPending[tid] = true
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
				o.startupRecoveryPending[tid] = true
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
	if o.closed || len(o.startupRecoveryPending) == 0 {
		o.mu.Unlock()
		return
	}
	delay := effectiveRecoveryDelay(o.recoveryDelay)
	targets := make([]string, 0, len(o.startupRecoveryPending))
	for tid := range o.startupRecoveryPending {
		targets = append(targets, tid)
	}
	ctx := o.baseCtx
	o.bgWG.Add(1)
	o.mu.Unlock()

	go func() {
		defer o.bgWG.Done()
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
	}()
}

func (o *Orchestrator) recoverSingleThread(ctx context.Context, threadID string) {
	o.mu.Lock()
	if o.closed || o.startupRecoveryPending == nil || !o.startupRecoveryPending[threadID] {
		o.mu.Unlock()
		return
	}
	delete(o.startupRecoveryPending, threadID)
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

	row, ok := o.getOrInitThreadRunRow(threadID)
	if !ok {
		return
	}
	// Hard redline: never auto-wake user_stopped, completed, awaiting_approval, or stalled threads.
	switch row.Status {
	case storage.RunStatusUserStopped, storage.RunStatusCompleted, storage.RunStatusAwaitingApproval, storage.RunStatusStalled:
		return
	}

	// Side-effect guard: NEVER blindly replay a turn that already triggered writes/commands/A2A.
	if row.Status == storage.RunStatusRunning && row.HasSideEffect {
		o.recoverSideEffectThread(ctx, row, leadID, leadName, isWorkflow)
		return
	}

	// Drain persisted FIFO pending_queue items with TriggerMode="system".
	if o.drainRecoveredPendingQueue(ctx, threadID, wsID) {
		return
	}
	if row.Status != storage.RunStatusRunning {
		return
	}
	if row.RunMode == storage.RunModeDiscussion {
		// Discussion mode only restores pending_queue on restart; avoid speculative chatter.
		row.Status = storage.RunStatusIdle
		row.ActiveAgentID = ""
		row.ActiveTurnID = ""
		o.saveAndBroadcastThreadRun(row)
		return
	}
	o.resumeCleanInterruptedRun(ctx, row, isWorkflow)
}

func (o *Orchestrator) recoverSideEffectThread(ctx context.Context, row storage.ThreadRunRow, leadID, leadName string, isWorkflow bool) {
	reason := "上次执行已产生写操作/外部副作用后服务重启，需核验现场后决定是否继续。"
	if leadID != "" {
		inspectPrompt := "【系统断电核验指令（只读模式）】节点在上一轮执行期间重启，且上一轮已产生文件写入/命令执行/外发等副作用。" +
			"请你以只读方式核查当前工作区现场（文件状态、Git diff、已完成产物），严禁直接重放破坏性写入。" +
			"若确认幂等安全可直接续跑，请在回复末尾输出 `RECOVERY_VERDICT: SAFE_TO_RESUME`；" +
			"否则请简述当前现场风险并输出 `RECOVERY_VERDICT: REQUIRE_APPROVAL` 交由用户拍板。"
		thMu := o.getThreadTurnMutex(row.ThreadID)
		thMu.Lock()
		reply := o.runAgentTurnWithMeta(ctx, row.ThreadID, leadID, inspectPrompt, nil, nil, a2aTurnMeta{
			TriggerMode:      TriggerModeSystem,
			HopCount:         1,
			ReadOnlyOverride: true,
			SkipRunRecord:    true,
		})
		thMu.Unlock()
		if ctx.Err() != nil {
			return
		}
		if recoveryVerdictSafeRe.MatchString(reply) {
			row.HasSideEffect = false
			o.saveAndBroadcastThreadRun(row)
			if !o.drainRecoveredPendingQueue(ctx, row.ThreadID, row.WorkspaceID) {
				o.resumeCleanInterruptedRun(ctx, row, isWorkflow)
			}
			return
		}
		if excerpt := buildRelayExcerpt(reply, 140); excerpt != "" {
			reason = fmt.Sprintf("带头人（%s）只读核查后建议人工确认：%s", leadName, excerpt)
		}
	}

	row.Status = storage.RunStatusAwaitingApproval
	row.PausedReason = reason
	o.saveAndBroadcastThreadRun(row)
	o.broadcastRecoveryCard(row, leadName, reason)
}

func (o *Orchestrator) drainRecoveredPendingQueue(ctx context.Context, threadID, wsID string) bool {
	if o.store == nil {
		return false
	}
	rows, err := o.store.ListPendingQueue(threadID, wsID)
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
	o.queueMu.Unlock()

	o.sendEnv("thread.queue.updated", threadID, "", map[string]any{
		"threadId": threadID,
		"items":    []QueuedMessage{},
	})

	o.bgWG.Add(1)
	go func() {
		defer o.bgWG.Done()
		o.runThreadQueueWorkerWithMeta(ctx, threadID, batch, a2aTurnMeta{TriggerMode: TriggerModeSystem, HopCount: 1})
	}()
	return true
}

func (o *Orchestrator) resumeCleanInterruptedRun(ctx context.Context, row storage.ThreadRunRow, isWorkflow bool) {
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
	o.bgWG.Add(1)
	go func() {
		defer o.bgWG.Done()
		thMu := o.getThreadTurnMutex(row.ThreadID)
		thMu.Lock()
		defer thMu.Unlock()
		turnCtx, cancel := context.WithCancel(ctx)
		gen := o.setTurnCancel(row.ThreadID, cancel)
		defer func() {
			cancel()
			o.clearTurnCancelIfMatch(row.ThreadID, gen)
		}()
		o.dispatchChainWithMeta(turnCtx, row.ThreadID, resumePrompt, []string{targetAgent}, 0, nil, nil, a2aTurnMeta{
			TriggerMode: TriggerModeSystem,
			HopCount:    1,
		})
	}()
}

// SetThreadRunMode switches a thread between "execution" and "discussion" modes immediately.
func (o *Orchestrator) SetThreadRunMode(threadID, mode string) error {
	threadID = strings.TrimSpace(threadID)
	norm := strings.ToLower(strings.TrimSpace(mode))
	if threadID == "" {
		return fmt.Errorf("threadId required")
	}
	if norm != storage.RunModeExecution && norm != storage.RunModeDiscussion {
		return fmt.Errorf("invalid runMode %q: expected execution or discussion", mode)
	}
	row, ok := o.getOrInitThreadRunRow(threadID)
	if !ok {
		return fmt.Errorf("thread %s not found", threadID)
	}
	row.RunMode = norm
	o.saveAndBroadcastThreadRun(row)
	o.MarkSyncDirty()
	return nil
}

// HandleRuntimeStop forcibly persists user_stopped, clears pending_queue, and interrupts active turns.
func (o *Orchestrator) HandleRuntimeStop(ctx context.Context, threadID string) {
	threadID = strings.TrimSpace(threadID)
	if threadID == "" {
		return
	}
	o.markStartupRecoveryHandled(threadID)
	o.ClearThreadQueue(threadID)
	if row, ok := o.getOrInitThreadRunRow(threadID); ok {
		row.Status = storage.RunStatusUserStopped
		row.ActiveAgentID = ""
		row.ActiveTurnID = ""
		row.HasSideEffect = false
		row.PausedReason = "用户已手动停止"
		o.saveAndBroadcastThreadRun(row)
	}
	o.InterruptThread(ctx, threadID)
}

// HandleRuntimeResume handles user actions ("continue" | "skip" | "stop") on recovery/stalled cards.
func (o *Orchestrator) HandleRuntimeResume(ctx context.Context, threadID, action string) {
	threadID = strings.TrimSpace(threadID)
	act := strings.ToLower(strings.TrimSpace(action))
	if threadID == "" {
		return
	}
	o.markStartupRecoveryHandled(threadID)
	if act == "stop" {
		o.HandleRuntimeStop(ctx, threadID)
		return
	}
	row, ok := o.getOrInitThreadRunRow(threadID)
	if !ok {
		return
	}
	o.mu.Lock()
	th := o.threads[threadID]
	isWorkflow := th != nil && th.Workflow != nil
	o.mu.Unlock()

	row.HasSideEffect = false
	row.NoProgressTurns = 0
	row.PausedReason = ""
	if act == "skip" {
		row.Status = storage.RunStatusIdle
		row.ActiveAgentID = ""
		row.ActiveTurnID = ""
		o.saveAndBroadcastThreadRun(row)
		if isWorkflow {
			o.clearWorkflowRecoverySystem(threadID)
			o.bgWG.Add(1)
			go func() {
				defer o.bgWG.Done()
				o.HandleWorkflowAction(ctx, threadID, "skip")
			}()
			return
		}
		o.drainRecoveredPendingQueue(ctx, threadID, row.WorkspaceID)
		return
	}
	// Default: "continue"
	row.Status = storage.RunStatusRunning
	o.saveAndBroadcastThreadRun(row)
	if !o.drainRecoveredPendingQueue(ctx, threadID, row.WorkspaceID) {
		o.resumeCleanInterruptedRun(ctx, row, isWorkflow)
	}
}

// HandleRuntimeClearStall resets stall counters and unlocks a stalled thread.
func (o *Orchestrator) HandleRuntimeClearStall(ctx context.Context, threadID string) {
	threadID = strings.TrimSpace(threadID)
	if threadID == "" {
		return
	}
	o.markStartupRecoveryHandled(threadID)
	row, ok := o.getOrInitThreadRunRow(threadID)
	if !ok {
		return
	}
	row.NoProgressTurns = 0
	row.PausedReason = ""
	row.LastProgressAt = time.Now().UnixMilli()
	if row.Status == storage.RunStatusStalled {
		row.Status = storage.RunStatusIdle
	}
	o.saveAndBroadcastThreadRun(row)
	o.drainRecoveredPendingQueue(ctx, threadID, row.WorkspaceID)
}
