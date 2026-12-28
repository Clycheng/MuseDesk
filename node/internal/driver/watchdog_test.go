package driver

import (
	"bytes"
	"context"
	"sync/atomic"
	"testing"
	"time"
)

func TestTurnWatchdogIdleTimeoutTripsAndCancels(t *testing.T) {
	var tripped atomic.Value
	cfg := TurnWatchdogConfig{
		IdleTimeout:     60 * time.Millisecond,
		ToolIdleTimeout: 250 * time.Millisecond,
		HardTurnTimeout: 2 * time.Second,
		TickInterval:    10 * time.Millisecond,
	}
	wd, ctx := NewTurnWatchdog(context.Background(), cfg, func(reason string) {
		tripped.Store(reason)
	})
	defer wd.Stop()

	select {
	case <-ctx.Done():
	case <-time.After(500 * time.Millisecond):
		t.Fatalf("expected watchdog idle timeout to cancel context")
	}
	if wd.Reason() != WatchdogReasonIdle {
		t.Fatalf("expected reason=%q, got %q", WatchdogReasonIdle, wd.Reason())
	}
	if got, _ := tripped.Load().(string); got != WatchdogReasonIdle {
		t.Fatalf("expected onTimeout callback with %q, got %q", WatchdogReasonIdle, got)
	}
}

func TestTurnWatchdogToolHeartbeatExtendsLifetime(t *testing.T) {
	cfg := TurnWatchdogConfig{
		IdleTimeout:     50 * time.Millisecond,
		ToolIdleTimeout: 140 * time.Millisecond,
		HardTurnTimeout: 2 * time.Second,
		TickInterval:    10 * time.Millisecond,
	}
	wd, ctx := NewTurnWatchdog(context.Background(), cfg, nil)
	defer wd.Stop()

	wd.ToolStarted()
	var buf bytes.Buffer
	hw := &heartbeatWriter{dst: &buf, onBeat: wd.Beat}

	// Keep writing tool stderr chunks past IdleTimeout (50ms) and ToolIdleTimeout (140ms) combined (220ms total).
	for i := 0; i < 6; i++ {
		time.Sleep(35 * time.Millisecond)
		if ctx.Err() != nil {
			t.Fatalf("watchdog killed active tool prematurely at step %d: reason=%q", i, wd.Reason())
		}
		if _, err := hw.Write([]byte("building...\n")); err != nil {
			t.Fatal(err)
		}
	}
	if ctx.Err() != nil {
		t.Fatalf("expected active tool with stderr heartbeats to stay alive, got %v (reason=%q)", ctx.Err(), wd.Reason())
	}

	// Once tool completes and goes silent, IdleTimeout (50ms) should trip promptly.
	wd.ToolCompleted()
	select {
	case <-ctx.Done():
	case <-time.After(400 * time.Millisecond):
		t.Fatalf("expected idle timeout after ToolCompleted")
	}
	if wd.Reason() != WatchdogReasonIdle {
		t.Fatalf("expected idle_timeout after tool completion, got %q", wd.Reason())
	}
}

func TestTurnWatchdogHardCeilingOverridesContinuousBeats(t *testing.T) {
	cfg := TurnWatchdogConfig{
		IdleTimeout:     80 * time.Millisecond,
		ToolIdleTimeout: 160 * time.Millisecond,
		HardTurnTimeout: 110 * time.Millisecond,
		TickInterval:    10 * time.Millisecond,
	}
	wd, ctx := NewTurnWatchdog(context.Background(), cfg, nil)
	defer wd.Stop()

	done := make(chan struct{})
	go func() {
		defer close(done)
		tk := time.NewTicker(15 * time.Millisecond)
		defer tk.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-tk.C:
				wd.Beat()
			}
		}
	}()

	select {
	case <-ctx.Done():
	case <-time.After(600 * time.Millisecond):
		t.Fatalf("expected hard turn timeout to fire despite continuous beats")
	}
	<-done
	if wd.Reason() != WatchdogReasonHardCap {
		t.Fatalf("expected reason=%q, got %q", WatchdogReasonHardCap, wd.Reason())
	}
}
