package driver

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func drainEvents(ch <-chan protocol.AgentEvent) []protocol.AgentEvent {
	var out []protocol.AgentEvent
	for ev := range ch {
		out = append(out, ev)
	}
	return out
}

func TestClaudeContextUsageAndCompaction(t *testing.T) {
	// Multi-tool turn: assistant reports real per-call occupancy (45K), then result reports
	// cumulative multi-tool usage (225K) + 1M contextWindow. We must report 45K (not 225K!)
	// and remember the 1M window on subsequent turns.
	stream := strings.Join([]string{
		`{"type":"assistant","session_id":"sess_1","message":{"content":[{"type":"text","text":"hi"}],"usage":{"input_tokens":1200,"cache_read_input_tokens":40000,"cache_creation_input_tokens":3800,"output_tokens":250}}}`,
		`{"type":"system","subtype":"compact_boundary","session_id":"sess_1"}`,
		`{"type":"result","subtype":"success","is_error":false,"result":"done","usage":{"input_tokens":5000,"cache_read_input_tokens":210000,"cache_creation_input_tokens":10000,"output_tokens":1400},"modelUsage":{"claude-sonnet-4-5":{"contextWindow":1000000}}}`,
		`{"type":"assistant","session_id":"sess_1","message":{"content":[{"type":"text","text":"next"}],"usage":{"input_tokens":1000,"cache_read_input_tokens":15000,"cache_creation_input_tokens":0,"output_tokens":100}}}`,
	}, "\n")

	s := &claudeSession{events: make(chan protocol.AgentEvent, 32)}
	s.readLoop(strings.NewReader(stream))
	evs := drainEvents(s.events)

	var usageEvs []protocol.AgentEvent
	var compactedEvs []protocol.AgentEvent
	var doneEv *protocol.AgentEvent
	for i := range evs {
		switch evs[i].Kind {
		case "usage.updated":
			usageEvs = append(usageEvs, evs[i])
		case "context.compacted":
			compactedEvs = append(compactedEvs, evs[i])
		case "turn.completed":
			doneEv = &evs[i]
		}
	}

	if len(usageEvs) != 3 {
		t.Fatalf("expected 3 usage.updated events, got %d (%+v)", len(usageEvs), evs)
	}
	if usageEvs[0].Engine != protocol.EngineClaude || usageEvs[0].ContextTokens != 45000 || usageEvs[0].ContextWindow != 200000 || usageEvs[0].InputTokens != 1200 || usageEvs[0].OutputTokens != 250 {
		t.Fatalf("unexpected assistant usage event: %+v", usageEvs[0])
	}
	// Result must use last single-call assistant occupancy (45K), NOT cumulative 225K, while adopting 1M window.
	if usageEvs[1].ContextTokens != 45000 || usageEvs[1].ContextWindow != 1000000 {
		t.Fatalf("expected result usage to retain single-call 45K & update 1M window, got: %+v", usageEvs[1])
	}
	// Next turn's assistant frame (without modelUsage) must inherit remembered 1M window.
	if usageEvs[2].ContextTokens != 16000 || usageEvs[2].ContextWindow != 1000000 {
		t.Fatalf("expected next assistant frame to inherit 1M window, got: %+v", usageEvs[2])
	}

	if len(compactedEvs) != 1 || !compactedEvs[0].Compacted || compactedEvs[0].Engine != protocol.EngineClaude {
		t.Fatalf("expected 1 context.compacted event for claude, got %+v", compactedEvs)
	}

	if doneEv == nil || doneEv.ContextTokens != 45000 || doneEv.ContextWindow != 1000000 {
		t.Fatalf("expected turn.completed with single-call 45K and 1M window, got %+v", doneEv)
	}
}

