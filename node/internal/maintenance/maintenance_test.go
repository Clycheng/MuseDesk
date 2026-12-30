package maintenance

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestIsLowDiskDualThreshold(t *testing.T) {
	gib := int64(1024 * 1024 * 1024)
	// 10% free AND 10 GiB free -> alert true.
	if pct, alert := IsLowDisk(100*gib, 10*gib); !alert || pct != 10.0 {
		t.Fatalf("expected low disk alert for 10%%/10GiB, got pct=%.1f alert=%v", pct, alert)
	}
	// 10% free on 1 TiB drive (100 GiB free >= 20 GiB) -> alert false (no large-drive false alarm).
	if _, alert := IsLowDisk(1000*gib, 100*gib); alert {
		t.Fatalf("expected no alert when free bytes >= 20 GiB even if < 15%%")
	}
	// 25% free on small 40 GiB drive (10 GiB free) -> alert false.
	if _, alert := IsLowDisk(40*gib, 10*gib); alert {
		t.Fatalf("expected no alert when free percent >= 15%%")
	}
}

func runGitCmd(t *testing.T, dir string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(),
		"GIT_AUTHOR_NAME=Clycheng",
		"GIT_AUTHOR_EMAIL=30332511+Clycheng@users.noreply.github.com",
		"GIT_COMMITTER_NAME=Clycheng",
		"GIT_COMMITTER_EMAIL=30332511+Clycheng@users.noreply.github.com",
	)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v failed: %v\n%s", args, err, string(out))
	}
}

