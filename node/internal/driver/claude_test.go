package driver

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func collectUntilTurnCompleted(t *testing.T, ch <-chan protocol.AgentEvent, timeout time.Duration) []protocol.AgentEvent {
	t.Helper()
	var out []protocol.AgentEvent
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	for {
		select {
		case ev, ok := <-ch:
			if !ok {
				t.Fatalf("event channel closed before turn.completed; collected=%+v", out)
			}
			out = append(out, ev)
			if ev.Kind == "turn.completed" {
				return out
			}
		case <-timer.C:
			t.Fatalf("timed out waiting for turn.completed; collected=%+v", out)
		}
	}
}

func TestClaudeSessionTurnIDConsistencyAndToolResult(t *testing.T) {
	inR, inW := io.Pipe()
	outR, outW := io.Pipe()
	defer inR.Close()
	defer outW.Close()

	drv := NewClaudeDriver()
	sess := NewClaudePipeSession(drv, inW, outR, SessionOptions{})
	defer sess.Close()

	// Concurrently read NativeID while readLoop updates session_id to verify -race cleanliness.
	stopReader := make(chan struct{})
	var readerWG sync.WaitGroup
	readerWG.Add(1)
	go func() {
		defer readerWG.Done()
		for {
			select {
			case <-stopReader:
				return
			default:
				_ = sess.NativeID()
				time.Sleep(1 * time.Millisecond)
			}
		}
	}()
	defer func() {
		close(stopReader)
		readerWG.Wait()
	}()

	// Mock Claude CLI reading stdin JSON lines and replying over stdout stream-json.
	go func() {
		sc := bufio.NewScanner(inR)
		turn := 0
		for sc.Scan() {
			turn++
			switch turn {
			case 1:
				lines := []string{
					`{"type":"assistant","session_id":"sess_claude_001","message":{"content":[{"type":"tool_use","id":"toolu_1","name":"Bash","input":{"command":"go   test   ./..."}},{"type":"tool_use","id":"toolu_2","name":"Read","input":{"file_path":"/repo/node/internal/driver/claude.go"}}]}}`,
					`{"type":"user","session_id":"sess_claude_001","message":{"content":[{"type":"tool_result","tool_use_id":"toolu_1","is_error":false,"content":"ok"},{"type":"tool_result","tool_use_id":"toolu_2","is_error":true,"content":"permission denied"}]}}`,
					`{"type":"assistant","session_id":"sess_claude_001","message":{"content":[{"type":"text","text":"First turn reply"}]}}`,
					`{"type":"result","session_id":"sess_claude_001","is_error":false,"result":"done"}`,
				}
				for _, line := range lines {
					_, _ = io.WriteString(outW, line+"\n")
				}
			case 2:
				lines := []string{
					`{"type":"assistant","session_id":"sess_claude_002","message":{"content":[{"type":"tool_use","id":"toolu_3","name":"Grep","input":{"pattern":"activeTurnID"}}]}}`,
					`{"type":"user","session_id":"sess_claude_002","message":{"content":[{"type":"tool_result","tool_use_id":"toolu_3","is_error":false,"content":"matched"}]}}`,
					`{"type":"assistant","session_id":"sess_claude_002","message":{"content":[{"type":"text","text":"Second turn reply"}]}}`,
					`{"type":"result","session_id":"sess_claude_002","is_error":false,"result":"done"}`,
				}
				for _, line := range lines {
					_, _ = io.WriteString(outW, line+"\n")
				}
			}
		}
	}()

	// Turn 1
	if err := sess.SendPrompt(context.Background(), "run checks"); err != nil {
		t.Fatalf("SendPrompt turn 1 failed: %v", err)
	}
	evs1 := collectUntilTurnCompleted(t, sess.Events(), 3*time.Second)

	var started1, completed1 string
	toolStarted := map[string]protocol.AgentEvent{}
	toolCompleted := map[string]protocol.AgentEvent{}
	for _, ev := range evs1 {
		switch ev.Kind {
		case "turn.started":
			started1 = ev.TurnID
		case "turn.completed":
			completed1 = ev.TurnID
		case "tool.started":
			toolStarted[ev.CallID] = ev
		case "tool.completed":
			toolCompleted[ev.CallID] = ev
		}
	}
	if started1 == "" || completed1 == "" || started1 != completed1 {
		t.Fatalf("turn 1 TurnID mismatch: started=%q completed=%q", started1, completed1)
	}
	if toolStarted["toolu_1"].Summary != "Bash: go test ./..." {
		t.Fatalf("unexpected Bash summary: %q", toolStarted["toolu_1"].Summary)
	}
	if toolStarted["toolu_2"].Summary != "Read: claude.go" {
		t.Fatalf("unexpected Read summary: %q", toolStarted["toolu_2"].Summary)
	}
	tc1, ok1 := toolCompleted["toolu_1"]
	if !ok1 || tc1.OK == nil || !*tc1.OK {
		t.Fatalf("expected toolu_1 tool.completed ok=true, got %+v", tc1)
	}
	tc2, ok2 := toolCompleted["toolu_2"]
	if !ok2 || tc2.OK == nil || *tc2.OK {
		t.Fatalf("expected toolu_2 tool.completed ok=false, got %+v", tc2)
	}

	// Ensure distinct timestamp for Turn 2
	time.Sleep(2 * time.Millisecond)

	// Turn 2
	if err := sess.SendPrompt(context.Background(), "search code"); err != nil {
		t.Fatalf("SendPrompt turn 2 failed: %v", err)
	}
	evs2 := collectUntilTurnCompleted(t, sess.Events(), 3*time.Second)

	var started2, completed2 string
	var sawGrepSummary string
	var sawTool3OK bool
	for _, ev := range evs2 {
		switch ev.Kind {
		case "turn.started":
			started2 = ev.TurnID
		case "turn.completed":
			completed2 = ev.TurnID
		case "tool.started":
			if ev.CallID == "toolu_3" {
				sawGrepSummary = ev.Summary
			}
		case "tool.completed":
			if ev.CallID == "toolu_3" && ev.OK != nil && *ev.OK {
				sawTool3OK = true
			}
		}
	}
	if started2 == "" || completed2 == "" || started2 != completed2 {
		t.Fatalf("turn 2 TurnID mismatch: started=%q completed=%q", started2, completed2)
	}
	if started1 == started2 {
		t.Fatalf("expected distinct TurnIDs across turns, both were %q", started1)
	}
	if sawGrepSummary != "Grep: activeTurnID" {
		t.Fatalf("unexpected Grep summary: %q", sawGrepSummary)
	}
	if !sawTool3OK {
		t.Fatalf("expected toolu_3 tool.completed ok=true")
	}
	if got := sess.NativeID(); got != "sess_claude_002" {
		t.Fatalf("expected NativeID sess_claude_002, got %q", got)
	}
}