func TestCodexTokenUsageAndCompaction(t *testing.T) {
	// First frame tests OpenAI Responses API inclusive cachedInputTokens (input=45K already includes 40K cached, total=45.8K -> must NOT double-count to 85K!).
	// Second & third frames omit modelContextWindow and must inherit remembered 256000 window.
	stream := strings.Join([]string{
		`{"jsonrpc":"2.0","method":"thread/tokenUsage/updated","params":{"threadId":"thr_1","turnId":"turn_1","tokenUsage":{"last":{"inputTokens":45000,"cachedInputTokens":40000,"outputTokens":800,"totalTokens":45800},"modelContextWindow":256000}}}`,
		`{"jsonrpc":"2.0","method":"thread/tokenUsage/updated","params":{"threadId":"thr_1","turnId":"turn_2","tokenUsage":{"last":{"totalTokens":62000,"outputTokens":500}}}}`,
		`{"jsonrpc":"2.0","method":"thread/compacted","params":{"threadId":"thr_1"}}`,
		`{"jsonrpc":"2.0","method":"turn/completed","params":{"turn":{"id":"turn_2","status":"completed","usage":{"inputTokens":18000,"cachedInputTokens":2000,"outputTokens":300,"totalTokens":20300}}}}`,
	}, "\n")

	s := &codexSession{events: make(chan protocol.AgentEvent, 32)}
	s.readLoop(strings.NewReader(stream))
	evs := drainEvents(s.events)

	var usageEvs []protocol.AgentEvent
	var compactedEvs []protocol.AgentEvent
	var doneEv *protocol.AgentEvent
	for i := range evs {
		switch evs[i].Kind {
		case "usage.updated":
			usageEvs = append(usageEvs, evs[i])
		case "context.compacted":
			compactedEvs = append(compactedEvs, evs[i])
		case "turn.completed":
			doneEv = &evs[i]
		}
	}

	if len(usageEvs) != 3 {
		t.Fatalf("expected 3 usage.updated events, got %d (%+v)", len(usageEvs), evs)
	}
	if usageEvs[0].Engine != protocol.EngineCodex || usageEvs[0].ContextTokens != 45000 || usageEvs[0].ContextWindow != 256000 || usageEvs[0].InputTokens != 45000 || usageEvs[0].OutputTokens != 800 {
		t.Fatalf("expected inclusive cache codex usage=45000 (not 85000) & window=256000, got: %+v", usageEvs[0])
	}
	if usageEvs[1].ContextTokens != 62000 || usageEvs[1].ContextWindow != 256000 {
		t.Fatalf("expected fallback codex usage=62000 & remembered window=256000, got: %+v", usageEvs[1])
	}
	if usageEvs[2].ContextTokens != 20000 || usageEvs[2].ContextWindow != 256000 {
		t.Fatalf("expected additive turn/completed codex usage=20000 & remembered window=256000, got: %+v", usageEvs[2])
	}

	if len(compactedEvs) != 1 || !compactedEvs[0].Compacted || compactedEvs[0].Engine != protocol.EngineCodex {
		t.Fatalf("expected 1 context.compacted event for codex, got %+v", compactedEvs)
	}
	if doneEv == nil || doneEv.ContextTokens != 20000 || doneEv.ContextWindow != 256000 {
		t.Fatalf("expected turn.completed with context usage=20000 & window=256000, got %+v", doneEv)
	}
}

func TestAntigravityUsageUpdateAndResultUsage(t *testing.T) {
	stream := strings.Join([]string{
		`{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"agy_1","update":{"sessionUpdate":"usage_update","used":54000,"size":1000000}}}`,
		`{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"agy_1","update":{"sessionUpdate":"usage_update","inputTokens":61000,"outputTokens":900}}}`,
	}, "\n")

	s := &agySession{events: make(chan protocol.AgentEvent, 16)}
	s.readLoop(strings.NewReader(stream))
	evs := drainEvents(s.events)

	if len(evs) != 2 {
		t.Fatalf("expected 2 usage.updated events, got %d (%+v)", len(evs), evs)
	}
	if evs[0].Kind != "usage.updated" || evs[0].Engine != protocol.EngineAntigravity || evs[0].ContextTokens != 54000 || evs[0].ContextWindow != 1000000 {
		t.Fatalf("unexpected ACP used/size usage_update event: %+v", evs[0])
	}
	if evs[1].Kind != "usage.updated" || evs[1].ContextTokens != 61000 || evs[1].OutputTokens != 900 || evs[1].ContextWindow != 1000000 {
		t.Fatalf("unexpected second usage_update event (should inherit remembered 1M window): %+v", evs[1])
	}

	// P0-1: When Used == 0, multi-step cumulative InputTokens + CachedReadTokens must NEVER
	// be treated as current context window occupancy (ctxTok stays 0 to prevent false 100% handoff).
	inTok, outTok, ctxTok, ctxWin := parseAgyPromptUsage(json.RawMessage(`{"usage":{"inputTokens":180000,"cachedReadTokens":250000,"outputTokens":1200}}`), 0)
	if inTok != 180000 || outTok != 1200 || ctxTok != 0 || ctxWin != 200000 {
		t.Fatalf("expected Used=0 cumulative billing to report ctxTok=0, got in=%d out=%d ctx=%d win=%d", inTok, outTok, ctxTok, ctxWin)
	}

	// Explicit Used > 0 reports real occupancy, and Gemini model family defaults to 1,000,000 window.
	_, _, ctxTok2, ctxWin2 := parseAgyPromptUsageWithModel(json.RawMessage(`{"usage":{"used":88000,"inputTokens":400000,"outputTokens":500}}`), "gemini-2.5-pro", 0)
	if ctxTok2 != 88000 || ctxWin2 != 1000000 {
		t.Fatalf("expected real Used=88000 and Gemini 1M window, got ctx=%d win=%d", ctxTok2, ctxWin2)
	}

	// Claude family defaults to 200K; unknown model respects fallbackWindow.
	_, _, ctxTok3, ctxWin3 := parseAgyPromptUsageWithModel(json.RawMessage(`{"usage":{"used":42000}}`), "claude-sonnet-4-5", 1000000)
	if ctxTok3 != 42000 || ctxWin3 != 200000 {
		t.Fatalf("expected Claude family default 200K window, got ctx=%d win=%d", ctxTok3, ctxWin3)
	}
	_, _, ctxTok4, ctxWin4 := parseAgyPromptUsageWithModel(json.RawMessage(`{"usage":{"used":42000}}`), "custom-model", 512000)
	if ctxTok4 != 42000 || ctxWin4 != 512000 {
		t.Fatalf("expected unknown model to respect fallbackWindow=512000, got ctx=%d win=%d", ctxTok4, ctxWin4)
	}
}

