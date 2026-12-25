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
	Text            string               `json:"text"`
	Attachments     []IncomingAttachment `json:"-"`
	AttachmentCount int                  `json:"attachmentCount,omitempty"`
	CitedSessionIDs []string             `json:"citedSessionIds,omitempty"`
	EnqueuedAt      int64                `json:"enqueuedAt"`
}

type threadQueue struct {
	running bool
	pending []QueuedMessage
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
	item := QueuedMessage{
		ID:              fmt.Sprintf("qm_%d_%d", time.Now().UnixNano(), queuedMsgSeq.Add(1)),
		Text:            strings.TrimSpace(text),
		Attachments:     opts.Attachments,
		AttachmentCount: len(opts.Attachments),
		CitedSessionIDs: opts.CitedSessionIDs,
		EnqueuedAt:      time.Now().UnixMilli(),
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
	if !q.running && len(q.pending) == 0 {
		q.running = true
		o.queueMu.Unlock()
		go o.runThreadQueueWorker(ctx, threadID, []QueuedMessage{item})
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
			Text:            m.Text,
			AttachmentCount: m.AttachmentCount,
			CitedSessionIDs: m.CitedSessionIDs,
			EnqueuedAt:      m.EnqueuedAt,
		}
	}
	return out
}

func (o *Orchestrator) runThreadQueueWorker(ctx context.Context, threadID string, initialBatch []QueuedMessage) {
	batch := initialBatch
	for {
		if len(batch) > 0 {
			// Notify Web UI when a queued batch transitions from pending -> committed user bubbles
			isFromQueue := len(batch) > 1 || batch[0].ID != initialBatch[0].ID
			o.executeTurnBatch(ctx, threadID, batch, isFromQueue)
		}

		o.queueMu.Lock()
		q := o.queues[threadID]
		if q == nil || len(q.pending) == 0 || ctx.Err() != nil {
			if q != nil {
				q.running = false
			}
			o.queueMu.Unlock()
			o.sendEnv("thread.queue.updated", threadID, "", map[string]any{
				"threadId": threadID,
				"items":    []QueuedMessage{},
			})
			return
		}
		// Drain ALL pending messages in strict FIFO order for automatic burst coalescing!
		batch = make([]QueuedMessage, len(q.pending))
		copy(batch, q.pending)
		q.pending = nil
		o.queueMu.Unlock()

		o.sendEnv("thread.queue.updated", threadID, "", map[string]any{
			"threadId": threadID,
			"items":    []QueuedMessage{},
		})
	}
}

func (o *Orchestrator) executeTurnBatch(ctx context.Context, threadID string, batch []QueuedMessage, emitCommitted bool) {
	if len(batch) == 0 {
		return
	}
	var allPromptAtts []driver.PromptAttachment
	var allCited []string
	seenCited := map[string]bool{}
	var displayTexts []string
	var committedRecords []MessageRecord

	for _, item := range batch {
		savedAtts, promptAtts := o.persistIncomingAttachments(item.Attachments)
		displayText := strings.TrimSpace(item.Text)
		if displayText == "" && len(savedAtts) > 0 {
			displayText = "请查看我发送的截图/附件并处理。"
		}
		rec := MessageRecord{
			From:        "user",
			Text:        displayText,
			Attachments: savedAtts,
			TS:          time.Now().UnixMilli(),
		}
		o.appendMessage(threadID, rec)
		committedRecords = append(committedRecords, rec)
		displayTexts = append(displayTexts, displayText)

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

	recipients := o.ResolveRecipients(threadID, combinedPrompt)
	turnCtx, cancel := context.WithCancel(ctx)
	o.mu.Lock()
	o.turnCancels[threadID] = cancel
	o.mu.Unlock()
	defer func() {
		cancel()
		o.mu.Lock()
		delete(o.turnCancels, threadID)
		o.mu.Unlock()
	}()

	o.dispatchChain(turnCtx, threadID, combinedPrompt, recipients, 0, allPromptAtts, allCited)
}

func (o *Orchestrator) RemoveQueuedMessage(threadID, messageID string) {
	threadID = strings.TrimSpace(threadID)
	messageID = strings.TrimSpace(messageID)
	if threadID == "" || messageID == "" {
		return
	}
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
	o.queueMu.Lock()
	if q := o.queues[threadID]; q != nil {
		q.pending = nil
	}
	o.queueMu.Unlock()
	o.sendEnv("thread.queue.updated", threadID, "", map[string]any{
		"threadId": threadID,
		"items":    []QueuedMessage{},
	})
}

// SteerThreadNow interrupts the active turn immediately while keeping all queued
// messages intact so the worker coalesces and runs them right away.
func (o *Orchestrator) SteerThreadNow(ctx context.Context, threadID string) {
	threadID = strings.TrimSpace(threadID)
	if threadID == "" {
		return
	}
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
