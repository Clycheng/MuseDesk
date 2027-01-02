package orchestrator

import (
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func (o *Orchestrator) threadExists(threadID string) bool {
	if threadID == "" {
		return false
	}
	o.mu.Lock()
	_, ok := o.threads[threadID]
	o.mu.Unlock()
	return ok
}

func resolvePageFetchParams(body map[string]any) (beforeID, afterID int64, limit int, mode string) {
	beforeID = parseBodyInt64(body, "beforeId")
	afterID = parseBodyInt64(body, "afterId")
	limit = parseBodyInt(body, "limit")
	if limit <= 0 {
		limit = defaultMessagesPageLimit
	}
	if limit > maxMessagesPageLimit {
		limit = maxMessagesPageLimit
	}
	mode = "initial"
	if afterID > 0 {
		mode = "after"
	} else if beforeID > 0 {
		mode = "before"
	}
	return beforeID, afterID, limit, mode
}

func (o *Orchestrator) handleThreadMessagesFetch(env protocol.Envelope) {
	o.handleThreadMessagesFetchTargeted(env, resolveActorClientID(env))
}

func (o *Orchestrator) handleThreadMessagesFetchTargeted(env protocol.Envelope, targetClientID string) {
	reqID, _ := env.Body["requestId"].(string)
	tid := strings.TrimSpace(resolveEnvelopeThreadID(env))
	beforeID, afterID, limit, mode := resolvePageFetchParams(env.Body)

	emitEmpty := func(errMsg string) {
		body := map[string]any{
			"requestId": reqID, "threadId": tid, "mode": mode,
			"messages": []MessageRecord{}, "totalMessages": 0,
			"hasMoreBefore": false, "oldestId": int64(0), "newestId": int64(0),
		}
		if errMsg != "" {
			body["error"] = errMsg
		}
		o.sendTargetedEnv(targetClientID, "thread.messages.page", tid, "", body)
	}

	if o.store == nil || !o.threadExists(tid) {
		emitEmpty("thread not found")
		return
	}

	rows, total, hasMoreEdge, err := o.store.ListThreadMessagesPage(tid, beforeID, afterID, limit)
	if err != nil {
		emitEmpty(err.Error())
		return
	}

	hasMoreBefore := mode != "after" && hasMoreEdge
	hasMoreAfter := mode == "after" && hasMoreEdge

	records := make([]MessageRecord, 0, len(rows))
	for _, r := range rows {
		records = append(records, storageRowToPagedMessageRecord(r))
	}

	kept, trimmed := packMessagesPageUnderBudget(records, mode, maxMessagesPageBytes-messagesPageEnvelopeHeadroom)
	if trimmed {
		if mode == "after" {
			hasMoreAfter = true
		} else {
			hasMoreBefore = true
		}
	}

	var oldestID, newestID int64
	if len(kept) > 0 {
		oldestID = kept[0].ID
		newestID = kept[len(kept)-1].ID
	}

	respBody := map[string]any{
		"requestId":     reqID,
		"threadId":      tid,
		"mode":          mode,
		"messages":      kept,
		"totalMessages": total,
		"hasMoreBefore": hasMoreBefore,
		"oldestId":      oldestID,
		"newestId":      newestID,
	}
	if mode == "after" {
		respBody["hasMoreAfter"] = hasMoreAfter
	}
	o.sendTargetedEnv(targetClientID, "thread.messages.page", tid, "", respBody)
}

func (o *Orchestrator) handleLazyMessageFieldFetch(
	env protocol.Envelope,
	targetClientID string,
	resultType string,
	fieldKey string,
	loader func(tid string, msgID int64) (string, bool, error),
) {
	reqID, _ := env.Body["requestId"].(string)
	tid := strings.TrimSpace(resolveEnvelopeThreadID(env))
	msgID := parseBodyInt64(env.Body, "messageId")

	emitErr := func(errMsg string) {
		o.sendTargetedEnv(targetClientID, resultType, tid, "", map[string]any{
			"requestId": reqID, "threadId": tid, "messageId": msgID,
			"ok": false, fieldKey: "", "error": errMsg,
		})
	}

	if o.store == nil || msgID <= 0 || !o.threadExists(tid) {
		emitErr("message not found")
		return
	}
	val, found, err := loader(tid, msgID)
	if err != nil {
		emitErr(err.Error())
		return
	}
	if !found {
		emitErr("message not found")
		return
	}
	if len(val) > maxLazyFetchPayloadBytes {
		val = truncateUTF8Bytes(val, maxLazyFetchPayloadBytes)
	}
	o.sendTargetedEnv(targetClientID, resultType, tid, "", map[string]any{
		"requestId": reqID,
		"threadId":  tid,
		"messageId": msgID,
		"ok":        true,
		fieldKey:    val,
		"error":     "",
	})
}

func (o *Orchestrator) handleMessageStepsFetch(env protocol.Envelope) {
	o.handleMessageStepsFetchTargeted(env, resolveActorClientID(env))
}

func (o *Orchestrator) handleMessageStepsFetchTargeted(env protocol.Envelope, targetClientID string) {
	o.handleLazyMessageFieldFetch(env, targetClientID, "message.steps.result", "steps", func(tid string, msgID int64) (string, bool, error) {
		return o.store.GetMessageStepsByID(tid, msgID)
	})
}

func (o *Orchestrator) handleMessageBodyFetch(env protocol.Envelope) {
	o.handleMessageBodyFetchTargeted(env, resolveActorClientID(env))
}

func (o *Orchestrator) handleMessageBodyFetchTargeted(env protocol.Envelope, targetClientID string) {
	o.handleLazyMessageFieldFetch(env, targetClientID, "message.body.result", "text", func(tid string, msgID int64) (string, bool, error) {
		return o.store.GetMessageTextByID(tid, msgID)
	})
}
