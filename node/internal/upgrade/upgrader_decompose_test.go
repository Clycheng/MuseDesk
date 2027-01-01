package upgrade

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func assertUpgradeCode(t *testing.T, err error, want string, wantActive int) {
	t.Helper()
	var ue *UpgradeError
	if !errors.As(err, &ue) || ue.Code != want || (wantActive > 0 && ue.ActiveTurns != wantActive) {
		t.Fatalf("expected UpgradeError(%s, active=%d), got %v", want, wantActive, err)
	}
}

func assertNoUpgradeTmp(t *testing.T, dir string) {
	t.Helper()
	if matches, _ := filepath.Glob(filepath.Join(dir, "*.upgrade.tmp.*")); len(matches) != 0 {
		t.Fatalf("expected zero leftover tmp files, got %v", matches)
	}
}

func TestUpgradeHelpersWhitelistSemverAndServerURL(t *testing.T) {
	if got, err := ExpectedBinaryFilename("windows", "amd64"); err != nil || got != "musedesk-node-windows-amd64.exe" {
		t.Fatalf("unexpected windows filename: %q err=%v", got, err)
	}
	if _, err := ExpectedBinaryFilename("freebsd", "amd64"); err == nil {
		t.Fatalf("expected unsupported os error")
	}
	if _, err := ExpectedBinaryFilename("linux", "386"); err == nil {
		t.Fatalf("expected unsupported arch error")
	}
	if !strings.HasSuffix(upgradeTempPath("/opt/bin/musedesk-node.exe", 99, "windows"), "musedesk-node-upgrade-99.exe") ||
		!IsValidSHA256Hex(strings.Repeat("aF", 32)) || IsValidSHA256Hex("short") || IsValidSHA256Hex(strings.Repeat("g", 64)) ||
		CompareSemver("0.5.9", "0.5.10") >= 0 || CompareSemver("V1.2.3-rc1", "1.2.3") != 0 {
		t.Fatalf("helper edge case validation failed")
	}
	if got, err := validatePairedServerURL(" https://musedesk.cc/// "); err != nil || got != "https://musedesk.cc" {
		t.Fatalf("validatePairedServerURL failed: %q %v", got, err)
	}
	for _, bad := range []string{"", "ftp://example.com", "https://"} {
		if _, err := validatePairedServerURL(bad); err == nil {
			t.Fatalf("expected invalid server URL error for %q", bad)
		}
	}
}

func TestManifestValidationAndBinarySizeCap(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/bad-sha/downloads/manifest.json":
			_ = json.NewEncoder(w).Encode(Manifest{Version: "0.7.0", Files: []ManifestFile{{OS: "linux", Arch: "amd64", Filename: "musedesk-node-linux-amd64", URL: "/downloads/musedesk-node-linux-amd64", SHA256: "not-hex"}}})
		case "/no-ver/downloads/manifest.json":
			_ = json.NewEncoder(w).Encode(Manifest{Version: "  "})
		case "/header-big":
			w.Header().Set("Content-Length", "1024")
			_, _ = w.Write(make([]byte, 1024))
		case "/stream-big":
			if fl, ok := w.(http.Flusher); ok {
				_, _ = w.Write(make([]byte, 200))
				fl.Flush()
			}
			_, _ = w.Write(make([]byte, 200))
		}
	}))
	defer srv.Close()
	for _, p := range []string{"/bad-sha", "/no-ver"} {
		if _, _, err := fetchVerifiedManifest(context.Background(), srv.Client(), srv.URL+p, "linux", "amd64", "musedesk-node-linux-amd64"); err == nil {
			t.Fatalf("expected manifest error for %s", p)
		}
	}
	tmpDir := t.TempDir()
	for _, path := range []string{"/header-big", "/stream-big"} {
		_, err := downloadAndHash(context.Background(), srv.Client(), srv.URL+path, filepath.Join(tmpDir, "bin.tmp"), 0, 128, nil)
		assertUpgradeCode(t, err, "binary_too_large", 0)
	}
}

func TestRunSecondBusyCheckInPlaceForceAndConcurrentCheck(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "musedesk-node")
	if err := os.WriteFile(exe, []byte("v0.6.110"), 0o755); err != nil {
		t.Fatal(err)
	}
	srv := newTestUpgradeServer(t, "0.6.111", "linux", "amd64", []byte("new-bin-0.6.111"), "", "")
	noopPrep := func(context.Context, string, string) error { return nil }
	noopSmoke := func(context.Context, string, string) error { return nil }
	calls := 0
	err := Run(context.Background(), Config{
		ServerURL: srv.URL, CurrentVersion: "0.6.110", ExePath: exe, GOOS: "linux", GOARCH: "amd64",
		RestartFlushWait: time.Millisecond, PrepareBinary: noopPrep, RunSmokeTest: noopSmoke,
		CheckActiveTurns: func() int {
			calls++
			if calls == 1 {
				return 0
			}
			return 3
		},
	})
	assertUpgradeCode(t, err, "busy_active_turns", 3)
	assertNoUpgradeTmp(t, dir)
	resUp, err := InstallInPlace(context.Background(), InPlaceConfig{ServerURL: srv.URL, CurrentVersion: "0.6.111", ExePath: exe, GOOS: "linux", GOARCH: "amd64"})
	if err != nil || !resUp.AlreadyUpToDate || resUp.Replaced {
		t.Fatalf("expected AlreadyUpToDate, got %+v err=%v", resUp, err)
	}
	resForce, err := InstallInPlace(context.Background(), InPlaceConfig{ServerURL: srv.URL, CurrentVersion: "0.6.111", ExePath: exe, GOOS: "linux", GOARCH: "amd64", Force: true, PrepareBinary: noopPrep, RunSmokeTest: noopSmoke})
	if err != nil || !resForce.Replaced || resForce.AlreadyUpToDate {
		t.Fatalf("expected Force replace, got %+v err=%v", resForce, err)
	}
	badSrv := newTestUpgradeServer(t, "0.6.112", "linux", "amd64", []byte("payload"), strings.Repeat("b", 64), "")
	_, err = InstallInPlace(context.Background(), InPlaceConfig{ServerURL: badSrv.URL, CurrentVersion: "0.6.111", ExePath: exe, GOOS: "linux", GOARCH: "amd64"})
	assertUpgradeCode(t, err, "checksum_mismatch", 0)
	assertNoUpgradeTmp(t, dir)

	var wg sync.WaitGroup
	errCh := make(chan error, 8)
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if res, e := Check(context.Background(), CheckConfig{ServerURL: srv.URL, CurrentVersion: "0.6.110", GOOS: "linux", GOARCH: "amd64"}); e != nil || !res.UpdateAvailable || res.LatestVersion != "0.6.111" {
				errCh <- errors.New("concurrent check mismatch")
			}
		}()
	}
	wg.Wait()
	close(errCh)
	for e := range errCh {
		t.Fatal(e)
	}
}
