package orchestrator

import (
	"log"
	"strings"
	"unicode/utf8"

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

func stripPagedBudgetDocs(body map[string]any) {
	docs, ok := body["docs"].([]storage.SharedDocRow)
	if !ok || len(docs) == 0 {
		return
	}
	limit := min(len(docs), maxSyncDocsOnTightBudget)
	trimmed := make([]storage.SharedDocRow, limit)
	for i := 0; i < limit; i++ {
		trimmed[i] = docs[i]
		trimmed[i].Summary = ""
	}
	body["docs"] = trimmed
}

func stripPagedBudgetActiveTurns(body map[string]any) {
	turns, ok := body["activeTurns"].([]liveTurnSnapshot)
	if !ok || len(turns) == 0 {
		return
	}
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

	stripPagedBudgetDocs(body)
	if marshalSize(body) <= budgetBytes {
		return
	}

	stripPagedBudgetActiveTurns(body)
	if marshalSize(body) <= budgetBytes {
		return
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
