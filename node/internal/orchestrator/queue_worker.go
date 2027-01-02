package orchestrator

import (
	"context"
	"strings"
)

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
