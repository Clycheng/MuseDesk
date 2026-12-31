package driver

import (
	"encoding/json"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestAgyParseQuotaOutput(t *testing.T) {
	raw := []byte(`{
		"status": "SUCCESS",
		"command": {"data": {"groups": [
			{"name": "Gemini Pro", "buckets": [
				{"id": "g1", "window": "5h", "remaining_fraction": 1.25, "reset_time": "2026-12-31T23:00:00Z"},
				{"id": "g2", "window": "daily", "remaining_fraction": -0.2}
			]},
			{"name": "Claude Sonnet / GPT", "buckets": [
				{"id": "c1", "window": "weekly", "remaining_fraction": 0.4},
				{"id": "c2", "window": "custom_window", "remaining_fraction": 0.75}
			]}
		]}}
	}`)
	q, err := parseAgyQuotaOutput(raw, 7)
	if err != nil {
		t.Fatalf("parseAgyQuotaOutput error: %v", err)
	}
	if !q.LoggedIn || q.TodayMessages != 7 || len(q.Buckets) != 4 {
		t.Fatalf("unexpected quota summary: %+v", q)
	}
	if q.Buckets[0].Label != "Gemini 5h" || q.Buckets[0].UsedPercent != 0 || q.Buckets[0].ResetsAt == nil {
		t.Fatalf("unexpected bucket[0]: %+v", q.Buckets[0])
	}
	if q.Buckets[1].Label != "Gemini 日额度" || q.Buckets[1].UsedPercent != 100 || q.Buckets[1].ResetsAt != nil {
		t.Fatalf("unexpected bucket[1]: %+v", q.Buckets[1])
	}
	if q.Buckets[2].Label != "Claude/GPT 周额度" || q.Buckets[2].Window != "weekly" || q.Buckets[2].UsedPercent != 60 {
		t.Fatalf("unexpected bucket[2]: %+v", q.Buckets[2])
	}
	if q.Buckets[3].Label != "Claude/GPT 周额度" || q.Buckets[3].Window != "weekly" || q.Buckets[3].UsedPercent != 25 {
		t.Fatalf("unexpected bucket[3]: %+v", q.Buckets[3])
	}

	unlogged, err := parseAgyQuotaOutput([]byte(`{"status":"UNAUTHENTICATED"}`), 0)
	if err != nil || unlogged.LoggedIn {
		t.Fatalf("expected LoggedIn=false for non-SUCCESS, got err=%v q=%+v", err, unlogged)
	}
	if _, err := parseAgyQuotaOutput([]byte(`{broken`), 0); err == nil {
		t.Fatalf("expected error for malformed json")
	}
}

func TestAgyPermissionOptionAndCommandExtraction(t *testing.T) {
	a, d := selectPermissionOptionIDs(nil)
	if a != "allow" || d != "deny" {
		t.Fatalf("empty options = (%q, %q), want (allow, deny)", a, d)
	}
	a, d = selectPermissionOptionIDs([]agyPermissionOption{
		{OptionID: "opt-reject", Kind: "reject_once"},
		{OptionID: "opt-allow", Kind: "allow_once"},
	})
	if a != "opt-allow" || d != "opt-reject" {
		t.Fatalf("priority options = (%q, %q)", a, d)
	}
	a, d = selectPermissionOptionIDs([]agyPermissionOption{{OptionID: "first-opt", Kind: "other"}})
	if a != "first-opt" || d != "" {
		t.Fatalf("fallback options = (%q, %q)", a, d)
	}

	cmd := extractPermissionCommand(map[string]any{"command": "  git status  "}, map[string]any{"path": "/tmp/a"})
	if cmd == nil || *cmd != "git status" {
		t.Fatalf("expected RawInput command priority, got %v", cmd)
	}
	cmd2 := extractPermissionCommand(map[string]any{"command": "   "}, map[string]any{"Path": "/tmp/b"})
	if cmd2 == nil || *cmd2 != "/tmp/b" {
		t.Fatalf("expected Args fallback path, got %v", cmd2)
	}
}

func TestAgyPromptUsageP01AndModelWindows(t *testing.T) {
	// P0-1: Used=0 must NOT fabricate ctxTokens from InputTokens + CachedReadTokens.
	raw := json.RawMessage(`{"model":"gemini-2.5-pro","usage":{"inputTokens":9000,"outputTokens":300,"cachedReadTokens":50000,"used":0}}`)
	inTok, outTok, ctxTok, ctxWin := parseAgyPromptUsageWithModel(raw, "", 0)
	if inTok != 9000 || outTok != 300 || ctxTok != 0 || ctxWin != 1000000 {
		t.Fatalf("P0-1 violation or wrong Gemini window: in=%d out=%d ctx=%d win=%d", inTok, outTok, ctxTok, ctxWin)
	}
	rawClaude := json.RawMessage(`{"models":{"currentModelId":"claude-sonnet-4"},"usage":{"inputTokens":1200,"outputTokens":200,"used":18400}}`)
	_, _, ctxTok2, ctxWin2 := parseAgyPromptUsageWithModel(rawClaude, "", 0)
	if ctxTok2 != 18400 || ctxWin2 != 200000 {
		t.Fatalf("unexpected Claude usage: ctx=%d win=%d", ctxTok2, ctxWin2)
	}
}

func TestAgyEmitAliveCloseEventsRace(t *testing.T) {
	s := &agySession{
		events: make(chan protocol.AgentEvent, 8),
		done:   make(chan struct{}),
	}
	pending := make(chan json.RawMessage, 1)
	s.pendingResp.Store(int64(42), pending)

	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 20; j++ {
				_ = s.Alive()
				s.emit(protocol.AgentEvent{Kind: "thought.delta", Delta: "x"})
			}
		}()
	}
	s.closeEvents()
	wg.Wait()

	if s.Alive() {
		t.Fatalf("expected Alive() == false after closeEvents")
	}
	if _, ok := <-pending; ok {
		t.Fatalf("expected pending RPC response channel to be closed by closeEvents")
	}
}
