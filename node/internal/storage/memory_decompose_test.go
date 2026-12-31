package storage

import (
	"fmt"
	"path/filepath"
	"sync"
	"testing"
)

func openDecomposeTestStore(t *testing.T) *Store {
	t.Helper()
	st, err := Open(filepath.Join(t.TempDir(), "node.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	return st
}

func TestMemorySlotStatusAndStyleThreadID(t *testing.T) {
	if CanonicalMemorySlot("LOCKED_CONSTRAINTS") != "constraint" || CanonicalMemorySlot("deadends") != "dead_end" || CanonicalMemorySlot("todo") != "cursor" {
		t.Fatalf("unexpected CanonicalMemorySlot normalization")
	}
	if NormalizeMemoryStatus(" ARCHIVED ") != MemoryStatusArchived || NormalizeMemoryStatus("weird") != MemoryStatusActive {
		t.Fatalf("unexpected NormalizeMemoryStatus")
	}
	for _, emptyScope := range []string{"", " ", "all", "ALL", LegacySharedWSID} {
		if got := WorkspaceStyleThreadID(emptyScope); got != "" {
			t.Fatalf("WorkspaceStyleThreadID(%q) = %q, want empty", emptyScope, got)
		}
	}
	if WorkspaceStyleThreadID(GeneralWorkspaceID) != "ws-style-"+GeneralWorkspaceID || WorkspaceStyleThreadID("ws_alpha") != "ws-style-ws_alpha" {
		t.Fatalf("unexpected explicit WorkspaceStyleThreadID")
	}
}

func TestMemoryWorkspaceIsolationAndStyleSnapshot(t *testing.T) {
	st := openDecomposeTestStore(t)
	if _, err := st.UpsertMemoryItem(MemoryItem{ThreadID: "th_a", WorkspaceID: "ws_a", Slot: "constraint", Content: "Shared rule", Source: "user"}); err != nil {
		t.Fatal(err)
	}
	styleTID := WorkspaceStyleThreadID("ws_a")
	_, _ = st.UpsertMemoryItem(MemoryItem{ThreadID: styleTID, WorkspaceID: "ws_a", Slot: "constraint", Content: "Shared rule", Source: "style_template_copy"})
	_, _ = st.UpsertMemoryItem(MemoryItem{ThreadID: styleTID, WorkspaceID: "ws_a", Slot: "constraint", Content: "WS A only", Source: "style_template_copy"})
	_, _ = st.UpsertMemoryItem(MemoryItem{ThreadID: styleTID, WorkspaceID: "ws_b", Slot: "constraint", Content: "Foreign leak", Source: "style_template_copy"})

	eff, err := st.ListEffectiveMemoryItems("th_a", "ws_a", true)
	if err != nil || len(eff) != 2 || eff[0].Source != "user" || eff[1].Content != "WS A only" {
		t.Fatalf("ListEffectiveMemoryItems isolation failed: err=%v eff=%+v", err, eff)
	}
	if _, err := st.CopyWorkspaceStyleSnapshot("", "ws_b", ""); err == nil {
		t.Fatalf("expected empty src rejection")
	}
	if _, err := st.CopyWorkspaceStyleSnapshot("all", "ws_b", ""); err == nil {
		t.Fatalf("expected 'all' src rejection")
	}
	for i := 0; i < 24; i++ {
		_, _ = st.UpsertMemoryItem(MemoryItem{ThreadID: "th_src", WorkspaceID: "ws_src", Slot: "constraint", Content: fmt.Sprintf("Rule %d", i), Source: "user"})
	}
	_, _ = st.UpsertMemoryItem(MemoryItem{ThreadID: "th_other", WorkspaceID: "ws_other", Slot: "constraint", Content: "Never copy", Source: "user"})
	copied, err := st.CopyWorkspaceStyleSnapshot("ws_src", "ws_dst", "")
	if err != nil || copied != 20 {
		t.Fatalf("CopyWorkspaceStyleSnapshot got copied=%d err=%v, want 20", copied, err)
	}
	dstItems, _ := st.ListActiveMemoryItems(WorkspaceStyleThreadID("ws_dst"))
	for _, it := range dstItems {
		if it.Content == "Never copy" || it.WorkspaceID != "ws_dst" || it.Source != "style_template_copy" {
			t.Fatalf("unexpected copied item: %+v", it)
		}
	}
}

func TestMemoryUpsertGuardsFTSAndMessagesRange(t *testing.T) {
	st := openDecomposeTestStore(t)
	locked, err := st.UpsertMemoryItem(MemoryItem{ThreadID: "th_g", WorkspaceID: "ws_g", Slot: "decision", Content: "Keep SQLite", Source: "user_locked"})
	if err != nil || !locked.Locked {
		t.Fatalf("user_locked failed: %v %+v", err, locked)
	}
	// Auto source must not overwrite locked, higher-rank, or archived items.
	if got, err := st.UpsertMemoryItem(MemoryItem{ID: locked.ID, ThreadID: "th_g", Slot: "fact", Content: "Auto overwrite", Source: "auto"}); err != nil || !got.Locked || got.Content != "Keep SQLite" || got.Slot != "decision" {
		t.Fatalf("auto overwrote locked item: %v %+v", err, got)
	}
	if err := st.SetMemoryItemStatus("th_g", locked.ID, MemoryStatusArchived); err != nil {
		t.Fatal(err)
	}
	if got, err := st.UpsertMemoryItem(MemoryItem{ID: locked.ID, ThreadID: "th_g", Slot: "decision", Content: "Keep SQLite", Source: "auto", Status: MemoryStatusActive}); err != nil || got.Status != MemoryStatusArchived {
		t.Fatalf("auto resurrected archived item: %v %+v", err, got)
	}
	_, _ = st.UpsertMemoryItem(MemoryItem{ThreadID: "th_g", WorkspaceID: "ws_g", Slot: "fact", Content: "TempUnlocked", Source: "auto"})
	if err := st.ClearThreadMemory("th_g", true); err != nil {
		t.Fatal(err)
	}
	if items, _ := st.ListMemoryItems("th_g"); len(items) != 1 || items[0].ID != locked.ID {
		t.Fatalf("ClearThreadMemory(keepLocked=true) unexpected remaining: %+v", items)
	}
	for i := 1; i <= 5; i++ {
		_ = st.AppendMessage(MessageRow{ThreadID: "th_rng", From: "user", Text: fmt.Sprintf("m%d", i), TS: int64(i)})
	}
	msgs, total, err := st.GetThreadMessagesRange("th_rng", 1, 1)
	if err != nil || total != 5 || len(msgs) != 2 || msgs[0].Text != "m1" || msgs[1].Text != "m2" {
		t.Fatalf("GetThreadMessagesRange clamp failed: err=%v total=%d msgs=%+v", err, total, msgs)
	}
}

func TestMemoryConcurrentUpsertEpochAndEffectiveRace(t *testing.T) {
	st := openDecomposeTestStore(t)
	var wg sync.WaitGroup
	var ids sync.Map
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			it, err := st.UpsertMemoryItem(MemoryItem{ThreadID: "th_race", WorkspaceID: "ws_race", Slot: "fact", Content: fmt.Sprintf("Fact %d", idx), Source: "user"})
			if err != nil {
				t.Errorf("UpsertMemoryItem %d: %v", idx, err)
				return
			}
			if _, dup := ids.LoadOrStore(it.ID, true); dup {
				t.Errorf("duplicate memory ID %s", it.ID)
			}
			if _, err := st.AppendSessionEpoch(SessionEpoch{ThreadID: "th_race", Engine: "claude", Reason: "handoff"}); err != nil {
				t.Errorf("AppendSessionEpoch %d: %v", idx, err)
			}
			_, _ = st.ListEffectiveMemoryItems("th_race", "ws_race", true)
		}(i)
	}
	wg.Wait()
}
