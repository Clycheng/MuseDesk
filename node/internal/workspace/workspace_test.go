package workspace

import (
	"path/filepath"
	"sync"
	"testing"
)

func TestLeaseManagerReentrantRefCount(t *testing.T) {
	lm := NewLeaseManager()
	ws := filepath.Join(t.TempDir(), "proj")

	if err := lm.Acquire(ws, "agent_a"); err != nil {
		t.Fatalf("first acquire failed: %v", err)
	}
	if got := lm.Count(ws); got != 1 {
		t.Fatalf("expected count=1, got %d", got)
	}

	// Same agent reentrant acquire increments ref count.
	if err := lm.Acquire(ws, "agent_a"); err != nil {
		t.Fatalf("reentrant acquire failed: %v", err)
	}
	if got := lm.Count(ws); got != 2 {
		t.Fatalf("expected count=2, got %d", got)
	}

	// Different agent must be rejected while ref count > 0.
	if err := lm.Acquire(ws, "agent_b"); err == nil {
		t.Fatalf("expected agent_b acquire to fail while agent_a holds lease")
	}

	// Non-holder release is a no-op.
	lm.Release(ws, "agent_b")
	if got := lm.Count(ws); got != 2 || lm.Holder(ws) != "agent_a" {
		t.Fatalf("non-holder release should not mutate lease, holder=%q count=%d", lm.Holder(ws), got)
	}

	// First release decrements from 2 -> 1; lease MUST stay held by agent_a.
	lm.Release(ws, "agent_a")
	if got := lm.Holder(ws); got != "agent_a" {
		t.Fatalf("expected agent_a to still hold lease after 1/2 releases, got %q", got)
	}
	if got := lm.Count(ws); got != 1 {
		t.Fatalf("expected count=1 after first release, got %d", got)
	}
	if err := lm.Acquire(ws, "agent_b"); err == nil {
		t.Fatalf("expected agent_b acquire to still fail while agent_a ref count=1")
	}

	// Second release decrements 1 -> 0 and frees the lease.
	lm.Release(ws, "agent_a")
	if got := lm.Holder(ws); got != "" || lm.Count(ws) != 0 {
		t.Fatalf("expected lease fully released, got holder=%q count=%d", got, lm.Count(ws))
	}

	// Now agent_b can acquire cleanly.
	if err := lm.Acquire(ws, "agent_b"); err != nil {
		t.Fatalf("expected agent_b acquire to succeed after full release: %v", err)
	}
	if got := lm.Holder(ws); got != "agent_b" || lm.Count(ws) != 1 {
		t.Fatalf("expected holder=agent_b count=1, got holder=%q count=%d", got, lm.Count(ws))
	}
	lm.Release(ws, "agent_b")
}

func TestLeaseManagerConcurrentSameAgentRace(t *testing.T) {
	lm := NewLeaseManager()
	ws := filepath.Join(t.TempDir(), "concurrent")

	const workers = 16
	var wg sync.WaitGroup
	wg.Add(workers)
	for i := 0; i < workers; i++ {
		go func() {
			defer wg.Done()
			if err := lm.Acquire(ws, "agent_same"); err != nil {
				t.Errorf("concurrent same-agent acquire failed: %v", err)
				return
			}
			if lm.Holder(ws) != "agent_same" {
				t.Errorf("expected holder agent_same while held")
			}
			lm.Release(ws, "agent_same")
		}()
	}
	wg.Wait()

	if lm.Holder(ws) != "" || lm.Count(ws) != 0 {
		t.Fatalf("expected clean release after all goroutines finish, holder=%q count=%d", lm.Holder(ws), lm.Count(ws))
	}
}
