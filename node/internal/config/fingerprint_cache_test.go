package config

import (
	"sync"
	"sync/atomic"
	"testing"
)

func TestCachedReadNativeMachineIDRunsOnceUnderConcurrency(t *testing.T) {
	origFn := readNativeMachineIDFn
	origCached := cachedNativeMachineID
	t.Cleanup(func() {
		readNativeMachineIDFn = origFn
		cachedNativeMachineID = origCached
		nativeMachineIDOnce = sync.Once{}
	})

	nativeMachineIDOnce = sync.Once{}
	cachedNativeMachineID = ""
	var calls atomic.Int32
	readNativeMachineIDFn = func() string {
		calls.Add(1)
		return "native-machine-id-test-123"
	}

	const workers = 24
	var wg sync.WaitGroup
	results := make([]string, workers)
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			results[idx] = cachedReadNativeMachineID()
		}(i)
	}
	wg.Wait()

	if calls.Load() != 1 {
		t.Fatalf("expected native machine ID reader to execute exactly once, got %d", calls.Load())
	}
	for i, got := range results {
		if got != "native-machine-id-test-123" {
			t.Fatalf("worker %d got %q, want %q", i, got, "native-machine-id-test-123")
		}
	}
}
