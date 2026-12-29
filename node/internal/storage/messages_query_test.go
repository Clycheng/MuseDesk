package storage

import (
	"fmt"
	"strings"
	"testing"
)

func TestListThreadMessagesPage_PaginationCatchupAndIsolation(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open store: %v", err)
	}
	defer func() { _ = st.Close() }()

	if err := st.SaveThread(ThreadRow{ID: "th_a", Type: "dm", Name: "Thread A", WorkspacePath: t.TempDir()}); err != nil {
		t.Fatalf("SaveThread th_a: %v", err)
	}
	if err := st.SaveThread(ThreadRow{ID: "th_b", Type: "dm", Name: "Thread B", WorkspacePath: t.TempDir()}); err != nil {
		t.Fatalf("SaveThread th_b: %v", err)
	}

	// Interleave messages across th_a (95 msgs) and th_b (5 msgs) to verify strict thread scoping.
	const totalA = 95
	idsA := make([]int64, 0, totalA)
	var sampleBID int64
	for i := 0; i < totalA; i++ {
		id, err := st.AppendMessageWithID(MessageRow{
			ThreadID: "th_a",
			From:     "agent-1",
			Engine:   "claude",
			Text:     fmt.Sprintf("msg-a-%03d", i),
			Steps:    fmt.Sprintf(`[{"id":"s%d","name":"read","status":"done"}]`, i),
			TS:       int64(1000 + i),
		})
		if err != nil || id <= 0 {
			t.Fatalf("AppendMessageWithID th_a[%d]: id=%d err=%v", i, id, err)
		}
		idsA = append(idsA, id)
		if i < 5 {
			bid, err := st.AppendMessageWithID(MessageRow{
				ThreadID: "th_b",
				From:     "agent-2",
				Text:     fmt.Sprintf("secret-b-%d", i),
				Steps:    `[{"id":"sb","name":"secret_tool","status":"done"}]`,
				TS:       int64(2000 + i),
			})
			if err != nil || bid <= 0 {
				t.Fatalf("AppendMessageWithID th_b[%d]: id=%d err=%v", i, bid, err)
			}
			sampleBID = bid
		}
	}

	// 1. Verify LoadAll and GetThreadWithMessages populate MessageRow.ID cleanly.
	_, _, allMsgs, err := st.LoadAll()
	if err != nil {
		t.Fatalf("LoadAll: %v", err)
	}
	if len(allMsgs["th_a"]) != totalA || allMsgs["th_a"][0].ID != idsA[0] || allMsgs["th_a"][totalA-1].ID != idsA[totalA-1] {
		t.Fatalf("LoadAll IDs mismatch: got len=%d first=%d last=%d", len(allMsgs["th_a"]), allMsgs["th_a"][0].ID, allMsgs["th_a"][totalA-1].ID)
	}
	_, recentMsgs, err := st.GetThreadWithMessages("th_a", 10)
	if err != nil || len(recentMsgs) != 10 || recentMsgs[9].ID != idsA[totalA-1] {
		t.Fatalf("GetThreadWithMessages IDs mismatch: len=%d err=%v", len(recentMsgs), err)
	}

	// 2. Initial page (default limit = 30 when limit <= 0, clamped to 50 when limit > 50).
	defRows, total, hasMore, err := st.ListThreadMessagesPage("th_a", 0, 0, 0)
	if err != nil {
		t.Fatalf("initial default page: %v", err)
	}
	if total != totalA || len(defRows) != 30 || !hasMore {
		t.Fatalf("expected total=%d len=30 hasMore=true, got total=%d len=%d hasMore=%v", totalA, total, len(defRows), hasMore)
	}
	maxRows, _, _, err := st.ListThreadMessagesPage("th_a", 0, 0, 999)
	if err != nil {
		t.Fatalf("initial clamped page: %v", err)
	}
	if len(maxRows) != 50 {
		t.Fatalf("expected limit clamped to 50, got %d", len(maxRows))
	}

	// 3. Multi-page backward traversal via beforeID with page size 25 -> exact 95 unique messages in ASC order.
	var collected []MessageRow
	beforeID := int64(0)
	pages := 0
	for {
		page, tot, more, err := st.ListThreadMessagesPage("th_a", beforeID, 0, 25)
		if err != nil {
			t.Fatalf("page %d: %v", pages, err)
		}
		if tot != totalA {
			t.Fatalf("page %d: expected total=%d, got %d", pages, totalA, tot)
		}
		if len(page) == 0 {
			t.Fatalf("page %d returned empty", pages)
		}
		// Verify chronological ASC within each page.
		for i := 1; i < len(page); i++ {
			if page[i].ID <= page[i-1].ID {
				t.Fatalf("page %d not strictly ascending at %d: %d <= %d", pages, i, page[i].ID, page[i-1].ID)
			}
		}
		collected = append(page, collected...)
		pages++
		if !more {
			break
		}
		beforeID = page[0].ID
	}
	if pages != 4 {
		t.Fatalf("expected 4 pages for 95 items at limit=25, got %d", pages)
	}
	if len(collected) != totalA {
		t.Fatalf("expected %d unique collected messages, got %d", totalA, len(collected))
	}
	for i, m := range collected {
		if m.ID != idsA[i] || m.Text != fmt.Sprintf("msg-a-%03d", i) {
			t.Fatalf("collected[%d] mismatch: got id=%d text=%q want id=%d", i, m.ID, m.Text, idsA[i])
		}
	}

	// 4. afterID catch-up after appending 3 new messages.
	lastID := idsA[len(idsA)-1]
	var newIDs []int64
	for i := 0; i < 3; i++ {
		nid, err := st.AppendMessageWithID(MessageRow{
			ThreadID: "th_a",
			From:     "user",
			Text:     fmt.Sprintf("catchup-%d", i),
			TS:       int64(5000 + i),
		})
		if err != nil {
			t.Fatalf("append catchup %d: %v", i, err)
		}
		newIDs = append(newIDs, nid)
	}
	afterRows, afterTotal, afterHasMore, err := st.ListThreadMessagesPage("th_a", 0, lastID, 30)
	if err != nil {
		t.Fatalf("afterID catch-up: %v", err)
	}
	if afterTotal != totalA+3 || afterHasMore || len(afterRows) != 3 {
		t.Fatalf("unexpected afterID result: total=%d hasMore=%v len=%d", afterTotal, afterHasMore, len(afterRows))
	}
	for i, m := range afterRows {
		if m.ID != newIDs[i] || m.Text != fmt.Sprintf("catchup-%d", i) {
			t.Fatalf("afterRows[%d] mismatch: got id=%d text=%q", i, m.ID, m.Text)
		}
	}

	// 5. GetMessageStepsByID & GetMessageTextByID + cross-thread isolation.
	steps, found, err := st.GetMessageStepsByID("th_a", idsA[10])
	if err != nil || !found || !strings.Contains(steps, `"s10"`) {
		t.Fatalf("GetMessageStepsByID(th_a, %d): found=%v err=%v steps=%q", idsA[10], found, err, steps)
	}
	text, found, err := st.GetMessageTextByID("th_a", idsA[10])
	if err != nil || !found || text != "msg-a-010" {
		t.Fatalf("GetMessageTextByID(th_a, %d): found=%v err=%v text=%q", idsA[10], found, err, text)
	}

	// Cross-thread mismatch MUST return found=false!
	if s, found, err := st.GetMessageStepsByID("th_a", sampleBID); err != nil || found || s != "" {
		t.Fatalf("expected cross-thread GetMessageStepsByID to return found=false, got found=%v s=%q err=%v", found, s, err)
	}
	if txt, found, err := st.GetMessageTextByID("th_a", sampleBID); err != nil || found || txt != "" {
		t.Fatalf("expected cross-thread GetMessageTextByID to return found=false, got found=%v txt=%q err=%v", found, txt, err)
	}
}
