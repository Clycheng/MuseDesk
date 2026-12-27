package storage

import (
	"testing"
)

func TestThreadRunsPersistenceAndWorkspaceIsolation(t *testing.T) {
	dir := t.TempDir()
	st, err := Open(dir)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	defer func() { _ = st.Close() }()

	if err := st.UpsertThreadRun(ThreadRunRow{
		ThreadID:        "g_exec_1",
		WorkspaceID:     "ws_alpha",
		RunMode:         RunModeExecution,
		Status:          RunStatusRunning,
		ActiveAgentID:   "a_dev",
		ActiveTurnID:    "turn_1",
		HasSideEffect:   false,
		StallTimeoutSec: DefaultStallTimeoutSec,
		LastProgressAt:  1000,
	}); err != nil {
		t.Fatalf("UpsertThreadRun alpha failed: %v", err)
	}
	if err := st.UpsertThreadRun(ThreadRunRow{
		ThreadID:        "g_disc_2",
		WorkspaceID:     "ws_beta",
		RunMode:         RunModeDiscussion,
		Status:          RunStatusUserStopped,
		StallTimeoutSec: 0,
	}); err != nil {
		t.Fatalf("UpsertThreadRun beta failed: %v", err)
	}

	// Cross-workspace read MUST return nil (strict isolation)
	if cross, err := st.GetThreadRun("g_exec_1", "ws_beta"); err != nil || cross != nil {
		t.Fatalf("expected nil on cross-workspace GetThreadRun, got row=%+v err=%v", cross, err)
	}
	got, err := st.GetThreadRun("g_exec_1", "ws_alpha")
	if err != nil || got == nil {
		t.Fatalf("expected alpha row, got row=%+v err=%v", got, err)
	}
	if got.RunMode != RunModeExecution || got.Status != RunStatusRunning || got.HasSideEffect {
		t.Fatalf("unexpected row fields: %+v", got)
	}

	// Cross-workspace MarkThreadRunSideEffect MUST NOT mutate alpha
	if err := st.MarkThreadRunSideEffect("g_exec_1", "ws_beta"); err != nil {
		t.Fatalf("MarkThreadRunSideEffect wrong ws err: %v", err)
	}
	afterWrong, _ := st.GetThreadRun("g_exec_1", "ws_alpha")
	if afterWrong.HasSideEffect {
		t.Fatalf("cross-workspace MarkThreadRunSideEffect leaked into ws_alpha")
	}

	// Same-workspace atomic MarkThreadRunSideEffect MUST persist has_side_effect=1
	if err := st.MarkThreadRunSideEffect("g_exec_1", "ws_alpha"); err != nil {
		t.Fatalf("MarkThreadRunSideEffect alpha err: %v", err)
	}
	afterRight, _ := st.GetThreadRun("g_exec_1", "ws_alpha")
	if !afterRight.HasSideEffect {
		t.Fatalf("expected HasSideEffect=true after atomic mark")
	}

	running, err := st.ListRunningThreadRuns()
	if err != nil || len(running) != 1 || running[0].ThreadID != "g_exec_1" {
		t.Fatalf("expected 1 running thread run (g_exec_1), got %+v err=%v", running, err)
	}

	// Re-open DB to verify full durability across restarts
	_ = st.Close()
	st2, err := Open(dir)
	if err != nil {
		t.Fatalf("re-Open failed: %v", err)
	}
	defer func() { _ = st2.Close() }()
	reloaded, err := st2.GetThreadRun("g_exec_1", "ws_alpha")
	if err != nil || reloaded == nil || !reloaded.HasSideEffect || reloaded.Status != RunStatusRunning {
		t.Fatalf("expected persisted running+sideEffect row after reopen, got %+v err=%v", reloaded, err)
	}
}

