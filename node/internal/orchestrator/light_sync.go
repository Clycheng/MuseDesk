package orchestrator

import (
	"encoding/json"
	"log"
	"strings"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	capPagedHistoryV1             = "paged_history_v1"
	hostStatePagedHardBudgetBytes = 512 << 10 // 512 KiB whole-envelope cap for paged host.state
	maxPreviewRunes               = 160
	maxPagedDocSummaryRunes       = 160
	defaultMessagesPageLimit      = 30
	maxMessagesPageLimit          = 50
	maxPageMessageTextBytes       = 64 << 10  // 64 KiB text cap per message in paginated list
	maxMessagesPageBytes          = 512 << 10 // 512 KiB max total page payload
	messagesPageEnvelopeHeadroom  = 2 << 10   // 2 KiB headroom for envelope + page metadata
	maxLazyFetchPayloadBytes      = 2 << 20   // 2 MiB hard safety cap for lazy steps/body fetch
	messageDetailsMarker          = "<!--MUSEDESK_DETAILS-->"
)

func parseSyncCapabilities(body map[string]any) []string {
	if len(body) == 0 {
		return nil
	}
	raw, ok := body["capabilities"]
	if !ok || raw == nil {
		return nil
	}
	switch v := raw.(type) {
	case []string:
		out := make([]string, 0, len(v))
		for _, item := range v {
			if s := strings.TrimSpace(item); s != "" {
				out = append(out, s)
			}
		}
		return out
	case []any:
		out := make([]string, 0, len(v))
		for _, item := range v {
			if s, ok := item.(string); ok {
				if trimmed := strings.TrimSpace(s); trimmed != "" {
					out = append(out, trimmed)
				}
			}
		}
		return out
	default:
		return nil
	}
}

func hasCapability(caps []string, target string) bool {
	for _, c := range caps {
		if c == target {
			return true
		}
	}
	return false
}

func parseBodyInt64(body map[string]any, key string) int64 {
	if len(body) == 0 {
		return 0
	}
	switch v := body[key].(type) {
	case float64:
		return int64(v)
	case int64:
		return v
	case int:
		return int64(v)
	case json.Number:
		if n, err := v.Int64(); err == nil {
			return n
		}
	}
	return 0
}

func parseBodyInt(body map[string]any, key string) int {
	return int(parseBodyInt64(body, key))
}

func trimSingleLineRunes(raw string, maxRunes int) string {
	single := strings.Join(strings.Fields(raw), " ")
	if maxRunes <= 0 || utf8.RuneCountInString(single) <= maxRunes {
		return single
	}
	runes := []rune(single)
	if maxRunes == 1 {
		return string(runes[:1])
	}
	return string(runes[:maxRunes-1]) + "…"
}

func buildMessagePreview(text string, maxRunes int) string {
	if idx := strings.Index(text, messageDetailsMarker); idx >= 0 {
		text = text[:idx]
	}
	return trimSingleLineRunes(text, maxRunes)
}

func applyPagedHistoryMetadata(threads []*ThreadRecord) {
	for _, t := range threads {
		if t == nil {
			continue
		}
		total := len(t.Messages)
		if t.TotalMessages > total {
			total = t.TotalMessages
		}
		t.HistoryPaged = true
		t.TotalMessages = total
		t.HasMoreBefore = total > 0
		if len(t.Messages) > 0 {
			last := t.Messages[len(t.Messages)-1]
			t.LastMessageID = last.ID
			t.LastMessageFrom = last.From
			t.LastMessagePreview = buildMessagePreview(last.Text, maxPreviewRunes)
			t.LastMessageAt = last.TS
		}
		t.Messages = []MessageRecord{}
	}
}

func trimSharedDocSummaries(docs []storage.SharedDocRow, maxRunes int) []storage.SharedDocRow {
	if len(docs) == 0 {
		return docs
	}
	out := make([]storage.SharedDocRow, len(docs))
	for i, d := range docs {
		d.Summary = trimSingleLineRunes(d.Summary, maxRunes)
		out[i] = d
	}
	return out
}

