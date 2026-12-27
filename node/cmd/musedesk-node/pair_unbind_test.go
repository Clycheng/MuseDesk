package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/upgrade"
)

func stubDetectEngines(_ context.Context) []map[string]any {
	return []map[string]any{
		{"engine": "claude", "installed": true, "version": "1.0.0", "loggedIn": true},
	}
}

func TestPairUnbindLifecycleIsolationAndLocking(t *testing.T) {
	home := t.TempDir()
	t.Setenv("MUSEDESK_HOME", home)

	scopeA := strings.Repeat("a", 64)
	scopeB := strings.Repeat("b", 64)

	var (
		mu             sync.Mutex
		claimCalls     int
		lastClaimFP    string
		nextClaimCode  = http.StatusCreated
		nextClaimResp  = map[string]any{"hostId": "hst_a1", "deviceToken": "dtk_a1", "accountScope": scopeA}
		unbindCalls    int
		lastUnbindHost string
		lastUnbindAuth string
		nextUnbindCode = http.StatusOK
	)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		switch r.URL.Path {
		case "/api/hosts/claim":
			claimCalls++
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			if fp, ok := body["instanceFingerprint"].(string); ok {
				lastClaimFP = fp
			}
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(nextClaimCode)
			_ = json.NewEncoder(w).Encode(nextClaimResp)
		case "/api/hosts/unbind":
			unbindCalls++
			lastUnbindHost = r.Header.Get("X-Host-ID")
			lastUnbindAuth = r.Header.Get("Authorization")
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(nextUnbindCode)
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "unbound": true, "hostId": lastUnbindHost})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	fixedNow := func() time.Time { return time.Date(2026, 12, 27, 2, 10, 0, 0, time.UTC) }

	// 1. Initial pair succeeds, sends valid 64-hex fingerprint (zero plaintext), writes node.json + data/.owner.
	var out bytes.Buffer
	err := runPair(pairOptions{
		ServerURL:     srv.URL,
		Code:          "ABCD-1234",
		Name:          "DevBox",
		Workspace:     home,
		NoStart:       true,
		HTTPClient:    srv.Client(),
		DetectEngines: stubDetectEngines,
		Out:           &out,
		Now:           fixedNow,
	})
	if err != nil {
		t.Fatalf("initial runPair failed: %v", err)
	}
	if _, verr := config.ValidateInstanceFingerprint(lastClaimFP); verr != nil || len(lastClaimFP) != 64 {
		t.Fatalf("expected valid 64-hex fingerprint, got %q (err=%v)", lastClaimFP, verr)
	}
	if strings.Contains(lastClaimFP, home) {
		t.Fatalf("fingerprint leaked home path")
	}

	cfg, err := config.Load()
	if err != nil || cfg.HostID != "hst_a1" || cfg.AccountScope != scopeA {
		t.Fatalf("unexpected saved config: %+v err=%v", cfg, err)
	}
	owner, err := config.LoadDataOwner(filepath.Join(home, "data"))
	if err != nil || owner.HostID != "hst_a1" || owner.AccountScope != scopeA {
		t.Fatalf("unexpected saved .owner: %+v err=%v", owner, err)
	}

	// Simulate Account A creating conversation data in data/node.db.
	dbPath := filepath.Join(home, "data", "node.db")
	if err := os.WriteFile(dbPath, []byte("account-A-conversations"), 0o600); err != nil {
		t.Fatal(err)
	}

	// 2. Re-running pair WITHOUT --force must be rejected with upgrade-first warning without touching node.json, data/, or calling server.
	callsBefore := claimCalls
	err = runPair(pairOptions{
		ServerURL:     srv.URL,
		Code:          "EFGH-5678",
		NoStart:       true,
		HTTPClient:    srv.Client(),
		DetectEngines: stubDetectEngines,
		Out:           &out,
		Now:           fixedNow,
	})
	if err == nil ||
		!strings.HasPrefix(err.Error(), "If you only wanted to UPGRADE musedesk-node") ||
		!strings.Contains(err.Error(), "DO NOT run 'musedesk-node unbind'") ||
		!strings.Contains(err.Error(), "musedesk-node upgrade") ||
		!strings.Contains(err.Error(), "--force") {
		t.Fatalf("expected upgrade-first overwrite protection guidance, got %v", err)
	}
	if claimCalls != callsBefore {
		t.Fatalf("overwrite protection must not hit server (calls %d -> %d)", callsBefore, claimCalls)
	}

	// 3. pair --force when server rejects with 409 host_already_bound_to_another_account must preserve node.json & data/.
	mu.Lock()
	nextClaimCode = http.StatusConflict
	nextClaimResp = map[string]any{
		"error":   "host_already_bound_to_another_account",
		"message": "bound elsewhere",
	}
	mu.Unlock()
	err = runPair(pairOptions{
		ServerURL:     srv.URL,
		Code:          "BBBB-2222",
		Force:         true,
		NoStart:       true,
		HTTPClient:    srv.Client(),
		DetectEngines: stubDetectEngines,
		Out:           &out,
		Now:           fixedNow,
	})
	if err == nil || !strings.Contains(err.Error(), "host_already_bound_to_another_account") {
		t.Fatalf("expected friendly 409 error, got %v", err)
	}
	cfgStillA, _ := config.Load()
	if cfgStillA.HostID != "hst_a1" || cfgStillA.DeviceToken != "dtk_a1" {
		t.Fatalf("409 failure must preserve original node.json, got %+v", cfgStillA)
	}
	if raw, _ := os.ReadFile(dbPath); string(raw) != "account-A-conversations" {
		t.Fatalf("409 failure must preserve original data/node.db")
	}

	// 4. pair --force for SAME account (same accountScope & server) preserves data/node.db intact.
	mu.Lock()
	nextClaimCode = http.StatusCreated
	nextClaimResp = map[string]any{"hostId": "hst_a1", "deviceToken": "dtk_a1_rotated", "accountScope": scopeA}
	mu.Unlock()
	if err := runPair(pairOptions{
		ServerURL:     srv.URL,
		Code:          "SAME-1111",
		Force:         true,
		NoStart:       true,
		HTTPClient:    srv.Client(),
		DetectEngines: stubDetectEngines,
		Out:           &out,
		Now:           fixedNow,
	}); err != nil {
		t.Fatalf("same-account --force pair failed: %v", err)
	}
	if raw, _ := os.ReadFile(dbPath); string(raw) != "account-A-conversations" {
		t.Fatalf("same-account re-pair must preserve data/node.db")
	}

	// 5. pair --force --archive-data archives data/ and recreates clean empty data/.
	if err := runPair(pairOptions{
		ServerURL:     srv.URL,
		Code:          "ARCH-1111",
		Force:         true,
		ArchiveData:   true,
		NoStart:       true,
		HTTPClient:    srv.Client(),
		DetectEngines: stubDetectEngines,
		Out:           &out,
		Now:           fixedNow,
	}); err != nil {
		t.Fatalf("--archive-data pair failed: %v", err)
	}
	if _, statErr := os.Stat(dbPath); !errors.Is(statErr, os.ErrNotExist) {
		t.Fatalf("expected data/node.db to be moved out into archive, statErr=%v", statErr)
	}
	archEntries, err := os.ReadDir(filepath.Join(home, "archive"))
	if err != nil || len(archEntries) != 1 {
		t.Fatalf("expected 1 archive entry, got %v err=%v", archEntries, err)
	}

	// Recreate Account A data and verify cross-account pair --force auto-archives!
	if err := os.WriteFile(dbPath, []byte("account-A-round2"), 0o600); err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	nextClaimCode = http.StatusCreated
	nextClaimResp = map[string]any{"hostId": "hst_b1", "deviceToken": "dtk_b1", "accountScope": scopeB}
	mu.Unlock()
	if err := runPair(pairOptions{
		ServerURL:     srv.URL,
		Code:          "SWCH-2222",
		Force:         true,
		NoStart:       true,
		HTTPClient:    srv.Client(),
		DetectEngines: stubDetectEngines,
		Out:           &out,
		Now:           fixedNow,
	}); err != nil {
		t.Fatalf("cross-account pair failed: %v", err)
	}
	if _, statErr := os.Stat(dbPath); !errors.Is(statErr, os.ErrNotExist) {
		t.Fatalf("cross-account pair must archive old data/node.db so Account B starts clean")
	}

	// 6. Verify pair without --no-start hands off held InstanceLock to StartDaemon without deadlocking.
	mu.Lock()
	nextClaimResp = map[string]any{"hostId": "hst_b1", "deviceToken": "dtk_b1_live", "accountScope": scopeB}
	mu.Unlock()
	handoffCalled := false
	err = runPair(pairOptions{
		ServerURL:     srv.URL,
		Code:          "HAND-3333",
		Force:         true,
		NoStart:       false,
		HTTPClient:    srv.Client(),
		DetectEngines: stubDetectEngines,
		StartDaemon: func(c *config.NodeConfig, heldLock *config.InstanceLock) error {
			handoffCalled = true
			if heldLock == nil {
				t.Fatalf("expected non-nil heldLock passed to StartDaemon")
			}
			if uerr := heldLock.UpdateMeta("start", c.HostID); uerr != nil {
				t.Fatalf("UpdateMeta on handed-off lock failed: %v", uerr)
			}
			return heldLock.Release()
		},
		Out: &out,
		Now: fixedNow,
	})
	if err != nil || !handoffCalled {
		t.Fatalf("expected StartDaemon lock handoff, handoffCalled=%v err=%v", handoffCalled, err)
	}

	// 7. Unbind flow: confirmation guards, flag mutual exclusion, 404 abort, default keep-data + .owner, --archive-data, 401 tolerance, idempotency.
	if err := os.WriteFile(dbPath, []byte("account-B-data"), 0o600); err != nil {
		t.Fatal(err)
	}

	// 7a. --keep-data and --archive-data are mutually exclusive.
	if err := runUnbind(unbindOptions{KeepData: true, ArchiveData: true, Yes: true, Out: &out}); err == nil || !strings.Contains(err.Error(), "cannot be used together") {
		t.Fatalf("expected mutual exclusion error for --keep-data + --archive-data, got %v", err)
	}

	// 7b. Non-interactive unbind without --yes must fail cleanly with 0 remote requests and 0 file changes.
	unbindBeforeConfirm := unbindCalls
	if err := runUnbind(unbindOptions{
		HTTPClient:    srv.Client(),
		In:            strings.NewReader("y\n"),
		IsInteractive: func(io.Reader) bool { return false },
		Out:           &out,
		Now:           fixedNow,
	}); err == nil || !strings.Contains(err.Error(), "--yes") {
		t.Fatalf("expected non-TTY unbind rejection, got %v", err)
	}
	if unbindCalls != unbindBeforeConfirm || !config.Exists() {
		t.Fatalf("non-TTY unbind rejection must not hit server or delete node.json")
	}

	// 7c. Interactive cancel ('n' or empty enter) must exit nil with 0 remote requests and 0 file changes.
	for _, input := range []string{"n\n", "\n"} {
		out.Reset()
		if err := runUnbind(unbindOptions{
			HTTPClient:    srv.Client(),
			In:            strings.NewReader(input),
			IsInteractive: func(io.Reader) bool { return true },
			Out:           &out,
			Now:           fixedNow,
		}); err != nil {
			t.Fatalf("interactive cancel (%q) should return nil, got %v", input, err)
		}
		if !strings.Contains(out.String(), "Unbind cancelled") || unbindCalls != unbindBeforeConfirm || !config.Exists() {
			t.Fatalf("interactive cancel (%q) must not mutate state, out=%q calls=%d", input, out.String(), unbindCalls)
		}
	}

	// 7d. 404 abort when confirmed.
	mu.Lock()
	nextUnbindCode = http.StatusNotFound
	mu.Unlock()
	if err := runUnbind(unbindOptions{Yes: true, HTTPClient: srv.Client(), Out: &out, Now: fixedNow}); err == nil || !strings.Contains(err.Error(), "--local-only") {
		t.Fatalf("expected 404 remote unbind to abort with --local-only hint, got %v", err)
	}
	if !config.Exists() {
		t.Fatalf("failed remote unbind must not delete node.json")
	}

	// 7e. Default unbind (interactive 'y') KEEPS data/node.db in place, refreshes data/.owner, removes node.json.
	mu.Lock()
	nextUnbindCode = http.StatusOK
	mu.Unlock()
	out.Reset()
	if err := runUnbind(unbindOptions{
		HTTPClient:    srv.Client(),
		In:            strings.NewReader("y\n"),
		IsInteractive: func(io.Reader) bool { return true },
		Out:           &out,
		Now:           fixedNow,
	}); err != nil {
		t.Fatalf("default interactive runUnbind 200 failed: %v", err)
	}
	if lastUnbindHost != "hst_b1" || lastUnbindAuth != "Bearer dtk_b1_live" {
		t.Fatalf("unexpected unbind headers: host=%q auth=%q", lastUnbindHost, lastUnbindAuth)
	}
	if config.Exists() {
		t.Fatalf("node.json must be removed after unbind")
	}
	if raw, _ := os.ReadFile(dbPath); string(raw) != "account-B-data" {
		t.Fatalf("default unbind must KEEP data/node.db in place, got %q", string(raw))
	}
	ownerAfterDefaultUnbind, err := config.LoadDataOwner(filepath.Join(home, "data"))
	if err != nil || ownerAfterDefaultUnbind.HostID != "hst_b1" || ownerAfterDefaultUnbind.AccountScope != scopeB {
		t.Fatalf("default unbind must refresh data/.owner, got %+v err=%v", ownerAfterDefaultUnbind, err)
	}

	// Re-pairing with SAME Account B seamlessly keeps account-B-data without archiving!
	mu.Lock()
	nextClaimCode = http.StatusCreated
	nextClaimResp = map[string]any{"hostId": "hst_b2", "deviceToken": "dtk_b2", "accountScope": scopeB}
	mu.Unlock()
	if err := runPair(pairOptions{
		ServerURL:     srv.URL,
		Code:          "SAME-B222",
		NoStart:       true,
		HTTPClient:    srv.Client(),
		DetectEngines: stubDetectEngines,
		Out:           &out,
		Now:           fixedNow,
	}); err != nil {
		t.Fatalf("same-account re-pair after default unbind failed: %v", err)
	}
	if raw, _ := os.ReadFile(dbPath); string(raw) != "account-B-data" {
		t.Fatalf("same-account re-pair after default unbind must keep data/node.db, got %q", string(raw))
	}

	// 7f. Explicit unbind --archive-data --yes archives data/node.db (0700) and prints restore command.
	out.Reset()
	if err := runUnbind(unbindOptions{ArchiveData: true, Yes: true, HTTPClient: srv.Client(), Out: &out, Now: fixedNow}); err != nil {
		t.Fatalf("unbind --archive-data --yes failed: %v", err)
	}
	if config.Exists() {
		t.Fatalf("node.json must be removed after unbind --archive-data")
	}
	if _, statErr := os.Stat(dbPath); !errors.Is(statErr, os.ErrNotExist) {
		t.Fatalf("unbind --archive-data must archive data/node.db")
	}
	if !strings.Contains(out.String(), "musedesk-node restore ") {
		t.Fatalf("unbind --archive-data must print restore hint, got:\n%s", out.String())
	}
	if runtime.GOOS != "windows" {
		info, _ := os.Stat(filepath.Join(home, "archive"))
		if info.Mode().Perm() != 0o700 {
			t.Fatalf("archive dir mode = %o, want 0700", info.Mode().Perm())
		}
	}

	// Idempotent unbind when already unpaired (no prompt required).
	out.Reset()
	if err := runUnbind(unbindOptions{HTTPClient: srv.Client(), Out: &out, Now: fixedNow}); err != nil {
		t.Fatalf("unbind on unpaired machine should return nil, got %v", err)
	}
	if !strings.Contains(out.String(), "not currently paired") {
		t.Fatalf("expected unpaired message, got %q", out.String())
	}

	// 8. Legacy v0.6.0 node (no data/.owner) -> default unbind --local-only --yes (and deprecated --keep-data)
	//    unconditionally writes .owner -> subsequent cross-account pair MUST still archive legacy data!
	legacyCfg := &config.NodeConfig{
		ServerURL:   srv.URL,
		HostID:      "hst_legacy_v060",
		DeviceToken: "dtk_legacy",
	}
	if err := config.Save(legacyCfg); err != nil {
		t.Fatal(err)
	}
	_ = os.Remove(config.DataOwnerPath(filepath.Join(home, "data")))
	if err := os.WriteFile(dbPath, []byte("legacy-account-A-secret"), 0o600); err != nil {
		t.Fatal(err)
	}
	unbindBefore := unbindCalls
	if err := runUnbind(unbindOptions{KeepData: true, LocalOnly: true, Yes: true, HTTPClient: srv.Client(), Out: &out, Now: fixedNow}); err != nil {
		t.Fatalf("unbind --keep-data --local-only --yes failed: %v", err)
	}
	if unbindCalls != unbindBefore {
		t.Fatalf("--local-only must skip remote HTTP call")
	}
	if _, err := config.LoadDataOwner(filepath.Join(home, "data")); err != nil {
		t.Fatalf("expected default unbind to write data/.owner for legacy node, err=%v", err)
	}
	// Now Account B pairs cleanly -> must auto-archive legacy data (US-03E2 Fail-Closed red line)!
	mu.Lock()
	nextClaimCode = http.StatusCreated
	nextClaimResp = map[string]any{"hostId": "hst_b_new", "deviceToken": "dtk_b_new", "accountScope": scopeB}
	mu.Unlock()
	if err := runPair(pairOptions{
		ServerURL:     srv.URL,
		Code:          "NEWB-9999",
		NoStart:       true,
		HTTPClient:    srv.Client(),
		DetectEngines: stubDetectEngines,
		Out:           &out,
		Now:           fixedNow,
	}); err != nil {
		t.Fatalf("Account B pair after legacy unbind failed: %v", err)
	}
	if _, statErr := os.Stat(dbPath); !errors.Is(statErr, os.ErrNotExist) {
		t.Fatalf("Account B pair must archive Account A data left by default unbind!")
	}

	// 9. Remote 401 on unbind is treated as already unbound and cleans local state cleanly.
	mu.Lock()
	nextUnbindCode = http.StatusUnauthorized
	mu.Unlock()
	out.Reset()
	if err := runUnbind(unbindOptions{Yes: true, HTTPClient: srv.Client(), Out: &out, Now: fixedNow}); err != nil {
		t.Fatalf("unbind 401 should succeed locally, got %v", err)
	}
	if !strings.Contains(out.String(), "already_unbound_or_revoked") || config.Exists() {
		t.Fatalf("expected local cleanup on 401, out=%q exists=%v", out.String(), config.Exists())
	}
}

