package storage

import (
	"encoding/json"
	"fmt"
	"sort"
	"sync"
	"testing"
	"time"
)

func openTestStore(t *testing.T) *Store {
	t.Helper()
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open store: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })
	return st
}

func TestMemoryItemsCRUDAndDeduplication(t *testing.T) {
	st := openTestStore(t)

	// Validation error on empty required fields
	if _, err := st.UpsertMemoryItem(MemoryItem{ThreadID: "t1", Slot: "fact"}); err == nil {
		t.Fatalf("expected error for empty content")
	}

	// Insert auto-extracted item with empty ID -> generates mem_<nano>
	m1, err := st.UpsertMemoryItem(MemoryItem{
		ThreadID:    "t1",
		WorkspaceID: "ws1",
		AgentID:     "a1",
		Slot:        "constraints",
		Content:     "Never mock SQLite in integration tests",
		Source:      "auto",
		RefSeq:      4,
	})
	if err != nil {
		t.Fatalf("UpsertMemoryItem m1: %v", err)
	}
	if len(m1.ID) < 5 || m1.ID[:4] != "mem_" {
		t.Fatalf("expected mem_<nano> ID, got %q", m1.ID)
	}
	if m1.CreatedAt == 0 || m1.UpdatedAt == 0 {
		t.Fatalf("expected timestamps to be populated: %+v", m1)
	}

	// Lock the item
	if err := st.SetMemoryItemLocked("t1", m1.ID, true); err != nil {
		t.Fatalf("SetMemoryItemLocked: %v", err)
	}

	// Auto-extracted duplicate with different whitespace/casing must deduplicate & preserve locked=true
	m1Dup, err := st.UpsertMemoryItem(MemoryItem{
		ThreadID: "t1",
		Slot:     "constraints",
		Content:  "  never   mock sqlite in integration tests  ",
		Source:   "heuristic",
		Locked:   false,
		FilePath: "node/internal/storage/memory_test.go",
		FileHash: "abc123",
	})
	if err != nil {
		t.Fatalf("UpsertMemoryItem dup: %v", err)
	}
	if m1Dup.ID != m1.ID {
		t.Fatalf("expected deduplication to reuse ID %q, got %q", m1.ID, m1Dup.ID)
	}
	if !m1Dup.Locked {
		t.Fatalf("expected locked=true to be preserved on deduplicated upsert")
	}
	if m1Dup.FilePath != "node/internal/storage/memory_test.go" || m1Dup.RefSeq != 4 {
		t.Fatalf("expected metadata merge (filePath & refSeq=4), got %+v", m1Dup)
	}

	// Same content in different slot or different thread must NOT deduplicate
	m2, err := st.UpsertMemoryItem(MemoryItem{
		ThreadID: "t1",
		Slot:     "decisions",
		Content:  "Never mock SQLite in integration tests",
		Source:   "auto",
	})
	if err != nil {
		t.Fatalf("UpsertMemoryItem m2: %v", err)
	}
	if m2.ID == m1.ID {
		t.Fatalf("expected distinct ID for different slot")
	}

	mOtherThread, err := st.UpsertMemoryItem(MemoryItem{
		ThreadID: "t2",
		Slot:     "constraints",
		Content:  "Never mock SQLite in integration tests",
		Source:   "auto",
	})
	if err != nil {
		t.Fatalf("UpsertMemoryItem mOtherThread: %v", err)
	}
	if mOtherThread.ID == m1.ID {
		t.Fatalf("expected distinct ID for different thread")
	}

	// Toggle stale
	if err := st.SetMemoryItemStale("t1", m2.ID, true); err != nil {
		t.Fatalf("SetMemoryItemStale: %v", err)
	}

	items, err := st.ListMemoryItems("t1")
	if err != nil {
		t.Fatalf("ListMemoryItems: %v", err)
	}
	if len(items) != 2 {
		t.Fatalf("expected 2 items in t1, got %d: %+v", len(items), items)
	}
	foundStale := false
	for _, it := range items {
		if it.ID == m2.ID && it.Stale {
			foundStale = true
		}
	}
	if !foundStale {
		t.Fatalf("expected m2 to be marked stale")
	}

	// ClearThreadMemory keeping locked items
	if err := st.ClearThreadMemory("t1", true); err != nil {
		t.Fatalf("ClearThreadMemory(keepLocked=true): %v", err)
	}
	items, err = st.ListMemoryItems("t1")
	if err != nil {
		t.Fatalf("ListMemoryItems after partial clear: %v", err)
	}
	if len(items) != 1 || items[0].ID != m1.ID {
		t.Fatalf("expected only locked item m1 to remain, got %+v", items)
	}

	// Add another unlocked item and test DeleteMemoryItem
	m3, err := st.UpsertMemoryItem(MemoryItem{
		ThreadID: "t1",
		Slot:     "cursor",
		Content:  "Next: wire MCP tools",
		Source:   "user",
	})
	if err != nil {
		t.Fatalf("UpsertMemoryItem m3: %v", err)
	}
	if err := st.DeleteMemoryItem("t1", m3.ID); err != nil {
		t.Fatalf("DeleteMemoryItem: %v", err)
	}
	items, _ = st.ListMemoryItems("t1")
	if len(items) != 1 {
		t.Fatalf("expected 1 item after DeleteMemoryItem, got %d", len(items))
	}

	// ClearThreadMemory(keepLocked=false) clears everything in t1, leaves t2 intact
	if err := st.ClearThreadMemory("t1", false); err != nil {
		t.Fatalf("ClearThreadMemory(keepLocked=false): %v", err)
	}
	items, _ = st.ListMemoryItems("t1")
	if len(items) != 0 {
		t.Fatalf("expected 0 items in t1 after full clear, got %d", len(items))
	}
	t2Items, _ := st.ListMemoryItems("t2")
	if len(t2Items) != 1 {
		t.Fatalf("expected t2 to remain untouched with 1 item, got %d", len(t2Items))
	}

	// Verify exact JSON tags
	raw, err := json.Marshal(m1Dup)
	if err != nil {
		t.Fatalf("json.Marshal MemoryItem: %v", err)
	}
	var obj map[string]any
	if err := json.Unmarshal(raw, &obj); err != nil {
		t.Fatalf("json.Unmarshal MemoryItem: %v", err)
	}
	for _, key := range []string{"id", "threadId", "workspaceId", "agentId", "slot", "content", "source", "locked", "stale", "filePath", "fileHash", "refSeq", "createdAt", "updatedAt"} {
		if _, ok := obj[key]; !ok {
			t.Errorf("expected JSON key %q in MemoryItem, got %s", key, string(raw))
		}
	}
}

