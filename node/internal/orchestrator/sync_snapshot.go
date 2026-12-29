package orchestrator

import (
	"encoding/json"
	"log"
	"unicode/utf8"
)

const (
	// hostStateSoftBudgetBytes keeps host.state snapshots well below the 16 MiB
	// WebSocket frame limit enforced by the relay hub (leaving headroom for
	// agents, skills, workspaces, docs, activeTurns, and envelope overhead).
	hostStateSoftBudgetBytes        = 8 << 20 // 8 MiB
	defaultSyncMaxMessagesPerThread = 200
	minSyncMessagesPerThread        = 20
	recentFullStepsMessages         = 20
	maxSingleStepBytes              = 64 << 10 // 64 KiB
	maxSyncMessageTextBytes         = 64 << 10 // 64 KiB fallback cap
	minSyncMessageTextBytes         = 4 << 10  // 4 KiB extreme fallback cap
	syncTruncatedSuffix             = "\n…[truncated for sync]"
)

type hostStateCompactStats struct {
	TrimmedThreads  int
	DroppedMessages int
	StrippedSteps   int
	TruncatedTexts  int
	FinalBytes      int
}

// compactHostStateThreads bounds the serialized size of thread snapshots emitted
// in host.state so large local SQLite histories never exceed the relay WebSocket
// frame limit. It operates exclusively on cloned ThreadRecord/MessageRecord
// structs and never mutates in-memory orchestrator state or SQLite storage.
func compactHostStateThreads(threads []*ThreadRecord, budgetBytes int) hostStateCompactStats {
	var stats hostStateCompactStats
	if budgetBytes <= 0 {
		budgetBytes = hostStateSoftBudgetBytes
	}

	// Stage 1: Per-thread windowing and historical steps stripping.
	for _, t := range threads {
		if t == nil || len(t.Messages) == 0 {
			continue
		}
		total := len(t.Messages)
		if total > defaultSyncMaxMessagesPerThread {
			drop := total - defaultSyncMaxMessagesPerThread
			t.Messages = append([]MessageRecord(nil), t.Messages[drop:]...)
			t.HistoryTruncated = true
			t.TotalMessages = total
			stats.TrimmedThreads++
			stats.DroppedMessages += drop
		}
		keepStepsFrom := len(t.Messages) - recentFullStepsMessages
		if keepStepsFrom < 0 {
			keepStepsFrom = 0
		}
		for i := range t.Messages {
			if t.Messages[i].Steps == "" {
				continue
			}
			if i < keepStepsFrom || len(t.Messages[i].Steps) > maxSingleStepBytes {
				t.Messages[i].Steps = ""
				stats.StrippedSteps++
			}
		}
	}

	size := marshalSize(threads)
	if size <= budgetBytes {
		stats.FinalBytes = size
		return stats
	}

	// Stage 2: Strip all remaining steps to preserve conversation text first.
	for _, t := range threads {
		if t == nil {
			continue
		}
		for i := range t.Messages {
			if t.Messages[i].Steps != "" {
				t.Messages[i].Steps = ""
				stats.StrippedSteps++
			}
		}
	}

	size = marshalSize(threads)
	if size <= budgetBytes {
		stats.FinalBytes = size
		return stats
	}

	// Stage 3: Progressively trim the longest threads down to minSyncMessagesPerThread.
	for size > budgetBytes {
		longestIdx := -1
		longestLen := minSyncMessagesPerThread
		for i, t := range threads {
			if t != nil && len(t.Messages) > longestLen {
				longestLen = len(t.Messages)
				longestIdx = i
			}
		}
		if longestIdx < 0 {
			break
		}
		t := threads[longestIdx]
		if !t.HistoryTruncated {
			t.TotalMessages = len(t.Messages)
			stats.TrimmedThreads++
		}
		nextLen := len(t.Messages) / 2
		if nextLen < minSyncMessagesPerThread {
			nextLen = minSyncMessagesPerThread
		}
		drop := len(t.Messages) - nextLen
		t.Messages = append([]MessageRecord(nil), t.Messages[drop:]...)
		t.HistoryTruncated = true
		stats.DroppedMessages += drop
		size = marshalSize(threads)
	}

	if size <= budgetBytes {
		stats.FinalBytes = size
		return stats
	}

	// Stage 4: Extreme fallback — truncate oversized individual message texts
	// (e.g., multi-megabyte pasted logs) so the frame can never exceed the limit.
	for _, textCap := range []int{maxSyncMessageTextBytes, 16 << 10, minSyncMessageTextBytes} {
		for _, t := range threads {
			if t == nil {
				continue
			}
			for i := range t.Messages {
				if len(t.Messages[i].Text) > textCap {
					t.Messages[i].Text = truncateUTF8Bytes(t.Messages[i].Text, textCap) + syncTruncatedSuffix
					stats.TruncatedTexts++
				}
			}
		}
		size = marshalSize(threads)
		if size <= budgetBytes {
			break
		}
	}

	stats.FinalBytes = size
	return stats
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
