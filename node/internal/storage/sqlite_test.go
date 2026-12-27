package storage

import (
	"testing"
)

func TestStoreWorkflowAndMessageWorkflowMetaPersistence(t *testing.T) {
	dir := t.TempDir()
	st, err := Open(dir)
	if err != nil {
		t.Fatalf("Open store: %v", err)
	}

	wfJSON := `{"templateId":"tpl-content-studio","gateMode":"checkpoint","status":"waiting_approval","goal":"写小红书笔记","currentStepIndex":1,"maxBounces":2,"activeRound":1,"steps":[{"stepId":"s1","title":"选题调研","agentId":"a1","isReviewStep":false,"status":"done","bounceCount":0,"deliverables":[]}]}`
	if err := st.SaveThread(ThreadRow{
		ID:            "g_wf_1",
		Type:          "group",
		Name:          "爆款内容生产组",
		Members:       []string{"a1", "a2"},
		LeadAgentID:   "a1",
		WorkspacePath: dir,
		WorkflowJSON:  wfJSON,
	}); err != nil {
		t.Fatalf("SaveThread: %v", err)
	}

	meta1 := `{"runRound":1,"stepId":"s1","stepIndex":0,"stepTitle":"选题调研","kind":"deliverable","attempt":1,"deliverableId":"d1"}`
	if err := st.AppendMessage(MessageRow{
		ThreadID:         "g_wf_1",
		From:             "a1",
		Engine:           "claude",
		Text:             "第一版交付物",
		WorkflowMetaJSON: meta1,
		TS:               1700000001000,
	}); err != nil {
		t.Fatalf("AppendMessage: %v", err)
	}

	// Demote the message to process (folding on revision/reject)
	metaProcess := `{"runRound":1,"stepId":"s1","stepIndex":0,"stepTitle":"选题调研","kind":"process","attempt":1,"deliverableId":"d1"}`
	if err := st.UpdateMessageWorkflowMeta("g_wf_1", "a1", 1700000001000, metaProcess); err != nil {
		t.Fatalf("UpdateMessageWorkflowMeta: %v", err)
	}
	_ = st.Close()

	// Re-open store to verify full restart persistence & lossless migration idempotency
	st2, err := Open(dir)
	if err != nil {
		t.Fatalf("re-open store: %v", err)
	}
	defer st2.Close()

	_, threads, msgs, err := st2.LoadAll()
	if err != nil {
		t.Fatalf("LoadAll: %v", err)
	}
	if len(threads) != 1 {
		t.Fatalf("expected 1 thread, got %d", len(threads))
	}
	if threads[0].WorkflowJSON != wfJSON {
		t.Fatalf("workflow_json mismatch after reopen:\ngot:  %s\nwant: %s", threads[0].WorkflowJSON, wfJSON)
	}
	gotMsgs := msgs["g_wf_1"]
	if len(gotMsgs) != 1 {
		t.Fatalf("expected 1 message, got %d", len(gotMsgs))
	}
	if gotMsgs[0].WorkflowMetaJSON != metaProcess {
		t.Fatalf("workflow_meta_json mismatch after reopen:\ngot:  %s\nwant: %s", gotMsgs[0].WorkflowMetaJSON, metaProcess)
	}
}
