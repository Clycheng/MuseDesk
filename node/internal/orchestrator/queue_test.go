package orchestrator

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

type slowBurstSession struct {
	id         string
	events     chan protocol.AgentEvent
	turnDelay  time.Duration
	promptsMu  sync.Mutex
	prompts    []string
	turnGate   chan struct{}
}

func (s *slowBurstSession) NativeID() string { return s.id }
func (s *slowBurstSession) Alive() bool      { return true }
func (s *slowBurstSession) SendPrompt(_ context.Context, text string, _ ...driver.PromptAttachment) error {
	s.promptsMu.Lock()
	s.prompts = append(s.prompts, text)
	turnNum := len(s.prompts)
	s.promptsMu.Unlock()

	go func(n int) {
		s.events <- protocol.AgentEvent{Kind: "turn.started", TurnID: fmt.Sprintf("t%d", n)}
		if n == 1 && s.turnGate != nil {
			<-s.turnGate
		} else if s.turnDelay > 0 {
			time.Sleep(s.turnDelay)
		}
		s.events <- protocol.AgentEvent{Kind: "message.delta", Delta: fmt.Sprintf("reply-%d", n)}
		s.events <- protocol.AgentEvent{Kind: "turn.completed", TurnID: fmt.Sprintf("t%d", n), Status: "completed"}
	}(turnNum)
	return nil
}
func (s *slowBurstSession) AnswerPermission(_ context.Context, _ string, _ bool) error { return nil }
func (s *slowBurstSession) Interrupt(_ context.Context) error                          { return nil }
func (s *slowBurstSession) Events() <-chan protocol.AgentEvent                         { return s.events }
func (s *slowBurstSession) Close() error                                               { return nil }

type slowBurstDriver struct {
	id   protocol.EngineID
	sess *slowBurstSession
}

func (d *slowBurstDriver) ID() protocol.EngineID { return d.id }
func (d *slowBurstDriver) Detect(_ context.Context) (protocol.EngineStatus, error) {
	return protocol.EngineStatus{Engine: d.id, Installed: true, LoggedIn: true}, nil
}
func (d *slowBurstDriver) Quota(_ context.Context) (*protocol.EngineQuota, error) {
	return &protocol.EngineQuota{Engine: d.id, LoggedIn: true}, nil
}
func (d *slowBurstDriver) OpenSession(_ context.Context, _ driver.SessionOptions) (driver.EngineSession, error) {
	return d.sess, nil
}

func TestBurstMessagesCoalesceInStrictFIFOOrder(t *testing.T) {
	tmp := t.TempDir()
	ws := filepath.Join(tmp, "proj")
	gate := make(chan struct{})
	sess := &slowBurstSession{
		id:       "burst_sess_1",
		events:   make(chan protocol.AgentEvent, 64),
		turnGate: gate,
	}
	drv := &slowBurstDriver{id: protocol.EngineAntigravity, sess: sess}

	var mu sync.Mutex
	var events []protocol.Envelope
	orch := New("hst_q", filepath.Join(tmp, "data"), ws, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineAntigravity: drv,
	}, nil, func(env protocol.Envelope) {
		mu.Lock()
		events = append(events, env)
		mu.Unlock()
	})
	defer orch.Close()

	a := orch.CreateAgent("测试助手", "全栈", protocol.EngineAntigravity, ws)
	tid := "dm-" + a.ID

	// 1. Send message #1 (starts Turn 1, paused at gate)
	orch.EnqueueUserMessage(context.Background(), tid, "msg-1", SendOptions{})
	time.Sleep(40 * time.Millisecond)

	// 2. Rapidly burst 9 more messages (#2..#10) while Turn 1 is still active
	for i := 2; i <= 10; i++ {
		orch.EnqueueUserMessage(context.Background(), tid, fmt.Sprintf("msg-%d", i), SendOptions{})
	}

	// Verify all 9 burst messages are parked in strict FIFO order
	qSnap := orch.snapshotAllQueues()[tid]
	if len(qSnap) != 9 {
		t.Fatalf("expected 9 queued messages, got %d", len(qSnap))
	}
	// Cancel msg-5 before Turn 1 completes
	orch.RemoveQueuedMessage(tid, qSnap[3].ID)
	qSnap2 := orch.snapshotAllQueues()[tid]
	if len(qSnap2) != 8 {
		t.Fatalf("expected 8 queued messages after cancel, got %d", len(qSnap2))
	}

	// 3. Release Turn 1 -> worker should coalesce the remaining 8 messages (#2..#4, #6..#10) into ONE Turn 2!
	close(gate)

	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		sess.promptsMu.Lock()
		n := len(sess.prompts)
		sess.promptsMu.Unlock()
		if n >= 2 {
			// Wait briefly for Turn 2 completion
			time.Sleep(80 * time.Millisecond)
			break
		}
		time.Sleep(20 * time.Millisecond)
	}

	sess.promptsMu.Lock()
	prompts := append([]string(nil), sess.prompts...)
	sess.promptsMu.Unlock()

	if len(prompts) != 2 {
		t.Fatalf("expected exactly 2 engine turns (1 initial + 1 coalesced burst), got %d", len(prompts))
	}
	p2 := prompts[1]
	if strings.Contains(p2, "msg-5") {
		t.Fatalf("cancelled msg-5 should NOT appear in coalesced prompt: %s", p2)
	}
	idx2 := strings.Index(p2, "msg-2")
	idx6 := strings.Index(p2, "msg-6")
	idx10 := strings.Index(p2, "msg-10")
	if idx2 < 0 || idx6 < 0 || idx10 < 0 || !(idx2 < idx6 && idx6 < idx10) {
		t.Fatalf("expected strict FIFO order msg-2 < msg-6 < msg-10 in coalesced prompt: %s", p2)
	}

	// Verify thread ledger order: msg-1 -> reply-1 -> msg-2..msg-10 -> reply-2
	th := orch.getThread(tid)
	if th == nil || len(th.Messages) < 11 {
		t.Fatalf("expected persisted thread messages, got %d", len(th.Messages))
	}
	// Find reply-1 index and ensure it comes BEFORE msg-2!
	r1Idx, m2Idx, r2Idx := -1, -1, -1
	for i, m := range th.Messages {
		if m.Text == "reply-1" {
			r1Idx = i
		}
		if m.Text == "msg-2" {
			m2Idx = i
		}
		if m.Text == "reply-2" {
			r2Idx = i
		}
	}
	if r1Idx < 0 || m2Idx < 0 || r2Idx < 0 || !(r1Idx < m2Idx && m2Idx < r2Idx) {
		t.Fatalf("unexpected ledger order r1=%d m2=%d r2=%d", r1Idx, m2Idx, r2Idx)
	}
}
