package orchestrator

import (
	"fmt"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestCompactHostStateThreads_SmallUnchanged(t *testing.T) {
	origMsgs := make([]MessageRecord, 10)
	for i := range origMsgs {
		origMsgs[i] = MessageRecord{
			From:  "agent-1",
			Text:  fmt.Sprintf("hello %d", i),
			Steps: `[{"name":"read_file","status":"done"}]`,
			TS:    int64(1000 + i),
		}
	}
	th := &ThreadRecord{
		ID:       "dm-1",
		Type:     "dm",
		Messages: append([]MessageRecord(nil), origMsgs...),
	}

	stats := compactHostStateThreads([]*ThreadRecord{th}, hostStateSoftBudgetBytes)
	if stats.TrimmedThreads != 0 || stats.DroppedMessages != 0 || stats.StrippedSteps != 0 || stats.TruncatedTexts != 0 {
		t.Fatalf("expected no compaction for small thread, got %+v", stats)
	}
	if th.HistoryTruncated || th.TotalMessages != 0 {
		t.Fatalf("expected untruncated flags, got truncated=%v total=%d", th.HistoryTruncated, th.TotalMessages)
	}
	if len(th.Messages) != 10 {
		t.Fatalf("expected 10 messages, got %d", len(th.Messages))
	}
	for i := range th.Messages {
		if th.Messages[i].Steps == "" {
			t.Fatalf("expected recent message %d to preserve steps", i)
		}
	}
}

func TestCompactHostStateThreads_WindowAndHistoricalSteps(t *testing.T) {
	const total = 350
	msgs := make([]MessageRecord, total)
	for i := range msgs {
		msgs[i] = MessageRecord{
			From:  "agent-1",
			Text:  fmt.Sprintf("msg-%d", i),
			Steps: strings.Repeat("x", 1024),
			TS:    int64(i + 1),
		}
	}
	th := &ThreadRecord{
		ID:       "g_big",
		Type:     "group",
		Messages: append([]MessageRecord(nil), msgs...),
	}

	stats := compactHostStateThreads([]*ThreadRecord{th}, hostStateSoftBudgetBytes)
	if !th.HistoryTruncated || th.TotalMessages != total {
		t.Fatalf("expected HistoryTruncated=true TotalMessages=%d, got truncated=%v total=%d", total, th.HistoryTruncated, th.TotalMessages)
	}
	if len(th.Messages) != defaultSyncMaxMessagesPerThread {
		t.Fatalf("expected %d messages, got %d", defaultSyncMaxMessagesPerThread, len(th.Messages))
	}
	// Verify we kept the newest messages in order.
	if th.Messages[0].Text != fmt.Sprintf("msg-%d", total-defaultSyncMaxMessagesPerThread) {
		t.Fatalf("unexpected oldest kept message: %s", th.Messages[0].Text)
	}
	if th.Messages[len(th.Messages)-1].Text != fmt.Sprintf("msg-%d", total-1) {
		t.Fatalf("unexpected newest kept message: %s", th.Messages[len(th.Messages)-1].Text)
	}
	// Only the newest recentFullStepsMessages should keep Steps.
	keepFrom := len(th.Messages) - recentFullStepsMessages
	for i, m := range th.Messages {
		if i < keepFrom && m.Steps != "" {
			t.Fatalf("expected historical message %d steps to be stripped", i)
		}
		if i >= keepFrom && m.Steps == "" {
			t.Fatalf("expected recent message %d steps to be preserved", i)
		}
	}
	if stats.DroppedMessages != total-defaultSyncMaxMessagesPerThread {
		t.Fatalf("expected %d dropped messages, got %d", total-defaultSyncMaxMessagesPerThread, stats.DroppedMessages)
	}
}

func TestCompactHostStateThreads_EnforcesBudgetOnOversizedHistory(t *testing.T) {
	// Simulate a 20+ MiB local DB with large texts and steps across threads.
	bigText := strings.Repeat("中文日志输出内容测试", 5000) // ~150 KiB UTF-8 per message
	threads := make([]*ThreadRecord, 0, 3)
	for tidx := 0; tidx < 3; tidx++ {
		msgs := make([]MessageRecord, 60)
		for i := range msgs {
			msgs[i] = MessageRecord{
				From:  "agent-1",
				Text:  bigText,
				Steps: strings.Repeat("s", 32<<10),
				TS:    int64(i + 1),
			}
		}
		threads = append(threads, &ThreadRecord{
			ID:       fmt.Sprintf("g_%d", tidx),
			Type:     "group",
			Messages: msgs,
		})
	}

	budget := 2 << 20 // 2 MiB strict budget for fast test
	stats := compactHostStateThreads(threads, budget)
	if stats.FinalBytes > budget {
		t.Fatalf("expected compacted threads <= %d bytes, got %d bytes", budget, stats.FinalBytes)
	}
	for _, th := range threads {
		if len(th.Messages) < minSyncMessagesPerThread {
			t.Fatalf("expected thread %s to keep at least %d messages, got %d", th.ID, minSyncMessagesPerThread, len(th.Messages))
		}
		for i, m := range th.Messages {
			if !utf8.ValidString(m.Text) {
				t.Fatalf("thread %s msg %d produced invalid UTF-8 after truncation", th.ID, i)
			}
		}
	}
}
