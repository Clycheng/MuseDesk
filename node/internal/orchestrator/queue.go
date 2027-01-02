package orchestrator

import (
	"context"
	"fmt"
	"strings"
	"sync/atomic"
	"time"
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
//   - If the thread is idle, it starts immediately in a single worker goroutine (zero latency).
//   - If the thread is busy, it parks in `pending` and broadcasts `thread.queue.updated`.
//   - When the active turn finishes, all pending follow-ups are drained in exact FIFO order and
//     automatically coalesced into ONE clean AI turn (preventing 10-turn burst storms).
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