// enforcePagedHostStateBodyBudget guarantees a paged_history_v1 host.state body
// stays strictly within budgetBytes without falsely marking threads as emergency_light.
func enforcePagedHostStateBodyBudget(body map[string]any, budgetBytes int) {
	if budgetBytes <= 0 {
		budgetBytes = hostStatePagedHardBudgetBytes - 1024
	}
	initial := marshalSize(body)
	if initial <= budgetBytes {
		return
	}

	if docs, ok := body["docs"].([]storage.SharedDocRow); ok && len(docs) > 0 {
		limit := len(docs)
		if limit > maxSyncDocsOnTightBudget {
			limit = maxSyncDocsOnTightBudget
		}
		trimmed := make([]storage.SharedDocRow, limit)
		for i := 0; i < limit; i++ {
			trimmed[i] = docs[i]
			trimmed[i].Summary = ""
		}
		body["docs"] = trimmed
		if marshalSize(body) <= budgetBytes {
			return
		}
	}

	if turns, ok := body["activeTurns"].([]liveTurnSnapshot); ok && len(turns) > 0 {
		trimmed := make([]liveTurnSnapshot, len(turns))
		for i, lt := range turns {
			cp := lt
			cp.Steps = ""
			cp.Citations = nil
			if len(cp.Text) > maxActiveTurnTextOnTightBudget {
				cp.Text = truncateUTF8Bytes(cp.Text, maxActiveTurnTextOnTightBudget) + syncTruncatedSuffix
			}
			trimmed[i] = cp
		}
		body["activeTurns"] = trimmed
		if marshalSize(body) <= budgetBytes {
			return
		}
	}

	body["docs"] = []storage.SharedDocRow{}
	body["pendingDrafts"] = []storage.DraftPlanRow{}
	if marshalSize(body) <= budgetBytes {
		return
	}

	if skills, ok := body["skills"].([]skillhub.Skill); ok && len(skills) > 0 {
		trimmed := make([]skillhub.Skill, len(skills))
		for i, sk := range skills {
			sk.Description = ""
			trimmed[i] = sk
		}
		body["skills"] = trimmed
		if marshalSize(body) <= budgetBytes {
			return
		}
		body["skills"] = []skillhub.Skill{}
	}
	log.Printf("paged host.state budget enforced: initialBytes=%d finalBytes=%d", initial, marshalSize(body))
}

func countStepsJSON(raw string) int {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || trimmed == "[]" {
		return 0
	}
	if strings.HasPrefix(trimmed, "[") {
		var items []json.RawMessage
		if err := json.Unmarshal([]byte(trimmed), &items); err == nil {
			return len(items)
		}
	}
	return 1
}

func storageRowToPagedMessageRecord(m storage.MessageRow) MessageRecord {
	var atts []protocol.Attachment
	var cits []protocol.MemoryCitation
	var rMeta *protocol.RelayMeta
	var rReceipts []protocol.RelayReceipt
	var aReceipts []protocol.AdminReceipt

	if m.AttachmentsJSON != "" && m.AttachmentsJSON != "[]" {
		_ = json.Unmarshal([]byte(m.AttachmentsJSON), &atts)
	}
	if m.CitationsJSON != "" && m.CitationsJSON != "[]" {
		_ = json.Unmarshal([]byte(m.CitationsJSON), &cits)
	}
	if strings.TrimSpace(m.RelayMetaJSON) != "" {
		var parsed protocol.RelayMeta
		if json.Unmarshal([]byte(m.RelayMetaJSON), &parsed) == nil && parsed.FromAgentID != "" {
			rMeta = &parsed
		}
	}
	if m.RelayReceiptsJSON != "" && m.RelayReceiptsJSON != "[]" {
		_ = json.Unmarshal([]byte(m.RelayReceiptsJSON), &rReceipts)
	}
	if m.AdminReceiptsJSON != "" && m.AdminReceiptsJSON != "[]" {
		_ = json.Unmarshal([]byte(m.AdminReceiptsJSON), &aReceipts)
	}

	text := m.Text
	textTruncated := false
	if len(text) > maxPageMessageTextBytes {
		text = truncateUTF8Bytes(text, maxPageMessageTextBytes)
		textTruncated = true
	}

	return MessageRecord{
		ID:            m.ID,
		From:          m.From,
		Engine:        protocol.EngineID(m.Engine),
		Text:          text,
		Steps:         "",
		StepCount:     countStepsJSON(m.Steps),
		TextTruncated: textTruncated,
		Attachments:   atts,
		Citations:     cits,
		RelayMeta:     rMeta,
		RelayReceipts: rReceipts,
		AdminReceipts: aReceipts,
		WorkflowMeta:  protocol.UnmarshalMessageWorkflowMeta(m.WorkflowMetaJSON),
		SenderUserID:  m.SenderUserID,
		SenderName:    m.SenderName,
		SenderRole:    m.SenderRole,
		TS:            m.TS,
	}
}

func packMessagesPageUnderBudget(records []MessageRecord, mode string, maxJSONBytes int) ([]MessageRecord, bool) {
	if len(records) == 0 {
		return []MessageRecord{}, false
	}
	if maxJSONBytes <= 0 {
		maxJSONBytes = maxMessagesPageBytes - messagesPageEnvelopeHeadroom
	}
	used := 2 // JSON array brackets
	if mode == "after" {
		kept := make([]MessageRecord, 0, len(records))
		for _, rec := range records {
			itemBytes := marshalSize(rec) + 1
			if len(kept) > 0 && used+itemBytes > maxJSONBytes {
				return kept, true
			}
			kept = append(kept, rec)
			used += itemBytes
		}
		return kept, false
	}

	rev := make([]MessageRecord, 0, len(records))
	trimmed := false
	for i := len(records) - 1; i >= 0; i-- {
		itemBytes := marshalSize(records[i]) + 1
		if len(rev) > 0 && used+itemBytes > maxJSONBytes {
			trimmed = true
			break
		}
		rev = append(rev, records[i])
		used += itemBytes
	}
	kept := make([]MessageRecord, len(rev))
	for i := range rev {
		kept[i] = rev[len(rev)-1-i]
	}
	return kept, trimmed
}

