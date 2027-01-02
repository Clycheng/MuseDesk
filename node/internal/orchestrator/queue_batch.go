package orchestrator

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
)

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
