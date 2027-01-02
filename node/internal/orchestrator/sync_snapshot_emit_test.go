package orchestrator

import (
	"encoding/json"
	"fmt"
	"sync"
	"testing"
)

func TestSnapshotSyncCoreLockedDeepClonesThreadMapsAndMembersUnderRace(t *testing.T) {
	o := &Orchestrator{
		agents: map[string]*AgentRecord{},
		threads: map[string]*ThreadRecord{
			"grp-race": {
				ID:           "grp-race",
				Type:         "group",
				Members:      []string{"a1", "a2"},
				NativeRefs:   map[string]string{"a1": "ref-0"},
				SyncedCounts: map[string]int{"a1": 1},
			},
		},
		liveTurns: map[string]*liveTurnSnapshot{},
	}

	// Verify snapshot isolation from subsequent mutations.
	o.mu.Lock()
	_, _, snapThreads, _, _ := o.snapshotSyncCoreLocked()
	th := o.threads["grp-race"]
	th.Members[0] = "mutated-member"
	th.NativeRefs["a1"] = "ref-mutated"
	th.SyncedCounts["a1"] = 999
	o.mu.Unlock()

	if len(snapThreads) != 1 {
		t.Fatalf("expected 1 snapshot thread, got %d", len(snapThreads))
	}
	snap := snapThreads[0]
	if snap.Members[0] != "a1" {
		t.Fatalf("Members aliased live thread: got %v", snap.Members)
	}
	if snap.NativeRefs["a1"] != "ref-0" {
		t.Fatalf("NativeRefs aliased live thread: got %v", snap.NativeRefs)
	}
	if snap.SyncedCounts["a1"] != 1 {
		t.Fatalf("SyncedCounts aliased live thread: got %v", snap.SyncedCounts)
	}

	// Hammer concurrent writers (persistTurnSyncWatermark pattern) vs lock-free json.Marshal readers.
	const workers = 4
	const iters = 120
	var wg sync.WaitGroup
	for w := range workers {
		wg.Add(2)
		go func(id int) {
			defer wg.Done()
			for i := range iters {
				key := fmt.Sprintf("agent-%d-%d", id, i%8)
				o.mu.Lock()
				live := o.threads["grp-race"]
				live.NativeRefs[key] = fmt.Sprintf("nid-%d", i)
				live.SyncedCounts[key] = i
				live.Members = append(live.Members[:2], key)
				o.mu.Unlock()
			}
		}(w)
		go func() {
			defer wg.Done()
			for range iters {
				o.mu.Lock()
				_, _, threads, _, _ := o.snapshotSyncCoreLocked()
				o.mu.Unlock()
				if _, err := json.Marshal(threads); err != nil {
					t.Errorf("json.Marshal(threads) failed: %v", err)
					return
				}
			}
		}()
	}
	wg.Wait()
}
