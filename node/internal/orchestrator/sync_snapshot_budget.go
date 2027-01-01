package orchestrator

import (
	"encoding/json"
	"log"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/storage"
)

func trimSyncDocsForBudget(body map[string]any) bool {
	docs, ok := body["docs"].([]storage.SharedDocRow)
	if !ok || len(docs) == 0 {
		return false
	}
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
	return true
}

func trimActiveTurnsForBudget(body map[string]any) bool {
	turns, ok := body["activeTurns"].([]liveTurnSnapshot)
	if !ok || len(turns) == 0 {
		return false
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
	return true
}

// enforceHostStateBodyBudget guarantees that the full serialized host.state body stays under budgetBytes.
func enforceHostStateBodyBudget(body map[string]any, budgetBytes int) hostStateBodyBudgetStats {
	if budgetBytes <= 0 {
		budgetBytes = hostStateHardBudgetBytes
	}
	initial := marshalSize(body)
	stats := hostStateBodyBudgetStats{InitialBytes: initial, FinalBytes: initial, ForcedThreadCap: -1}
	if initial <= budgetBytes {
		return stats
	}
	if trimSyncDocsForBudget(body) {
		stats.TrimmedDocs = true
		if stats.FinalBytes = marshalSize(body); stats.FinalBytes <= budgetBytes {
			return stats
		}
	}
	if trimActiveTurnsForBudget(body) {
		stats.TrimmedActiveTurns = true
		if stats.FinalBytes = marshalSize(body); stats.FinalBytes <= budgetBytes {
			return stats
		}
	}
	if threads, ok := body["threads"].([]*ThreadRecord); ok && len(threads) > 0 {
		steps := []struct{ maxMsgs, maxText int }{{5, minSyncMessageTextBytes}, {1, 1 << 10}, {0, 0}}
		for _, step := range steps {
			capThreadsMessages(threads, step.maxMsgs, step.maxText)
			stats.ForcedThreadCap = step.maxMsgs
			if step.maxMsgs == 0 {
				stats.ForcedEmergencyLight = true
			}
			if stats.FinalBytes = marshalSize(body); stats.FinalBytes <= budgetBytes {
				return stats
			}
		}
	}
	if _, ok := body["docs"]; ok {
		body["docs"] = []storage.SharedDocRow{}
		stats.TrimmedDocs = true
	}
	if _, ok := body["pendingDrafts"]; ok {
		body["pendingDrafts"] = []storage.DraftPlanRow{}
	}
	stats.FinalBytes = marshalSize(body)
	return stats
}

func capThreadsMessages(threads []*ThreadRecord, maxMsgs int, maxTextBytes int) {
	if maxMsgs <= 0 {
		stripAllThreadMessagesForEmergency(threads)
		return
	}
	for _, t := range threads {
		if t == nil {
			continue
		}
		if len(t.Messages) > maxMsgs {
			if t.TotalMessages < len(t.Messages) {
				t.TotalMessages = len(t.Messages)
			}
			drop := len(t.Messages) - maxMsgs
			t.Messages = append([]MessageRecord(nil), t.Messages[drop:]...)
			t.HistoryTruncated = true
		}
		for i := range t.Messages {
			t.Messages[i].Steps = ""
			if maxTextBytes > 0 && len(t.Messages[i].Text) > maxTextBytes {
				t.Messages[i].Text = truncateUTF8Bytes(t.Messages[i].Text, maxTextBytes) + syncTruncatedSuffix
			}
		}
	}
}

func marshalSize(v any) int {
	b, err := json.Marshal(v)
	if err != nil {
		return 0
	}
	return len(b)
}

func truncateUTF8Bytes(s string, maxBytes int) string {
	if len(s) <= maxBytes {
		return s
	}
	if maxBytes <= 0 {
		return ""
	}
	cut := maxBytes
	for cut > 0 && !utf8.RuneStart(s[cut]) {
		cut--
	}
	return s[:cut]
}

func logHostStateCompaction(stats hostStateCompactStats) {
	if stats.TrimmedThreads == 0 && stats.StrippedSteps == 0 && stats.TruncatedTexts == 0 {
		return
	}
	log.Printf("host.state snapshot compacted: threadsBytes=%d trimmedThreads=%d droppedMessages=%d strippedSteps=%d truncatedTexts=%d",
		stats.FinalBytes, stats.TrimmedThreads, stats.DroppedMessages, stats.StrippedSteps, stats.TruncatedTexts)
}
