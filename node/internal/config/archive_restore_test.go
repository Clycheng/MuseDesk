package config

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestValidateArchiveNameAndTraversalRejection(t *testing.T) {
	for _, bad := range []string{
		"",
		".",
		"..",
		".hidden",
		"../etc",
		"a/b",
		`a\b`,
		"foo\x00bar",
	} {
		if err := ValidateArchiveName(bad); err == nil {
			t.Fatalf("expected ValidateArchiveName(%q) to fail", bad)
		}
	}
	for _, good := range []string{
		"hst_abc-20261227-060936",
		"pre-restore-20261227-061200",
		"archive_1.bak",
	} {
		if err := ValidateArchiveName(good); err != nil {
			t.Fatalf("expected ValidateArchiveName(%q) to succeed, got %v", good, err)
		}
	}
}

func TestListResolveAndRestoreArchiveLifecycleAndSecurity(t *testing.T) {
	base := t.TempDir()
	archiveRoot := filepath.Join(base, "archive")
	if err := os.MkdirAll(archiveRoot, 0o700); err != nil {
		t.Fatal(err)
	}

	// Empty list when only invalid / hidden / non-dir / symlink entries exist.
	archOld := filepath.Join(archiveRoot, "hst_old-20261226-100000")
	archNew := filepath.Join(archiveRoot, "hst_new-20261227-060936")
	archEmpty := filepath.Join(archiveRoot, "hst_empty-20261227-070000")
	for _, dir := range []string{archOld, archNew, archEmpty} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(archOld, "node.db"), []byte("old-db-bytes"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(archNew, "node.db"), []byte("new-db-bytes-larger"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := SaveDataOwner(archNew, &DataOwner{ServerURL: "https://musedesk.cc", HostID: "hst_new", AccountScope: "scopeA"}); err != nil {
		t.Fatal(err)
	}
	// Hidden dir and plain file should be skipped by ListArchives.
	_ = os.MkdirAll(filepath.Join(archiveRoot, ".secret"), 0o700)
	_ = os.WriteFile(filepath.Join(archiveRoot, "not-a-dir.txt"), []byte("x"), 0o600)

	tOld := time.Date(2026, 12, 26, 10, 0, 0, 0, time.UTC)
	tNew := time.Date(2026, 12, 27, 6, 9, 36, 0, time.UTC)
	tEmpty := time.Date(2026, 12, 25, 1, 0, 0, 0, time.UTC)
	_ = os.Chtimes(archOld, tOld, tOld)
	_ = os.Chtimes(archNew, tNew, tNew)
	_ = os.Chtimes(archEmpty, tEmpty, tEmpty)

	// Symlink escape attempt inside archive/.
	outside := t.TempDir()
	_ = os.WriteFile(filepath.Join(outside, "node.db"), []byte("outside-secret"), 0o600)
	symlinkCreated := false
	if runtime.GOOS != "windows" {
		if err := os.Symlink(outside, filepath.Join(archiveRoot, "evil-link")); err == nil {
			symlinkCreated = true
		}
	}

	list, err := ListArchives(base)
	if err != nil {
		t.Fatalf("ListArchives: %v", err)
	}
	if len(list) != 3 {
		t.Fatalf("expected 3 regular archive dirs (skipping hidden/file/symlink), got %d: %+v", len(list), list)
	}
	if list[0].Name != "hst_new-20261227-060936" || !list[0].HasNodeDB || list[0].Owner == nil || list[0].Owner.HostID != "hst_new" {
		t.Fatalf("unexpected newest archive entry: %+v", list[0])
	}
	if list[1].Name != "hst_old-20261226-100000" {
		t.Fatalf("expected second entry hst_old, got %+v", list[1])
	}

	// Security rejections.
	if _, err := ResolveArchiveTarget(base, "../outside", false); err == nil {
		t.Fatalf("expected traversal rejection")
	}
	if symlinkCreated {
		if _, err := ResolveArchiveTarget(base, "evil-link", false); err == nil {
			t.Fatalf("expected symlink archive rejection")
		}
	}
	if _, err := ResolveArchiveTarget(base, "hst_empty-20261227-070000", false); err == nil {
		t.Fatalf("expected empty archive rejection")
	}
	if _, err := ResolveArchiveTarget(base, "hst_new-20261227-060936", true); err == nil {
		t.Fatalf("expected name + --latest conflict rejection")
	}

	// Resolve --latest selects newest non-empty archive (skipping newer stray empty dirs).
	latestEnt, err := ResolveArchiveTarget(base, "", true)
	if err != nil || latestEnt.Name != "hst_new-20261227-060936" {
		t.Fatalf("ResolveArchiveTarget(--latest) = %+v, err=%v", latestEnt, err)
	}
	strayEmpty := filepath.Join(archiveRoot, "stray-empty-20261227-080000")
	if err := os.MkdirAll(strayEmpty, 0o700); err != nil {
		t.Fatal(err)
	}
	tStray := time.Date(2026, 12, 27, 8, 0, 0, 0, time.UTC)
	_ = os.Chtimes(strayEmpty, tStray, tStray)
	latestSkipEmpty, err := ResolveArchiveTarget(base, "", true)
	if err != nil || latestSkipEmpty.Name != "hst_new-20261227-060936" {
		t.Fatalf("ResolveArchiveTarget(--latest) should skip newer empty dir, got %+v, err=%v", latestSkipEmpty, err)
	}
	_ = os.RemoveAll(strayEmpty)

	// Non-empty current data/ -> RestoreArchive backs up current to pre-restore-* and restores target.
	dataDir := filepath.Join(base, "data")
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dataDir, "node.db"), []byte("current-active-db"), 0o600); err != nil {
		t.Fatal(err)
	}

	fixedNow := time.Date(2026, 12, 27, 7, 30, 0, 0, time.UTC)
	res, err := RestoreArchive(base, "hst_new-20261227-060936", fixedNow)
	if err != nil {
		t.Fatalf("RestoreArchive failed: %v", err)
	}
	if res.RestoredFrom != "hst_new-20261227-060936" || !strings.HasPrefix(res.BackupName, "pre-restore-20261227-073000") {
		t.Fatalf("unexpected RestoreResult: %+v", res)
	}
	gotDB, _ := os.ReadFile(filepath.Join(dataDir, "node.db"))
	if string(gotDB) != "new-db-bytes-larger" {
		t.Fatalf("restored node.db mismatch: %q", string(gotDB))
	}
	bakDB, _ := os.ReadFile(filepath.Join(res.BackupPath, "node.db"))
	if string(bakDB) != "current-active-db" {
		t.Fatalf("pre-restore backup node.db mismatch: %q", string(bakDB))
	}

	// Rollback test: if second rename (archive -> data) fails, original data/ must be rolled back automatically!
	renameCalls := 0
	_, rbErr := restoreArchiveWithRename(base, "hst_old-20261226-100000", fixedNow, func(oldpath, newpath string) error {
		renameCalls++
		if renameCalls == 2 {
			return errors.New("simulated rename failure")
		}
		return os.Rename(oldpath, newpath)
	})
	if rbErr == nil || !strings.Contains(rbErr.Error(), "restored automatically") {
		t.Fatalf("expected rollback message on rename failure, got %v", rbErr)
	}
	stillDB, _ := os.ReadFile(filepath.Join(dataDir, "node.db"))
	if string(stillDB) != "new-db-bytes-larger" {
		t.Fatalf("rollback failed to restore original data/node.db, got %q", string(stillDB))
	}

	// Empty data/dir (only .owner) -> RestoreArchive removes empty dir cleanly and creates NO pre-restore backup.
	_ = os.Remove(filepath.Join(dataDir, "node.db"))
	resEmpty, err := RestoreArchive(base, "hst_old-20261226-100000", fixedNow)
	if err != nil {
		t.Fatalf("RestoreArchive onto empty dataDir failed: %v", err)
	}
	if resEmpty.BackupPath != "" {
		t.Fatalf("expected no backup when dataDir had no user data, got %+v", resEmpty)
	}
	gotOldDB, _ := os.ReadFile(filepath.Join(dataDir, "node.db"))
	if string(gotOldDB) != "old-db-bytes" {
		t.Fatalf("expected old-db-bytes, got %q", string(gotOldDB))
	}
}

