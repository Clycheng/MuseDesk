package upgrade

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type stageRequest struct {
	serverURL     string
	goos          string
	exePath       string
	targetVer     string
	entry         ManifestFile
	httpClient    *http.Client
	maxBytes      int64
	emit          func(ProgressEvent)
	prepareBinary func(ctx context.Context, binPath, goos string) error
	runSmokeTest  func(ctx context.Context, binPath, expectedVersion string) error
}

func resolveExecutablePath(configured string) (string, error) {
	if exePath := strings.TrimSpace(configured); exePath != "" {
		return exePath, nil
	}
	resolved, err := os.Executable()
	if err != nil || strings.TrimSpace(resolved) == "" {
		return "", err
	}
	if eval, eErr := filepath.EvalSymlinks(resolved); eErr == nil && eval != "" {
		resolved = eval
	}
	return resolved, nil
}

// stageVerifiedBinary downloads the whitelisted binary into a same-directory temp file,
// verifies its SHA-256 digest, runs platform hardening, and executes the `<tmp> version` smoke test.
// On any error it deletes tmpPath before returning.
func stageVerifiedBinary(ctx context.Context, req stageRequest) (string, *UpgradeError) {
	// Security: download URL is constructed solely from paired serverURL + whitelisted filename.
	downloadURL := req.serverURL + "/downloads/" + req.entry.Filename
	tmpPath := upgradeTempPath(req.exePath, os.Getpid(), req.goos)
	_ = os.Remove(tmpPath)

	staged := false
	defer func() {
		if !staged {
			_ = os.Remove(tmpPath)
		}
	}()

	gotSHA, err := downloadAndHash(ctx, req.httpClient, downloadURL, tmpPath, req.entry.Size, req.maxBytes, func(pct int) {
		req.emit(ProgressEvent{
			Stage: "downloading", Percent: pct, TargetVersion: req.targetVer,
			Message: fmt.Sprintf("Downloading %s (%d%%)", req.targetVer, pct),
		})
	})
	if err != nil {
		return "", &UpgradeError{Code: extractUpgradeErrorCode(err, "download_failed"), Message: err.Error(), Err: err}
	}

	req.emit(ProgressEvent{Stage: "verifying", Percent: 92, TargetVersion: req.targetVer, Message: "Verifying SHA-256 checksum"})
	if !strings.EqualFold(gotSHA, req.entry.SHA256) {
		return "", &UpgradeError{Code: "checksum_mismatch", Message: fmt.Sprintf("SHA-256 mismatch: expected %s, got %s", req.entry.SHA256, gotSHA)}
	}

	prepareFn := req.prepareBinary
	if prepareFn == nil {
		prepareFn = defaultPrepareBinary
	}
	if err := prepareFn(ctx, tmpPath, req.goos); err != nil {
		return "", &UpgradeError{Code: "prepare_failed", Message: err.Error(), Err: err}
	}

	smokeFn := req.runSmokeTest
	if smokeFn == nil {
		smokeFn = defaultRunSmokeTest
	}
	if err := smokeFn(ctx, tmpPath, req.targetVer); err != nil {
		return "", &UpgradeError{Code: "smoke_test_failed", Message: err.Error(), Err: err}
	}

	staged = true
	return tmpPath, nil
}

func waitRestartFlush(ctx context.Context, flushWait time.Duration) error {
	if flushWait == 0 {
		flushWait = 200 * time.Millisecond
	}
	if flushWait <= 0 {
		return nil
	}
	select {
	case <-time.After(flushWait):
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// Run executes the full safe self-upgrade pipeline:
// active-turn check -> manifest fetch -> whitelisted download & SHA-256 verification ->
// platform preparation -> `<tmp> version` smoke test -> second active-turn check ->
// atomic replace & smooth restart (with automatic rollback on failure).
func Run(ctx context.Context, cfg Config) error {
	emit := newProgressEmitter(cfg.CurrentVersion, cfg.OnProgress)
	fail := func(code, msg, target string, activeTurns int, cause error) error {
		ue := &UpgradeError{Code: code, Message: msg, ActiveTurns: activeTurns, Err: cause}
		emit(ProgressEvent{Stage: "failed", TargetVersion: target, Code: code, Message: msg, ActiveTurns: activeTurns})
		return ue
	}

	serverURL, err := validatePairedServerURL(cfg.ServerURL)
	if err != nil {
		return fail("invalid_server_url", err.Error(), "", 0, err)
	}
	if cfg.CheckActiveTurns != nil {
		if active := cfg.CheckActiveTurns(); active > 0 {
			return fail("busy_active_turns", fmt.Sprintf("%d active conversation turn(s) in progress", active), "", active, nil)
		}
	}

	goos, goarch, httpClient, maxBytes := resolvePlatformDefaults(cfg.GOOS, cfg.GOARCH, cfg.HTTPClient, cfg.MaxBinaryBytes)
	expectedFilename, err := ExpectedBinaryFilename(goos, goarch)
	if err != nil {
		return fail("unsupported_platform", err.Error(), "", 0, err)
	}
	exePath, err := resolveExecutablePath(cfg.ExePath)
	if err != nil {
		return fail("exe_path_unavailable", "failed to resolve current executable path", "", 0, err)
	}

	emit(ProgressEvent{Stage: "checking", Percent: 0, Message: "Checking latest version from paired server"})
	manifest, entry, err := fetchVerifiedManifest(ctx, httpClient, serverURL, goos, goarch, expectedFilename)
	if err != nil {
		return fail("manifest_unavailable", err.Error(), "", 0, err)
	}
	targetVer := NormalizeSemver(manifest.Version)
	if curVer := NormalizeSemver(cfg.CurrentVersion); curVer != "" && CompareSemver(curVer, targetVer) >= 0 {
		emit(ProgressEvent{Stage: "completed", Percent: 100, TargetVersion: targetVer, Message: "Already up to date"})
		return nil
	}

	tmpPath, stageErr := stageVerifiedBinary(ctx, stageRequest{
		serverURL: serverURL, goos: goos, exePath: exePath, targetVer: targetVer, entry: *entry,
		httpClient: httpClient, maxBytes: maxBytes, emit: emit, prepareBinary: cfg.PrepareBinary, runSmokeTest: cfg.RunSmokeTest,
	})
	if stageErr != nil {
		return fail(stageErr.Code, stageErr.Message, targetVer, 0, stageErr.Err)
	}

	cleanupTmp := true
	defer func() {
		if cleanupTmp {
			_ = os.Remove(tmpPath)
		}
	}()

	// Second active-turn check right before atomic swap so no turn started during download is interrupted.
	if cfg.CheckActiveTurns != nil {
		if active := cfg.CheckActiveTurns(); active > 0 {
			return fail("busy_active_turns", fmt.Sprintf("%d active conversation turn(s) in progress", active), targetVer, active, nil)
		}
	}

	emit(ProgressEvent{Stage: "restarting", Percent: 98, TargetVersion: targetVer, Message: "Restarting musedesk-node smoothly"})
	if err := waitRestartFlush(ctx, cfg.RestartFlushWait); err != nil {
		return fail("cancelled", "upgrade cancelled before restart", targetVer, 0, err)
	}

	replaceFn := cfg.ReplaceAndRestart
	if replaceFn == nil {
		replaceFn = replaceAndRestartPlatform
	}
	if err := replaceFn(exePath, tmpPath, cfg.OnBeforeRestart); err != nil {
		return fail(extractUpgradeErrorCode(err, "restart_failed"), err.Error(), targetVer, 0, err)
	}
	cleanupTmp = false
	return nil
}
