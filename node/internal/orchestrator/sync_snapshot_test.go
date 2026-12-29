package orchestrator

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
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

func TestTruncateUTF8Bytes_PreservesValidRuneBoundaries(t *testing.T) {
	src := "你好世界MuseDesk测试"
	for maxBytes := 0; maxBytes <= len(src)+2; maxBytes++ {
		got := truncateUTF8Bytes(src, maxBytes)
		if !utf8.ValidString(got) {
			t.Fatalf("truncateUTF8Bytes(max=%d) produced invalid UTF-8: %q", maxBytes, got)
		}
		if len(got) > maxBytes {
			t.Fatalf("truncateUTF8Bytes(max=%d) exceeded limit: len=%d", maxBytes, len(got))
		}
	}
}

func TestHostState_EnforceBodyBudget_Compacts200PlusThreadsUnderHardCap(t *testing.T) {
	// 220 threads each with 20 messages + 100 verbose docs + huge activeTurns.
	threads := make([]*ThreadRecord, 0, 220)
	for i := 0; i < 220; i++ {
		msgs := make([]MessageRecord, 20)
		for j := range msgs {
			msgs[j] = MessageRecord{
				From: "agent-1",
				Text: strings.Repeat("历史记录片段", 200),
				TS:   int64(j + 1),
			}
		}
		threads = append(threads, &ThreadRecord{
			ID:       fmt.Sprintf("th_%03d", i),
			Type:     "group",
			Name:     fmt.Sprintf("Thread %d", i),
			Messages: msgs,
		})
	}
	docs := make([]storage.SharedDocRow, 0, 100)
	for i := 0; i < 100; i++ {
		docs = append(docs, storage.SharedDocRow{
			ID:      fmt.Sprintf("doc_%d", i),
			Title:   fmt.Sprintf("Doc %d", i),
			Summary: strings.Repeat("文档摘要内容", 400),
		})
	}
	activeTurns := []liveTurnSnapshot{
		{
			ThreadID: "th_001",
			AgentID:  "a1",
			Engine:   protocol.EngineClaude,
			Text:     strings.Repeat("流式输出内容", 4000),
			Steps:    strings.Repeat("x", 64<<10),
		},
	}

	body := map[string]any{
		"threads":     threads,
		"docs":        docs,
		"activeTurns": activeTurns,
	}

	// Tight budget (200 KiB) forces all stages down to 0-message metadata-only fallback.
	const tightBudget = 200 << 10
	stats := enforceHostStateBodyBudget(body, tightBudget)
	if stats.FinalBytes > tightBudget {
		t.Fatalf("expected final body <= %d bytes, got %d bytes", tightBudget, stats.FinalBytes)
	}
	if !stats.TrimmedDocs || !stats.TrimmedActiveTurns {
		t.Fatalf("expected docs and activeTurns trimmed, got %+v", stats)
	}
	if !stats.ForcedEmergencyLight || stats.ForcedThreadCap != 0 {
		t.Fatalf("expected emergency metadata-only fallback (cap=0), got %+v", stats)
	}
	trimmedDocs := body["docs"].([]storage.SharedDocRow)
	if len(trimmedDocs) > maxSyncDocsOnTightBudget {
		t.Fatalf("expected docs capped <= %d, got %d", maxSyncDocsOnTightBudget, len(trimmedDocs))
	}
	for _, th := range threads {
		if len(th.Messages) != 0 {
			t.Fatalf("expected thread %s messages stripped to 0, got %d", th.ID, len(th.Messages))
		}
		if !th.HistoryTruncated || th.TotalMessages != 20 {
			t.Fatalf("expected thread %s HistoryTruncated=true TotalMessages=20, got truncated=%v total=%d",
				th.ID, th.HistoryTruncated, th.TotalMessages)
		}
	}
}

