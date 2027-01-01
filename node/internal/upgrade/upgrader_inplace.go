package upgrade

import (
	"context"
	"fmt"
	"net/http"
	"os"
)

// CheckConfig configures a read-only update check against GET /downloads/manifest.json.
type CheckConfig struct {
	ServerURL      string
	CurrentVersion string
	GOOS           string
	GOARCH         string
	HTTPClient     *http.Client
}

// CheckResult holds the verified remote release metadata for the current platform.
type CheckResult struct {
	ServerURL       string
	CurrentVersion  string
	LatestVersion   string
	UpdateAvailable bool
	Package         ManifestFile
}

// InPlaceConfig configures a lossless CLI-driven binary replacement that never touches
// node.json or <baseDir>/data and never calls exec/exit on the caller process.
type InPlaceConfig struct {
	ServerURL      string
	CurrentVersion string
	ExePath        string
	GOOS           string
	GOARCH         string
	Force          bool
	HTTPClient     *http.Client
	MaxBinaryBytes int64
	OnProgress     func(ProgressEvent)
	PrepareBinary  func(ctx context.Context, binPath, goos string) error
	RunSmokeTest   func(ctx context.Context, binPath, expectedVersion string) error
	ReplaceBinary  func(exePath, tmpPath string) error
}

// InstallResult summarizes the outcome of InstallInPlace.
type InstallResult struct {
	ServerURL       string
	ExePath         string
	PreviousVersion string
	TargetVersion   string
	AlreadyUpToDate bool
	Replaced        bool
}

// Check queries GET <serverURL>/downloads/manifest.json in read-only mode (zero disk writes)
// and reports whether a newer binary is available for (GOOS, GOARCH).
func Check(ctx context.Context, cfg CheckConfig) (*CheckResult, error) {
	serverURL, err := validatePairedServerURL(cfg.ServerURL)
	if err != nil {
		return nil, &UpgradeError{Code: "invalid_server_url", Message: err.Error(), Err: err}
	}
	goos, goarch, httpClient, _ := resolvePlatformDefaults(cfg.GOOS, cfg.GOARCH, cfg.HTTPClient, 0)
	expectedFilename, err := ExpectedBinaryFilename(goos, goarch)
	if err != nil {
		return nil, &UpgradeError{Code: "unsupported_platform", Message: err.Error(), Err: err}
	}
	manifest, entry, err := fetchVerifiedManifest(ctx, httpClient, serverURL, goos, goarch, expectedFilename)
	if err != nil {
		return nil, &UpgradeError{Code: "manifest_unavailable", Message: err.Error(), Err: err}
	}
	curVer := NormalizeSemver(cfg.CurrentVersion)
	latestVer := NormalizeSemver(manifest.Version)
	return &CheckResult{
		ServerURL:       serverURL,
		CurrentVersion:  curVer,
		LatestVersion:   latestVer,
		UpdateAvailable: curVer == "" || CompareSemver(curVer, latestVer) < 0,
		Package:         *entry,
	}, nil
}

// InstallInPlace downloads, verifies (SHA-256 + macOS ad-hoc sign + `<tmp> version` smoke test),
// and atomically replaces the binary on disk without touching node.json or local data and
// without invoking exec/exit.
func InstallInPlace(ctx context.Context, cfg InPlaceConfig) (*InstallResult, error) {
	emit := newProgressEmitter(cfg.CurrentVersion, cfg.OnProgress)
	fail := func(code, msg, target string, cause error) (*InstallResult, error) {
		ue := &UpgradeError{Code: code, Message: msg, Err: cause}
		emit(ProgressEvent{Stage: "failed", TargetVersion: target, Code: code, Message: msg})
		return nil, ue
	}

	goos, goarch, httpClient, maxBytes := resolvePlatformDefaults(cfg.GOOS, cfg.GOARCH, cfg.HTTPClient, cfg.MaxBinaryBytes)
	exePath, err := resolveExecutablePath(cfg.ExePath)
	if err != nil {
		return fail("exe_path_unavailable", "failed to resolve current executable path", "", err)
	}

	emit(ProgressEvent{Stage: "checking", Percent: 0, Message: "Checking latest version from server"})
	checkRes, err := Check(ctx, CheckConfig{
		ServerURL: cfg.ServerURL, CurrentVersion: cfg.CurrentVersion, GOOS: goos, GOARCH: goarch, HTTPClient: httpClient,
	})
	if err != nil {
		return fail(extractUpgradeErrorCode(err, "manifest_unavailable"), err.Error(), "", err)
	}
	if !cfg.Force && !checkRes.UpdateAvailable {
		emit(ProgressEvent{Stage: "completed", Percent: 100, TargetVersion: checkRes.LatestVersion, Message: "Already up to date"})
		return &InstallResult{
			ServerURL: checkRes.ServerURL, ExePath: exePath, PreviousVersion: checkRes.CurrentVersion,
			TargetVersion: checkRes.LatestVersion, AlreadyUpToDate: true, Replaced: false,
		}, nil
	}

	tmpPath, stageErr := stageVerifiedBinary(ctx, stageRequest{
		serverURL: checkRes.ServerURL, goos: goos, exePath: exePath, targetVer: checkRes.LatestVersion,
		entry: checkRes.Package, httpClient: httpClient, maxBytes: maxBytes, emit: emit,
		prepareBinary: cfg.PrepareBinary, runSmokeTest: cfg.RunSmokeTest,
	})
	if stageErr != nil {
		return fail(stageErr.Code, stageErr.Message, checkRes.LatestVersion, stageErr.Err)
	}

	cleanupTmp := true
	defer func() {
		if cleanupTmp {
			_ = os.Remove(tmpPath)
		}
	}()

	replaceFn := cfg.ReplaceBinary
	if replaceFn == nil {
		replaceFn = replaceBinaryOnlyPlatform
	}
	if err := replaceFn(exePath, tmpPath); err != nil {
		return fail(extractUpgradeErrorCode(err, "replace_failed"), err.Error(), checkRes.LatestVersion, err)
	}
	cleanupTmp = false

	emit(ProgressEvent{Stage: "completed", Percent: 100, TargetVersion: checkRes.LatestVersion, Message: fmt.Sprintf("Replaced binary with v%s", checkRes.LatestVersion)})
	return &InstallResult{
		ServerURL: checkRes.ServerURL, ExePath: exePath, PreviousVersion: checkRes.CurrentVersion,
		TargetVersion: checkRes.LatestVersion, AlreadyUpToDate: false, Replaced: true,
	}, nil
}