func TestBeforeUpgradeRestartReleasesInstanceLockInOrder(t *testing.T) {
	home := t.TempDir()
	lock, err := config.AcquireInstanceLock(home, "start", "hst_upgrade_1")
	if err != nil {
		t.Fatalf("acquire lock: %v", err)
	}

	var order []string
	hook := makeBeforeUpgradeRestart(
		func() { order = append(order, "bridge.Stop") },
		func() error {
			order = append(order, "orch.Close")
			return nil
		},
		func() error {
			order = append(order, "lock.Release")
			return lock.Release()
		},
	)

	if err := hook(); err != nil {
		t.Fatalf("before upgrade hook failed: %v", err)
	}
	if strings.Join(order, "->") != "bridge.Stop->orch.Close->lock.Release" {
		t.Fatalf("unexpected shutdown order: %v", order)
	}

	// New upgraded process must be able to immediately acquire node.lock without self-deadlock.
	nextLock, err := config.AcquireInstanceLock(home, "start", "hst_upgrade_1")
	if err != nil {
		t.Fatalf("expected upgraded process to acquire lock immediately, got %v", err)
	}
	defer nextLock.Release()
}

func TestPairAndUnbindBlockedByActiveInstanceLock(t *testing.T) {
	home := t.TempDir()
	t.Setenv("MUSEDESK_HOME", home)

	if err := config.Save(&config.NodeConfig{
		ServerURL:   "http://127.0.0.1:1",
		HostID:      "hst_running",
		DeviceToken: "dtk_running",
	}); err != nil {
		t.Fatal(err)
	}
	dbPath := filepath.Join(home, "data", "node.db")
	if err := os.MkdirAll(filepath.Dir(dbPath), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dbPath, []byte("live-db"), 0o600); err != nil {
		t.Fatal(err)
	}

	activeLock, err := config.AcquireInstanceLock(home, "start", "hst_running")
	if err != nil {
		t.Fatalf("acquire active lock: %v", err)
	}
	defer activeLock.Release()

	var lockErr *config.InstanceLockError
	err = runPair(pairOptions{
		ServerURL:     "http://127.0.0.1:1",
		Code:          "LOCK-0001",
		Force:         true,
		NoStart:       true,
		DetectEngines: stubDetectEngines,
		Out:           &bytes.Buffer{},
	})
	if !errors.As(err, &lockErr) {
		t.Fatalf("expected *config.InstanceLockError from runPair, got %v", err)
	}

	err = runUnbind(unbindOptions{
		LocalOnly: true,
		Yes:       true,
		Out:       &bytes.Buffer{},
	})
	if !errors.As(err, &lockErr) {
		t.Fatalf("expected *config.InstanceLockError from runUnbind, got %v", err)
	}

	// Active binding and live database must remain completely untouched.
	if !config.Exists() {
		t.Fatalf("blocked unbind must not remove node.json")
	}
	if raw, _ := os.ReadFile(dbPath); string(raw) != "live-db" {
		t.Fatalf("blocked unbind/pair must not touch data/node.db")
	}
}

