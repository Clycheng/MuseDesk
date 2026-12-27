package driver

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestFormatInitialPrompt(t *testing.T) {
	t.Run("system append only (isolated genesis)", func(t *testing.T) {
		got := formatInitialPrompt("You are Cangjie. Return JSON.", "", "Build a reviewer")
		if !strings.Contains(got, "<system_instructions>\nYou are Cangjie. Return JSON.\n</system_instructions>") {
			t.Fatalf("expected system_instructions wrapper, got %q", got)
		}
		if !strings.HasSuffix(got, "\n\nBuild a reviewer") {
			t.Fatalf("expected user prompt suffix, got %q", got)
		}
	})

	t.Run("bootstrap already embeds system append avoids duplication", func(t *testing.T) {
		primer := "## MuseDesk Global Session Engine\nRule 1"
		boot := "<agent_identity>Lead</agent_identity>\n\n" + primer + "\n\n## Recent"
		got := formatInitialPrompt(primer, boot, "hello")
		if strings.Count(got, primer) != 1 {
			t.Fatalf("expected primer once without duplication, count=%d got=%q", strings.Count(got, primer), got)
		}
		if strings.Contains(got, "<system_instructions>") {
			t.Fatalf("unexpected redundant system_instructions block: %q", got)
		}
	})

	t.Run("distinct system append and bootstrap both preserved", func(t *testing.T) {
		got := formatInitialPrompt("Strict JSON schema", "Workspace memory", "go")
		if !strings.Contains(got, "<system_instructions>\nStrict JSON schema\n</system_instructions>") ||
			!strings.Contains(got, "<shared_context>\nWorkspace memory\n</shared_context>") {
			t.Fatalf("expected both system_instructions and shared_context, got %q", got)
		}
	})
}

func TestBoundedTailBufferConcurrencyAndTruncation(t *testing.T) {
	buf := newBoundedTailBuffer(32)
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, _ = buf.Write([]byte("line1\nline2\nerror: auth expired\n"))
		}()
	}
	wg.Wait()
	summary := buf.TailSummary(60)
	if !strings.Contains(summary, "error: auth expired") {
		t.Fatalf("expected tail summary to contain error line, got %q", summary)
	}
}

type writeCaptureCloser struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (w *writeCaptureCloser) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.buf.Write(p)
}
func (w *writeCaptureCloser) Close() error { return nil }
func (w *writeCaptureCloser) String() string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.buf.String()
}

