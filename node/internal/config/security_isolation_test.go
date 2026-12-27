package config

import (
	"bufio"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestBaseDirSupportsMusedeskHomeAndHelpers(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("MUSEDESK_HOME", dir)

	got, err := BaseDir()
	if err != nil {
		t.Fatalf("BaseDir: %v", err)
	}
	want, _ := filepath.Abs(dir)
	if got != want {
		t.Fatalf("BaseDir = %q, want %q", got, want)
	}

	if HasActiveBinding(nil) || HasActiveBinding(&NodeConfig{HostID: "hst_1"}) || HasActiveBinding(&NodeConfig{DeviceToken: "tok"}) {
		t.Fatalf("expected HasActiveBinding=false for incomplete configs")
	}
	cfg := &NodeConfig{
		ServerURL:    "https://musedesk.cc",
		HostID:       "hst_abc",
		DeviceToken:  "dtk_secret",
		AccountScope: strings.Repeat("a", 64),
		HostName:     "TestMac",
	}
	if !HasActiveBinding(cfg) {
		t.Fatalf("expected HasActiveBinding=true")
	}
	if err := Save(cfg); err != nil {
		t.Fatalf("Save: %v", err)
	}
	loaded, err := Load()
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if loaded.AccountScope != cfg.AccountScope {
		t.Fatalf("AccountScope = %q, want %q", loaded.AccountScope, cfg.AccountScope)
	}
	if err := Remove(); err != nil {
		t.Fatalf("Remove: %v", err)
	}
	if Exists() {
		t.Fatalf("expected Exists=false after Remove")
	}
	// Second Remove is idempotent.
	if err := Remove(); err != nil {
		t.Fatalf("second Remove should be nil, got %v", err)
	}
}

// TestInstanceLockHelperProcess is invoked as a real child process to exercise
// OS-enforced cross-process locking and SIGKILL crash recovery.
func TestInstanceLockHelperProcess(t *testing.T) {
	if os.Getenv("MUSEDESK_TEST_LOCK_HELPER") != "1" {
		return
	}
	baseDir := os.Getenv("MUSEDESK_TEST_LOCK_DIR")
	command := os.Getenv("MUSEDESK_TEST_LOCK_CMD")
	hostID := os.Getenv("MUSEDESK_TEST_LOCK_HOST")
	lock, err := AcquireInstanceLock(baseDir, command, hostID)
	if err != nil {
		fmt.Fprintf(os.Stderr, "LOCK_ERROR:%v\n", err)
		os.Exit(2)
	}
	fmt.Printf("LOCKED:%d\n", os.Getpid())
	// Stay alive until parent kills us or closes stdin.
	_, _ = os.Stdin.Read(make([]byte, 1))
	_ = lock.Release()
	os.Exit(0)
}

func TestInstanceLockCrossProcessContentionCrashRecoveryAndMultiHome(t *testing.T) {
	homeA := t.TempDir()
	homeB := t.TempDir()

	// Spawn real child process holding node.lock in homeA.
	cmd := exec.Command(os.Args[0], "-test.run=^TestInstanceLockHelperProcess$")
	cmd.Env = append(os.Environ(),
		"MUSEDESK_TEST_LOCK_HELPER=1",
		"MUSEDESK_TEST_LOCK_DIR="+homeA,
		"MUSEDESK_TEST_LOCK_CMD=start",
		"MUSEDESK_TEST_LOCK_HOST=hst_holder_1",
	)
	stdinPipe, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	stdoutPipe, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatalf("start helper: %v", err)
	}
	defer func() {
		_ = stdinPipe.Close()
		if cmd.Process != nil {
			_ = cmd.Process.Kill()
		}
		_ = cmd.Wait()
	}()

	reader := bufio.NewReader(stdoutPipe)
	line, err := reader.ReadString('\n')
	if err != nil || !strings.HasPrefix(line, "LOCKED:") {
		t.Fatalf("helper failed to acquire lock: line=%q err=%v", line, err)
	}

	// 1. Contending acquisition on homeA must fail immediately with holder metadata.
	_, err = AcquireInstanceLock(homeA, "pair", "")
	if err == nil {
		t.Fatalf("expected lock contention error for %s", homeA)
	}
	var lockErr *InstanceLockError
	if !errors.As(err, &lockErr) {
		t.Fatalf("expected *InstanceLockError, got %T: %v", err, err)
	}
	if lockErr.Holder == nil || lockErr.Holder.PID != cmd.Process.Pid || lockErr.Holder.HostID != "hst_holder_1" || lockErr.Holder.Command != "start" {
		t.Fatalf("unexpected lock holder metadata: %+v", lockErr.Holder)
	}
	if !strings.Contains(lockErr.Error(), "hst_holder_1") {
		t.Fatalf("expected hostId in error message, got %q", lockErr.Error())
	}

	// 2. Different MUSEDESK_HOME (homeB) can acquire its own lock concurrently.
	lockB, err := AcquireInstanceLock(homeB, "start", "hst_other_home")
	if err != nil {
		t.Fatalf("expected independent homeB lock to succeed, got %v", err)
	}
	if err := lockB.UpdateMeta("start", "hst_other_home_2"); err != nil {
		t.Fatalf("UpdateMeta: %v", err)
	}
	if err := lockB.Release(); err != nil {
		t.Fatalf("Release lockB: %v", err)
	}
	// Idempotent second release & lock file retained on disk (prevents Unix inode race).
	if err := lockB.Release(); err != nil {
		t.Fatalf("second Release should be nil, got %v", err)
	}
	if _, statErr := os.Stat(lockB.Path()); statErr != nil {
		t.Fatalf("expected node.lock to remain on disk after release, got %v", statErr)
	}

	// 3. Force-kill (SIGKILL / TerminateProcess) child process -> OS kernel releases lock automatically.
	if err := cmd.Process.Kill(); err != nil {
		t.Fatalf("kill helper: %v", err)
	}
	_ = cmd.Wait()

	recovered, err := AcquireInstanceLock(homeA, "start", "hst_recovered")
	if err != nil {
		t.Fatalf("expected OS to auto-release lock after SIGKILL, got %v", err)
	}
	defer recovered.Release()
}