func TestPairInvalidCwdFallbackAndNotice(t *testing.T) {
	home := t.TempDir()
	t.Setenv("MUSEDESK_HOME", home)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/hosts/claim" {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"hostId":       "hst_cwd_1",
				"deviceToken":  "dtk_cwd_1",
				"accountScope": strings.Repeat("c", 64),
			})
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()

	// Case 1: Getwd fails (deleted cwd, like macmini-restore incident).
	var out1 bytes.Buffer
	if err := runPair(pairOptions{
		ServerURL:     srv.URL,
		Code:          "CWD1-0001",
		NoStart:       true,
		HTTPClient:    srv.Client(),
		DetectEngines: stubDetectEngines,
		Getwd:         func() (string, error) { return "", errors.New("getcwd: no such file or directory") },
		Out:           &out1,
	}); err != nil {
		t.Fatalf("runPair with failing Getwd failed: %v", err)
	}
	wantGeneral := filepath.Join(home, "general")
	cfg1, err := config.Load()
	if err != nil || cfg1.DefaultWorkspace != wantGeneral {
		t.Fatalf("expected fallback defaultWorkspace %q, got %+v err=%v", wantGeneral, cfg1, err)
	}
	if !strings.Contains(out1.String(), "Notice: current directory is unavailable") {
		t.Fatalf("expected Notice line for unavailable cwd, got:\n%s", out1.String())
	}

	// Case 2: Explicit nonexistent --workspace falls back with directory Notice.
	var out2 bytes.Buffer
	missingDir := filepath.Join(home, "does-not-exist-dir")
	if err := runPair(pairOptions{
		ServerURL:     srv.URL,
		Code:          "CWD2-0002",
		Workspace:     missingDir,
		Force:         true,
		NoStart:       true,
		HTTPClient:    srv.Client(),
		DetectEngines: stubDetectEngines,
		Out:           &out2,
	}); err != nil {
		t.Fatalf("runPair with nonexistent --workspace failed: %v", err)
	}
	cfg2, _ := config.Load()
	if cfg2.DefaultWorkspace != wantGeneral || !strings.Contains(out2.String(), "Notice: directory") {
		t.Fatalf("expected fallback & Notice for missing --workspace, cfg=%+v out=%q", cfg2, out2.String())
	}
}