func TestPendingQueueFIFOAndWorkspaceIsolation(t *testing.T) {
	dir := t.TempDir()
	st, err := Open(dir)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	defer func() { _ = st.Close() }()

	if err := st.EnqueuePendingMessage(PendingQueueRow{
		ID:          "qm_1",
		ThreadID:    "g_1",
		WorkspaceID: "ws_alpha",
		ClientMsgID: "c1",
		PayloadJSON: `{"text":"first"}`,
		TriggerMode: "user",
		CreatedAt:   100,
	}); err != nil {
		t.Fatalf("enqueue 1 failed: %v", err)
	}
	if err := st.EnqueuePendingMessage(PendingQueueRow{
		ID:          "qm_2",
		ThreadID:    "g_1",
		WorkspaceID: "ws_alpha",
		ClientMsgID: "c2",
		PayloadJSON: `{"text":"second"}`,
		TriggerMode: "system",
		CreatedAt:   200,
	}); err != nil {
		t.Fatalf("enqueue 2 failed: %v", err)
	}

	// Cross-workspace list MUST return empty
	cross, err := st.ListPendingQueue("g_1", "ws_beta")
	if err != nil || len(cross) != 0 {
		t.Fatalf("expected 0 items for wrong workspace, got %+v err=%v", cross, err)
	}
	items, err := st.ListPendingQueue("g_1", "ws_alpha")
	if err != nil || len(items) != 2 {
		t.Fatalf("expected 2 FIFO items, got %+v err=%v", items, err)
	}
	if items[0].ID != "qm_1" || items[1].ID != "qm_2" {
		t.Fatalf("FIFO order violated: %+v", items)
	}

	// Cross-workspace delete MUST NOT remove alpha's item
	if err := st.DeletePendingMessages("g_1", "ws_beta", []string{"qm_1"}); err != nil {
		t.Fatalf("cross-ws delete err: %v", err)
	}
	items, _ = st.ListPendingQueue("g_1", "ws_alpha")
	if len(items) != 2 {
		t.Fatalf("cross-ws delete mutated alpha queue: %+v", items)
	}

	// Same-workspace delete removes only consumed ID
	if err := st.DeletePendingMessages("g_1", "ws_alpha", []string{"qm_1"}); err != nil {
		t.Fatalf("delete qm_1 err: %v", err)
	}
	items, _ = st.ListPendingQueue("g_1", "ws_alpha")
	if len(items) != 1 || items[0].ID != "qm_2" {
		t.Fatalf("expected only qm_2 remaining, got %+v", items)
	}

	// ClearPendingQueue clears remaining
	if err := st.ClearPendingQueue("g_1", "ws_alpha"); err != nil {
		t.Fatalf("clear err: %v", err)
	}
	items, _ = st.ListPendingQueue("g_1", "ws_alpha")
	if len(items) != 0 {
		t.Fatalf("expected 0 remaining after clear, got %+v", items)
	}
}

func TestThreadRunsGeneralNormalizationAndConditionalUpdate(t *testing.T) {
	dir := t.TempDir()
	st, err := Open(dir)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	defer func() { _ = st.Close() }()

	// Empty workspace_id MUST normalize to __general__ (never bypass isolation).
	if err := st.UpsertThreadRun(ThreadRunRow{
		ThreadID:    "g_gen",
		WorkspaceID: "",
		RunMode:     RunModeExecution,
		Status:      RunStatusRunning,
	}); err != nil {
		t.Fatalf("UpsertThreadRun general failed: %v", err)
	}
	// Querying with "" or GeneralWorkspaceID both hit __general__, while another workspace MUST miss.
	row, err := st.GetThreadRun("g_gen", GeneralWorkspaceID)
	if err != nil || row == nil || row.WorkspaceID != GeneralWorkspaceID {
		t.Fatalf("expected __general__ normalized row, got %+v err=%v", row, err)
	}
	if cross, err := st.GetThreadRun("g_gen", "ws_other"); err != nil || cross != nil {
		t.Fatalf("expected nil on cross-workspace lookup, got %+v err=%v", cross, err)
	}
	// MarkThreadRunSideEffect with GeneralWorkspaceID MUST update the normalized row.
	if err := st.MarkThreadRunSideEffect("g_gen", GeneralWorkspaceID); err != nil {
		t.Fatalf("MarkThreadRunSideEffect general failed: %v", err)
	}
	row, _ = st.GetThreadRun("g_gen", GeneralWorkspaceID)
	if row == nil || !row.HasSideEffect {
		t.Fatalf("expected HasSideEffect=true for general workspace, got %+v", row)
	}
	// UpdateThreadRunIfStatus MUST refuse to overwrite user_stopped with a stale running snapshot.
	row.Status = RunStatusUserStopped
	_ = st.UpsertThreadRun(*row)
	stale := *row
	stale.Status = RunStatusStalled
	updated, err := st.UpdateThreadRunIfStatus(stale, RunStatusRunning)
	if err != nil || updated {
		t.Fatalf("expected UpdateThreadRunIfStatus=false when status changed to user_stopped, got updated=%v err=%v", updated, err)
	}
	after, _ := st.GetThreadRun("g_gen", GeneralWorkspaceID)
	if after == nil || after.Status != RunStatusUserStopped {
		t.Fatalf("expected status preserved as user_stopped, got %+v", after)
	}
}
