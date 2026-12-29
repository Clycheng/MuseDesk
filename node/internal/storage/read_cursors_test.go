package storage

import (
	"testing"
)

func TestThreadReadCursorsMonotonicMaxAndCascadeDelete(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer func() { _ = st.Close() }()

	if err := st.SaveThread(ThreadRow{ID: "th_1", Type: "group", Name: "Dev"}); err != nil {
		t.Fatalf("SaveThread: %v", err)
	}

	// 1. Initial upsert
	got, err := st.UpsertThreadReadCursor(ThreadReadCursorRow{
		ThreadID:       "th_1",
		LastReadMsgID:  12,
		LastReadTS:     1700000002000,
		CountableCount: 5,
		UpdatedAt:      1700000002500,
	})
	if err != nil {
		t.Fatalf("UpsertThreadReadCursor initial: %v", err)
	}
	if got.LastReadMsgID != 12 || got.LastReadTS != 1700000002000 || got.CountableCount != 5 {
		t.Fatalf("unexpected initial cursor: %+v", got)
	}

	// 2. Stale cursor must NOT regress high watermark
	stale, err := st.UpsertThreadReadCursor(ThreadReadCursorRow{
		ThreadID:       "th_1",
		LastReadMsgID:  4,
		LastReadTS:     1700000001000,
		CountableCount: 2,
		UpdatedAt:      1700000001500,
	})
	if err != nil {
		t.Fatalf("UpsertThreadReadCursor stale: %v", err)
	}
	if stale.LastReadMsgID != 12 || stale.LastReadTS != 1700000002000 || stale.CountableCount != 5 {
		t.Fatalf("stale cursor regressed watermark: %+v", stale)
	}

	// 3. Same LastReadTS takes MAX(countable_count) and MAX(last_read_msg_id)
	tie, err := st.UpsertThreadReadCursor(ThreadReadCursorRow{
		ThreadID:       "th_1",
		LastReadMsgID:  15,
		LastReadTS:     1700000002000,
		CountableCount: 7,
		UpdatedAt:      1700000002600,
	})
	if err != nil {
		t.Fatalf("UpsertThreadReadCursor tie: %v", err)
	}
	if tie.LastReadMsgID != 15 || tie.CountableCount != 7 {
		t.Fatalf("tie cursor did not take max: %+v", tie)
	}

	// 4. Newer LastReadTS advances all fields
	newer, err := st.UpsertThreadReadCursor(ThreadReadCursorRow{
		ThreadID:       "th_1",
		LastReadMsgID:  20,
		LastReadTS:     1700000005000,
		CountableCount: 0, // paged_history_v1 metadata-only client
		UpdatedAt:      1700000005100,
	})
	if err != nil {
		t.Fatalf("UpsertThreadReadCursor newer: %v", err)
	}
	if newer.LastReadMsgID != 20 || newer.LastReadTS != 1700000005000 || newer.CountableCount != 0 {
		t.Fatalf("newer cursor did not advance cleanly: %+v", newer)
	}

	// 5. Latest user message timestamp helper
	if err := st.BatchAppendMessages([]MessageRow{
		{ThreadID: "th_1", From: "agent-1", Text: "reply", TS: 1700000006000},
		{ThreadID: "th_1", From: "user", Text: "ok", TS: 1700000007000},
	}); err != nil {
		t.Fatalf("BatchAppendMessages: %v", err)
	}
	userTS, err := st.GetLatestUserMessageTS("th_1")
	if err != nil || userTS != 1700000007000 {
		t.Fatalf("GetLatestUserMessageTS = (%d, %v), want 1700000007000", userTS, err)
	}

	// 6. DeleteThread cascades cleanup to thread_read_cursors
	if err := st.DeleteThread("th_1"); err != nil {
		t.Fatalf("DeleteThread: %v", err)
	}
	afterDel, err := st.GetThreadReadCursor("th_1")
	if err != nil || afterDel != nil {
		t.Fatalf("expected nil cursor after DeleteThread, got (%+v, %v)", afterDel, err)
	}
}