func TestUpgradeCommandCheckInPlaceAndLockNotice(t *testing.T) {
	home := t.TempDir()
	t.Setenv("MUSEDESK_HOME", home)

	// Verify command alias "update" is registered.
	cmd := newUpgradeCmd()
	if len(cmd.Aliases) != 1 || cmd.Aliases[0] != "update" {
		t.Fatalf("expected upgrade command alias [update], got %v", cmd.Aliases)
	}

	// Prepare paired node.json and user data that upgrade MUST NEVER modify.
	if err := os.MkdirAll(filepath.Join(home, "data"), 0o700); err != nil {
		t.Fatal(err)
	}
	dbPath := filepath.Join(home, "data", "node.db")
	if err := os.WriteFile(dbPath, []byte("keep-my-history"), 0o600); err != nil {
		t.Fatal(err)
	}

	binDir := filepath.Join(home, "bin")
	if err := os.MkdirAll(binDir, 0o755); err != nil {
		t.Fatal(err)
	}
	exePath := filepath.Join(binDir, "musedesk-node")
	if err := os.WriteFile(exePath, []byte("v0.6.3-old"), 0o755); err != nil {
		t.Fatal(err)
	}

	newPayload := []byte("v0.6.4-new-verified-binary")
	sum := sha256.Sum256(newPayload)
	sumHex := hex.EncodeToString(sum[:])
	expectedFile, err := upgrade.ExpectedBinaryFilename(runtime.GOOS, runtime.GOARCH)
	if err != nil {
		t.Fatalf("ExpectedBinaryFilename: %v", err)
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/downloads/manifest.json":
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(upgrade.Manifest{
				Version: "0.6.4",
				Files: []upgrade.ManifestFile{{
					OS:       runtime.GOOS,
					Arch:     runtime.GOARCH,
					Filename: expectedFile,
					Size:     int64(len(newPayload)),
					SHA256:   sumHex,
					URL:      "/downloads/" + expectedFile,
				}},
			})
		case "/downloads/" + expectedFile:
			w.Header().Set("Content-Type", "application/octet-stream")
			_, _ = w.Write(newPayload)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	origCfg := &config.NodeConfig{
		ServerURL:   srv.URL,
		HostID:      "hst_upg_1",
		DeviceToken: "dtk_upg_1",
	}
	if err := config.Save(origCfg); err != nil {
		t.Fatal(err)
	}
	origNodeJSON, _ := os.ReadFile(filepath.Join(home, "node.json"))

	// 1. --check reads paired serverUrl automatically and does not modify binary.
	var checkOut bytes.Buffer
	if err := runUpgrade(upgradeOptions{
		CurrentVersion: "0.6.3",
		CheckOnly:      true,
		HTTPClient:     srv.Client(),
		Out:            &checkOut,
	}); err != nil {
		t.Fatalf("runUpgrade --check failed: %v", err)
	}
	if !strings.Contains(checkOut.String(), "v0.6.4") || !strings.Contains(checkOut.String(), "Update available") {
		t.Fatalf("unexpected --check output:\n%s", checkOut.String())
	}

	// 2. While daemon holds node.lock, upgrade MUST NOT be blocked and MUST print restart hint with pid.
	activeLock, err := config.AcquireInstanceLock(home, "start", "hst_upg_1")
	if err != nil {
		t.Fatalf("AcquireInstanceLock: %v", err)
	}
	var upgOut bytes.Buffer
	if err := runUpgrade(upgradeOptions{
		CurrentVersion: "0.6.3",
		ExePath:        exePath,
		HTTPClient:     srv.Client(),
		Out:            &upgOut,
		PrepareBinary:  func(context.Context, string, string) error { return nil },
		RunSmokeTest:   func(context.Context, string, string) error { return nil },
	}); err != nil {
		_ = activeLock.Release()
		t.Fatalf("runUpgrade while daemon holds lock failed: %v", err)
	}
	_ = activeLock.Release()

	if !strings.Contains(upgOut.String(), "Upgraded musedesk-node v0.6.3 -> v0.6.4") ||
		!strings.Contains(upgOut.String(), "Detected running musedesk-node daemon") ||
		!strings.Contains(upgOut.String(), "restart the running musedesk-node daemon") {
		t.Fatalf("expected running-daemon restart hint, got:\n%s", upgOut.String())
	}
	if got, _ := os.ReadFile(exePath); string(got) != string(newPayload) {
		t.Fatalf("binary was not replaced")
	}
	if got, _ := os.ReadFile(filepath.Join(home, "node.json")); string(got) != string(origNodeJSON) {
		t.Fatalf("upgrade must never modify node.json")
	}
	if got, _ := os.ReadFile(dbPath); string(got) != "keep-my-history" {
		t.Fatalf("upgrade must never modify data/node.db")
	}

	// 3. When no daemon is running and --force is passed, prints 'musedesk-node start' hint.
	var forceOut bytes.Buffer
	if err := runUpgrade(upgradeOptions{
		CurrentVersion: "0.6.4",
		ExePath:        exePath,
		Force:          true,
		HTTPClient:     srv.Client(),
		Out:            &forceOut,
		PrepareBinary:  func(context.Context, string, string) error { return nil },
		RunSmokeTest:   func(context.Context, string, string) error { return nil },
	}); err != nil {
		t.Fatalf("runUpgrade --force failed: %v", err)
	}
	if !strings.Contains(forceOut.String(), "run 'musedesk-node start'") {
		t.Fatalf("expected start hint when daemon not running, got:\n%s", forceOut.String())
	}
}

func TestRestoreCommandListLockConfirmAndAtomicBackup(t *testing.T) {
	home := t.TempDir()
	t.Setenv("MUSEDESK_HOME", home)

	archDir := filepath.Join(home, "archive", "hst_old-20261227-060936")
	if err := os.MkdirAll(archDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(archDir, "node.db"), []byte("restorable-9mb-history"), 0o600); err != nil {
		t.Fatal(err)
	}
	_ = config.SaveDataOwner(archDir, &config.DataOwner{ServerURL: "https://musedesk.cc", HostID: "hst_old"})

	dataDir := filepath.Join(home, "data")
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		t.Fatal(err)
	}
	dbPath := filepath.Join(dataDir, "node.db")
	if err := os.WriteFile(dbPath, []byte("current-empty-db"), 0o600); err != nil {
		t.Fatal(err)
	}

	// 1. While daemon holds node.lock: --list works read-only, actual restore is blocked with InstanceLockError.
	activeLock, err := config.AcquireInstanceLock(home, "start", "hst_live")
	if err != nil {
		t.Fatalf("AcquireInstanceLock: %v", err)
	}
	var listOut bytes.Buffer
	if err := runRestore(restoreOptions{List: true, Out: &listOut}); err != nil {
		_ = activeLock.Release()
		t.Fatalf("restore --list must work while lock is held, got %v", err)
	}
	if !strings.Contains(listOut.String(), "hst_old-20261227-060936") || !strings.Contains(listOut.String(), "node.db") {
		t.Fatalf("unexpected restore --list output:\n%s", listOut.String())
	}

	var lockErr *config.InstanceLockError
	err = runRestore(restoreOptions{Latest: true, Yes: true, Out: &bytes.Buffer{}})
	_ = activeLock.Release()
	if !errors.As(err, &lockErr) {
		t.Fatalf("expected *config.InstanceLockError when restoring under active lock, got %v", err)
	}

	// 2. Traversal attempt is rejected.
	if err := runRestore(restoreOptions{ArchiveName: "../outside", Yes: true, Out: &bytes.Buffer{}}); err == nil {
		t.Fatalf("expected traversal restore to fail")
	}

	// 3. Non-TTY without --yes fails without mutating data/.
	if err := runRestore(restoreOptions{
		Latest:        true,
		In:            strings.NewReader("y\n"),
		IsInteractive: func(io.Reader) bool { return false },
		Out:           &bytes.Buffer{},
	}); err == nil || !strings.Contains(err.Error(), "--yes") {
		t.Fatalf("expected non-TTY restore rejection, got %v", err)
	}

	// 4. Interactive cancel leaves data/ untouched.
	var cancelOut bytes.Buffer
	if err := runRestore(restoreOptions{
		Latest:        true,
		In:            strings.NewReader("n\n"),
		IsInteractive: func(io.Reader) bool { return true },
		Out:           &cancelOut,
	}); err != nil || !strings.Contains(cancelOut.String(), "Restore cancelled") {
		t.Fatalf("expected restore cancel, out=%q err=%v", cancelOut.String(), err)
	}
	if got, _ := os.ReadFile(dbPath); string(got) != "current-empty-db" {
		t.Fatalf("cancelled restore must not touch data/node.db")
	}

	// 5. Confirmed --latest restore backs up current data/ to archive/pre-restore-* and restores hst_old.
	fixedNow := func() time.Time { return time.Date(2026, 12, 27, 7, 45, 0, 0, time.UTC) }
	var okOut bytes.Buffer
	if err := runRestore(restoreOptions{
		Latest: true,
		Yes:    true,
		Out:    &okOut,
		Now:    fixedNow,
	}); err != nil {
		t.Fatalf("restore --latest --yes failed: %v", err)
	}
	if got, _ := os.ReadFile(dbPath); string(got) != "restorable-9mb-history" {
		t.Fatalf("restored node.db mismatch: %q", string(got))
	}
	if !strings.Contains(okOut.String(), "pre-restore-20261227-074500") || !strings.Contains(okOut.String(), "musedesk-node start") {
		t.Fatalf("unexpected restore success output:\n%s", okOut.String())
	}
	bakDB, err := os.ReadFile(filepath.Join(home, "archive", "pre-restore-20261227-074500", "node.db"))
	if err != nil || string(bakDB) != "current-empty-db" {
		t.Fatalf("expected pre-restore backup to contain previous db, got %q err=%v", string(bakDB), err)
	}
}

