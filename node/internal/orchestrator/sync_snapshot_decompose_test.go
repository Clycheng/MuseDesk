package orchestrator

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestSyncSnapshotDecomposeEmergencyCompactBudgetAndRace(t *testing.T) {
	// 1. Emergency strip preserves TotalMessages + HistoryTruncated & format notice
	threads := []*ThreadRecord{
		nil,
		{ID: "th_em", TotalMessages: 1, Messages: []MessageRecord{{Text: "a"}, {Text: "b"}, {Text: "c"}}},
	}
	stripAllThreadMessagesForEmergency(threads)
	if len(threads[1].Messages) != 0 || threads[1].TotalMessages != 3 || !threads[1].HistoryTruncated {
		t.Fatalf("emergency strip mismatch: %+v", threads[1])
	}
	if !strings.Contains(formatEmergencySyncNotice(""), "轻量保活") || !strings.Contains(formatEmergencySyncNotice("ws_1009"), "ws_1009") {
		t.Fatalf("formatEmergencySyncNotice mismatch")
	}

	// 2. UTF-8 rune-safe truncation + 4-stage progressive compaction
	cn := "中文截断保护😀测试"
	if got := truncateUTF8Bytes(cn, 5); !utf8.ValidString(got) || len(got) > 5 || truncateUTF8Bytes(cn, 0) != "" {
		t.Fatalf("truncateUTF8Bytes invalid: %q", got)
	}
	huge := strings.Repeat("甲乙丙丁戊己庚辛", 4000)
	cThreads := []*ThreadRecord{{
		ID:       "th_cmp",
		Messages: make([]MessageRecord, 40),
	}}
	for i := range cThreads[0].Messages {
		cThreads[0].Messages[i] = MessageRecord{Text: huge, Steps: strings.Repeat("s", 8<<10)}
	}
	cStats := compactHostStateThreads(cThreads, 400<<10)
	if cStats.StrippedSteps == 0 || cStats.TrimmedThreads == 0 || cStats.TruncatedTexts == 0 || cStats.FinalBytes > 400<<10 {
		t.Fatalf("expected 4-stage compaction stats, got %+v", cStats)
	}

	// 3. enforceHostStateBodyBudget stepped trim down to ForcedEmergencyLight=true
	docs := make([]storage.SharedDocRow, 60)
	for i := range docs {
		docs[i] = storage.SharedDocRow{ID: "d", Summary: strings.Repeat("摘", 300)}
	}
	body := map[string]any{
		"docs":          docs,
		"activeTurns":   []liveTurnSnapshot{{ThreadID: "th_1", Text: strings.Repeat("流", 3000), Steps: "s"}},
		"threads":       []*ThreadRecord{{ID: "th_1", Messages: []MessageRecord{{Text: strings.Repeat("x", 10<<10)}, {Text: strings.Repeat("y", 10<<10)}}}},
		"pendingDrafts": []storage.DraftPlanRow{{ID: "p1"}},
	}
	bStats := enforceHostStateBodyBudget(body, 2<<10)
	if !bStats.TrimmedDocs || !bStats.TrimmedActiveTurns || !bStats.ForcedEmergencyLight || bStats.ForcedThreadCap != 0 {
		t.Fatalf("expected stepped hard budget to force emergency light, got %+v", bStats)
	}

	// 4. Deep copy isolation + concurrent throttle/emergency/targeted sync (-race)
	tmp := t.TempDir()
	var mu sync.Mutex
	var targeted []protocol.Envelope
	orch := New("hst_dec", tmp, tmp, nil, nil, func(env protocol.Envelope) {
		if env.Type == "host.state" && env.TargetClientID == "cli_direct" {
			mu.Lock()
			targeted = append(targeted, env)
			mu.Unlock()
		}
	})
	defer func() { _ = orch.Close() }()
	orch.SetSyncMinInterval(40 * time.Millisecond)

	orch.mu.Lock()
	orch.threads["dm-iso"] = &ThreadRecord{
		ID:            "dm-iso",
		Type:          "dm",
		WorkspacePath: tmp,
		Messages:      []MessageRecord{{From: "user", Text: "orig", TS: 1}},
	}
	orch.liveTurns["dm-iso"] = &liveTurnSnapshot{ThreadID: "dm-iso", Citations: []protocol.MemoryCitation{{Title: "c1"}}}
	_, _, clonedThreads, clonedTurns, _ := orch.snapshotSyncCoreLocked()
	orch.mu.Unlock()
	clonedThreads[0].Messages[0].Text = "mutated"
	clonedTurns[0].Citations[0].Title = "mutated"
	orch.mu.Lock()
	if orch.threads["dm-iso"].Messages[0].Text != "orig" || orch.liveTurns["dm-iso"].Citations[0].Title != "c1" {
		orch.mu.Unlock()
		t.Fatalf("snapshotSyncCoreLocked leaked mutable reference")
	}
	orch.mu.Unlock()

	var wg sync.WaitGroup
	wg.Add(3)
	go func() {
		defer wg.Done()
		orch.EnableEmergencyLightSync("race_check")
		_, _ = orch.IsEmergencyLightSyncActive()
		orch.ClearEmergencyLightSync()
	}()
	go func() {
		defer wg.Done()
		orch.handleSyncWithCapabilitiesForClient(context.Background(), []string{capPagedHistoryV1}, "cli_direct")
	}()
	go func() {
		defer wg.Done()
		orch.handleSync(context.Background())
		orch.ResetSyncThrottle()
	}()
	wg.Wait()

	mu.Lock()
	gotTargeted := len(targeted)
	mu.Unlock()
	if gotTargeted == 0 {
		t.Fatalf("expected targeted sync to bypass throttle and emit immediately")
	}
}