func TestProtocolContextHealthJSON(t *testing.T) {
	h := protocol.ContextHealth{
		ThreadID:          "thr_1",
		AgentID:           "agt_1",
		Engine:            protocol.EngineClaude,
		ContextTokens:     120000,
		ContextWindow:     200000,
		UsedPercent:       60.0,
		Estimated:         false,
		EpochNum:          2,
		AutoHandoff:       true,
		SoftThreshold:     70,
		HardThreshold:     85,
		LockedCount:       3,
		TotalMemoryCount:  9,
		CompactionRescues: 1,
		UpdatedAt:         1700000000000,
	}
	raw, err := json.Marshal(h)
	if err != nil {
		t.Fatalf("marshal ContextHealth: %v", err)
	}
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatalf("unmarshal ContextHealth: %v", err)
	}
	for _, key := range []string{
		"threadId", "agentId", "engine", "contextTokens", "contextWindow",
		"usedPercent", "estimated", "epochNum", "autoHandoff", "softThreshold",
		"hardThreshold", "lockedCount", "totalMemoryCount", "compactionRescues", "updatedAt",
	} {
		if _, ok := m[key]; !ok {
			t.Errorf("missing expected JSON key %q in %s", key, string(raw))
		}
	}
}

func TestClaudeSendPromptClearsLastAssistantUsage(t *testing.T) {
	inR, inW := io.Pipe()
	defer inR.Close()
	go func() { _, _ = io.Copy(io.Discard, inR) }()

	s := &claudeSession{
		driver: NewClaudeDriver(),
		stdin:  inW,
		events: make(chan protocol.AgentEvent, 16),
		done:   make(chan struct{}),
	}
	s.lastAssistantContextTokens.Store(45000)
	s.lastContextWindow.Store(1000000)

	if err := s.SendPrompt(context.Background(), "hello"); err != nil {
		t.Fatalf("SendPrompt: %v", err)
	}
	if got := s.lastAssistantContextTokens.Load(); got != 0 {
		t.Fatalf("expected SendPrompt to clear lastAssistantContextTokens, got %d", got)
	}
	if got := s.lastContextWindow.Load(); got != 1000000 {
		t.Fatalf("expected SendPrompt to preserve lastContextWindow=1000000, got %d", got)
	}

	// Result-only turn with no assistant.usage must fall back to result.usage while retaining 1M window.
	stream := `{"type":"result","subtype":"success","is_error":false,"result":"ok","usage":{"input_tokens":1000,"cache_read_input_tokens":11000,"cache_creation_input_tokens":500,"output_tokens":200}}` + "\n"
	s.readLoop(strings.NewReader(stream))
	evs := drainEvents(s.events)
	var found bool
	for _, ev := range evs {
		if ev.Kind == "turn.completed" {
			found = true
			if ev.ContextTokens != 12500 || ev.ContextWindow != 1000000 {
				t.Fatalf("expected fallback result.usage=12500 on 1M window, got %+v", ev)
			}
		}
	}
	if !found {
		t.Fatalf("missing turn.completed event: %+v", evs)
	}
}

