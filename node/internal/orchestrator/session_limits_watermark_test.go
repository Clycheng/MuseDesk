package orchestrator

import (
	"context"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/procguard"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

type stubCapSession struct {
	alive  atomic.Bool
	closed atomic.Int32
	events chan protocol.AgentEvent
}

func newStubCapSession() *stubCapSession {
	s := &stubCapSession{events: make(chan protocol.AgentEvent)}
	s.alive.Store(true)
	return s
}

func (s *stubCapSession) NativeID() string { return "" }
func (s *stubCapSession) SendPrompt(context.Context, string, ...driver.PromptAttachment) error {
	return nil
}
func (s *stubCapSession) AnswerPermission(context.Context, string, bool) error { return nil }
func (s *stubCapSession) Interrupt(context.Context) error                      { return nil }
func (s *stubCapSession) Events() <-chan protocol.AgentEvent                   { return s.events }
func (s *stubCapSession) Alive() bool                                          { return s.alive.Load() }
func (s *stubCapSession) Close() error {
	if s.alive.Swap(false) {
		s.closed.Add(1)
		close(s.events)
	}
	return nil
}

func TestActiveSessionCapLRUEvictionAndOrchestratorClose(t *testing.T) {
	t.Setenv("MUSEDESK_MAX_ACTIVE_SESSIONS", "2")
	o := New("h1", t.TempDir(), t.TempDir(), nil, nil, nil)
	o.sampleNProc = func() procguard.NProcSnapshot {
		return procguard.NProcSnapshot{Current: 100, Limit: 1000, Ratio: 0.10, Supported: true}
	}

	sOld := newStubCapSession()
	sNew := newStubCapSession()
	now := time.Now()
	o.mu.Lock()
	o.sessions["t1:a1"] = &activeSession{sess: sOld, lastUsedAt: now.Add(-10 * time.Minute), inFlight: 0}
	o.sessions["t2:a2"] = &activeSession{sess: sNew, lastUsedAt: now.Add(-1 * time.Minute), inFlight: 1}
	o.mu.Unlock()

	// Cap=2 with 1 idle + 1 busy -> must evict oldest idle session (sOld) and keep sNew.
	if err := o.enforceActiveSessionCap(); err != nil {
		t.Fatalf("expected LRU idle eviction to free slot, got %v", err)
	}
	if sOld.Alive() || sOld.closed.Load() != 1 {
		t.Fatalf("expected oldest idle session evicted and closed")
	}
	if !sNew.Alive() {
		t.Fatalf("busy session must NOT be evicted")
	}

	// Fill both slots with inFlight=1 -> must reject new session creation.
	sBusy2 := newStubCapSession()
	o.mu.Lock()
	o.sessions["t3:a3"] = &activeSession{sess: sBusy2, lastUsedAt: now, inFlight: 1}
	o.mu.Unlock()
	if err := o.enforceActiveSessionCap(); err == nil || !strings.Contains(err.Error(), "上限") {
		t.Fatalf("expected active session cap rejection when all slots busy, got %v", err)
	}

	// Orchestrator.Close() must deterministically close ALL remaining active sessions.
	if err := o.Close(); err != nil {
		t.Fatalf("Orchestrator.Close failed: %v", err)
	}
	if sNew.Alive() || sBusy2.Alive() {
		t.Fatalf("Orchestrator.Close must close all remaining active sessions")
	}
}

func TestNProcWatermarkCircuitBreakerAndEmergencyEviction(t *testing.T) {
	var mu sync.Mutex
	var alerts []protocol.Envelope
	o := New("h1", t.TempDir(), t.TempDir(), nil, nil, func(env protocol.Envelope) {
		mu.Lock()
		alerts = append(alerts, env)
		mu.Unlock()
	})
	defer func() { _ = o.Close() }()

	// Case 1: High watermark (85%) -> emergency idle eviction drops usage to 60% -> alert emitted, spawn allowed.
	idle1 := newStubCapSession()
	o.mu.Lock()
	o.sessions["t1:idle"] = &activeSession{sess: idle1, lastUsedAt: time.Now(), inFlight: 0}
	o.mu.Unlock()
	calls := 0
	o.sampleNProc = func() procguard.NProcSnapshot {
		calls++
		if calls == 1 {
			return procguard.NProcSnapshot{Current: 850, Limit: 1000, Ratio: 0.85, Supported: true}
		}
		return procguard.NProcSnapshot{Current: 600, Limit: 1000, Ratio: 0.60, Supported: true}
	}
	if err := o.checkProcessWatermarkAndReclaim(true); err != nil {
		t.Fatalf("expected recovery after emergency idle eviction, got %v", err)
	}
	if idle1.Alive() {
		t.Fatalf("expected idle session evicted during high watermark")
	}
	mu.Lock()
	alertCount := len(alerts)
	mu.Unlock()
	if alertCount == 0 {
		t.Fatalf("expected high watermark alert envelope emitted")
	}

	// Case 2: Watermark stays 90% even after eviction -> circuit breaker rejects new session.
	o.sampleNProc = func() procguard.NProcSnapshot {
		return procguard.NProcSnapshot{Current: 900, Limit: 1000, Ratio: 0.90, Supported: true}
	}
	if err := o.checkProcessWatermarkAndReclaim(true); err == nil || !strings.Contains(err.Error(), "熔断") {
		t.Fatalf("expected circuit-breaker error at 90%% watermark, got %v", err)
	}
}
