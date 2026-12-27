package driver

import (
	"context"
	"encoding/json"
	"io"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

type nopWriteCloser struct {
	io.Writer
}

func (nopWriteCloser) Close() error { return nil }

func TestAgyLoadSessionSuppressesHistoryReplay(t *testing.T) {
	inR, inW := io.Pipe()
	outR, outW := io.Pipe()
	defer inR.Close()
	defer inW.Close()
	defer outR.Close()
	defer outW.Close()

	s := &agySession{
		stdin:  nopWriteCloser{Writer: inW},
		events: make(chan protocol.AgentEvent, 32),
		done:   make(chan struct{}),
	}
	go s.readLoop(outR)

	// Fake ACP subprocess: responds to session/load by replaying historical
	// message/thought/tool/usage chunks before sending the RPC result, then
	// streams a live update once session/load finishes.
	serverDone := make(chan struct{})
	go func() {
		defer close(serverDone)
		dec := json.NewDecoder(inR)
		var req struct {
			ID     int64  `json:"id"`
			Method string `json:"method"`
		}
		if err := dec.Decode(&req); err != nil {
			return
		}
		enc := json.NewEncoder(outW)
		_ = enc.Encode(map[string]any{
			"jsonrpc": "2.0",
			"method":  "session/update",
			"params": map[string]any{
				"update": map[string]any{
					"sessionUpdate": "agent_message_chunk",
					"content":       map[string]any{"type": "text", "text": "OLD_HISTORICAL_REPLY @MuseDesk 负责人"},
				},
			},
		})
		_ = enc.Encode(map[string]any{
			"jsonrpc": "2.0",
			"method":  "session/update",
			"params": map[string]any{
				"update": map[string]any{
					"sessionUpdate": "tool_call",
					"toolCallId":    "old-tool-1",
					"title":         "old read_file",
				},
			},
		})
		_ = enc.Encode(map[string]any{
			"jsonrpc": "2.0",
			"method":  "session/update",
			"params": map[string]any{
				"update": map[string]any{
					"sessionUpdate": "usage_update",
					"used":          42000,
					"size":          1000000,
				},
			},
		})
		_ = enc.Encode(map[string]any{
			"jsonrpc": "2.0",
			"id":      req.ID,
			"result":  map[string]any{"sessionId": "resumed-1"},
		})
	}()

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := s.loadSession(ctx, "resumed-1", "/tmp", nil); err != nil {
		t.Fatalf("loadSession failed: %v", err)
	}
	<-serverDone

	if got := s.lastContextWindow.Load(); got != 1000000 {
		t.Fatalf("expected lastContextWindow=1000000 preserved from replay, got %d", got)
	}

	// Ensure zero replayed events leaked into s.events during loadSession.
	select {
	case leaked := <-s.events:
		t.Fatalf("unexpected replayed event leaked during session/load: %+v", leaked)
	default:
	}

	// Now emit a live message chunk after loadSession has returned; it must pass through.
	enc := json.NewEncoder(outW)
	if err := enc.Encode(map[string]any{
		"jsonrpc": "2.0",
		"method":  "session/update",
		"params": map[string]any{
			"update": map[string]any{
				"sessionUpdate": "agent_message_chunk",
				"content":       map[string]any{"type": "text", "text": "LIVE_NEW_REPLY"},
			},
		},
	}); err != nil {
		t.Fatalf("encode live update: %v", err)
	}

	select {
	case ev := <-s.events:
		if ev.Kind != "message.delta" || ev.Delta != "LIVE_NEW_REPLY" {
			t.Fatalf("unexpected live event: %+v", ev)
		}
	case <-time.After(2 * time.Second):
		t.Fatalf("timed out waiting for live message.delta")
	}

	_ = outW.Close()
}