func TestSessionEpochs(t *testing.T) {
	st := openTestStore(t)

	ep1, err := st.AppendSessionEpoch(SessionEpoch{
		ThreadID:        "t1",
		AgentID:         "a1",
		Engine:          "claude",
		NativeSessionID: "sess-1",
		Reason:          "soft_threshold",
		ContextPercent:  71.5,
		CarriedCount:    6,
		SummaryText:     "Carried 6 memory items",
	})
	if err != nil {
		t.Fatalf("AppendSessionEpoch 1: %v", err)
	}
	if ep1.EpochNum != 1 || ep1.ID == "" {
		t.Fatalf("expected epoch 1 with generated ID, got %+v", ep1)
	}

	ep2, err := st.AppendSessionEpoch(SessionEpoch{
		ThreadID:       "t1",
		Engine:         "codex",
		Reason:         "hard_threshold",
		ContextPercent: 79.2,
		CarriedCount:   8,
	})
	if err != nil {
		t.Fatalf("AppendSessionEpoch 2: %v", err)
	}
	if ep2.EpochNum != 2 {
		t.Fatalf("expected auto-incremented epoch 2, got %d", ep2.EpochNum)
	}

	// Independent thread starts at epoch 1
	epOther, err := st.AppendSessionEpoch(SessionEpoch{
		ThreadID: "t2",
		Engine:   "claude",
		Reason:   "manual",
	})
	if err != nil {
		t.Fatalf("AppendSessionEpoch t2: %v", err)
	}
	if epOther.EpochNum != 1 {
		t.Fatalf("expected epoch 1 for t2, got %d", epOther.EpochNum)
	}

	// List in DESC order with limit
	list, err := st.ListSessionEpochs("t1", 10)
	if err != nil {
		t.Fatalf("ListSessionEpochs: %v", err)
	}
	if len(list) != 2 || list[0].EpochNum != 2 || list[1].EpochNum != 1 {
		t.Fatalf("expected epochs [2, 1], got %+v", list)
	}

	limited, err := st.ListSessionEpochs("t1", 1)
	if err != nil {
		t.Fatalf("ListSessionEpochs limit=1: %v", err)
	}
	if len(limited) != 1 || limited[0].EpochNum != 2 {
		t.Fatalf("expected only latest epoch 2, got %+v", limited)
	}

	// Verify exact JSON tags
	raw, err := json.Marshal(ep1)
	if err != nil {
		t.Fatalf("json.Marshal SessionEpoch: %v", err)
	}
	var obj map[string]any
	_ = json.Unmarshal(raw, &obj)
	for _, key := range []string{"id", "threadId", "agentId", "engine", "epochNum", "nativeSessionId", "reason", "contextPercent", "carriedCount", "summaryText", "createdAt"} {
		if _, ok := obj[key]; !ok {
			t.Errorf("expected JSON key %q in SessionEpoch, got %s", key, string(raw))
		}
	}
}

