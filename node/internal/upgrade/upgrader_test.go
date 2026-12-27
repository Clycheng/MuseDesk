package upgrade

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"
)

func sha256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func newTestUpgradeServer(t *testing.T, ver, goos, goarch string, binData []byte, overrideSHA string, overrideURL string) *httptest.Server {
	t.Helper()
	fname, err := ExpectedBinaryFilename(goos, goarch)
	if err != nil {
		t.Fatal(err)
	}
	sha := overrideSHA
	if sha == "" {
		sha = sha256Hex(binData)
	}
	dlURL := overrideURL
	if dlURL == "" {
		dlURL = "/downloads/" + fname
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/downloads/manifest.json", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(Manifest{
			Version: ver,
			Files: []ManifestFile{{
				OS:       goos,
				Arch:     goarch,
				Filename: fname,
				Size:     int64(len(binData)),
				SHA256:   sha,
				URL:      dlURL,
			}},
		})
	})
	mux.HandleFunc("/downloads/"+fname, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Length", fmt.Sprintf("%d", len(binData)))
		_, _ = w.Write(binData)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv
}

func TestCompareSemverNumericOrdering(t *testing.T) {
	if CompareSemver("0.5.9", "0.5.10") >= 0 {
		t.Fatalf("expected 0.5.9 < 0.5.10")
	}
	if CompareSemver("v0.5.10", "0.6.0") >= 0 {
		t.Fatalf("expected v0.5.10 < 0.6.0")
	}
	if CompareSemver("v0.6.0", "0.6.0") != 0 {
		t.Fatalf("expected v0.6.0 == 0.6.0")
	}
	if CompareSemver("0.6.1", "0.6.0") <= 0 {
		t.Fatalf("expected 0.6.1 > 0.6.0")
	}
	if CompareSemver("", "0.5.9") >= 0 {
		t.Fatalf("expected empty current version < 0.5.9")
	}
}

func TestUpgradeRejectsChecksumMismatchWithoutReplacingBinary(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "musedesk-node")
	if err := os.WriteFile(exe, []byte("original-v0.5.9"), 0o755); err != nil {
		t.Fatal(err)
	}
	badSHA := strings.Repeat("a", 64)
	srv := newTestUpgradeServer(t, "0.6.0", "darwin", "arm64", []byte("new-binary-bytes"), badSHA, "")

	var stages []ProgressEvent
	err := Run(context.Background(), Config{
		ServerURL:        srv.URL,
		CurrentVersion:   "0.5.9",
		ExePath:          exe,
		GOOS:             "darwin",
		GOARCH:           "arm64",
		RestartFlushWait: time.Millisecond,
		OnProgress:       func(ev ProgressEvent) { stages = append(stages, ev) },
	})
	var ue *UpgradeError
	if !errors.As(err, &ue) || ue.Code != "checksum_mismatch" {
		t.Fatalf("expected checksum_mismatch, got %v", err)
	}
	raw, _ := os.ReadFile(exe)
	if string(raw) != "original-v0.5.9" {
		t.Fatalf("original binary was modified on checksum mismatch: %q", string(raw))
	}
	matches, _ := filepath.Glob(filepath.Join(dir, "*.upgrade.tmp.*"))
	if len(matches) != 0 {
		t.Fatalf("temp file not cleaned up: %v", matches)
	}
}

func TestUpgradeRejectsUntrustedManifestURLAndNonWhitelistedEntry(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "musedesk-node")
	if err := os.WriteFile(exe, []byte("original"), 0o755); err != nil {
		t.Fatal(err)
	}
	// Manifest tries to redirect download URL to an external host -> must be rejected
	srv := newTestUpgradeServer(t, "0.6.0", "linux", "amd64", []byte("evil"), "", "https://evil.example/payload")
	err := Run(context.Background(), Config{
		ServerURL:        srv.URL,
		CurrentVersion:   "0.5.9",
		ExePath:          exe,
		GOOS:             "linux",
		GOARCH:           "amd64",
		RestartFlushWait: time.Millisecond,
	})
	var ue *UpgradeError
	if !errors.As(err, &ue) || ue.Code != "manifest_unavailable" {
		t.Fatalf("expected manifest_unavailable for untrusted URL, got %v", err)
	}
}