func TestAntigravitySessionLoadGemini1MWindow(t *testing.T) {
	clientInR, clientInW := io.Pipe()
	serverOutR, serverOutW := io.Pipe()

	s := &agySession{
		stdin:  clientInW,
		events: make(chan protocol.AgentEvent, 16),
		done:   make(chan struct{}),
	}
	go s.readLoop(serverOutR)

	serverDone := make(chan struct{})
	go func() {
		defer close(serverDone)
		defer serverOutW.Close()
		sc := bufio.NewScanner(clientInR)
		if sc.Scan() {
			var req struct {
				ID     int64  `json:"id"`
				Method string `json:"method"`
			}
			if err := json.Unmarshal(sc.Bytes(), &req); err == nil && req.Method == "session/load" {
				resp := `{"jsonrpc":"2.0","id":1,"result":{"models":{"currentModelId":"gemini-2.5-pro"}}}` + "\n"
				_, _ = io.WriteString(serverOutW, resp)
				upd := `{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"agy_resume_1","update":{"sessionUpdate":"usage_update","inputTokens":75000,"outputTokens":400}}}` + "\n"
				_, _ = io.WriteString(serverOutW, upd)
			}
		}
	}()

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if err := s.loadSession(ctx, "agy_resume_1", "/tmp", nil); err != nil {
		t.Fatalf("loadSession failed: %v", err)
	}
	if got := s.lastContextWindow.Load(); got != 1000000 {
		t.Fatalf("expected session/load Gemini model to init lastContextWindow=1000000, got %d", got)
	}
	_ = clientInW.Close()
	<-serverDone
	evs := drainEvents(s.events)
	if len(evs) != 1 || evs[0].Kind != "usage.updated" || evs[0].ContextTokens != 75000 || evs[0].ContextWindow != 1000000 {
		t.Fatalf("expected usage_update after session/load to inherit 1M window, got %+v", evs)
	}
}

func TestDriversEmitCriticalEventsUnderBackpressure(t *testing.T) {
	type emitter interface {
		emit(protocol.AgentEvent)
		Events() <-chan protocol.AgentEvent
		Close() error
	}

	cases := []struct {
		name string
		s    emitter
	}{
		{"claude", &claudeSession{events: make(chan protocol.AgentEvent, 1), done: make(chan struct{})}},
		{"codex", &codexSession{events: make(chan protocol.AgentEvent, 1), done: make(chan struct{})}},
		{"antigravity", &agySession{events: make(chan protocol.AgentEvent, 1), done: make(chan struct{})}},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			// Fill buffer and confirm streaming delta drops non-blockingly.
			tc.s.emit(protocol.AgentEvent{Kind: "message.delta", Delta: "chunk1"})
			tc.s.emit(protocol.AgentEvent{Kind: "message.delta", Delta: "dropped"})

			// Critical context.compacted waits briefly and delivers once consumer drains.
			delivered := make(chan struct{})
			go func() {
				tc.s.emit(protocol.AgentEvent{Kind: "context.compacted", Compacted: true})
				close(delivered)
			}()
			time.Sleep(25 * time.Millisecond)
			first := <-tc.s.Events()
			if first.Kind != "message.delta" {
				t.Fatalf("expected first event message.delta, got %+v", first)
			}
			select {
			case <-delivered:
			case <-time.After(500 * time.Millisecond):
				t.Fatalf("critical context.compacted emit did not complete after drain")
			}
			second := <-tc.s.Events()
			if second.Kind != "context.compacted" {
				t.Fatalf("expected delivered context.compacted event, got %+v", second)
			}

			// Critical turn.completed unblocks promptly when Close() closes s.done.
			tc.s.emit(protocol.AgentEvent{Kind: "message.delta", Delta: "fill"})
			unblocked := make(chan struct{})
			start := time.Now()
			go func() {
				tc.s.emit(protocol.AgentEvent{Kind: "turn.completed", Status: "completed"})
				close(unblocked)
			}()
			time.Sleep(15 * time.Millisecond)
			_ = tc.s.Close()
			select {
			case <-unblocked:
				if elapsed := time.Since(start); elapsed >= 180*time.Millisecond {
					t.Fatalf("expected Close() to unblock critical emit promptly, took %v", elapsed)
				}
			case <-time.After(500 * time.Millisecond):
				t.Fatalf("critical turn.completed emit remained blocked after Close()")
			}
		})
	}
}
