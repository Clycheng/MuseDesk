package orchestrator

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/procguard"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func initTempGitRepo(t *testing.T, dir string) {
	t.Helper()
	ctx := context.Background()
	if err := os.WriteFile(filepath.Join(dir, "README.md"), []byte("# demo\n"), 0o644); err != nil {
		t.Fatalf("write README: %v", err)
	}
	for _, args := range [][]string{
		{"init", "-b", "main"},
		{"config", "user.name", "Clycheng"},
		{"config", "user.email", "30332511+Clycheng@users.noreply.github.com"},
		{"add", "README.md"},
		{"commit", "-m", "init"},
	} {
		if out, err := runManagedGit(ctx, dir, args...); err != nil {
			t.Fatalf("git %v failed: %v (%s)", args, err, out)
		}
	}
}

func lastPatrolResult(sent *[]protocol.Envelope, mu *sync.Mutex) map[string]any {
	mu.Lock()
	defer mu.Unlock()
	for i := len(*sent) - 1; i >= 0; i-- {
		if (*sent)[i].Type == "evolution.patrol.action.result" {
			return (*sent)[i].Body
		}
	}
	return nil
}

func TestEvolutionPatrol4SignalsAndSelfHealLifecycle(t *testing.T) {
	o, wsRoot, _, sent, mu := setupEvolutionDraftTestOrch(t)
	initTempGitRepo(t, wsRoot)
	ctx := context.Background()
	now := time.Date(2027, 1, 1, 18, 0, 0, 0, time.UTC)
	o.evoHealth.nowFn = func() time.Time { return now }
	o.evoHealth.nprocFn = func() procguard.NProcSnapshot {
		return procguard.NProcSnapshot{Current: 860, Limit: 1000, Ratio: 0.86, Supported: true}
	}
	o.evoHealth.maintStatusFn = func(context.Context) (protocol.MaintenanceReport, error) {
		return protocol.MaintenanceReport{Disk: protocol.DiskPartitionStatus{LowDiskAlert: true, FreePercent: 4.2}, TotalReclaimableBytes: 600 << 20}, nil
	}
	// Trigger engine_degraded + task_stalled signals.
	o.recordEvolutionTurnTelemetry("ws_alpha", protocol.EngineClaude, "rate_limit", "rate_limit_429", 100)
	o.recordEvolutionTurnTelemetry("ws_alpha", protocol.EngineClaude, "rate_limit", "rate_limit_429", 100)
	o.recordEvolutionTurnTelemetry("ws_alpha", protocol.EngineClaude, "rate_limit", "rate_limit_429", 100)
	_ = o.store.UpsertTaskRun(storage.TaskRunRow{ID: "tr_stall", WorkspaceID: "ws_alpha", ThreadID: "th_1", Title: "卡住任务", Stage: "qa", Status: "blocked", UpdatedAt: now.Add(-time.Hour).UnixMilli(), CreatedAt: now.Add(-2 * time.Hour).UnixMilli()})

	// Stage 3A: 0-Token patrol produces 4 deduplicated defects.
	o.handleIncomingEvolutionPatrol(ctx, protocol.Envelope{Type: "evolution.patrol.run", Body: map[string]any{"workspaceId": "ws_alpha"}})
	resRun := lastPatrolResult(sent, mu)
	if resRun["ok"] != true || resRun["newCount"] != 4 {
		t.Fatalf("expected 4 new patrol defects, got %+v", resRun)
	}
	defects, _ := o.store.ListEvolutionDefects("ws_alpha")
	if len(defects) != 4 {
		t.Fatalf("expected 4 defects in store, got %d", len(defects))
	}
	defectID := defects[0].ID

	// Member origin rejected silently.
	mu.Lock()
	before := len(*sent)
	mu.Unlock()
	o.handleIncomingEvolutionPatrol(ctx, protocol.Envelope{Type: "evolution.selfheal.setEnabled", Body: map[string]any{"workspaceId": "ws_alpha", "enabled": true, "memberOrigin": true}})
	mu.Lock()
	after := len(*sent)
	mu.Unlock()
	if after != before {
		t.Fatalf("memberOrigin must be rejected")
	}

	// Stage 3B default OFF: start must fail.
	o.handleIncomingEvolutionPatrol(ctx, protocol.Envelope{Type: "evolution.selfheal.start", Body: map[string]any{"workspaceId": "ws_alpha", "defectId": defectID}})
	if res := lastPatrolResult(sent, mu); res["ok"] != false {
		t.Fatalf("selfheal must fail when default disabled: %+v", res)
	}
	// Invalid defectId (path traversal) must fail.
	o.handleIncomingEvolutionPatrol(ctx, protocol.Envelope{Type: "evolution.selfheal.setEnabled", Body: map[string]any{"workspaceId": "ws_alpha", "enabled": true}})
	o.handleIncomingEvolutionPatrol(ctx, protocol.Envelope{Type: "evolution.selfheal.start", Body: map[string]any{"workspaceId": "ws_alpha", "defectId": "../escape"}})
	if res := lastPatrolResult(sent, mu); res["ok"] != false {
		t.Fatalf("path traversal defectId must fail: %+v", res)
	}

	// Valid Stage 3B 4-gate run with concurrent race: strictly 1 succeeds, stops at awaiting_owner_merge, never modifies main.
	var wg sync.WaitGroup
	for i := 0; i < 3; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			o.handleIncomingEvolutionPatrol(ctx, protocol.Envelope{Type: "evolution.selfheal.start", Body: map[string]any{"workspaceId": "ws_alpha", "defectId": defectID}})
		}()
	}
	wg.Wait()
	runRow, _ := o.store.GetLatestSelfHealRun("ws_alpha")
	if runRow == nil || runRow.Stage != storage.SelfHealStageAwaitingOwnerMerge {
		t.Fatalf("4-gate selfheal failed: %+v", runRow)
	}
	if _, err := os.Stat(filepath.Join(runRow.WorktreePath, ".musedesk-selfheal-report.md")); err != nil {
		t.Fatalf("missing isolated worktree report: %v", err)
	}
	if mainDirty, _ := runManagedGit(ctx, wsRoot, "status", "--porcelain"); mainDirty != "" {
		t.Fatalf("main worktree must remain clean, got: %q", mainDirty)
	}

	// 2nd run within 24h MUST be blocked by daily limit <= 1.
	o.handleIncomingEvolutionPatrol(ctx, protocol.Envelope{Type: "evolution.selfheal.start", Body: map[string]any{"workspaceId": "ws_alpha", "defectId": defects[1].ID}})
	if res := lastPatrolResult(sent, mu); res["ok"] != false || !strings.Contains(res["error"].(string), "配额") {
		t.Fatalf("2nd run within 24h must be rejected by daily quota: %+v", res)
	}

	// 1-click cleanup removes isolated worktree and branch cleanly.
	o.handleIncomingEvolutionPatrol(ctx, protocol.Envelope{Type: "evolution.selfheal.cleanup", Body: map[string]any{"workspaceId": "ws_alpha", "runId": runRow.ID}})
	cleanRes := lastPatrolResult(sent, mu)
	if cleanRes["ok"] != true {
		t.Fatalf("cleanup failed: %+v", cleanRes)
	}
	if _, err := os.Stat(runRow.WorktreePath); !os.IsNotExist(err) {
		t.Fatalf("worktree path should be removed after cleanup, stat err=%v", err)
	}
}

func TestEvolutionSelfHealCloudSandboxHardBlock(t *testing.T) {
	o, _, _, sent, mu := setupEvolutionDraftTestOrch(t)
	t.Setenv("CLOUD_SANDBOX_MODE", "1")
	t.Setenv("MUSEDESK_CLOUD_WORKSPACE_ROOT", t.TempDir())
	ctx := context.Background()

	o.handleIncomingEvolutionPatrol(ctx, protocol.Envelope{Type: "evolution.selfheal.setEnabled", Body: map[string]any{"workspaceId": "ws_alpha", "enabled": true}})
	if res := lastPatrolResult(sent, mu); res["ok"] != false || res["cloudSandboxBlocked"] != true {
		t.Fatalf("cloud sandbox must hard-block setEnabled: %+v", res)
	}
	o.handleIncomingEvolutionPatrol(ctx, protocol.Envelope{Type: "evolution.selfheal.start", Body: map[string]any{"workspaceId": "ws_alpha", "defectId": "def_0123456789abcdef"}})
	if res := lastPatrolResult(sent, mu); res["ok"] != false {
		t.Fatalf("cloud sandbox must hard-block start: %+v", res)
	}
}