func TestInstanceFingerprintPrivacyDeterminismAndNormalization(t *testing.T) {
	rawMachine := "SECRET-MACHINE-UUID-998877"
	rawUser := "AliceDev"
	rawDir := "/Users/AliceDev/.musedesk/data"

	fp := BuildInstanceFingerprint(rawMachine, rawUser, rawDir, "darwin")
	if len(fp) != 64 {
		t.Fatalf("fingerprint length = %d, want 64", len(fp))
	}
	if norm, err := ValidateInstanceFingerprint(fp); err != nil || norm != fp {
		t.Fatalf("ValidateInstanceFingerprint(%q) = (%q, %v)", fp, norm, err)
	}
	// Privacy redline: zero raw machineID / osUser / absDataDir plaintext.
	for _, secret := range []string{rawMachine, strings.ToLower(rawMachine), rawUser, "alicedev", rawDir, ".musedesk"} {
		if strings.Contains(fp, secret) {
			t.Fatalf("fingerprint leaked raw identifier %q: %q", secret, fp)
		}
	}

	// Different OS user or different dataDir must yield distinct fingerprints.
	fpDiffUser := BuildInstanceFingerprint(rawMachine, "BobDev", rawDir, "darwin")
	if fpDiffUser == fp {
		t.Fatalf("different osUser must produce different fingerprint")
	}
	fpDiffDir := BuildInstanceFingerprint(rawMachine, rawUser, "/Users/AliceDev/.musedesk-b/data", "darwin")
	if fpDiffDir == fp {
		t.Fatalf("different dataDir must produce different fingerprint")
	}

	// Windows case-insensitivity normalization for user and path.
	fpWinA := BuildInstanceFingerprint("GUID-ABC", "Alice", `C:\Users\Alice\.musedesk\data`, "windows")
	fpWinB := BuildInstanceFingerprint("guid-abc", "alice", `c:\users\alice\.musedesk\data`, "windows")
	if fpWinA != fpWinB {
		t.Fatalf("windows fingerprint mismatch on casing: %q vs %q", fpWinA, fpWinB)
	}

	// Validation edge cases.
	if empty, err := ValidateInstanceFingerprint("   "); err != nil || empty != "" {
		t.Fatalf("expected empty fingerprint allowed, got (%q, %v)", empty, err)
	}
	upper := strings.Repeat("A", 64)
	if lower, err := ValidateInstanceFingerprint(upper); err != nil || lower != strings.Repeat("a", 64) {
		t.Fatalf("expected uppercase hex normalized, got (%q, %v)", lower, err)
	}
	for _, bad := range []string{"short", strings.Repeat("z", 64), strings.Repeat("a", 63), strings.Repeat("a", 65)} {
		if _, err := ValidateInstanceFingerprint(bad); err == nil {
			t.Fatalf("expected invalid fingerprint %q to fail validation", bad)
		}
	}

	// ComputeInstanceFingerprint across two MUSEDESK_HOME dirs must be stable and distinct.
	home1 := t.TempDir()
	home2 := t.TempDir()
	fp1a, err := ComputeInstanceFingerprint(home1)
	if err != nil {
		t.Fatalf("ComputeInstanceFingerprint(home1): %v", err)
	}
	fp1b, err := ComputeInstanceFingerprint(home1)
	if err != nil {
		t.Fatalf("ComputeInstanceFingerprint(home1) second call: %v", err)
	}
	fp2, err := ComputeInstanceFingerprint(home2)
	if err != nil {
		t.Fatalf("ComputeInstanceFingerprint(home2): %v", err)
	}
	if fp1a != fp1b {
		t.Fatalf("expected deterministic fingerprint for same home, got %q vs %q", fp1a, fp1b)
	}
	if fp1a == fp2 {
		t.Fatalf("expected distinct fingerprints for distinct MUSEDESK_HOME dirs")
	}

	// Fallback machine-id persistence and permissions.
	fallbackDir := t.TempDir()
	fb1, err := loadOrCreateFallbackMachineID(fallbackDir)
	if err != nil || len(fb1) != 64 {
		t.Fatalf("loadOrCreateFallbackMachineID: (%q, %v)", fb1, err)
	}
	fb2, err := loadOrCreateFallbackMachineID(fallbackDir)
	if err != nil || fb2 != fb1 {
		t.Fatalf("expected fallback machine-id to remain stable: %q vs %q (err=%v)", fb1, fb2, err)
	}
	if runtime.GOOS != "windows" {
		info, err := os.Stat(filepath.Join(fallbackDir, "machine-id"))
		if err != nil {
			t.Fatal(err)
		}
		if info.Mode().Perm() != 0o600 {
			t.Fatalf("machine-id mode = %o, want 0600", info.Mode().Perm())
		}
	}

	// macOS ioreg parser check.
	sampleIOReg := `+-o Root  <class IORegistryEntry>
  | {
  |   "IOPlatformUUID" = "11112222-3333-4444-5555-666677778888"
  | }`
	if uuid := parseDarwinIOPlatformUUID(sampleIOReg); uuid != "11112222-3333-4444-5555-666677778888" {
		t.Fatalf("parseDarwinIOPlatformUUID = %q", uuid)
	}
}