func TestCodexAndAgySessionsInjectSystemAppendOnFirstPrompt(t *testing.T) {
	t.Run("codexSession injects SystemAppend once", func(t *testing.T) {
		inR, inW := io.Pipe()
		outR, outW := io.Pipe()
		defer inR.Close()
		defer outR.Close()

		var capturedPrompts []string
		var mu sync.Mutex
		go func() {
			dec := json.NewDecoder(inR)
			enc := json.NewEncoder(outW)
			for {
				var req struct {
					ID     int64 `json:"id"`
					Method string `json:"method"`
					Params struct {
						Input []struct {
							Text string `json:"text"`
						} `json:"input"`
					} `json:"params"`
				}
				if err := dec.Decode(&req); err != nil {
					_ = outW.Close()
					return
				}
				if req.Method == "turn/start" && len(req.Params.Input) > 0 {
					mu.Lock()
					capturedPrompts = append(capturedPrompts, req.Params.Input[0].Text)
					mu.Unlock()
					_ = enc.Encode(map[string]any{
						"jsonrpc": "2.0",
						"id":      req.ID,
						"result":  map[string]any{"turn": map[string]any{"id": "turn_1"}},
					})
				}
			}
		}()

		s := &codexSession{
			driver:       NewCodexDriver(),
			stdin:        inW,
			events:       make(chan protocol.AgentEvent, 16),
			done:         make(chan struct{}),
			threadID:     "thr_test",
			systemAppend: "SYSTEM_SCHEMA_XYZ",
		}
		go s.readLoop(outR)
		defer s.Close()

		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		if err := s.SendPrompt(ctx, "USER_TURN_1"); err != nil {
			t.Fatalf("first SendPrompt failed: %v", err)
		}
		if err := s.SendPrompt(ctx, "USER_TURN_2"); err != nil {
			t.Fatalf("second SendPrompt failed: %v", err)
		}

		mu.Lock()
		defer mu.Unlock()
		if len(capturedPrompts) != 2 {
			t.Fatalf("expected 2 captured prompts, got %d", len(capturedPrompts))
		}
		if !strings.Contains(capturedPrompts[0], "SYSTEM_SCHEMA_XYZ") || !strings.Contains(capturedPrompts[0], "USER_TURN_1") {
			t.Fatalf("expected SystemAppend injected in turn 1, got %q", capturedPrompts[0])
		}
		if strings.Contains(capturedPrompts[1], "SYSTEM_SCHEMA_XYZ") || capturedPrompts[1] != "USER_TURN_2" {
			t.Fatalf("expected SystemAppend NOT repeated in turn 2, got %q", capturedPrompts[1])
		}
	})

	t.Run("agySession injects SystemAppend once", func(t *testing.T) {
		inR, inW := io.Pipe()
		outR, outW := io.Pipe()
		defer inR.Close()
		defer outR.Close()

		gotCh := make(chan string, 2)
		go func() {
			dec := json.NewDecoder(inR)
			enc := json.NewEncoder(outW)
			for {
				var req struct {
					ID     int64  `json:"id"`
					Method string `json:"method"`
					Params struct {
						Prompt []struct {
							Text string `json:"text"`
						} `json:"prompt"`
					} `json:"params"`
				}
				if err := dec.Decode(&req); err != nil {
					_ = outW.Close()
					return
				}
				if req.Method == "session/prompt" && len(req.Params.Prompt) > 0 {
					gotCh <- req.Params.Prompt[0].Text
					_ = enc.Encode(map[string]any{
						"jsonrpc": "2.0",
						"id":      req.ID,
						"result":  map[string]any{"stopReason": "end_turn"},
					})
				}
			}
		}()

		s := &agySession{
			driver:       NewAntigravityDriver(),
			stdin:        inW,
			events:       make(chan protocol.AgentEvent, 16),
			done:         make(chan struct{}),
			sessionID:    "agy_sess_test",
			systemAppend: "AGY_SYSTEM_SCHEMA_ABC",
		}
		go s.readLoop(outR)
		defer s.Close()

		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		if err := s.SendPrompt(ctx, "FIRST_PROMPT"); err != nil {
			t.Fatalf("agy SendPrompt failed: %v", err)
		}
		select {
		case sent := <-gotCh:
			if !strings.Contains(sent, "AGY_SYSTEM_SCHEMA_ABC") || !strings.Contains(sent, "FIRST_PROMPT") {
				t.Fatalf("expected SystemAppend injected in agy turn 1, got %q", sent)
			}
		case <-ctx.Done():
			t.Fatal("timed out waiting for agy session/prompt")
		}
	})
}

func TestCodexReadLoopSurfacesTurnCompletedErrorMessage(t *testing.T) {
	pr, pw := io.Pipe()
	s := &codexSession{
		driver: NewCodexDriver(),
		events: make(chan protocol.AgentEvent, 8),
		done:   make(chan struct{}),
	}
	go s.readLoop(pr)
	defer s.Close()

	_, _ = pw.Write([]byte(`{"jsonrpc":"2.0","method":"turn/completed","params":{"turn":{"id":"turn_err_1","status":"failed","error":{"message":"usage limit reached"}}}}` + "\n"))
	_ = pw.Close()

	select {
	case ev := <-s.Events():
		if ev.Kind != "turn.completed" || ev.Status != "failed" || ev.Message != "usage limit reached" {
			t.Fatalf("expected failed turn.completed with error message, got %+v", ev)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for turn.completed event")
	}
}