func TestProbeInstanceLockZeroSideEffect(t *testing.T) {
	base := t.TempDir()
	// 1. Before node.lock exists -> returns false and MUST NOT create node.lock.
	running, holder := ProbeInstanceLock(base)
	if running || holder != nil {
		t.Fatalf("expected not running when lock file absent, got running=%v holder=%+v", running, holder)
	}
	if _, err := os.Stat(filepath.Join(base, "node.lock")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("ProbeInstanceLock must not create node.lock (stat err=%v)", err)
	}

	// 2. While lock is held -> returns running=true + holder metadata.
	lock, err := AcquireInstanceLock(base, "start", "hst_probe_1")
	if err != nil {
		t.Fatalf("AcquireInstanceLock: %v", err)
	}
	running, holder = ProbeInstanceLock(base)
	if !running || holder == nil || holder.Command != "start" || holder.HostID != "hst_probe_1" {
		t.Fatalf("expected running=true with holder metadata, got running=%v holder=%+v", running, holder)
	}

	// 3. After lock released -> returns running=false without mutating metadata.
	if err := lock.Release(); err != nil {
		t.Fatalf("Release: %v", err)
	}
	running, holder = ProbeInstanceLock(base)
	if running || holder != nil {
		t.Fatalf("expected running=false after release, got running=%v holder=%+v", running, holder)
	}
}
