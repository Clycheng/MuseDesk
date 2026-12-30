package storage

import (
	"testing"
)

func TestStoreMaintenance_AttachmentRefsAndWALCheckpoint(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = st.Close() }()

	if err := st.AppendMessage(MessageRow{
		ThreadID:        "dm-a1",
		From:            "user",
		Text:            "see inline ref_in_text.pdf",
		AttachmentsJSON: `[{"id":"att_100_0","name":"中文报告.png","path":"/tmp/data/attachments/att_100_0-中文报告.png"},{"name":"legacy.webp","localPath":"/tmp/data/attachments/legacy.webp"}]`,
		TS:              1700000000,
	}); err != nil {
		t.Fatal(err)
	}

	refs, err := st.ListReferencedAttachmentNames()
	if err != nil {
		t.Fatalf("ListReferencedAttachmentNames failed: %v", err)
	}
	for _, expected := range []string{"att_100_0-中文报告.png", "legacy.webp", "ref_in_text.pdf", "att_100_0"} {
		if !refs[expected] {
			t.Fatalf("expected attachment ref %q protected, got refs=%+v", expected, refs)
		}
	}
	if refs["unreferenced-orphan.png"] {
		t.Fatalf("unexpected ref for orphan file")
	}

	if err := st.SaveAgent(AgentRow{
		ID: "a_1", Name: "Dev", Role: "Engineer", Engine: "codex", WorkspacePath: "/tmp/ws-agent", Status: "idle",
	}); err != nil {
		t.Fatal(err)
	}
	if err := st.SaveThread(ThreadRow{
		ID: "dm-a1", Type: "dm", AgentID: "a_1", WorkspacePath: "/tmp/ws-thread",
	}); err != nil {
		t.Fatal(err)
	}
	cwds, err := st.ListRegisteredCWDs()
	if err != nil {
		t.Fatalf("ListRegisteredCWDs failed: %v", err)
	}
	if len(cwds) != 2 {
		t.Fatalf("expected 2 registered CWDs, got %+v", cwds)
	}

	before, after, busy, err := st.CheckpointWAL()
	if err != nil || busy {
		t.Fatalf("expected clean WAL checkpoint, before=%d after=%d busy=%v err=%v", before, after, busy, err)
	}
	if after > before {
		t.Fatalf("expected WAL not to grow after checkpoint: before=%d after=%d", before, after)
	}
}