func TestThreadMemoryConfig(t *testing.T) {
	st := openTestStore(t)

	// Missing row returns defaults
	def, err := st.GetThreadMemoryConfig("t-missing")
	if err != nil {
		t.Fatalf("GetThreadMemoryConfig default: %v", err)
	}
	if def.ThreadID != "t-missing" || !def.AutoHandoff || def.SoftThreshold != 70 || def.HardThreshold != 78 {
		t.Fatalf("unexpected defaults: %+v", def)
	}

	// Save custom config including AutoHandoff=false
	want := ThreadMemoryConfig{
		ThreadID:              "t1",
		AutoHandoff:           false,
		SoftThreshold:         65,
		HardThreshold:         82,
		CompactionRescues:     3,
		LastHandoffMsgCount:   42,
		LastHeartbeatMsgCount: 48,
	}
	if err := st.SaveThreadMemoryConfig(want); err != nil {
		t.Fatalf("SaveThreadMemoryConfig: %v", err)
	}

	got, err := st.GetThreadMemoryConfig("t1")
	if err != nil {
		t.Fatalf("GetThreadMemoryConfig saved: %v", err)
	}
	if got != want {
		t.Fatalf("config mismatch: got %+v, want %+v", got, want)
	}

	// Update on conflict
	want.AutoHandoff = true
	want.CompactionRescues = 4
	if err := st.SaveThreadMemoryConfig(want); err != nil {
		t.Fatalf("SaveThreadMemoryConfig update: %v", err)
	}
	got, err = st.GetThreadMemoryConfig("t1")
	if err != nil {
		t.Fatalf("GetThreadMemoryConfig updated: %v", err)
	}
	if got != want {
		t.Fatalf("updated config mismatch: got %+v, want %+v", got, want)
	}
}

func TestGetThreadMessagesRange(t *testing.T) {
	st := openTestStore(t)

	// Empty thread
	empty, total, err := st.GetThreadMessagesRange("t-empty", 1, 2)
	if err != nil {
		t.Fatalf("GetThreadMessagesRange empty: %v", err)
	}
	if len(empty) != 0 || total != 0 {
		t.Fatalf("expected 0/0 for empty thread, got %d/%d", len(empty), total)
	}

	// Seed 10 messages (1-based seq 1..10)
	baseTS := time.Now().UnixMilli()
	for i := 1; i <= 10; i++ {
		sender := "user"
		engine := ""
		if i%2 == 0 {
			sender = "a1"
			engine = "claude"
		}
		if err := st.AppendMessage(MessageRow{
			ThreadID: "t-range",
			From:     sender,
			Engine:   engine,
			Text:     fmt.Sprintf("msg-%d", i),
			TS:       baseTS + int64(i*1000),
		}); err != nil {
			t.Fatalf("AppendMessage %d: %v", i, err)
		}
	}

	// Middle window [3..7]
	msgs, total, err := st.GetThreadMessagesRange("t-range", 5, 2)
	if err != nil {
		t.Fatalf("range middle: %v", err)
	}
	if total != 10 || len(msgs) != 5 {
		t.Fatalf("expected 5 of 10, got %d of %d", len(msgs), total)
	}
	if msgs[0].Text != "msg-3" || msgs[2].Text != "msg-5" || msgs[4].Text != "msg-7" {
		t.Fatalf("unexpected middle slice: %+v", msgs)
	}

	// Start boundary [1..3]
	msgs, total, err = st.GetThreadMessagesRange("t-range", 1, 2)
	if err != nil {
		t.Fatalf("range start: %v", err)
	}
	if total != 10 || len(msgs) != 3 || msgs[0].Text != "msg-1" || msgs[2].Text != "msg-3" {
		t.Fatalf("unexpected start slice: len=%d total=%d msgs=%+v", len(msgs), total, msgs)
	}

	// End boundary [8..10]
	msgs, total, err = st.GetThreadMessagesRange("t-range", 10, 2)
	if err != nil {
		t.Fatalf("range end: %v", err)
	}
	if total != 10 || len(msgs) != 3 || msgs[0].Text != "msg-8" || msgs[2].Text != "msg-10" {
		t.Fatalf("unexpected end slice: len=%d total=%d msgs=%+v", len(msgs), total, msgs)
	}

	// Exact single turn window=0
	msgs, total, err = st.GetThreadMessagesRange("t-range", 4, 0)
	if err != nil {
		t.Fatalf("range exact: %v", err)
	}
	if total != 10 || len(msgs) != 1 || msgs[0].Text != "msg-4" {
		t.Fatalf("unexpected exact slice: %+v", msgs)
	}

	// Out of range
	msgs, total, err = st.GetThreadMessagesRange("t-range", 25, 2)
	if err != nil {
		t.Fatalf("range oob: %v", err)
	}
	if total != 10 || len(msgs) != 0 {
		t.Fatalf("expected 0 of 10 for oob, got %d of %d", len(msgs), total)
	}
}

