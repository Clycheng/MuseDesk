package orchestrator

import (
	"encoding/json"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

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
