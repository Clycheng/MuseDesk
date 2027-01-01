package orchestrator

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestEvolutionSelfHealConcurrentCleanupBlockedAndDefectRestored(t *testing.T) {
	o, wsRoot, _, sent, mu := setupEvolutionDraftTestOrch(t)
	initTempGitRepo(t, wsRoot)
	ctx := context.Background()
	_, _ = o.store.UpsertEvolutionDefect(storage.EvolutionDefectRow{
		WorkspaceID: "ws_alpha", SignalType: "nproc_high", Severity: "critical",
		Fingerprint: "nproc:high", Title: "High NProc", Evidence: "85%", LastSeenAt: 1000,
	})
	defects, _ := o.store.ListEvolutionDefects("ws_alpha")
	defectID := defects[0].ID
	_ = o.store.SetEvolutionSelfHealEnabled("ws_alpha", true)

	inVerify := make(chan struct{})
	releaseVerify := make(chan struct{})
	o.evoHealth.selfHealVerifyFn = func(_ context.Context, _ string, _ *storage.EvolutionDefectRow) (string, error) {
		close(inVerify)
		<-releaseVerify
		return "verified", nil
	}

	doneStart := make(chan struct{})
	go func() {
		defer close(doneStart)
		o.handleIncomingEvolutionPatrol(ctx, protocol.Envelope{Type: "evolution.selfheal.start", Body: map[string]any{"workspaceId": "ws_alpha", "defectId": defectID}})
	}()
	<-inVerify

	// [P1-1] Concurrent cleanup while self-heal is active MUST be rejected and worktree must stay intact.
	activeRun, _ := o.store.GetLatestSelfHealRun("ws_alpha")
	if activeRun == nil {
		t.Fatalf("expected active selfheal run in store")
	}
	if _, err := o.cleanupSelfHealWorktree(ctx, "ws_alpha", activeRun.ID); err == nil {
		t.Fatalf("cleanup during active self-heal must fail-closed")
	}
	if _, err := os.Stat(filepath.Join(activeRun.WorktreePath, ".musedesk-selfheal-report.md")); err != nil {
		t.Fatalf("worktree report must remain intact after rejected concurrent cleanup: %v", err)
	}

	close(releaseVerify)
	<-doneStart

	// After terminal state, cleanup succeeds, restores defect -> open (so dismiss works), and 2nd cleanup is idempotent.
	o.handleIncomingEvolutionPatrol(ctx, protocol.Envelope{Type: "evolution.selfheal.cleanup", Body: map[string]any{"workspaceId": "ws_alpha", "runId": activeRun.ID}})
	if res := lastPatrolResult(sent, mu); res["ok"] != true {
		t.Fatalf("post-terminal cleanup failed: %+v", res)
	}
	if d, _ := o.store.GetEvolutionDefect("ws_alpha", defectID); d == nil || d.Status != storage.EvolutionDefectStatusOpen {
		t.Fatalf("cleanup must restore defect status to open, got %+v", d)
	}
	o.handleIncomingEvolutionPatrol(ctx, protocol.Envelope{Type: "evolution.defect.dismiss", Body: map[string]any{"workspaceId": "ws_alpha", "defectId": defectID}})
	if res := lastPatrolResult(sent, mu); res["ok"] != true {
		t.Fatalf("dismiss after cleanup must succeed: %+v", res)
	}
	if run2, err := o.cleanupSelfHealWorktree(ctx, "ws_alpha", activeRun.ID); err != nil || run2 == nil || run2.Stage != storage.SelfHealStageCleanedUp {
		t.Fatalf("idempotent 2nd cleanup failed: run=%+v err=%v", run2, err)
	}
}

func TestEvolutionSelfHealFailureRestoresDefectToOpen(t *testing.T) {
	o, wsRoot, _, _, _ := setupEvolutionDraftTestOrch(t)
	initTempGitRepo(t, wsRoot)
	ctx := context.Background()
	_, _ = o.store.UpsertEvolutionDefect(storage.EvolutionDefectRow{
		WorkspaceID: "ws_alpha", SignalType: "disk_wal_warn", Severity: "warn",
		Fingerprint: "disk:wal_warn", Title: "Disk Warn", Evidence: "600MiB", LastSeenAt: 1000,
	})
	defects, _ := o.store.ListEvolutionDefects("ws_alpha")
	defectID := defects[0].ID
	_ = o.store.SetEvolutionSelfHealEnabled("ws_alpha", true)
	o.evoHealth.selfHealVerifyFn = func(_ context.Context, _ string, _ *storage.EvolutionDefectRow) (string, error) {
		return "red", errors.New("verify failed")
	}

	run, err := o.startControlledSelfHeal(ctx, "ws_alpha", defectID)
	if err == nil || run == nil || run.Stage != storage.SelfHealStageFailed {
		t.Fatalf("expected failed selfheal run, got run=%+v err=%v", run, err)
	}
	if d, _ := o.store.GetEvolutionDefect("ws_alpha", defectID); d == nil || d.Status != storage.EvolutionDefectStatusOpen {
		t.Fatalf("failed selfheal must restore defect to open (no zombie), got %+v", d)
	}
	// Cleanup of failed run removes isolated worktree cleanly.
	if _, cErr := o.cleanupSelfHealWorktree(ctx, "ws_alpha", run.ID); cErr != nil {
		t.Fatalf("cleanup after failed run: %v", cErr)
	}
}