func TestMemorySourcePrioritySlotNormalizationCascadeAndConcurrency(t *testing.T) {
	st := openTestStore(t)

	// 1. Slot plural -> canonical singular normalization & user_locked protection
	locked, err := st.UpsertMemoryItem(MemoryItem{
		ThreadID: "t-conc",
		Slot:     "constraints",
		Content:  "严禁直接修改生产数据库结构",
		Source:   "user_locked",
		Locked:   true,
	})
	if err != nil {
		t.Fatalf("insert user_locked: %v", err)
	}
	if locked.Slot != "constraint" {
		t.Fatalf("expected plural 'constraints' normalized to 'constraint', got %q", locked.Slot)
	}

	// Auto extraction with same content must NOT downgrade source or unlock
	afterAuto, err := st.UpsertMemoryItem(MemoryItem{
		ThreadID: "t-conc",
		Slot:     "constraint",
		Content:  "严禁直接修改生产数据库结构",
		Source:   "auto_extracted",
		Locked:   false,
	})
	if err != nil {
		t.Fatalf("auto upsert dup: %v", err)
	}
	if afterAuto.ID != locked.ID || !afterAuto.Locked || afterAuto.Source != "user_locked" {
		t.Fatalf("auto upsert corrupted locked item: %+v", afterAuto)
	}

	// User editing their own user_locked item by ID MUST succeed without temporary unlock hack
	edited, err := st.UpsertMemoryItem(MemoryItem{
		ID:       locked.ID,
		ThreadID: "t-conc",
		Slot:     "constraint",
		Content:  "严禁直接修改生产数据库结构（含索引）",
		Source:   "user_locked",
		Locked:   true,
	})
	if err != nil {
		t.Fatalf("edit user_locked: %v", err)
	}
	if edited.Content != "严禁直接修改生产数据库结构（含索引）" || !edited.Locked {
		t.Fatalf("expected user edit on locked item to persist, got %+v", edited)
	}

	// 2. Concurrent UpsertMemoryItem + AppendSessionEpoch under -race
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(2)
		go func() {
			defer wg.Done()
			_, _ = st.UpsertMemoryItem(MemoryItem{
				ThreadID: "t-conc",
				Slot:     "dead_ends",
				Content:  "concurrent duplicate dead end",
				Source:   "tool_verified",
			})
		}()
		go func(idx int) {
			defer wg.Done()
			_, _ = st.AppendSessionEpoch(SessionEpoch{
				ThreadID:       "t-conc",
				Engine:         "claude",
				Reason:         fmt.Sprintf("conc_%d", idx),
				ContextPercent: 75,
			})
		}(i)
	}
	wg.Wait()

	items, _ := st.ListMemoryItems("t-conc")
	deadEndCount := 0
	for _, it := range items {
		if it.Slot == "dead_end" {
			deadEndCount++
		}
	}
	if deadEndCount != 1 {
		t.Fatalf("expected exactly 1 deduplicated dead_end under concurrency, got %d", deadEndCount)
	}

	epochs, _ := st.ListSessionEpochs("t-conc", 20)
	if len(epochs) != 8 {
		t.Fatalf("expected 8 epochs, got %d", len(epochs))
	}
	seenEpoch := map[int]bool{}
	for _, ep := range epochs {
		if seenEpoch[ep.EpochNum] {
			t.Fatalf("duplicate epoch_num %d under concurrent AppendSessionEpoch", ep.EpochNum)
		}
		seenEpoch[ep.EpochNum] = true
	}

	// 3. DeleteThread cascades to memory_items, session_epochs, and thread_memory_config
	_ = st.SaveThreadMemoryConfig(ThreadMemoryConfig{ThreadID: "t-conc", AutoHandoff: false})
	if err := st.DeleteThread("t-conc"); err != nil {
		t.Fatalf("DeleteThread: %v", err)
	}
	if rem, _ := st.ListMemoryItems("t-conc"); len(rem) != 0 {
		t.Fatalf("expected 0 memory items after DeleteThread cascade, got %d", len(rem))
	}
	if remEp, _ := st.ListSessionEpochs("t-conc", 10); len(remEp) != 0 {
		t.Fatalf("expected 0 epochs after DeleteThread cascade, got %d", len(remEp))
	}
	cfg, _ := st.GetThreadMemoryConfig("t-conc")
	if !cfg.AutoHandoff {
		t.Fatalf("expected thread_memory_config deleted (falling back to default AutoHandoff=true)")
	}
}

