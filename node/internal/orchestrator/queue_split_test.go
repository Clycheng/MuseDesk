package orchestrator

import (
	"context"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestQueueSplit_IDsCloneAndRemoveClearFIFO(t *testing.T) {
	if got := queuedMessageIDs(nil); got != nil {
		t.Fatalf("expected nil IDs for empty batch, got %v", got)
	}
	if got := queuedMessageIDs([]QueuedMessage{{ID: "q1"}, {ID: ""}, {ID: "q2"}}); len(got) != 2 || got[0] != "q1" || got[1] != "q2" {
		t.Fatalf("unexpected queuedMessageIDs: %v", got)
	}
	if got := cloneQueuedMessages(nil); got == nil || len(got) != 0 {
		t.Fatalf("cloneQueuedMessages(nil) should return empty non-nil slice, got %#v", got)
	}
	cloned := cloneQueuedMessages([]QueuedMessage{{
		ID: "q1", ClientMsgID: "c1", Text: "hi", AttachmentCount: 2,
		Attachments: []IncomingAttachment{{Name: "a.png"}}, CitedSessionIDs: []string{"s1"}, EnqueuedAt: 99,
	}})
	if len(cloned) != 1 || cloned[0].Attachments != nil || cloned[0].AttachmentCount != 2 || cloned[0].ClientMsgID != "c1" {
		t.Fatalf("cloneQueuedMessages mismatch: %+v", cloned)
	}

	var mu sync.Mutex
	var emitted []protocol.Envelope
	o := &Orchestrator{
		threads: map[string]*ThreadRecord{"th_1": {ID: "th_1"}},
		queues: map[string]*threadQueue{
			"th_1": {running: true, pending: []QueuedMessage{{ID: "q1", Text: "first"}, {ID: "q2", Text: "second"}, {ID: "q3", Text: "third"}}},
			"th_2": {running: false, pending: nil},
		},
		emit: func(env protocol.Envelope) {
			mu.Lock()
			emitted = append(emitted, env)
			mu.Unlock()
		},
	}

	o.RemoveQueuedMessage("th_1", "q2")
	snaps := o.snapshotAllQueues()
	if len(snaps) != 1 || len(snaps["th_1"]) != 2 || snaps["th_1"][0].ID != "q1" || snaps["th_1"][1].ID != "q3" {
		t.Fatalf("RemoveQueuedMessage broke FIFO order: %+v", snaps)
	}
	o.ClearThreadQueue("th_1")
	if got := o.snapshotAllQueues(); len(got) != 0 {
		t.Fatalf("ClearThreadQueue left pending items: %+v", got)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(emitted) != 2 || emitted[0].Type != "thread.queue.updated" || emitted[1].Type != "thread.queue.updated" {
		t.Fatalf("expected 2 thread.queue.updated events, got %d", len(emitted))
	}
}

func TestQueueSplit_SteerConsumeAndCommitCoalesce(t *testing.T) {
	var mu sync.Mutex
	var emitted []protocol.Envelope
	o := &Orchestrator{
		threads: map[string]*ThreadRecord{"th_1": {ID: "th_1"}},
		queues: map[string]*threadQueue{
			"th_1": {
				running:        true,
				activeBatchIDs: []string{"act_1"},
				pending:        []QueuedMessage{{ID: "p1", Text: "follow-up"}},
			},
		},
		emit: func(env protocol.Envelope) {
			mu.Lock()
			emitted = append(emitted, env)
			mu.Unlock()
		},
	}

	o.SteerThreadNow(context.Background(), "th_1")
	o.queueMu.Lock()
	q := o.queues["th_1"]
	if !q.steered || len(q.activeBatchIDs) != 0 || len(q.pending) != 1 || q.pending[0].ID != "p1" {
		o.queueMu.Unlock()
		t.Fatalf("SteerThreadNow state mismatch: %+v", q)
	}
	o.queueMu.Unlock()

	if !o.consumeSteeredState("th_1", false) {
		t.Fatal("expected consumeSteeredState to report true after SteerThreadNow")
	}
	if o.consumeSteeredState("th_1", true) {
		t.Fatal("expected second consumeSteeredState to be false")
	}

	prep := o.commitQueuedBatch("th_1", []QueuedMessage{
		{ID: "b1", Text: "step one", CitedSessionIDs: []string{"s1", "s2"}},
		{ID: "b2", Text: "step two", CitedSessionIDs: []string{"s2", "s3"}, VoiceOrigin: true},
	}, true, a2aTurnMeta{TriggerMode: "user"})
	if !strings.Contains(prep.combinedPrompt, "1. step one") || !strings.Contains(prep.combinedPrompt, "2. step two") {
		t.Fatalf("expected coalesced prompt, got %q", prep.combinedPrompt)
	}
	if len(prep.cited) != 3 || !prep.voiceOrigin || len(prep.consumedIDs) != 2 {
		t.Fatalf("commitQueuedBatch metadata mismatch: %+v", prep)
	}
	mu.Lock()
	hasCommitted := false
	for _, ev := range emitted {
		if ev.Type == "thread.userMessages.committed" {
			hasCommitted = true
		}
	}
	mu.Unlock()
	if !hasCommitted {
		t.Fatal("expected thread.userMessages.committed broadcast")
	}
}

func TestQueueSplit_ConcurrentSnapshotAndConsumeRace(t *testing.T) {
	o := &Orchestrator{
		threads: map[string]*ThreadRecord{"th_r": {ID: "th_r"}},
		queues: map[string]*threadQueue{
			"th_r": {running: true, pending: []QueuedMessage{{ID: "m1", Text: "a"}, {ID: "m2", Text: "b"}}},
		},
	}
	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(2)
		go func() {
			defer wg.Done()
			_ = o.snapshotAllQueues()
		}()
		go func() {
			defer wg.Done()
			_ = o.consumeSteeredState("th_r", false)
		}()
	}
	wg.Wait()
}
