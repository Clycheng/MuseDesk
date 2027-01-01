package storage

import (
	"errors"
	"fmt"
	"testing"
)

func TestEvolutionDraftsIsolationAndPendingCap(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer func() { _ = st.Close() }()

	// Feedback hit counting is strictly isolated per workspace.
	c1, err := st.RecordEvolutionFeedbackHit(EvolutionFeedbackHit{WorkspaceID: "ws_alpha", Fingerprint: "fp_same", SourceKind: EvolutionSourceOwnerCorrection, TriggerCond: "t", RootCause: "r", NowMs: 1000})
	if err != nil || c1 != 1 {
		t.Fatalf("ws_alpha hit 1: got %d err=%v", c1, err)
	}
	cOther, err := st.RecordEvolutionFeedbackHit(EvolutionFeedbackHit{WorkspaceID: "ws_beta", Fingerprint: "fp_same", SourceKind: EvolutionSourceOwnerCorrection, TriggerCond: "t", RootCause: "r", NowMs: 1001})
	if err != nil || cOther != 1 {
		t.Fatalf("ws_beta hit 1 should be isolated: got %d err=%v", cOther, err)
	}
	c2, err := st.RecordEvolutionFeedbackHit(EvolutionFeedbackHit{WorkspaceID: "ws_alpha", Fingerprint: "fp_same", SourceKind: EvolutionSourceOwnerCorrection, TriggerCond: "t", RootCause: "r", NowMs: 1002})
	if err != nil || c2 != 2 {
		t.Fatalf("ws_alpha hit 2: got %d err=%v", c2, err)
	}

	// Enforce per-workspace pending cap <= 5.
	for i := 1; i <= EvolutionMaxPendingDrafts; i++ {
		_, created, uErr := st.UpsertEvolutionDraft(EvolutionDraftRow{
			ID: fmt.Sprintf("ed_a_%d", i), WorkspaceID: "ws_alpha", Fingerprint: fmt.Sprintf("fp_%d", i),
			SourceKind: EvolutionSourceOwnerCorrection, HitCount: 2, Title: fmt.Sprintf("Draft %d", i),
			Slug: fmt.Sprintf("evo-draft-%d", i), TargetKind: EvolutionTargetKindSkill,
			TriggerCond: "trig", RootCause: "cause", CorrectAction: "act", VerifyCmd: "go test", UpdatedAt: int64(2000 + i),
		})
		if uErr != nil || !created {
			t.Fatalf("create draft %d: created=%v err=%v", i, created, uErr)
		}
	}
	// 6th new fingerprint must be rejected with ErrEvolutionPendingLimit.
	if _, _, capErr := st.UpsertEvolutionDraft(EvolutionDraftRow{
		ID: "ed_a_6", WorkspaceID: "ws_alpha", Fingerprint: "fp_6",
		SourceKind: EvolutionSourceOwnerCorrection, HitCount: 2, Title: "Overflow",
		Slug: "evo-overflow", TargetKind: EvolutionTargetKindSkill,
		TriggerCond: "t", RootCause: "c", CorrectAction: "a", UpdatedAt: 2010,
	}); !errors.Is(capErr, ErrEvolutionPendingLimit) {
		t.Fatalf("expected ErrEvolutionPendingLimit, got %v", capErr)
	}
	// Existing fingerprint still refreshes hit_count even at cap.
	refreshed, created, rErr := st.UpsertEvolutionDraft(EvolutionDraftRow{
		ID: "ed_a_1", WorkspaceID: "ws_alpha", Fingerprint: "fp_1",
		SourceKind: EvolutionSourceOwnerCorrection, HitCount: 4, Title: "Draft 1 Updated",
		Slug: "evo-draft-1", TargetKind: EvolutionTargetKindSkill,
		TriggerCond: "trig", RootCause: "cause", CorrectAction: "act", VerifyCmd: "go test", UpdatedAt: 2020,
	})
	if rErr != nil || created || refreshed.HitCount != 4 || refreshed.Title != "Draft 1 Updated" {
		t.Fatalf("refresh existing at cap failed: created=%v draft=%+v err=%v", created, refreshed, rErr)
	}
	// ws_beta stays completely isolated with 0 pending drafts and cannot read ws_alpha's draft.
	betaDrafts, betaPending, err := st.ListEvolutionDrafts("ws_beta")
	if err != nil || len(betaDrafts) != 0 || betaPending != 0 {
		t.Fatalf("ws_beta isolation violated: len=%d pending=%d err=%v", len(betaDrafts), betaPending, err)
	}
	if _, gErr := st.GetEvolutionDraft("ws_beta", "ed_a_1"); !errors.Is(gErr, ErrEvolutionDraftNotFound) {
		t.Fatalf("cross-workspace GetEvolutionDraft must fail, got %v", gErr)
	}
	// Applied -> RolledBack CAS transitions.
	if err := st.UpdateEvolutionDraftApplied("ws_alpha", "ed_a_1", EvolutionTargetKindSkill, EvolutionTargetScopeWorkspace, "evo-draft-1", "/tmp/x/SKILL.md", "h1", true, "old", "h0", 3000); err != nil {
		t.Fatalf("UpdateEvolutionDraftApplied: %v", err)
	}
	if err := st.UpdateEvolutionDraftStatus("ws_alpha", "ed_a_1", EvolutionDraftStatusApproved, EvolutionDraftStatusRolledBack, 3100); err != nil {
		t.Fatalf("UpdateEvolutionDraftStatus rollback: %v", err)
	}
	if err := st.UpdateEvolutionDraftStatus("ws_alpha", "ed_a_1", EvolutionDraftStatusApproved, EvolutionDraftStatusRolledBack, 3200); !errors.Is(err, ErrEvolutionInvalidState) {
		t.Fatalf("double rollback must fail CAS, got %v", err)
	}
}