func TestMemorySlotNormalizationAndTrustHierarchy(t *testing.T) {
	st := openTestStore(t)

	cases := []struct {
		in   string
		want string
	}{
		{"constraints", "constraint"},
		{"decisions", "decision"},
		{"dead_ends", "dead_end"},
		{"facts", "fact"},
		{"working_sets", "working_set"},
		{"cursors", "cursor"},
	}
	for i, tc := range cases {
		it, err := st.UpsertMemoryItem(MemoryItem{
			ThreadID: "t-norm",
			Slot:     tc.in,
			Content:  fmt.Sprintf("normalized-%d", i),
			Source:   "auto_extracted",
		})
		if err != nil {
			t.Fatalf("upsert %s: %v", tc.in, err)
		}
		if it.Slot != tc.want {
			t.Fatalf("slot %q -> %q, want %q", tc.in, it.Slot, tc.want)
		}
	}

	// Trust hierarchy: user_locked > user_explicit/user/manual > tool_verified > auto_extracted
	locked, err := st.UpsertMemoryItem(MemoryItem{
		ThreadID: "t-trust",
		Slot:     "constraints",
		Content:  "Never disable WAL mode",
		Source:   "user_locked",
		Locked:   true,
	})
	if err != nil {
		t.Fatalf("insert user_locked: %v", err)
	}
	for _, src := range []string{"auto_extracted", "tool_verified"} {
		res, err := st.UpsertMemoryItem(MemoryItem{
			ID:       locked.ID,
			ThreadID: "t-trust",
			Slot:     "facts",
			Content:  "tampered by " + src,
			Source:   src,
			Locked:   false,
		})
		if err != nil {
			t.Fatalf("overwrite %s: %v", src, err)
		}
		if !res.Locked || res.Source != "user_locked" || res.Content != "Never disable WAL mode" || res.Slot != "constraint" {
			t.Fatalf("%s must not downgrade/overwrite user_locked: %+v", src, res)
		}
	}

	// User editing locked item directly updates Content & advances UpdatedAt without unlocking first.
	prevUpdated := locked.UpdatedAt
	edited, err := st.UpsertMemoryItem(MemoryItem{
		ID:       locked.ID,
		ThreadID: "t-trust",
		Slot:     "constraint",
		Content:  "Never disable WAL mode or busy_timeout",
		Source:   "user_explicit",
		Locked:   true,
	})
	if err != nil {
		t.Fatalf("user edit locked: %v", err)
	}
	if edited.Content != "Never disable WAL mode or busy_timeout" || !edited.Locked || edited.Source != "user_locked" {
		t.Fatalf("unexpected locked edit result: %+v", edited)
	}
	if edited.UpdatedAt <= prevUpdated {
		t.Fatalf("expected UpdatedAt to advance: prev=%d got=%d", prevUpdated, edited.UpdatedAt)
	}

	// manual > tool_verified > auto_extracted
	man, err := st.UpsertMemoryItem(MemoryItem{
		ThreadID: "t-trust",
		Slot:     "decisions",
		Content:  "Use modernc sqlite",
		Source:   "manual",
	})
	if err != nil {
		t.Fatalf("insert manual: %v", err)
	}
	if got, err := st.UpsertMemoryItem(MemoryItem{
		ThreadID: "t-trust",
		Slot:     "decision",
		Content:  "use modernc sqlite",
		Source:   "tool_verified",
	}); err != nil || got.ID != man.ID || got.Source != "manual" {
		t.Fatalf("tool_verified must not downgrade manual: err=%v got=%+v", err, got)
	}

	tv, err := st.UpsertMemoryItem(MemoryItem{
		ThreadID: "t-trust",
		Slot:     "working_sets",
		Content:  "internal/storage/memory.go",
		Source:   "tool_verified",
	})
	if err != nil {
		t.Fatalf("insert tool_verified: %v", err)
	}
	if got, err := st.UpsertMemoryItem(MemoryItem{
		ThreadID: "t-trust",
		Slot:     "working_set",
		Content:  "internal/storage/memory.go",
		Source:   "auto_extracted",
	}); err != nil || got.ID != tv.ID || got.Source != "tool_verified" {
		t.Fatalf("auto_extracted must not downgrade tool_verified: err=%v got=%+v", err, got)
	}
}

