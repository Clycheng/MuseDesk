package orchestrator

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

type claudePipeDriver struct {
	sess driver.EngineSession
}

func (d *claudePipeDriver) ID() protocol.EngineID { return protocol.EngineClaude }
func (d *claudePipeDriver) Detect(_ context.Context) (protocol.EngineStatus, error) {
	return protocol.EngineStatus{Engine: protocol.EngineClaude, Installed: true, LoggedIn: true}, nil
}
func (d *claudePipeDriver) Quota(_ context.Context) (*protocol.EngineQuota, error) {
	return &protocol.EngineQuota{Engine: protocol.EngineClaude, LoggedIn: true}, nil
}
func (d *claudePipeDriver) OpenSession(_ context.Context, _ driver.SessionOptions) (driver.EngineSession, error) {
	return d.sess, nil
}

// TestClaudeCodeQueueDrainsAutomaticallyAfterTurnCompleted exercises the REAL claudeSession
// (SendPrompt + readLoop) wired into Orchestrator to prove TurnID consistency closes Turn 1
// immediately and drains queued message #2 automatically without manual preemption.
func TestClaudeCodeQueueDrainsAutomaticallyAfterTurnCompleted(t *testing.T) {
	tmp := t.TempDir()
	ws := filepath.Join(tmp, "proj")

	inR, inW := io.Pipe()
	outR, outW := io.Pipe()
	defer inR.Close()
	defer outW.Close()

	claudeSess := driver.NewClaudePipeSession(driver.NewClaudeDriver(), inW, outR, driver.SessionOptions{})
	defer claudeSess.Close()

	turn1Gate := make(chan struct{})
	var promptsMu sync.Mutex
	var seenPrompts []string

	// Simulated Claude Code CLI process speaking stream-json over the pipes.
	go func() {
		sc := bufio.NewScanner(inR)
		turn := 0
		for sc.Scan() {
			turn++
			var frame struct {
				Message struct {
					Content any `json:"content"`
				} `json:"message"`
			}
			_ = json.Unmarshal(sc.Bytes(), &frame)
			promptsMu.Lock()
			seenPrompts = append(seenPrompts, fmt.Sprint(frame.Message.Content))
			promptsMu.Unlock()

			if turn == 1 {
				_, _ = io.WriteString(outW, `{"type":"assistant","session_id":"claude_q_1","message":{"content":[{"type":"tool_use","id":"tu_q1","name":"Read","input":{"file_path":"/tmp/readme.md"}}]}}`+"\n")
				<-turn1Gate
				_, _ = io.WriteString(outW, `{"type":"user","session_id":"claude_q_1","message":{"content":[{"type":"tool_result","tool_use_id":"tu_q1","is_error":false,"content":"ok"}]}}`+"\n")
				_, _ = io.WriteString(outW, `{"type":"assistant","session_id":"claude_q_1","message":{"content":[{"type":"text","text":"claude-reply-1"}]}}`+"\n")
				_, _ = io.WriteString(outW, `{"type":"result","session_id":"claude_q_1","is_error":false,"result":"ok"}`+"\n")
			} else {
				_, _ = io.WriteString(outW, `{"type":"assistant","session_id":"claude_q_1","message":{"content":[{"type":"text","text":"claude-reply-2"}]}}`+"\n")
				_, _ = io.WriteString(outW, `{"type":"result","session_id":"claude_q_1","is_error":false,"result":"ok"}`+"\n")
			}
		}
	}()

	var evMu sync.Mutex
	var envelopes []protocol.Envelope
	orch := New("hst_claude", filepath.Join(tmp, "data"), ws, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &claudePipeDriver{sess: claudeSess},
	}, nil, func(env protocol.Envelope) {
		evMu.Lock()
		envelopes = append(envelopes, env)
		evMu.Unlock()
	})
	orch.SetNodeVersion("0.5.9")
	defer orch.Close()

	a := orch.CreateAgent("Claude 工程师", "全栈", protocol.EngineClaude, ws)
	tid := "dm-" + a.ID

	// 1. Enqueue message #1 (starts Turn 1 and pauses at turn1Gate)
	orch.EnqueueUserMessage(context.Background(), tid, "first claude task", SendOptions{})

	// Wait until Turn 1 reaches the simulated Claude CLI
	waitForPrompt := func(want int) {
		t.Helper()
		deadline := time.Now().Add(4 * time.Second)
		for time.Now().Before(deadline) {
			promptsMu.Lock()
			n := len(seenPrompts)
			promptsMu.Unlock()
			if n >= want {
				return
			}
			time.Sleep(15 * time.Millisecond)
		}
		t.Fatalf("timed out waiting for %d prompts", want)
	}
	waitForPrompt(1)

	// 2. Enqueue message #2 while Turn 1 is still active -> parked in queue
	orch.EnqueueUserMessage(context.Background(), tid, "second queued task", SendOptions{})
	if q := orch.snapshotAllQueues()[tid]; len(q) != 1 {
		t.Fatalf("expected 1 queued message while Turn 1 is active, got %d", len(q))
	}

	// 3. Release Turn 1 -> real claudeSession emits turn.completed with matching TurnID,
	// Orchestrator finalizes Turn 1 and automatically drains message #2 into Turn 2!
	close(turn1Gate)
	waitForPrompt(2)

	// Wait for both assistant replies to persist and queue + liveTurns to become empty
	deadline := time.Now().Add(4 * time.Second)
	for time.Now().Before(deadline) {
		th := orch.getThread(tid)
		orch.mu.Lock()
		_, hasLive := orch.liveTurns[tid]
		orch.mu.Unlock()
		if th != nil && !hasLive && len(orch.snapshotAllQueues()[tid]) == 0 {
			hasR1, hasR2 := false, false
			for _, m := range th.Messages {
				if m.Text == "claude-reply-1" {
					hasR1 = true
				}
				if m.Text == "claude-reply-2" {
					hasR2 = true
				}
			}
			if hasR1 && hasR2 {
				break
			}
		}
		time.Sleep(20 * time.Millisecond)
	}

	th := orch.getThread(tid)
	if th == nil {
		t.Fatalf("thread not found")
	}
	r1Idx, m2Idx, r2Idx := -1, -1, -1
	var r1Steps string
	for i, m := range th.Messages {
		switch m.Text {
		case "claude-reply-1":
			r1Idx = i
			r1Steps = m.Steps
		case "second queued task":
			m2Idx = i
		case "claude-reply-2":
			r2Idx = i
		}
	}
	if r1Idx < 0 || m2Idx < 0 || r2Idx < 0 || !(r1Idx < m2Idx && m2Idx < r2Idx) {
		t.Fatalf("expected strict order reply-1 < msg-2 < reply-2, got r1=%d m2=%d r2=%d msgs=%+v", r1Idx, m2Idx, r2Idx, th.Messages)
	}
	if !strings.Contains(r1Steps, `"status":"done"`) || !strings.Contains(r1Steps, "Read: readme.md") {
		t.Fatalf("expected tool step completed with Read summary, got steps=%s", r1Steps)
	}

	// Also verify sendHostCapabilities attaches nodeVersion
	orch.sendHostCapabilities([]protocol.EngineStatus{{Engine: protocol.EngineClaude, Installed: true, LoggedIn: true}})
	evMu.Lock()
	foundNV := false
	for _, env := range envelopes {
		if env.Type == "host.capabilities" && env.Body["nodeVersion"] == "0.5.9" {
			foundNV = true
			break
		}
	}
	evMu.Unlock()
	if !foundNV {
		t.Fatalf("expected host.capabilities envelope to include nodeVersion 0.5.9")
	}
}