func (o *Orchestrator) threadExists(threadID string) bool {
	if threadID == "" {
		return false
	}
	o.mu.Lock()
	_, ok := o.threads[threadID]
	o.mu.Unlock()
	return ok
}

func (o *Orchestrator) handleThreadMessagesFetch(env protocol.Envelope) {
	o.handleThreadMessagesFetchTargeted(env, resolveActorClientID(env))
}

func (o *Orchestrator) handleThreadMessagesFetchTargeted(env protocol.Envelope, targetClientID string) {
	reqID, _ := env.Body["requestId"].(string)
	tid := strings.TrimSpace(resolveEnvelopeThreadID(env))
	beforeID := parseBodyInt64(env.Body, "beforeId")
	afterID := parseBodyInt64(env.Body, "afterId")
	limit := parseBodyInt(env.Body, "limit")
	if limit <= 0 {
		limit = defaultMessagesPageLimit
	}
	if limit > maxMessagesPageLimit {
		limit = maxMessagesPageLimit
	}

	mode := "initial"
	if afterID > 0 {
		mode = "after"
	} else if beforeID > 0 {
		mode = "before"
	}

	emitEmpty := func(errMsg string) {
		body := map[string]any{
			"requestId":     reqID,
			"threadId":      tid,
			"mode":          mode,
			"messages":      []MessageRecord{},
			"totalMessages": 0,
			"hasMoreBefore": false,
			"oldestId":      int64(0),
			"newestId":      int64(0),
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

	hasMoreBefore := false
	hasMoreAfter := false
	if mode == "after" {
		hasMoreAfter = hasMoreEdge
	} else {
		hasMoreBefore = hasMoreEdge
	}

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

func (o *Orchestrator) handleMessageStepsFetch(env protocol.Envelope) {
	o.handleMessageStepsFetchTargeted(env, resolveActorClientID(env))
}

func (o *Orchestrator) handleMessageStepsFetchTargeted(env protocol.Envelope, targetClientID string) {
	reqID, _ := env.Body["requestId"].(string)
	tid := strings.TrimSpace(resolveEnvelopeThreadID(env))
	msgID := parseBodyInt64(env.Body, "messageId")

	emitErr := func(errMsg string) {
		o.sendTargetedEnv(targetClientID, "message.steps.result", tid, "", map[string]any{
			"requestId": reqID,
			"threadId":  tid,
			"messageId": msgID,
			"ok":        false,
			"steps":     "",
			"error":     errMsg,
		})
	}

	if o.store == nil || msgID <= 0 || !o.threadExists(tid) {
		emitErr("message not found")
		return
	}
	steps, found, err := o.store.GetMessageStepsByID(tid, msgID)
	if err != nil {
		emitErr(err.Error())
		return
	}
	if !found {
		emitErr("message not found")
		return
	}
	if len(steps) > maxLazyFetchPayloadBytes {
		steps = truncateUTF8Bytes(steps, maxLazyFetchPayloadBytes)
	}
	o.sendTargetedEnv(targetClientID, "message.steps.result", tid, "", map[string]any{
		"requestId": reqID,
		"threadId":  tid,
		"messageId": msgID,
		"ok":        true,
		"steps":     steps,
		"error":     "",
	})
}

func (o *Orchestrator) handleMessageBodyFetch(env protocol.Envelope) {
	o.handleMessageBodyFetchTargeted(env, resolveActorClientID(env))
}

func (o *Orchestrator) handleMessageBodyFetchTargeted(env protocol.Envelope, targetClientID string) {
	reqID, _ := env.Body["requestId"].(string)
	tid := strings.TrimSpace(resolveEnvelopeThreadID(env))
	msgID := parseBodyInt64(env.Body, "messageId")

	emitErr := func(errMsg string) {
		o.sendTargetedEnv(targetClientID, "message.body.result", tid, "", map[string]any{
			"requestId": reqID,
			"threadId":  tid,
			"messageId": msgID,
			"ok":        false,
			"text":      "",
			"error":     errMsg,
		})
	}

	if o.store == nil || msgID <= 0 || !o.threadExists(tid) {
		emitErr("message not found")
		return
	}
	text, found, err := o.store.GetMessageTextByID(tid, msgID)
	if err != nil {
		emitErr(err.Error())
		return
	}
	if !found {
		emitErr("message not found")
		return
	}
	if len(text) > maxLazyFetchPayloadBytes {
		text = truncateUTF8Bytes(text, maxLazyFetchPayloadBytes)
	}
	o.sendTargetedEnv(targetClientID, "message.body.result", tid, "", map[string]any{
		"requestId": reqID,
		"threadId":  tid,
		"messageId": msgID,
		"ok":        true,
		"text":      text,
		"error":     "",
	})
}