func TestMemoryConcurrentUpsertAndEpoch(t *testing.T) {
	st := openTestStore(t)

	lockedItem, err := st.UpsertMemoryItem(MemoryItem{
		ThreadID: "t-race",
		Slot:     "constraint",
		Content:  "Locked invariant rule",
		Source:   "user_locked",
		Locked:   true,
	})
	if err != nil {
		t.Fatalf("seed locked item: %v", err)
	}

	const workers = 12
	var wg sync.WaitGroup
	errCh := make(chan error, workers*4)

	for i := 0; i < workers; i++ {
		wg.Add(3)
		go func(idx int) {
			defer wg.Done()
			if _, err := st.UpsertMemoryItem(MemoryItem{
				ThreadID: "t-race",
				Slot:     "facts",
				Content:  "  Shared   Concurrent   Fact  ",
				Source:   "auto_extracted",
				RefSeq:   idx + 1,
			}); err != nil {
				errCh <- fmt.Errorf("dedup upsert %d: %w", idx, err)
			}
		}(i)

		go func(idx int) {
			defer wg.Done()
			if err := st.SetMemoryItemLocked("t-race", lockedItem.ID, true); err != nil {
				errCh <- fmt.Errorf("lock %d: %w", idx, err)
			}
			if _, err := st.UpsertMemoryItem(MemoryItem{
				ThreadID: "t-race",
				Slot:     "constraints",
				Content:  "locked invariant rule",
				Source:   "auto_extracted",
				Locked:   false,
			}); err != nil {
				errCh <- fmt.Errorf("locked auto upsert %d: %w", idx, err)
			}
		}(i)

		go func(idx int) {
			defer wg.Done()
			if _, err := st.AppendSessionEpoch(SessionEpoch{
				ThreadID: "t-race",
				Engine:   "claude",
				Reason:   fmt.Sprintf("handoff_%d", idx),
			}); err != nil {
				errCh <- fmt.Errorf("epoch %d: %w", idx, err)
			}
		}(i)
	}

	wg.Wait()
	close(errCh)
	for e := range errCh {
		t.Fatalf("concurrent error: %v", e)
	}

	items, err := st.ListMemoryItems("t-race")
	if err != nil {
		t.Fatalf("ListMemoryItems: %v", err)
	}
	if len(items) != 2 {
		t.Fatalf("expected exactly 2 deduplicated items (1 constraint + 1 fact), got %d: %+v", len(items), items)
	}
	for _, it := range items {
		if it.ID == lockedItem.ID {
			if !it.Locked || it.Source != "user_locked" || it.Content != "Locked invariant rule" {
				t.Fatalf("locked item corrupted under concurrency: %+v", it)
			}
		} else if it.Slot != "fact" {
			t.Fatalf("expected normalized slot 'fact', got %+v", it)
		}
	}

	epochs, err := st.ListSessionEpochs("t-race", 50)
	if err != nil {
		t.Fatalf("ListSessionEpochs: %v", err)
	}
	if len(epochs) != workers {
		t.Fatalf("expected %d epochs, got %d", workers, len(epochs))
	}
	nums := make([]int, len(epochs))
	for i, ep := range epochs {
		nums[i] = ep.EpochNum
	}
	sort.Ints(nums)
	for i := 0; i < workers; i++ {
		if nums[i] != i+1 {
			t.Fatalf("expected unique sequential epochs 1..%d, got %v", workers, nums)
		}
	}
}