func TestShouldArchiveOnPairTruthTableAndArchiveDataDir(t *testing.T) {
	scopeA := strings.Repeat("a", 64)
	scopeB := strings.Repeat("b", 64)

	cases := []struct {
		name         string
		hasData      bool
		prevOwner    *DataOwner
		prevCfg      *NodeConfig
		newServer    string
		newHostID    string
		newScope     string
		forceArchive bool
		wantArchive  bool
	}{
		{
			name:         "no user data never archives even with force",
			hasData:      false,
			prevOwner:    &DataOwner{ServerURL: "https://musedesk.cc", HostID: "hst_1", AccountScope: scopeA},
			newServer:    "https://musedesk.cc",
			newHostID:    "hst_2",
			newScope:     scopeB,
			forceArchive: true,
			wantArchive:  false,
		},
		{
			name:         "explicit --archive-data forces archive",
			hasData:      true,
			prevOwner:    &DataOwner{ServerURL: "https://musedesk.cc", HostID: "hst_1", AccountScope: scopeA},
			newServer:    "https://musedesk.cc",
			newHostID:    "hst_1",
			newScope:     scopeA,
			forceArchive: true,
			wantArchive:  true,
		},
		{
			name:        "same account same server preserves data (URL normalized)",
			hasData:     true,
			prevOwner:   &DataOwner{ServerURL: "https://MuseDesk.cc/", HostID: "hst_1", AccountScope: scopeA},
			newServer:   "https://musedesk.cc",
			newHostID:   "hst_1",
			newScope:    scopeA,
			wantArchive: false,
		},
		{
			name:        "different account same server MUST archive",
			hasData:     true,
			prevOwner:   &DataOwner{ServerURL: "https://musedesk.cc", HostID: "hst_1", AccountScope: scopeA},
			newServer:   "https://musedesk.cc",
			newHostID:   "hst_2",
			newScope:    scopeB,
			wantArchive: true,
		},
		{
			name:        "same account different server MUST archive",
			hasData:     true,
			prevOwner:   &DataOwner{ServerURL: "https://musedesk.cc", HostID: "hst_1", AccountScope: scopeA},
			newServer:   "https://selfhosted.example.com",
			newHostID:   "hst_1",
			newScope:    scopeA,
			wantArchive: true,
		},
		{
			name:        "cloud to OSS relay (empty newScope) MUST archive",
			hasData:     true,
			prevOwner:   &DataOwner{ServerURL: "https://musedesk.cc", HostID: "hst_1", AccountScope: scopeA},
			newServer:   "https://musedesk.cc",
			newHostID:   "hst_1",
			newScope:    "",
			wantArchive: true,
		},
		{
			name:        "legacy v0.6.0 same hostId same server preserves data",
			hasData:     true,
			prevCfg:     &NodeConfig{ServerURL: "https://musedesk.cc", HostID: "hst_legacy"},
			newServer:   "https://musedesk.cc",
			newHostID:   "hst_legacy",
			newScope:    scopeA,
			wantArchive: false,
		},
		{
			name:        "legacy v0.6.0 different hostId archives fail-closed",
			hasData:     true,
			prevCfg:     &NodeConfig{ServerURL: "https://musedesk.cc", HostID: "hst_legacy"},
			newServer:   "https://musedesk.cc",
			newHostID:   "hst_new",
			newScope:    scopeB,
			wantArchive: true,
		},
		{
			name:        "orphan data with no owner and no config archives fail-closed",
			hasData:     true,
			newServer:   "https://musedesk.cc",
			newHostID:   "hst_new",
			newScope:    scopeA,
			wantArchive: true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, reason := ShouldArchiveOnPair(tc.hasData, tc.prevOwner, tc.prevCfg, tc.newServer, tc.newHostID, tc.newScope, tc.forceArchive)
			if got != tc.wantArchive {
				t.Fatalf("ShouldArchiveOnPair = (%v, %q), want %v", got, reason, tc.wantArchive)
			}
		})
	}

	// Test ArchiveDataDir: ignores .owner-only dir, archives real data with 0700, handles same-second collision.
	base := t.TempDir()
	dataDir := filepath.Join(base, "data")
	if err := SaveDataOwner(dataDir, &DataOwner{ServerURL: "https://musedesk.cc", HostID: "hst_empty", UpdatedAt: 1}); err != nil {
		t.Fatal(err)
	}
	has, err := HasUserData(dataDir)
	if err != nil || has {
		t.Fatalf("expected HasUserData=false for .owner-only dir, got (%v, %v)", has, err)
	}
	fixedNow := time.Date(2026, 12, 27, 2, 3, 4, 0, time.UTC)
	if p, err := ArchiveDataDir(base, "hst_empty", fixedNow); err != nil || p != "" {
		t.Fatalf("expected no archive created for .owner-only dir, got (%q, %v)", p, err)
	}

	// Write real data and archive twice in the exact same second -> collision suffix -1.
	if err := os.WriteFile(filepath.Join(dataDir, "node.db"), []byte("account-a-secret"), 0o600); err != nil {
		t.Fatal(err)
	}
	arch1, err := ArchiveDataDir(base, "../hst_A/evil", fixedNow)
	if err != nil {
		t.Fatalf("ArchiveDataDir #1: %v", err)
	}
	if !strings.HasPrefix(arch1, filepath.Join(base, "archive")+string(os.PathSeparator)) {
		t.Fatalf("archive path escaped archive root: %q", arch1)
	}
	if !strings.HasSuffix(arch1, "hst_Aevil-20261227-020304") {
		t.Fatalf("unexpected sanitized archive name: %q", arch1)
	}
	raw, err := os.ReadFile(filepath.Join(arch1, "node.db"))
	if err != nil || string(raw) != "account-a-secret" {
		t.Fatalf("archived data mismatch: %q err=%v", string(raw), err)
	}
	if runtime.GOOS != "windows" {
		info, _ := os.Stat(arch1)
		if info.Mode().Perm() != 0o700 {
			t.Fatalf("archive dir mode = %o, want 0700", info.Mode().Perm())
		}
	}
	hasAfter, _ := HasUserData(dataDir)
	if hasAfter {
		t.Fatalf("expected clean empty dataDir after archive")
	}

	if err := os.WriteFile(filepath.Join(dataDir, "node.db"), []byte("account-a-second"), 0o600); err != nil {
		t.Fatal(err)
	}
	arch2, err := ArchiveDataDir(base, "../hst_A/evil", fixedNow)
	if err != nil {
		t.Fatalf("ArchiveDataDir #2: %v", err)
	}
	if !strings.HasSuffix(arch2, "hst_Aevil-20261227-020304-1") {
		t.Fatalf("expected same-second suffix -1, got %q", arch2)
	}
}