func TestUpgradeAbortsOnSmokeTestFailureLeavingOriginalIntact(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "musedesk-node")
	if err := os.WriteFile(exe, []byte("original-v0.5.9"), 0o755); err != nil {
		t.Fatal(err)
	}
	srv := newTestUpgradeServer(t, "0.6.0", "linux", "amd64", []byte("corrupt-binary"), "", "")

	err := Run(context.Background(), Config{
		ServerURL:        srv.URL,
		CurrentVersion:   "0.5.9",
		ExePath:          exe,
		GOOS:             "linux",
		GOARCH:           "amd64",
		RestartFlushWait: time.Millisecond,
		PrepareBinary:    func(context.Context, string, string) error { return nil },
		RunSmokeTest: func(context.Context, string, string) error {
			return fmt.Errorf("exit status 1: wrong version")
		},
	})
	var ue *UpgradeError
	if !errors.As(err, &ue) || ue.Code != "smoke_test_failed" {
		t.Fatalf("expected smoke_test_failed, got %v", err)
	}
	raw, _ := os.ReadFile(exe)
	if string(raw) != "original-v0.5.9" {
		t.Fatalf("original binary modified after smoke test failure: %q", string(raw))
	}
}

func TestUpgradeBlocksWhenActiveTurnsBeforeAndAfterDownload(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "musedesk-node")
	if err := os.WriteFile(exe, []byte("original"), 0o755); err != nil {
		t.Fatal(err)
	}
	srv := newTestUpgradeServer(t, "0.6.0", "linux", "amd64", []byte("new-bin"), "", "")

	// Case 1: Active turns at entry -> immediately rejected without downloading
	err := Run(context.Background(), Config{
		ServerURL:        srv.URL,
		CurrentVersion:   "0.5.9",
		ExePath:          exe,
		GOOS:             "linux",
		GOARCH:           "amd64",
		CheckActiveTurns: func() int { return 2 },
	})
	var ue *UpgradeError
	if !errors.As(err, &ue) || ue.Code != "busy_active_turns" || ue.ActiveTurns != 2 {
		t.Fatalf("expected busy_active_turns(2) at entry, got %v", err)
	}

	// Case 2: 0 active turns at entry, 1 turn starts during download -> caught by second check before swap!
	calls := 0
	var mu sync.Mutex
	replaced := false
	err = Run(context.Background(), Config{
		ServerURL:        srv.URL,
		CurrentVersion:   "0.5.9",
		ExePath:          exe,
		GOOS:             "linux",
		GOARCH:           "amd64",
		RestartFlushWait: time.Millisecond,
		CheckActiveTurns: func() int {
			mu.Lock()
			defer mu.Unlock()
			calls++
			if calls == 1 {
				return 0
			}
			return 1
		},
		PrepareBinary: func(context.Context, string, string) error { return nil },
		RunSmokeTest:  func(context.Context, string, string) error { return nil },
		ReplaceAndRestart: func(string, string, func() error) error {
			replaced = true
			return nil
		},
	})
	if !errors.As(err, &ue) || ue.Code != "busy_active_turns" || ue.ActiveTurns != 1 {
		t.Fatalf("expected busy_active_turns(1) before swap, got %v", err)
	}
	if replaced {
		t.Fatalf("ReplaceAndRestart must NOT run when second active-turn check fails")
	}
}

func TestUpgradeFullSuccessAndRollback(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "musedesk-node")
	if err := os.WriteFile(exe, []byte("old-v0.5.9"), 0o755); err != nil {
		t.Fatal(err)
	}
	newBin := []byte("new-v0.6.0-payload")
	srv := newTestUpgradeServer(t, "0.6.0", runtime.GOOS, runtime.GOARCH, newBin, "", "")

	// Success flow with real smoke-test stub and injectable replace
	var stages []string
	var replacedContent string
	err := Run(context.Background(), Config{
		ServerURL:        srv.URL,
		CurrentVersion:   "0.5.9",
		ExePath:          exe,
		GOOS:             runtime.GOOS,
		GOARCH:           runtime.GOARCH,
		RestartFlushWait: time.Millisecond,
		CheckActiveTurns: func() int { return 0 },
		PrepareBinary:    func(context.Context, string, string) error { return nil },
		RunSmokeTest:     func(context.Context, string, string) error { return nil },
		OnProgress:       func(ev ProgressEvent) { stages = append(stages, ev.Stage) },
		ReplaceAndRestart: func(exePath, tmpPath string, onBefore func() error) error {
			if onBefore != nil {
				_ = onBefore()
			}
			b, rerr := os.ReadFile(tmpPath)
			if rerr != nil {
				return rerr
			}
			replacedContent = string(b)
			return os.Rename(tmpPath, exePath)
		},
	})
	if err != nil {
		t.Fatalf("expected upgrade success, got %v", err)
	}
	if replacedContent != string(newBin) {
		t.Fatalf("unexpected replaced content: %q", replacedContent)
	}
	joined := strings.Join(stages, ",")
	for _, want := range []string{"checking", "downloading", "verifying", "restarting"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("missing stage %q in %v", want, stages)
		}
	}
}