func TestHostState_HandleSyncDebounceAndReset(t *testing.T) {
	tmp := t.TempDir()
	var mu sync.Mutex
	hostStateCount := 0
	orch := New("hst_debounce", tmp, tmp, nil, nil, func(env protocol.Envelope) {
		if env.Type == "host.state" {
			mu.Lock()
			hostStateCount++
			mu.Unlock()
		}
	})
	defer func() { _ = orch.Close() }()
	orch.SetSyncMinInterval(80 * time.Millisecond)

	// Very first host.sync must fire immediately (0ms delay).
	orch.handleSync(context.Background())
	mu.Lock()
	afterFirst := hostStateCount
	mu.Unlock()
	if afterFirst != 1 {
		t.Fatalf("expected first host.sync to fire immediately (1), got %d", afterFirst)
	}

	// 3 rapid follow-ups within 80ms must coalesce into at most 1 trailing sync.
	orch.handleSync(context.Background())
	orch.handleSync(context.Background())
	orch.handleSync(context.Background())

	mu.Lock()
	duringWindow := hostStateCount
	mu.Unlock()
	if duringWindow != 1 {
		t.Fatalf("expected follow-ups within window to be debounced (still 1), got %d", duringWindow)
	}

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		mu.Lock()
		c := hostStateCount
		mu.Unlock()
		if c >= 2 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	time.Sleep(60 * time.Millisecond)
	mu.Lock()
	afterTrailing := hostStateCount
	mu.Unlock()
	if afterTrailing != 2 {
		t.Fatalf("expected exactly 2 host.state emissions (1 immediate + 1 coalesced trailing), got %d", afterTrailing)
	}

	// ResetSyncThrottle allows the next sync to fire immediately.
	orch.ResetSyncThrottle()
	orch.handleSync(context.Background())
	mu.Lock()
	afterReset := hostStateCount
	mu.Unlock()
	if afterReset != 3 {
		t.Fatalf("expected immediate sync after ResetSyncThrottle (3), got %d", afterReset)
	}
}

func TestHostState_EmergencyLightSyncMode(t *testing.T) {
	tmp := t.TempDir()
	var mu sync.Mutex
	var lastBody map[string]any
	orch := New("hst_emerg", tmp, tmp, nil, nil, func(env protocol.Envelope) {
		if env.Type == "host.state" {
			mu.Lock()
			lastBody = env.Body
			mu.Unlock()
		}
	})
	defer func() { _ = orch.Close() }()

	orch.mu.Lock()
	orch.threads["dm-1"] = &ThreadRecord{
		ID:            "dm-1",
		Type:          "dm",
		WorkspacePath: tmp,
		Messages: []MessageRecord{
			{From: "user", Text: "hello", TS: 1},
			{From: "agent-1", Text: "world", TS: 2},
		},
	}
	orch.mu.Unlock()

	orch.EnableEmergencyLightSync("close_1009")
	orch.handleSyncNow(context.Background())

	mu.Lock()
	body := lastBody
	mu.Unlock()
	if body == nil {
		t.Fatal("expected host.state body")
	}
	if mode, _ := body["syncMode"].(string); mode != "emergency_light" {
		t.Fatalf("expected syncMode=emergency_light, got %q", mode)
	}
	if notice, _ := body["syncNotice"].(string); !strings.Contains(notice, "轻量保活同步模式") {
		t.Fatalf("expected Chinese syncNotice, got %q", notice)
	}
	threads, _ := body["threads"].([]*ThreadRecord)
	if len(threads) != 1 {
		t.Fatalf("expected 1 thread, got %d", len(threads))
	}
	if len(threads[0].Messages) != 0 || !threads[0].HistoryTruncated || threads[0].TotalMessages != 2 {
		t.Fatalf("expected stripped emergency thread (msgs=0 truncated=true total=2), got msgs=%d truncated=%v total=%d",
			len(threads[0].Messages), threads[0].HistoryTruncated, threads[0].TotalMessages)
	}

	// Verify in-memory orchestrator thread messages were NOT mutated.
	orch.mu.Lock()
	inMemLen := len(orch.threads["dm-1"].Messages)
	orch.mu.Unlock()
	if inMemLen != 2 {
		t.Fatalf("expected in-memory messages preserved (2), got %d", inMemLen)
	}

	// Clearing emergency mode restores full sync.
	orch.ClearEmergencyLightSync()
	orch.handleSyncNow(context.Background())
	mu.Lock()
	normalBody := lastBody
	mu.Unlock()
	if _, hasMode := normalBody["syncMode"]; hasMode {
		t.Fatalf("expected normal sync without syncMode after clear, got %v", normalBody["syncMode"])
	}
	normalThreads, _ := normalBody["threads"].([]*ThreadRecord)
	if len(normalThreads[0].Messages) != 2 {
		t.Fatalf("expected 2 messages after clearing emergency mode, got %d", len(normalThreads[0].Messages))
	}
}
