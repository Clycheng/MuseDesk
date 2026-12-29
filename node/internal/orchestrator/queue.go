package orchestrator

import (
	"context"
	"fmt"
	"strings"
	"sync/atomic"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

// QueuedMessage represents one user follow-up parked in a thread's strict FIFO queue
// while an earlier turn is actively running.
type QueuedMessage struct {
	ID              string               `json:"id"`
	ClientMsgID     string               `json:"clientMsgId,omitempty"`
	Text            string               `json:"text"`
	Attachments     []IncomingAttachment `json:"-"`
	AttachmentCount int                  `json:"attachmentCount,omitempty"`
	CitedSessionIDs []string             `json:"citedSessionIds,omitempty"`
	VoiceOrigin     bool                 `json:"voiceOrigin,omitempty"`
	MemberOrigin    bool                 `json:"memberOrigin,omitempty"`
	SenderUserID    string               `json:"senderUserId,omitempty"`
	SenderName      string               `json:"senderName,omitempty"`
	SenderRole      string               `json:"senderRole,omitempty"`
	EnqueuedAt      int64                `json:"enqueuedAt"`
	Committed       bool                 `json:"-"`
}

type threadQueue struct {
	running        bool
	pending        []QueuedMessage
	activeBatchIDs []string
	steered        bool
}

func queuedMessageIDs(batch []QueuedMessage) []string {
	if len(batch) == 0 {
		return nil
	}
	ids := make([]string, 0, len(batch))
	for _, m := range batch {
		if m.ID != "" {
			ids = append(ids, m.ID)
		}
	}
	return ids
}

var queuedMsgSeq atomic.Uint64

// EnqueueUserMessage routes an incoming user message through a strict per-thread FIFO queue.
// - If the thread is idle, it starts immediately in a single worker goroutine (zero latency).
// - If the thread is busy, it parks in `pending` and broadcasts `thread.queue.updated`.
// - When the active turn finishes, all pending follow-ups are drained in exact FIFO order and
//   automatically coalesced into ONE clean AI turn (preventing 10-turn burst storms).
func (o *Orchestrator) EnqueueUserMessage(ctx context.Context, threadID, text string, opts SendOptions) {
	if strings.TrimSpace(threadID) == "" {
		return
	}
	if strings.TrimSpace(text) == "" && len(opts.Attachments) == 0 {
		return
	}
	o.clearUserStoppedLatch(threadID)
	o.markStartupRecoveryHandled(threadID)
	o.clearWorkflowRecoverySystem(threadID)
	o.cancelBrokenChainTimer(threadID)
	if o.isWorkflowThread(threadID) {
		o.spawnBG(func() {
			runCtx, cancel := o.withBaseContext(ctx)
			defer cancel()
			o.handleWorkflowUserMessage(runCtx, threadID, strings.TrimSpace(text), opts)
		})
		return
	}
	// Implicit clear #1: user sends a new message in a free group with a paused checkpoint.
	o.mu.Lock()
	clearedCP := o.clearRelayCheckpointLocked(o.threads[threadID])
	o.mu.Unlock()
	if clearedCP {
		o.broadcastRelayCheckpointUpdated(threadID, nil)
	}
	item := QueuedMessage{
		ID:              fmt.Sprintf("qm_%d_%d", time.Now().UnixNano(), queuedMsgSeq.Add(1)),
		ClientMsgID:     sanitizeClientMsgID(opts.ClientMsgID),
		Text:            strings.TrimSpace(text),
		Attachments:     opts.Attachments,
		AttachmentCount: len(opts.Attachments),
		CitedSessionIDs: opts.CitedSessionIDs,
		VoiceOrigin:     opts.VoiceOrigin,
		MemberOrigin:    opts.MemberOrigin,
		SenderUserID:    opts.SenderUserID,
		SenderName:      opts.SenderName,
		SenderRole:      opts.SenderRole,
		EnqueuedAt:      time.Now().UnixMilli(),
	}

	o.mu.Lock()
	wsID := o.resolveThreadWorkspaceIDLocked(o.threads[threadID])
	o.mu.Unlock()

	o.queueMu.Lock()
	if o.queues == nil {
		o.queues = map[string]*threadQueue{}
	}
	q := o.queues[threadID]
	if q == nil {
		q = &threadQueue{}
		o.queues[threadID] = q
	}
	// Persist to SQLite BEFORE updating in-memory queue (strict crash durability & FIFO linearizability).
	o.persistPendingQueueItemWithWS(threadID, wsID, item, "user")
	if !q.running && len(q.pending) == 0 {
		q.running = true
		q.activeBatchIDs = []string{item.ID}
		q.steered = false
		o.queueMu.Unlock()
		if !o.spawnBG(func() {
			runCtx, cancel := o.withBaseContext(ctx)
			defer cancel()
			o.runThreadQueueWorker(runCtx, threadID, []QueuedMessage{item})
		}) {
			o.queueMu.Lock()
			q.running = false
			q.activeBatchIDs = nil
			q.steered = false
			o.queueMu.Unlock()
		}
		return
	}
	q.pending = append(q.pending, item)
	snapshot := cloneQueuedMessages(q.pending)
	o.queueMu.Unlock()

	o.sendEnv("thread.queue.updated", threadID, "", map[string]any{
		"threadId": threadID,
		"items":    snapshot,
	})
}

func cloneQueuedMessages(src []QueuedMessage) []QueuedMessage {
	if len(src) == 0 {
		return []QueuedMessage{}
	}
	out := make([]QueuedMessage, len(src))
	for i, m := range src {
		out[i] = QueuedMessage{
			ID:              m.ID,
			ClientMsgID:     m.ClientMsgID,
			Text:            m.Text,
			AttachmentCount: m.AttachmentCount,
			CitedSessionIDs: m.CitedSessionIDs,
			EnqueuedAt:      m.EnqueuedAt,
		}
	}
	return out
}

func (o *Orchestrator) runThreadQueueWorker(ctx context.Context, threadID string, initialBatch []QueuedMessage) {
	o.runThreadQueueWorkerWithMeta(ctx, threadID, initialBatch, a2aTurnMeta{TriggerMode: "user"})
}

func (o *Orchestrator) runThreadQueueWorkerWithMeta(ctx context.Context, threadID string, initialBatch []QueuedMessage, meta a2aTurnMeta) {
	batch := initialBatch
	curMeta := meta
	for {
		if len(batch) > 0 {
			// Broadcast committed user messages for queued drains OR whenever a client
			// supplied clientMsgId (enables idempotent race recovery & cross-tab sync
			// while keeping legacy clients free of duplicate bubbles on immediate turns).
			isFromQueue := len(batch) > 1 || batch[0].ID != initialBatch[0].ID
			hasClientMsgID := false
			for _, item := range batch {
				if item.ClientMsgID != "" || item.MemberOrigin || item.SenderUserID != "" {
					hasClientMsgID = true
					break
				}
			}
			o.executeTurnBatchWithMeta(ctx, threadID, batch, isFromQueue || hasClientMsgID, curMeta)
		}
		// Subsequent batches popped from live user traffic run under normal "user" trigger mode.
		curMeta = a2aTurnMeta{TriggerMode: "user"}

		nextBatch, done := o.popNextPendingBatch(ctx, threadID)
		if done {
			return
		}
		batch = nextBatch
	}
}

func (o *Orchestrator) popNextPendingBatch(ctx context.Context, threadID string) ([]QueuedMessage, bool) {
	o.queueMu.Lock()
	q := o.queues[threadID]
	if q == nil || len(q.pending) == 0 || ctx.Err() != nil {
		if q != nil {
			q.running = false
			q.activeBatchIDs = nil
			q.steered = false
		}
		o.queueMu.Unlock()
		o.sendEnv("thread.queue.updated", threadID, "", map[string]any{
			"threadId": threadID,
			"items":    []QueuedMessage{},
		})
		return nil, true
	}
	// Drain ALL pending messages in strict FIFO order for automatic burst coalescing!
	batch := make([]QueuedMessage, len(q.pending))
	copy(batch, q.pending)
	q.pending = nil
	q.activeBatchIDs = queuedMessageIDs(batch)
	q.steered = false
	o.queueMu.Unlock()

	o.sendEnv("thread.queue.updated", threadID, "", map[string]any{
		"threadId": threadID,
		"items":    []QueuedMessage{},
	})
	return batch, false
}

// drainPendingQueueTail drains any user messages queued while a resumed relay checkpoint was running,
// and resets q.running = false once no pending items remain.
func (o *Orchestrator) drainPendingQueueTail(ctx context.Context, threadID string) {
	for {
		batch, done := o.popNextPendingBatch(ctx, threadID)
		if done {
			return
		}
		o.executeTurnBatch(ctx, threadID, batch, true)
	}
}

func (o *Orchestrator) executeTurnBatch(ctx context.Context, threadID string, batch []QueuedMessage, emitCommitted bool) {
	o.executeTurnBatchWithMeta(ctx, threadID, batch, emitCommitted, a2aTurnMeta{TriggerMode: "user"})
}

type preparedTurnBatch struct {
	combinedPrompt string
	promptAtts     []driver.PromptAttachment
	cited          []string
	consumedIDs    []string
	voiceOrigin    bool
	memberOrigin   bool
}

func (o *Orchestrator) commitQueuedBatch(threadID string, batch []QueuedMessage, emitCommitted bool, meta a2aTurnMeta) preparedTurnBatch {
	var allPromptAtts []driver.PromptAttachment
	var allCited []string
	seenCited := map[string]bool{}
	var displayTexts []string
	var committedRecords []MessageRecord
	consumedIDs := make([]string, 0, len(batch))

	o.mu.Lock()
	wsID := o.resolveThreadWorkspaceIDLocked(o.threads[threadID])
	o.mu.Unlock()

	for _, item := range batch {
		consumedIDs = append(consumedIDs, item.ID)
		savedAtts, promptAtts := o.persistIncomingAttachments(item.Attachments)
		displayText := strings.TrimSpace(item.Text)
		if displayText == "" && len(savedAtts) > 0 {
			displayText = "请查看我发送的截图/附件并处理。"
		}
		alreadyAppended := item.Committed || o.hasCommittedQueuedUserMessage(threadID, item.ClientMsgID, displayText, item.EnqueuedAt, meta.TriggerMode == TriggerModeSystem)
		if !alreadyAppended {
			rec := MessageRecord{
				From:         "user",
				Text:         displayText,
				Attachments:  savedAtts,
				ClientMsgID:  item.ClientMsgID,
				SenderUserID: item.SenderUserID,
				SenderName:   item.SenderName,
				SenderRole:   item.SenderRole,
				TS:           time.Now().UnixMilli(),
			}
			if id := o.appendMessage(threadID, rec); id > 0 {
				rec.ID = id
			}
			committedRecords = append(committedRecords, rec)
			item.Committed = true
			o.markPendingQueueItemCommitted(threadID, wsID, item)
		}
		displayTexts = append(displayTexts, formatBatchPromptLine(item, displayText))

		for _, pa := range promptAtts {
			if len(allPromptAtts) < maxAttachmentsCount*2 {
				allPromptAtts = append(allPromptAtts, pa)
			}
		}
		for _, cid := range item.CitedSessionIDs {
			if cid != "" && !seenCited[cid] {
				seenCited[cid] = true
				allCited = append(allCited, cid)
			}
		}
	}

	if emitCommitted && len(committedRecords) > 0 {
		o.sendEnv("thread.userMessages.committed", threadID, "", map[string]any{
			"threadId": threadID,
			"messages": committedRecords,
		})
	}

	combinedPrompt := displayTexts[0]
	if len(displayTexts) > 1 {
		var sb strings.Builder
		sb.WriteString(fmt.Sprintf("用户在上一轮执行期间连续补充了以下 %d 条消息（已按发送顺序自动合并），请综合理解并一次性处理：\n", len(displayTexts)))
		for i, txt := range displayTexts {
			sb.WriteString(fmt.Sprintf("%d. %s\n", i+1, txt))
		}
		combinedPrompt = strings.TrimSpace(sb.String())
	}
	return preparedTurnBatch{
		combinedPrompt: combinedPrompt,
		promptAtts:     allPromptAtts,
		cited:          allCited,
		consumedIDs:    consumedIDs,
		voiceOrigin:    batchHasVoiceOrigin(batch),
		memberOrigin:   batchHasMemberOrigin(batch),
	}
}

func (o *Orchestrator) consumeSteeredState(threadID string, clearActive bool) bool {
	o.queueMu.Lock()
	defer o.queueMu.Unlock()
	q := o.queues[threadID]
	if q == nil {
		return false
	}
	wasSteered := q.steered
	if wasSteered || clearActive {
		q.steered = false
		q.activeBatchIDs = nil
	}
	return wasSteered
}

func (o *Orchestrator) deleteConsumedQueueItems(threadID string, ids []string) {
	o.mu.Lock()
	curWS := o.resolveThreadWorkspaceIDLocked(o.threads[threadID])
	o.mu.Unlock()
	o.deletePendingQueueItems(threadID, curWS, ids)
}

func (o *Orchestrator) executeTurnBatchWithMeta(ctx context.Context, threadID string, batch []QueuedMessage, emitCommitted bool, meta a2aTurnMeta) {
	if len(batch) == 0 {
		return
	}
	prep := o.commitQueuedBatch(threadID, batch, emitCommitted, meta)

	thMu := o.getThreadTurnMutex(threadID)
	thMu.Lock()
	defer thMu.Unlock()

	if o.consumeSteeredState(threadID, false) {
		o.deleteConsumedQueueItems(threadID, prep.consumedIDs)
		return
	}

	o.mu.Lock()
	clearedCP := o.clearRelayCheckpointLocked(o.threads[threadID])
	o.mu.Unlock()
	if clearedCP {
		o.broadcastRelayCheckpointUpdated(threadID, nil)
	}

	recipients := o.ResolveRecipients(threadID, prep.combinedPrompt)
	turnCtx, cancel := context.WithCancel(ctx)
	cancelGen := o.setTurnCancel(threadID, cancel)
	defer func() {
		cancel()
		o.clearTurnCancelIfMatch(threadID, cancelGen)
	}()

	meta = withVoiceOrigin(meta, prep.voiceOrigin)
	meta = withMemberOrigin(meta, prep.memberOrigin)
	o.dispatchChainWithMeta(turnCtx, threadID, prep.combinedPrompt, recipients, 0, prep.promptAtts, prep.cited, meta)
	wasSteered := o.consumeSteeredState(threadID, true)
	if (ctx.Err() == nil && turnCtx.Err() == nil) || wasSteered {
		o.deleteConsumedQueueItems(threadID, prep.consumedIDs)
	}
}

func (o *Orchestrator) RemoveQueuedMessage(threadID, messageID string) {
	threadID = strings.TrimSpace(threadID)
	messageID = strings.TrimSpace(messageID)
	if threadID == "" || messageID == "" {
		return
	}
	o.mu.Lock()
	wsID := o.resolveThreadWorkspaceIDLocked(o.threads[threadID])
	o.mu.Unlock()

	o.queueMu.Lock()
	q := o.queues[threadID]
	var snapshot []QueuedMessage
	if q != nil && len(q.pending) > 0 {
		next := make([]QueuedMessage, 0, len(q.pending))
		for _, m := range q.pending {
			if m.ID != messageID {
				next = append(next, m)
			}
		}
		q.pending = next
		snapshot = cloneQueuedMessages(q.pending)
	}
	o.deletePendingQueueItems(threadID, wsID, []string{messageID})
	o.queueMu.Unlock()
	o.sendEnv("thread.queue.updated", threadID, "", map[string]any{
		"threadId": threadID,
		"items":    snapshot,
	})
}

func (o *Orchestrator) ClearThreadQueue(threadID string) {
	threadID = strings.TrimSpace(threadID)
	if threadID == "" {
		return
	}
	o.mu.Lock()
	wsID := o.resolveThreadWorkspaceIDLocked(o.threads[threadID])
	o.mu.Unlock()
	o.clearThreadQueueWithWS(threadID, wsID)
}

func (o *Orchestrator) clearThreadQueueWithWS(threadID, wsID string) {
	threadID = strings.TrimSpace(threadID)
	if threadID == "" {
		return
	}
	o.queueMu.Lock()
	if q := o.queues[threadID]; q != nil {
		q.pending = nil
	}
	o.clearPersistedPendingQueue(threadID, wsID)
	o.queueMu.Unlock()
	o.sendEnv("thread.queue.updated", threadID, "", map[string]any{
		"threadId": threadID,
		"items":    []QueuedMessage{},
	})
}

// SteerThreadNow interrupts the active turn immediately, discards the superseded active
// batch from SQLite pending_queue so it can never resurrect on restart, and keeps all
// queued follow-up messages intact so the worker coalesces and runs them right away.
func (o *Orchestrator) SteerThreadNow(ctx context.Context, threadID string) {
	threadID = strings.TrimSpace(threadID)
	if threadID == "" {
		return
	}
	o.mu.Lock()
	wsID := o.resolveThreadWorkspaceIDLocked(o.threads[threadID])
	o.mu.Unlock()

	o.queueMu.Lock()
	var discardIDs []string
	if q := o.queues[threadID]; q != nil && q.running {
		q.steered = true
		if len(q.activeBatchIDs) > 0 {
			discardIDs = append([]string(nil), q.activeBatchIDs...)
			q.activeBatchIDs = nil
		}
	}
	if len(discardIDs) > 0 {
		o.deletePendingQueueItems(threadID, wsID, discardIDs)
	}
	o.queueMu.Unlock()

	o.InterruptThread(ctx, threadID)
}

func (o *Orchestrator) snapshotAllQueues() map[string][]QueuedMessage {
	o.queueMu.Lock()
	defer o.queueMu.Unlock()
	out := map[string][]QueuedMessage{}
	for tid, q := range o.queues {
		if q != nil && len(q.pending) > 0 {
			out[tid] = cloneQueuedMessages(q.pending)
		}
	}
	return out
}

// Keep unused import check satisfied if protocol is only referenced via Envelope in other files
var _ = protocol.ProtocolVersion