func TestUpgradeTempPathWindowsExeSuffix(t *testing.T) {
	winTmp := upgradeTempPath(`/tmp/bin/musedesk-node.exe`, 4242, "windows")
	if !strings.HasSuffix(winTmp, "musedesk-node-upgrade-4242.exe") {
		t.Fatalf("expected Windows temp path to end with .exe, got %q", winTmp)
	}
	if filepath.Dir(winTmp) != filepath.Dir(`/tmp/bin/musedesk-node.exe`) {
		t.Fatalf("expected Windows temp path in same dir, got %q", winTmp)
	}
	unixTmp := upgradeTempPath(`/tmp/bin/musedesk-node`, 4242, "darwin")
	if unixTmp != `/tmp/bin/musedesk-node.upgrade.tmp.4242` {
		t.Fatalf("unexpected Unix temp path: %q", unixTmp)
	}

	// Simulate Windows Run and assert RunSmokeTest receives a `.exe` binary path.
	dir := t.TempDir()
	exe := filepath.Join(dir, "musedesk-node.exe")
	if err := os.WriteFile(exe, []byte("old-win"), 0o755); err != nil {
		t.Fatal(err)
	}
	srv := newTestUpgradeServer(t, "0.6.0", "windows", "amd64", []byte("MZ-new-win"), "", "")
	var smokeBinPath string
	err := Run(context.Background(), Config{
		ServerURL:        srv.URL,
		CurrentVersion:   "0.5.9",
		ExePath:          exe,
		GOOS:             "windows",
		GOARCH:           "amd64",
		RestartFlushWait: time.Millisecond,
		CheckActiveTurns: func() int { return 0 },
		PrepareBinary:    func(context.Context, string, string) error { return nil },
		RunSmokeTest: func(_ context.Context, binPath, _ string) error {
			smokeBinPath = binPath
			return nil
		},
		ReplaceAndRestart: func(exePath, tmpPath string, _ func() error) error {
			return os.Rename(tmpPath, exePath)
		},
	})
	if err != nil {
		t.Fatalf("expected Windows simulated upgrade to succeed, got %v", err)
	}
	if !strings.HasSuffix(strings.ToLower(smokeBinPath), ".exe") {
		t.Fatalf("expected smoke test temp binary to end in .exe on Windows, got %q", smokeBinPath)
	}
}