type failingWriteCloser struct {
	err error
}

func (f failingWriteCloser) Write(_ []byte) (int, error) { return 0, f.err }
func (f failingWriteCloser) Close() error                { return nil }

func TestClaudeSessionWriteErrorClearsActiveTurnID(t *testing.T) {
	outR, outW := io.Pipe()
	defer outW.Close()

	s := &claudeSession{
		driver: NewClaudeDriver(),
		stdin:  failingWriteCloser{err: errors.New("broken pipe")},
		events: make(chan protocol.AgentEvent, 16),
		done:   make(chan struct{}),
	}
	go s.readLoop(outR)
	defer s.Close()

	err := s.SendPrompt(context.Background(), "hello")
	if err == nil || !strings.Contains(err.Error(), "broken pipe") {
		t.Fatalf("expected broken pipe error, got %v", err)
	}

	s.turnMu.Lock()
	leftover := s.activeTurnID
	s.turnMu.Unlock()
	if leftover != "" {
		t.Fatalf("expected activeTurnID to be cleared after write failure, got %q", leftover)
	}

	// Verify tool summary truncation & fallback edge cases
	longCmd := strings.Repeat("a", 120)
	summary := formatClaudeToolSummary("Bash", map[string]any{"command": longCmd})
	if !strings.HasPrefix(summary, "Bash: ") || len([]rune(strings.TrimPrefix(summary, "Bash: "))) != 80 {
		t.Fatalf("expected 80-rune truncated Bash summary, got %q", summary)
	}
	if got := formatClaudeToolSummary("CustomTool", map[string]any{"foo": "bar"}); got != "CustomTool" {
		t.Fatalf("expected fallback tool name, got %q", got)
	}
	var raw map[string]any
	_ = json.Unmarshal([]byte(`{"url":"https://musedesk.cc/docs"}`), &raw)
	if got := formatClaudeToolSummary("WebFetch", raw); got != "WebFetch: https://musedesk.cc/docs" {
		t.Fatalf("unexpected WebFetch summary: %q", got)
	}
}