func TestL1WorktreeGC_FourGates(t *testing.T) {
	base := t.TempDir()
	mainRepo := filepath.Join(base, "repo-main")
	if err := os.MkdirAll(mainRepo, 0o755); err != nil {
		t.Fatal(err)
	}
	runGitCmd(t, mainRepo, "init", "-b", "main")
	if err := os.WriteFile(filepath.Join(mainRepo, "README.md"), []byte("hello\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	runGitCmd(t, mainRepo, "add", "README.md")
	runGitCmd(t, mainRepo, "commit", "-m", "initial")

	wtMerged := filepath.Join(base, "wt-merged")
	wtDirty := filepath.Join(base, "wt-dirty")
	wtUnmerged := filepath.Join(base, "wt-unmerged")
	wtActive := filepath.Join(base, "wt-active")

	runGitCmd(t, mainRepo, "worktree", "add", "-b", "feat/merged", wtMerged, "main")
	runGitCmd(t, mainRepo, "worktree", "add", "-b", "feat/dirty", wtDirty, "main")
	runGitCmd(t, mainRepo, "worktree", "add", "-b", "feat/unmerged", wtUnmerged, "main")
	runGitCmd(t, mainRepo, "worktree", "add", "-b", "feat/active", wtActive, "main")

	// Make wtDirty dirty (untracked file).
	if err := os.WriteFile(filepath.Join(wtDirty, "wip.txt"), []byte("dirty"), 0o644); err != nil {
		t.Fatal(err)
	}
	// Make wtUnmerged have an unmerged commit ahead of main.
	if err := os.WriteFile(filepath.Join(wtUnmerged, "feature.txt"), []byte("ahead"), 0o644); err != nil {
		t.Fatal(err)
	}
	runGitCmd(t, wtUnmerged, "add", "feature.txt")
	runGitCmd(t, wtUnmerged, "commit", "-m", "unmerged work")

	musedeskHome := filepath.Join(base, "musedesk-home")
	sched := NewScheduler(Hooks{
		BaseDir:            musedeskHome,
		ListWorkspaceRoots: func() []string { return []string{mainRepo} },
		ActiveCWDs:         func() []string { return []string{wtActive} },
	})

	dry, err := sched.DryRun(context.Background(), false)
	if err != nil {
		t.Fatalf("DryRun failed: %v", err)
	}
	l1Dry := findCategory(t, dry, "L1")
	if l1Dry.ItemCount != 1 || l1Dry.SkippedCount != 3 {
		t.Fatalf("expected 1 reclaimable & 3 skipped in L1 DryRun, got itemCount=%d skipped=%d items=%+v",
			l1Dry.ItemCount, l1Dry.SkippedCount, l1Dry.Items)
	}

	cleaned, err := sched.RunSafeClean(context.Background(), "test")
	if err != nil {
		t.Fatalf("RunSafeClean failed: %v", err)
	}
	l1Clean := findCategory(t, cleaned, "L1")
	if l1Clean.ItemCount != 1 || l1Clean.SkippedCount != 3 {
		t.Fatalf("expected 1 freed & 3 skipped in L1 Clean, got itemCount=%d skipped=%d items=%+v",
			l1Clean.ItemCount, l1Clean.SkippedCount, l1Clean.Items)
	}
	if _, err := os.Stat(wtMerged); !os.IsNotExist(err) {
		t.Fatalf("expected merged clean worktree %s removed", wtMerged)
	}
	for _, keep := range []string{mainRepo, wtDirty, wtUnmerged, wtActive} {
		if _, err := os.Stat(keep); err != nil {
			t.Fatalf("SECURITY/DATA LOSS: worktree %s must remain intact: %v", keep, err)
		}
	}
}

func TestL2LogCopyTruncatePreservesInodeAndWALCheckpoint(t *testing.T) {
	base := t.TempDir()
	dataDir := filepath.Join(base, "data")
	logPath := filepath.Join(base, "node.stdout.log")

	// Open a persistent writer FD simulating launchd/daemon stdout redirection.
	writer, err := os.OpenFile(logPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = writer.Close() }()

	if _, err := writer.WriteString(strings.Repeat("A", 4096)); err != nil {
		t.Fatal(err)
	}
	// Seed existing .2/.3 (so .2->.3 evicts .3) and an excess .4 backup that must be pruned.
	if err := os.WriteFile(logPath+".2", []byte(strings.Repeat("B", 1024)), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(logPath+".3", []byte(strings.Repeat("C", 2048)), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(logPath+".4", []byte(strings.Repeat("D", 512)), 0o600); err != nil {
		t.Fatal(err)
	}

	st, err := storage.Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = st.Close() }()
	// Write a workspace to generate SQLite WAL frames.
	if err := st.UpsertWorkspace(storage.WorkspaceRow{ID: "ws_1", Name: "Demo", RootPath: base}); err != nil {
		t.Fatal(err)
	}

	activeTurns := false
	sched := NewScheduler(Hooks{
		BaseDir:        base,
		DataDir:        dataDir,
		MaxLogBytes:    1024,
		HasActiveTurns: func() bool { return activeTurns },
		CheckpointWAL:  st.CheckpointWAL,
	})

	rep, err := sched.RunSafeClean(context.Background(), "test")
	if err != nil {
		t.Fatalf("RunSafeClean failed: %v", err)
	}
	l2 := findCategory(t, rep, "L2")
	// Net freed bytes from logs = evicted .3 (2048) + pruned .4 (512) = 2560 (plus any WAL bytes).
	if l2.FreedBytes < 2560 {
		t.Fatalf("expected >=2560 net freed bytes in L2, got %d", l2.FreedBytes)
	}
	if _, err := os.Stat(logPath + ".1"); err != nil {
		t.Fatalf("expected rotated backup .1: %v", err)
	}
	if _, err := os.Stat(logPath + ".4"); !os.IsNotExist(err) {
		t.Fatalf("expected excess .4 backup pruned")
	}
	// Write again to the ALREADY-OPEN file handle and verify it lands in node.stdout.log (inode preserved).
	if _, err := writer.WriteString("post-rotate-live-line\n"); err != nil {
		t.Fatal(err)
	}
	liveContent, err := os.ReadFile(logPath)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(liveContent), "post-rotate-live-line") {
		t.Fatalf("expected copy-and-truncate to preserve open FD inode, got %q", string(liveContent))
	}

	// Verify WAL checkpoint is skipped while active turns are in flight.
	if err := st.UpsertWorkspace(storage.WorkspaceRow{ID: "ws_2", Name: "Demo2", RootPath: filepath.Join(base, "w2")}); err != nil {
		t.Fatal(err)
	}
	activeTurns = true
	repBusy, err := sched.RunSafeClean(context.Background(), "test")
	if err != nil {
		t.Fatal(err)
	}
	l2Busy := findCategory(t, repBusy, "L2")
	foundSkip := false
	for _, it := range l2Busy.Items {
		if it.Action == "skipped" && it.Reason == "active_turns_in_flight" {
			foundSkip = true
		}
	}
	if !foundSkip {
		t.Fatalf("expected WAL checkpoint skipped when active turns in flight, items=%+v", l2Busy.Items)
	}
}

func TestL3OrphanAttachmentsAndTenantProtection(t *testing.T) {
	base := t.TempDir()
	dataDir := filepath.Join(base, "data")
	tmpDir := filepath.Join(base, "sys-tmp")
	attDir := filepath.Join(dataDir, "attachments")
	tenantAttDir := filepath.Join(dataDir, "tenants", "t_alice_1", "data", "attachments")
	scratchDir := filepath.Join(base, "scratch")
	for _, d := range []string{attDir, tenantAttDir, scratchDir, tmpDir} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			t.Fatal(err)
		}
	}

	now := time.Now()
	oldTime := now.Add(-10 * 24 * time.Hour)
	freshTime := now.Add(-2 * time.Hour)

	writeAged := func(p, body string, mt time.Time) {
		if err := os.WriteFile(p, []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(p, mt, mt); err != nil {
			t.Fatal(err)
		}
	}

	refAtt := filepath.Join(attDir, "referenced.png")
	freshOrphan := filepath.Join(attDir, "fresh-upload.png")
	oldOrphan := filepath.Join(attDir, "old-orphan.png")
	tenantAtt := filepath.Join(tenantAttDir, "tenant-secret.png")
	oldScratch := filepath.Join(scratchDir, "old-dump.log")
	freshScratch := filepath.Join(scratchDir, "fresh-dump.log")
	gateLock := filepath.Join(tmpDir, "musedesk-wt-gate-web.lock")
	oldTmp := filepath.Join(tmpDir, "musedesk-stale-render.tmp")

	writeAged(refAtt, "ref-bytes", oldTime)
	writeAged(freshOrphan, "fresh-bytes", freshTime)
	writeAged(oldOrphan, "orphan-bytes", oldTime)
	writeAged(tenantAtt, "tenant-bytes", oldTime)
	writeAged(oldScratch, "old-scratch", oldTime)
	writeAged(freshScratch, "fresh-scratch", freshTime)
	writeAged(gateLock, "lock", oldTime)
	writeAged(oldTmp, "old-tmp", oldTime)

	sched := NewScheduler(Hooks{
		BaseDir: base,
		DataDir: dataDir,
		TempDir: tmpDir,
		ReferencedAttachments: func() (map[string]bool, error) {
			return map[string]bool{"referenced.png": true}, nil
		},
		Now: func() time.Time { return now },
	})

	rep, err := sched.RunSafeClean(context.Background(), "test")
	if err != nil {
		t.Fatal(err)
	}
	l3 := findCategory(t, rep, "L3")
	if l3.ItemCount != 3 {
		t.Fatalf("expected exactly 3 L3 items freed (oldOrphan, oldScratch, oldTmp), got %d: %+v", l3.ItemCount, l3.Items)
	}
	for _, deleted := range []string{oldOrphan, oldScratch, oldTmp} {
		if _, err := os.Stat(deleted); !os.IsNotExist(err) {
			t.Fatalf("expected %s deleted", deleted)
		}
	}
	for _, kept := range []string{refAtt, freshOrphan, tenantAtt, freshScratch, gateLock} {
		if _, err := os.Stat(kept); err != nil {
			t.Fatalf("PROTECTED FILE DELETED: %s: %v", kept, err)
		}
	}
}

func TestL4DevCachesNeverAutoDeletedAndL5IdleSessions(t *testing.T) {
	base := t.TempDir()
	tmpDir := filepath.Join(base, "sys-tmp")
	devCache := filepath.Join(base, "fake-go-cache")
	if err := os.MkdirAll(tmpDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(devCache, 0o700); err != nil {
		t.Fatal(err)
	}
	cacheFile := filepath.Join(devCache, "obj.a")
	if err := os.WriteFile(cacheFile, []byte(strings.Repeat("x", 2048)), 0o600); err != nil {
		t.Fatal(err)
	}

	reapedCalls := 0
	var lastTTL time.Duration
	activeTurns := false
	buildLocked := false

	sched := NewScheduler(Hooks{
		BaseDir:           base,
		TempDir:           tmpDir,
		DevCacheDirs:      func() []string { return []string{devCache} },
		HasActiveTurns:    func() bool { return activeTurns },
		IsBuildLockActive: func() bool { return buildLocked },
		ReapIdleSessions: func(idleTTL time.Duration) int {
			reapedCalls++
			lastTTL = idleTTL
			return 2
		},
	})

	// DryRun with includeDevCaches=true previews L4 without deleting.
	dry, err := sched.DryRun(context.Background(), true)
	if err != nil {
		t.Fatal(err)
	}
	l4Dry := findCategory(t, dry, "L4")
	if l4Dry.SafeAuto || l4Dry.ReclaimableBytes != 2048 {
		t.Fatalf("expected L4 safeAuto=false reclaimable=2048, got %+v", l4Dry)
	}

	// Active build lock skips L4 preview safely.
	buildLocked = true
	dryLocked, err := sched.DryRun(context.Background(), true)
	if err != nil {
		t.Fatal(err)
	}
	l4Locked := findCategory(t, dryLocked, "L4")
	if l4Locked.SkippedCount != 1 {
		t.Fatalf("expected L4 skipped when wt-gate lock held, got %+v", l4Locked)
	}
	buildLocked = false

	// RunSafeClean MUST NEVER delete L4 dev cache even if optInDevCaches=true, and MUST invoke L5 idle reap.
	optIn := true
	if _, err := sched.UpdateConfig(ConfigPatch{OptInDevCaches: &optIn}); err != nil {
		t.Fatal(err)
	}
	clean, err := sched.RunSafeClean(context.Background(), "manual")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(cacheFile); err != nil {
		t.Fatalf("REDLINE VIOLATION: L4 dev cache was deleted by RunSafeClean!")
	}
	l5 := findCategory(t, clean, "L5")
	if reapedCalls != 1 || lastTTL != 30*time.Minute || l5.ItemCount != 2 {
		t.Fatalf("expected L5 reap once with 30m TTL returning 2, got calls=%d ttl=%v l5=%+v", reapedCalls, lastTTL, l5)
	}
	if clean.LastRunAt == 0 || clean.LastAuditSummary == "" {
		t.Fatalf("expected audit summary recorded after RunSafeClean, got %+v", clean)
	}

	// Active turns guard skips L5 reap.
	activeTurns = true
	cleanActive, err := sched.RunSafeClean(context.Background(), "manual")
	if err != nil {
		t.Fatal(err)
	}
	l5Active := findCategory(t, cleanActive, "L5")
	if reapedCalls != 1 || l5Active.SkippedCount != 1 {
		t.Fatalf("expected L5 skipped while active turns running, got calls=%d l5=%+v", reapedCalls, l5Active)
	}
}

func findCategory(t *testing.T, rep protocol.MaintenanceReport, layer string) protocol.MaintenanceCategoryReport {
	t.Helper()
	for _, c := range rep.Categories {
		if c.Layer == layer {
			return c
		}
	}
	t.Fatalf("category %s not found in report %+v", layer, rep)
	return protocol.MaintenanceCategoryReport{}
}