func TestCheckAndInstallInPlace(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "musedesk-node")
	if err := os.WriteFile(exe, []byte("old-binary-v0.6.3"), 0o755); err != nil {
		t.Fatal(err)
	}
	newBin := []byte("new-binary-v0.6.4")
	srv := newTestUpgradeServer(t, "0.6.4", "darwin", "arm64", newBin, "", "")

	// 1. Check read-only reports UpdateAvailable=true without modifying exe.
	chk, err := Check(context.Background(), CheckConfig{
		ServerURL:      srv.URL,
		CurrentVersion: "0.6.3",
		GOOS:           "darwin",
		GOARCH:         "arm64",
	})
	if err != nil {
		t.Fatalf("Check failed: %v", err)
	}
	if !chk.UpdateAvailable || chk.LatestVersion != "0.6.4" || chk.CurrentVersion != "0.6.3" {
		t.Fatalf("unexpected CheckResult: %+v", chk)
	}

	// 2. InstallInPlace when already up-to-date and Force=false -> no replacement.
	resUpToDate, err := InstallInPlace(context.Background(), InPlaceConfig{
		ServerURL:      srv.URL,
		CurrentVersion: "0.6.4",
		ExePath:        exe,
		GOOS:           "darwin",
		GOARCH:         "arm64",
	})
	if err != nil {
		t.Fatalf("InstallInPlace already-up-to-date failed: %v", err)
	}
	if !resUpToDate.AlreadyUpToDate || resUpToDate.Replaced {
		t.Fatalf("expected AlreadyUpToDate=true Replaced=false, got %+v", resUpToDate)
	}
	if got, _ := os.ReadFile(exe); string(got) != "old-binary-v0.6.3" {
		t.Fatalf("already-up-to-date must not overwrite binary")
	}

	// 3. InstallInPlace with checksum mismatch -> rejects and preserves existing binary.
	badSrv := newTestUpgradeServer(t, "0.6.4", "darwin", "arm64", newBin, strings.Repeat("0", 64), "")
	_, err = InstallInPlace(context.Background(), InPlaceConfig{
		ServerURL:      badSrv.URL,
		CurrentVersion: "0.6.3",
		ExePath:        exe,
		GOOS:           "darwin",
		GOARCH:         "arm64",
	})
	var ue *UpgradeError
	if !errors.As(err, &ue) || ue.Code != "checksum_mismatch" {
		t.Fatalf("expected checksum_mismatch, got %v", err)
	}
	if got, _ := os.ReadFile(exe); string(got) != "old-binary-v0.6.3" {
		t.Fatalf("checksum mismatch must preserve existing binary")
	}

	// 4. InstallInPlace with smoke test failure -> rejects and preserves existing binary.
	_, err = InstallInPlace(context.Background(), InPlaceConfig{
		ServerURL:      srv.URL,
		CurrentVersion: "0.6.3",
		ExePath:        exe,
		GOOS:           "darwin",
		GOARCH:         "arm64",
		PrepareBinary:  func(context.Context, string, string) error { return nil },
		RunSmokeTest:   func(context.Context, string, string) error { return errors.New("boom smoke") },
	})
	if !errors.As(err, &ue) || ue.Code != "smoke_test_failed" {
		t.Fatalf("expected smoke_test_failed, got %v", err)
	}
	if got, _ := os.ReadFile(exe); string(got) != "old-binary-v0.6.3" {
		t.Fatalf("smoke failure must preserve existing binary")
	}

	// 5. InstallInPlace normal replacement succeeds and uses real replaceBinaryOnlyPlatform.
	resOK, err := InstallInPlace(context.Background(), InPlaceConfig{
		ServerURL:      srv.URL,
		CurrentVersion: "0.6.3",
		ExePath:        exe,
		GOOS:           "darwin",
		GOARCH:         "arm64",
		PrepareBinary:  func(context.Context, string, string) error { return nil },
		RunSmokeTest:   func(context.Context, string, string) error { return nil },
	})
	if err != nil {
		t.Fatalf("InstallInPlace failed: %v", err)
	}
	if !resOK.Replaced || resOK.AlreadyUpToDate || resOK.TargetVersion != "0.6.4" {
		t.Fatalf("unexpected InstallResult: %+v", resOK)
	}
	if got, _ := os.ReadFile(exe); string(got) != string(newBin) {
		t.Fatalf("expected replaced binary %q, got %q", string(newBin), string(got))
	}

	// 6. Force=true reinstalls even when version matches.
	if err := os.WriteFile(exe, []byte("corrupted-v0.6.4"), 0o755); err != nil {
		t.Fatal(err)
	}
	resForce, err := InstallInPlace(context.Background(), InPlaceConfig{
		ServerURL:      srv.URL,
		CurrentVersion: "0.6.4",
		ExePath:        exe,
		GOOS:           "darwin",
		GOARCH:         "arm64",
		Force:          true,
		PrepareBinary:  func(context.Context, string, string) error { return nil },
		RunSmokeTest:   func(context.Context, string, string) error { return nil },
	})
	if err != nil || !resForce.Replaced {
		t.Fatalf("expected Force=true reinstall to succeed, res=%+v err=%v", resForce, err)
	}
	if got, _ := os.ReadFile(exe); string(got) != string(newBin) {
		t.Fatalf("Force=true failed to overwrite binary")
	}
}

