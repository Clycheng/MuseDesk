package driver

import (
	"context"
	"encoding/json"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

// TestAgyCanceledTurnDoesNotEmitContextCanceledOrPoisonNextTurn verifies that
// canceling an in-flight ACP session/prompt never emits a spurious "context canceled"
// error event and never leaves stale turn.completed events that poison the next turn.
func TestAgyCanceledTurnDoesNotEmitContextCanceledOrPoisonNextTurn(t *testing.T) {
	prIn, pwIn := io.Pipe()
	prOut, pwOut := io.Pipe()
	defer prIn.Close()
	defer pwIn.Close()
	defer prOut.Close()
	defer pwOut.Close()

	s := &agySession{
		driver:    NewAntigravityDriver(),
		stdin:     pwIn,
		events:    make(chan protocol.AgentEvent, 1024),
		done:      make(chan struct{}),
		sessionID: "sess_cancel_test",
	}
	go s.readLoop(prOut)

	// Fake ACP server: never responds to prompt #1; responds cleanly to prompt #2.
	promptCount := 0
	go func() {
		dec := json.NewDecoder(prIn)
		for {
			var req struct {
				ID     int64  `json:"id"`
				Method string `json:"method"`
			}
			if err := dec.Decode(&req); err != nil {
				return
			}
			if req.Method == "session/prompt" {
				promptCount++
				if promptCount == 2 {
					_, _ = pwOut.Write([]byte(`{"jsonrpc":"2.0","method":"session/update","params":{"update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"Turn 2 complete"}}}}` + "\n"))
					resp, _ := json.Marshal(map[string]any{
						"jsonrpc": "2.0",
						"id":      req.ID,
						"result":  map[string]any{"stopReason": "end_turn"},
					})
					_, _ = pwOut.Write(append(resp, '\n'))
				}
			}
		}
	}()

	// 1. Start Turn #1 and cancel it immediately without consuming s.events.
	ctx1, cancel1 := context.WithCancel(context.Background())
	if err := s.SendPrompt(ctx1, "turn-1"); err != nil {
		t.Fatalf("SendPrompt 1 failed: %v", err)
	}
	time.Sleep(25 * time.Millisecond)
	cancel1()
	time.Sleep(60 * time.Millisecond)

	// 2. Start Turn #2 on the same session: stale Turn #1 events must be drained and
	// zero "context canceled" errors may appear.
	if err := s.SendPrompt(context.Background(), "turn-2"); err != nil {
		t.Fatalf("SendPrompt 2 failed: %v", err)
	}

	var gotText strings.Builder
	completed := false
	deadline := time.After(3 * time.Second)
	for !completed {
		select {
		case ev := <-s.Events():
			if ev.Kind == "error" {
				t.Fatalf("unexpected error event on Turn 2: code=%s msg=%s", ev.Code, ev.Message)
			}
			if ev.Kind == "message.delta" {
				gotText.WriteString(ev.Delta)
			}
			if ev.Kind == "turn.completed" {
				if ev.Status != "completed" {
					t.Fatalf("expected Turn 2 status=completed, got %q", ev.Status)
				}
				completed = true
			}
		case <-deadline:
			t.Fatal("timed out waiting for Turn 2 completion")
		}
	}

	if gotText.String() != "Turn 2 complete" {
		t.Fatalf("expected Turn 2 reply 'Turn 2 complete', got %q", gotText.String())
	}
}

// TestAgyEmitDoesNotDropMessageDeltasUnderBurst verifies that a burst of 1500
// message.delta chunks never silently drops text when the consumer drains slightly slower.
func TestAgyEmitDoesNotDropMessageDeltasUnderBurst(t *testing.T) {
	s := &agySession{
		driver: NewAntigravityDriver(),
		events: make(chan protocol.AgentEvent, 1024),
		done:   make(chan struct{}),
	}

	const total = 1500
	go func() {
		for i := 0; i < total; i++ {
			s.emit(protocol.AgentEvent{Kind: "message.delta", Delta: "x"})
		}
		s.closeEvents()
	}()

	time.Sleep(20 * time.Millisecond) // let buffer fill past 1024
	count := 0
	for ev := range s.Events() {
		if ev.Kind == "message.delta" {
			count++
		}
	}
	if count != total {
		t.Fatalf("expected all %d message.delta events preserved, got %d (dropped %d)", total, count, total-count)
	}
}
