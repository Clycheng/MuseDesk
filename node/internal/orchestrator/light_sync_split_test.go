package orchestrator

import (
	"encoding/json"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestLightSyncSplit_CapabilitiesIntsAndPreviews(t *testing.T) {
	caps := parseSyncCapabilities(map[string]any{"capabilities": []any{" paged_history_v1 ", "", 123, "delta"}})
	if !hasCapability(caps, capPagedHistoryV1) || !hasCapability(caps, "delta") || hasCapability(caps, "missing") {
		t.Fatalf("unexpected caps: %v", caps)
	}
	if got := parseSyncCapabilities(map[string]any{"capabilities": []string{" a ", ""}}); len(got) != 1 || got[0] != "a" {
		t.Fatalf("unexpected []string caps: %v", got)
	}

	body := map[string]any{"f": float64(42), "i64": int64(99), "i": 7, "n": json.Number("128")}
	if parseBodyInt64(body, "f") != 42 || parseBodyInt64(body, "i64") != 99 || parseBodyInt(body, "i") != 7 || parseBodyInt64(body, "n") != 128 {
		t.Fatalf("parseBodyInt64 mismatch on %v", body)
	}
	if trimSingleLineRunes("你好世界", 1) != "你" || trimSingleLineRunes("a  b\ncdef", 5) != "a b …" {
		t.Fatalf("trimSingleLineRunes unexpected output")
	}
	if prev := buildMessagePreview("核心结论\n"+messageDetailsMarker+"\n长明细", 20); prev != "核心结论" {
		t.Fatalf("buildMessagePreview = %q, want 核心结论", prev)
	}
	threads := []*ThreadRecord{nil, {ID: "t1", Messages: []MessageRecord{{ID: 5, From: "bot", Text: "hi" + messageDetailsMarker + "tail", TS: 10}}}}
	applyPagedHistoryMetadata(threads)
	if !threads[1].HistoryPaged || threads[1].TotalMessages != 1 || !threads[1].HasMoreBefore || threads[1].LastMessagePreview != "hi" || len(threads[1].Messages) != 0 {
		t.Fatalf("applyPagedHistoryMetadata mismatch: %+v", threads[1])
	}
	docs := trimSharedDocSummaries([]storage.SharedDocRow{{Title: "d1", Summary: "one two three"}}, 6)
	if docs[0].Summary != "one t…" {
		t.Fatalf("trimSharedDocSummaries = %q", docs[0].Summary)
	}
}

func TestLightSyncSplit_EnforceBudgetLadderAndPagePacking(t *testing.T) {
	body := map[string]any{
		"docs":          []storage.SharedDocRow{{Title: "d1", Summary: strings.Repeat("s", 800)}},
		"activeTurns":   []liveTurnSnapshot{{ThreadID: "t1", Text: strings.Repeat("x", maxActiveTurnTextOnTightBudget+200), Steps: strings.Repeat("p", 500)}},
		"pendingDrafts": []storage.DraftPlanRow{{ID: "dp1", PayloadJSON: strings.Repeat("d", 600)}},
		"skills":        []skillhub.Skill{{Name: "sk1", Description: strings.Repeat("k", 900)}},
	}
	enforcePagedHostStateBodyBudget(body, 220)
	if got := len(body["docs"].([]storage.SharedDocRow)); got != 0 {
		t.Fatalf("expected docs cleared under tight budget, got %d", got)
	}
	if got := len(body["skills"].([]skillhub.Skill)); got != 0 {
		t.Fatalf("expected skills cleared under tight budget, got %d", got)
	}

	if countStepsJSON("[]") != 0 || countStepsJSON(`[{"a":1},{"b":2}]`) != 2 || countStepsJSON("plain") != 1 {
		t.Fatalf("countStepsJSON mismatch")
	}
	rec := storageRowToPagedMessageRecord(storage.MessageRow{
		ID:    9,
		From:  "agent",
		Text:  strings.Repeat("a", maxPageMessageTextBytes+64),
		Steps: `[{"s":1}]`,
	})
	if !rec.TextTruncated || len(rec.Text) > maxPageMessageTextBytes || rec.StepCount != 1 {
		t.Fatalf("storageRowToPagedMessageRecord truncation/stepCount mismatch: trunc=%v len=%d steps=%d", rec.TextTruncated, len(rec.Text), rec.StepCount)
	}

	recs := []MessageRecord{
		{ID: 1, Text: strings.Repeat("a", 80)},
		{ID: 2, Text: strings.Repeat("b", 80)},
		{ID: 3, Text: strings.Repeat("c", 80)},
	}
	oneRecBudget := marshalSize(recs[0]) + 10
	keptAfter, trimmedAfter := packMessagesPageUnderBudget(recs, "after", oneRecBudget)
	if !trimmedAfter || len(keptAfter) != 1 || keptAfter[0].ID != 1 {
		t.Fatalf("pack after mismatch: trimmed=%v kept=%+v", trimmedAfter, keptAfter)
	}
	keptBefore, trimmedBefore := packMessagesPageUnderBudget(recs, "before", oneRecBudget)
	if !trimmedBefore || len(keptBefore) != 1 || keptBefore[0].ID != 3 {
		t.Fatalf("pack before mismatch: trimmed=%v kept=%+v", trimmedBefore, keptBefore)
	}
}

func TestLightSyncSplit_LazyFetchAndThreadExistsRace(t *testing.T) {
	st, err := storage.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("storage.Open: %v", err)
	}
	defer func() { _ = st.Close() }()

	if err := st.SaveThread(storage.ThreadRow{ID: "th_1", Type: "dm", Name: "dm"}); err != nil {
		t.Fatalf("SaveThread: %v", err)
	}
	huge := strings.Repeat("z", maxLazyFetchPayloadBytes+256)
	msgID, err := st.AppendMessageWithID(storage.MessageRow{
		ThreadID: "th_1", From: "bot", Engine: "claude", Text: huge, Steps: huge, TS: 100,
	})
	if err != nil {
		t.Fatalf("AppendMessageWithID: %v", err)
	}

	var sentMu sync.Mutex
	var sent []protocol.Envelope
	o := &Orchestrator{
		store:   st,
		threads: map[string]*ThreadRecord{"th_1": {ID: "th_1"}},
		emit: func(env protocol.Envelope) {
			sentMu.Lock()
			sent = append(sent, env)
			sentMu.Unlock()
		},
	}

	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if !o.threadExists("th_1") || o.threadExists("missing") {
				t.Errorf("threadExists mismatch")
			}
		}()
	}
	wg.Wait()

	o.handleMessageStepsFetch(protocol.Envelope{ThreadID: "th_1", Body: map[string]any{"requestId": "r1", "messageId": msgID}})
	o.handleMessageBodyFetch(protocol.Envelope{ThreadID: "th_1", Body: map[string]any{"requestId": "r2", "messageId": msgID}})
	o.handleMessageBodyFetchTargeted(protocol.Envelope{ThreadID: "th_1", Body: map[string]any{"requestId": "r3", "messageId": int64(99999)}}, "cli_1")

	sentMu.Lock()
	defer sentMu.Unlock()
	if len(sent) != 3 {
		t.Fatalf("expected 3 envelopes, got %d", len(sent))
	}
	if ok, _ := sent[0].Body["ok"].(bool); !ok || len(sent[0].Body["steps"].(string)) != maxLazyFetchPayloadBytes {
		t.Fatalf("steps fetch truncation failed: ok=%v len=%d", sent[0].Body["ok"], len(sent[0].Body["steps"].(string)))
	}
	if ok, _ := sent[1].Body["ok"].(bool); !ok || len(sent[1].Body["text"].(string)) != maxLazyFetchPayloadBytes {
		t.Fatalf("body fetch truncation failed: ok=%v len=%d", sent[1].Body["ok"], len(sent[1].Body["text"].(string)))
	}
	if ok, _ := sent[2].Body["ok"].(bool); ok || sent[2].Body["error"] != "message not found" {
		t.Fatalf("missing message error mismatch: %+v", sent[2].Body)
	}
}
