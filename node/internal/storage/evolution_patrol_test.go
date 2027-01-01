package storage

import (
	"fmt"
	"testing"
)

func TestEvolutionPatrolStorageIsolationDedupCapAndQuota(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer func() { _ = st.Close() }()

	// Cross-workspace same fingerprint must produce distinct PKs and never collide.
	cA, errA := st.UpsertEvolutionDefect(EvolutionDefectRow{WorkspaceID: "ws_a", SignalType: "nproc_high", Severity: "critical", Fingerprint: "nproc:high", Title: "High NProc", Evidence: "85%", LastSeenAt: 1000})
	cB, errB := st.UpsertEvolutionDefect(EvolutionDefectRow{WorkspaceID: "ws_b", SignalType: "nproc_high", Severity: "critical", Fingerprint: "nproc:high", Title: "High NProc", Evidence: "85%", LastSeenAt: 1001})
	if errA != nil || errB != nil || !cA || !cB {
		t.Fatalf("cross-workspace upsert failed: cA=%v errA=%v cB=%v errB=%v", cA, errA, cB, errB)
	}
	// Duplicate fingerprint in ws_a increments hit_count without creating a new row.
	cA2, err := st.UpsertEvolutionDefect(EvolutionDefectRow{WorkspaceID: "ws_a", SignalType: "nproc_high", Severity: "critical", Fingerprint: "nproc:high", Title: "High NProc", Evidence: "90%", LastSeenAt: 1005})
	if err != nil || cA2 {
		t.Fatalf("dedup update failed: created=%v err=%v", cA2, err)
	}
	listA, _ := st.ListEvolutionDefects("ws_a")
	listB, _ := st.ListEvolutionDefects("ws_b")
	if len(listA) != 1 || listA[0].HitCount != 2 || len(listB) != 1 || listA[0].ID == listB[0].ID {
		t.Fatalf("unexpected dedup/isolation state: a=%+v b=%+v", listA, listB)
	}

	// Open defects cap <= 10 per workspace, preserving critical severity.
	for i := 1; i <= 12; i++ {
		_, uErr := st.UpsertEvolutionDefect(EvolutionDefectRow{
			WorkspaceID: "ws_a", SignalType: "task_stalled", Severity: "warn",
			Fingerprint: fmt.Sprintf("task:%d", i), Title: fmt.Sprintf("Task %d", i), LastSeenAt: int64(2000 + i),
		})
		if uErr != nil {
			t.Fatalf("insert defect %d: %v", i, uErr)
		}
	}
	capped, _ := st.ListEvolutionDefects("ws_a")
	if len(capped) != EvolutionMaxOpenDefects || capped[0].Severity != "critical" {
		t.Fatalf("expected open cap=%d with critical preserved, got len=%d first=%+v", EvolutionMaxOpenDefects, len(capped), capped[0])
	}

	// Default selfHealEnabled=false, toggle works, and 24h run quota is workspace-isolated.
	cfg, err := st.GetEvolutionPatrolConfig("ws_a")
	if err != nil || cfg.SelfHealEnabled {
		t.Fatalf("default selfHealEnabled must be false: %+v err=%v", cfg, err)
	}
	if err := st.SetEvolutionSelfHealEnabled("ws_a", true); err != nil {
		t.Fatalf("SetEvolutionSelfHealEnabled: %v", err)
	}
	if err := st.CreateSelfHealRun(EvolutionSelfHealRunRow{ID: "shr_1", WorkspaceID: "ws_a", DefectID: listA[0].ID, BranchName: "selfheal/" + listA[0].ID, WorktreePath: "/tmp/wt", Stage: SelfHealStageWorktreeReady, StartedAt: 5000}); err != nil {
		t.Fatalf("CreateSelfHealRun: %v", err)
	}
	cntA, _ := st.CountSelfHealRunsSince("ws_a", 4000)
	cntB, _ := st.CountSelfHealRunsSince("ws_b", 4000)
	if cntA != 1 || cntB != 0 {
		t.Fatalf("quota isolation failed: cntA=%d cntB=%d", cntA, cntB)
	}
}
