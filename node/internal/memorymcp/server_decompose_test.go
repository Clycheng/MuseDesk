package memorymcp

import (
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestSelectSessionTurnWindowAndSanitizeSpillScope(t *testing.T) {
	turns := make([]sessionTurn, 10)
	for i := range turns {
		turns[i] = sessionTurn{From: "user", Text: fmt.Sprintf("turn-%d payload", i)}
	}
	turns[3].Text = "needle keyword hit here"

	// Centered around match index 3 with window size 4 -> indices [1..5)
	win := selectSessionTurnWindow(turns, "NEEDLE", 4)
	if len(win) != 4 || win[0].Text != "turn-1 payload" || win[2].Text != "needle keyword hit here" {
		t.Fatalf("unexpected centered window: %+v", win)
	}
	// Boundary clamp near end (index 9 with window size 4 -> [6..10))
	turns[9].Text = "tail-marker"
	tailWin := selectSessionTurnWindow(turns, "tail-marker", 4)
	if len(tailWin) != 4 || tailWin[0].Text != "turn-6 payload" || tailWin[3].Text != "tail-marker" {
		t.Fatalf("unexpected end-clamped window: %+v", tailWin)
	}
	// No match falls back to trailing turns
	missWin := selectSessionTurnWindow(turns, "missing-kw", 3)
	if len(missWin) != 3 || missWin[0].Text != "turn-7 payload" {
		t.Fatalf("unexpected miss fallback window: %+v", missWin)
	}

	if got := sanitizeSpillScope("   "); got != "default" {
		t.Fatalf("empty scope should return default, got %q", got)
	}
	if got := sanitizeSpillScope("../escape/a"); got != "___escape_a" || strings.Contains(got, "/") || strings.Contains(got, "..") {
		t.Fatalf("path traversal not neutralized: %q", got)
	}
	longScope := strings.Repeat("ab", 40)
	if got := sanitizeSpillScope(longScope); len(got) != 48 {
		t.Fatalf("expected 48-byte cap, got len=%d (%q)", len(got), got)
	}
}

func TestShouldSpillWhitelistAndFailClosedScope(t *testing.T) {
	for _, allowed := range []string{"musedesk_search_sessions", "musedesk_search_docs", "musedesk_list_skills"} {
		if !shouldSpillMCPToolOutput(allowed) {
			t.Fatalf("expected spill=true for %s", allowed)
		}
	}
	for _, denied := range []string{
		"musedesk_read_session", "musedesk_read_skill", "musedesk_read_turn",
		"musedesk_get_working_memory", "musedesk_admin_list_resources",
		"musedesk_admin_apply_plan", "musedesk_admin_genesis_batch",
	} {
		if shouldSpillMCPToolOutput(denied) {
			t.Fatalf("expected spill=false for %s", denied)
		}
	}

	// Store == nil with caller identity MUST fail closed with 403
	srvNilStore := NewServer(t.TempDir(), nil, nil, nil)
	srvNilStore.SetA2AConfig(A2AConfig{CallerAgentID: "agent-unknown"})
	if _, scoped, err := srvNilStore.resolveCallerWorkspaceScope(); err == nil || !scoped || !strings.Contains(err.Error(), "403 Forbidden") {
		t.Fatalf("expected fail-closed 403 with nil store, got scoped=%v err=%v", scoped, err)
	}

	// Unknown identity in real store MUST fail closed with 403
	tmp := t.TempDir()
	st, err := storage.Open(tmp)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer func() { _ = st.Close() }()

	srvUnknown := NewServer(tmp, st, nil, nil)
	srvUnknown.SetA2AConfig(A2AConfig{CallerThreadID: "nonexistent-thread", CallerAgentID: "nonexistent-agent"})
	if _, scoped, err := srvUnknown.resolveCallerWorkspaceScope(); err == nil || !scoped || !strings.Contains(err.Error(), "403 Forbidden") {
		t.Fatalf("expected fail-closed 403 for unknown identity, got scoped=%v err=%v", scoped, err)
	}
}

func TestHandleRequestConcurrentRaceSafety(t *testing.T) {
	tmp := t.TempDir()
	st, err := storage.Open(tmp)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer func() { _ = st.Close() }()

	if err := st.SaveThread(storage.ThreadRow{
		ID: "th-race", Type: "dm", Name: "Race Thread", AgentID: "agent-race", WorkspaceID: storage.GeneralWorkspaceID,
	}); err != nil {
		t.Fatalf("save thread: %v", err)
	}
	if err := st.AppendMessage(storage.MessageRow{
		ThreadID: "th-race", From: "user", Text: "hello concurrent race check", TS: 1700000001000,
	}); err != nil {
		t.Fatalf("append msg: %v", err)
	}

	srv := NewServer(tmp, st, nil, nil)
	reqs := []rpcRequest{
		{JSONRPC: "2.0", ID: json.RawMessage(`1`), Method: "tools/list"},
		{JSONRPC: "2.0", ID: json.RawMessage(`2`), Method: "tools/call", Params: json.RawMessage(`{"name":"musedesk_search_sessions","arguments":{"query":"race"}}`)},
		{JSONRPC: "2.0", ID: json.RawMessage(`3`), Method: "tools/call", Params: json.RawMessage(`{"name":"musedesk_read_turn","arguments":{"threadId":"th-race","seq":1,"window":1}}`)},
		{JSONRPC: "2.0", ID: json.RawMessage(`4`), Method: "tools/call", Params: json.RawMessage(`{"name":"musedesk_get_working_memory","arguments":{"threadId":"th-race"}}`)},
	}

	var wg sync.WaitGroup
	for g := 0; g < 6; g++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 8; i++ {
				resp := srv.handleRequest(reqs[i%len(reqs)])
				if resp == nil || resp.Error != nil {
					t.Errorf("unexpected rpc response: %+v", resp)
				}
			}
		}()
	}
	wg.Wait()
}
