package upgrade

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

const (
	DefaultMaxBinaryBytes = 128 << 20 // 128 MiB hard cap
	manifestMaxBytes      = 1 << 20   // 1 MiB
	manifestTimeout       = 15 * time.Second
	downloadTimeout       = 2 * time.Minute
	smokeTestTimeout      = 5 * time.Second
)

// ProgressEvent is emitted over WebSocket as "node.upgrade.progress".
type ProgressEvent struct {
	Stage          string `json:"stage"` // checking | downloading | verifying | restarting | completed | failed
	Percent        int    `json:"percent,omitempty"`
	CurrentVersion string `json:"currentVersion,omitempty"`
	TargetVersion  string `json:"targetVersion,omitempty"`
	Message        string `json:"message,omitempty"`
	Code           string `json:"code,omitempty"`
	ActiveTurns    int    `json:"activeTurns,omitempty"`
}

// ManifestFile matches one platform entry from GET /downloads/manifest.json.
type ManifestFile struct {
	OS       string `json:"os"`
	Arch     string `json:"arch"`
	Filename string `json:"filename"`
	Size     int64  `json:"size"`
	SHA256   string `json:"sha256"`
	URL      string `json:"url"`
}

// Manifest matches GET /downloads/manifest.json.
type Manifest struct {
	Version string         `json:"version"`
	Files   []ManifestFile `json:"files"`
}

// UpgradeError carries a structured machine-readable error code for the Web UI.
type UpgradeError struct {
	Code        string
	Message     string
	ActiveTurns int
	Err         error
}

func (e *UpgradeError) Error() string {
	if e.Err != nil {
		return fmt.Sprintf("%s: %s (%v)", e.Code, e.Message, e.Err)
	}
	return fmt.Sprintf("%s: %s", e.Code, e.Message)
}

func (e *UpgradeError) Unwrap() error {
	return e.Err
}

// Config configures a single self-upgrade attempt.
// Security invariant: ServerURL MUST come exclusively from the paired node config,
// never from untrusted WebSocket request fields.
type Config struct {
	ServerURL         string
	CurrentVersion    string
	ExePath           string
	GOOS              string
	GOARCH            string
	HTTPClient        *http.Client
	MaxBinaryBytes    int64
	RestartFlushWait  time.Duration
	CheckActiveTurns  func() int
	OnProgress        func(ProgressEvent)
	OnBeforeRestart   func() error
	PrepareBinary     func(ctx context.Context, binPath, goos string) error
	RunSmokeTest      func(ctx context.Context, binPath, expectedVersion string) error
	ReplaceAndRestart func(exePath, tmpPath string, onBeforeRestart func() error) error
}

// ExpectedBinaryFilename maps a whitelisted (goos, goarch) pair to its exact
// downloadable asset filename under /downloads/.
func ExpectedBinaryFilename(goos, goarch string) (string, error) {
	switch goos {
	case "darwin", "linux", "windows":
	default:
		return "", fmt.Errorf("unsupported os %q", goos)
	}
	switch goarch {
	case "amd64", "arm64":
	default:
		return "", fmt.Errorf("unsupported arch %q", goarch)
	}
	name := fmt.Sprintf("musedesk-node-%s-%s", goos, goarch)
	if goos == "windows" {
		name += ".exe"
	}
	return name, nil
}

// upgradeTempPath builds a same-directory temp download path so os.Rename stays atomic.
// On Windows it always ends in ".exe" so running `<tmp> version` smoke test executes reliably.
func upgradeTempPath(exePath string, pid int, goos string) string {
	if strings.EqualFold(goos, "windows") {
		return filepath.Join(filepath.Dir(exePath), fmt.Sprintf("musedesk-node-upgrade-%d.exe", pid))
	}
	return fmt.Sprintf("%s.upgrade.tmp.%d", exePath, pid)
}

// IsValidSHA256Hex returns true iff s is a 64-character hexadecimal SHA-256 digest.
func IsValidSHA256Hex(s string) bool {
	if len(s) != 64 {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')) {
			return false
		}
	}
	return true
}

// NormalizeSemver strips any leading 'v'/'V' and whitespace.
func NormalizeSemver(v string) string {
	s := strings.TrimSpace(v)
	s = strings.TrimPrefix(s, "v")
	s = strings.TrimPrefix(s, "V")
	return strings.TrimSpace(s)
}

func parseSemverParts(v string) ([3]int, bool) {
	s := NormalizeSemver(v)
	if s == "" {
		return [3]int{}, false
	}
	if idx := strings.IndexAny(s, "-+"); idx >= 0 {
		s = s[:idx]
	}
	segs := strings.Split(s, ".")
	if len(segs) == 0 || len(segs) > 3 {
		return [3]int{}, false
	}
	var out [3]int
	for i := 0; i < len(segs); i++ {
		n, err := strconv.Atoi(segs[i])
		if err != nil || n < 0 {
			return [3]int{}, false
		}
		out[i] = n
	}
	return out, true
}

// CompareSemver compares two semantic version strings numerically (e.g. 0.5.9 < 0.5.10).
// Returns -1 if a < b, 0 if equal, 1 if a > b.
func CompareSemver(a, b string) int {
	pa, oka := parseSemverParts(a)
	pb, okb := parseSemverParts(b)
	if !oka && !okb {
		return 0
	}
	if !oka {
		return -1
	}
	if !okb {
		return 1
	}
	for i := 0; i < 3; i++ {
		if pa[i] < pb[i] {
			return -1
		}
		if pa[i] > pb[i] {
			return 1
		}
	}
	return 0
}

func validatePairedServerURL(raw string) (string, error) {
	s := strings.TrimRight(strings.TrimSpace(raw), "/")
	if s == "" {
		return "", fmt.Errorf("paired server URL is not configured")
	}
	u, err := url.Parse(s)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return "", fmt.Errorf("invalid paired server URL")
	}
	return s, nil
}

// Run executes the full safe self-upgrade pipeline:
// active-turn check -> manifest fetch -> whitelisted download & SHA-256 verification ->
// platform preparation -> `<tmp> version` smoke test -> second active-turn check ->
// atomic replace & smooth restart (with automatic rollback on failure).
func Run(ctx context.Context, cfg Config) error {
	emit := func(ev ProgressEvent) {
		if ev.CurrentVersion == "" {
			ev.CurrentVersion = NormalizeSemver(cfg.CurrentVersion)
		}
		if cfg.OnProgress != nil {
			cfg.OnProgress(ev)
		}
	}
	fail := func(code, msg, target string, activeTurns int, cause error) error {
		ue := &UpgradeError{
			Code:        code,
			Message:     msg,
			ActiveTurns: activeTurns,
			Err:         cause,
		}
		emit(ProgressEvent{
			Stage:         "failed",
			TargetVersion: target,
			Code:          code,
			Message:       msg,
			ActiveTurns:   activeTurns,
		})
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

	goos := cfg.GOOS
	if goos == "" {
		goos = runtime.GOOS
	}
	goarch := cfg.GOARCH
	if goarch == "" {
		goarch = runtime.GOARCH
	}
	expectedFilename, err := ExpectedBinaryFilename(goos, goarch)
	if err != nil {
		return fail("unsupported_platform", err.Error(), "", 0, err)
	}

	exePath := strings.TrimSpace(cfg.ExePath)
	if exePath == "" {
		resolved, exeErr := os.Executable()
		if exeErr != nil || strings.TrimSpace(resolved) == "" {
			return fail("exe_path_unavailable", "failed to resolve current executable path", "", 0, exeErr)
		}
		if eval, eErr := filepath.EvalSymlinks(resolved); eErr == nil && eval != "" {
			resolved = eval
		}
		exePath = resolved
	}

	httpClient := cfg.HTTPClient
	if httpClient == nil {
		httpClient = &http.Client{}
	}
	maxBytes := cfg.MaxBinaryBytes
	if maxBytes <= 0 {
		maxBytes = DefaultMaxBinaryBytes
	}

	emit(ProgressEvent{
		Stage:   "checking",
		Percent: 0,
		Message: "Checking latest version from paired server",
	})

	manifest, entry, err := fetchVerifiedManifest(ctx, httpClient, serverURL, goos, goarch, expectedFilename)
	if err != nil {
		return fail("manifest_unavailable", err.Error(), "", 0, err)
	}
	targetVer := NormalizeSemver(manifest.Version)
	curVer := NormalizeSemver(cfg.CurrentVersion)
	if curVer != "" && CompareSemver(curVer, targetVer) >= 0 {
		emit(ProgressEvent{
			Stage:         "completed",
			Percent:       100,
			TargetVersion: targetVer,
			Message:       "Already up to date",
		})
		return nil
	}

	// Security: download URL is constructed solely from paired serverURL + whitelisted filename.
	downloadURL := serverURL + "/downloads/" + expectedFilename
	tmpPath := upgradeTempPath(exePath, os.Getpid(), goos)
	_ = os.Remove(tmpPath)

	cleanupTmp := true
	defer func() {
		if cleanupTmp {
			_ = os.Remove(tmpPath)
		}
	}()

	gotSHA, err := downloadAndHash(ctx, httpClient, downloadURL, tmpPath, entry.Size, maxBytes, func(pct int) {
		emit(ProgressEvent{
			Stage:         "downloading",
			Percent:       pct,
			TargetVersion: targetVer,
			Message:       fmt.Sprintf("Downloading %s (%d%%)", targetVer, pct),
		})
	})
	if err != nil {
		code := "download_failed"
		var ue *UpgradeError
		if errors.As(err, &ue) && ue.Code != "" {
			code = ue.Code
		}
		return fail(code, err.Error(), targetVer, 0, err)
	}

	emit(ProgressEvent{
		Stage:         "verifying",
		Percent:       92,
		TargetVersion: targetVer,
		Message:       "Verifying SHA-256 checksum",
	})
	if !strings.EqualFold(gotSHA, entry.SHA256) {
		return fail("checksum_mismatch", fmt.Sprintf("SHA-256 mismatch: expected %s, got %s", entry.SHA256, gotSHA), targetVer, 0, nil)
	}

	prepareFn := cfg.PrepareBinary
	if prepareFn == nil {
		prepareFn = defaultPrepareBinary
	}
	if err := prepareFn(ctx, tmpPath, goos); err != nil {
		return fail("prepare_failed", err.Error(), targetVer, 0, err)
	}

	smokeFn := cfg.RunSmokeTest
	if smokeFn == nil {
		smokeFn = defaultRunSmokeTest
	}
	if err := smokeFn(ctx, tmpPath, targetVer); err != nil {
		return fail("smoke_test_failed", err.Error(), targetVer, 0, err)
	}

	// Second active-turn check right before atomic swap so no turn started during
	// the download is interrupted mid-flight.
	if cfg.CheckActiveTurns != nil {
		if active := cfg.CheckActiveTurns(); active > 0 {
			return fail("busy_active_turns", fmt.Sprintf("%d active conversation turn(s) in progress", active), targetVer, active, nil)
		}
	}

	emit(ProgressEvent{
		Stage:         "restarting",
		Percent:       98,
		TargetVersion: targetVer,
		Message:       "Restarting musedesk-node smoothly",
	})

	flushWait := cfg.RestartFlushWait
	if flushWait == 0 {
		flushWait = 200 * time.Millisecond
	}
	if flushWait > 0 {
		select {
		case <-time.After(flushWait):
		case <-ctx.Done():
			return fail("cancelled", "upgrade cancelled before restart", targetVer, 0, ctx.Err())
		}
	}

	replaceFn := cfg.ReplaceAndRestart
	if replaceFn == nil {
		replaceFn = replaceAndRestartPlatform
	}
	// Ownership of tmpPath transfers to replaceFn; on error we still clean up any leftover tmpPath.
	if err := replaceFn(exePath, tmpPath, cfg.OnBeforeRestart); err != nil {
		code := "restart_failed"
		var ue *UpgradeError
		if errors.As(err, &ue) && ue.Code != "" {
			code = ue.Code
		}
		return fail(code, err.Error(), targetVer, 0, err)
	}
	cleanupTmp = false
	return nil
}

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
	goos := cfg.GOOS
	if goos == "" {
		goos = runtime.GOOS
	}
	goarch := cfg.GOARCH
	if goarch == "" {
		goarch = runtime.GOARCH
	}
	expectedFilename, err := ExpectedBinaryFilename(goos, goarch)
	if err != nil {
		return nil, &UpgradeError{Code: "unsupported_platform", Message: err.Error(), Err: err}
	}
	httpClient := cfg.HTTPClient
	if httpClient == nil {
		httpClient = &http.Client{}
	}
	manifest, entry, err := fetchVerifiedManifest(ctx, httpClient, serverURL, goos, goarch, expectedFilename)
	if err != nil {
		return nil, &UpgradeError{Code: "manifest_unavailable", Message: err.Error(), Err: err}
	}
	curVer := NormalizeSemver(cfg.CurrentVersion)
	latestVer := NormalizeSemver(manifest.Version)
	updateAvail := curVer == "" || CompareSemver(curVer, latestVer) < 0
	return &CheckResult{
		ServerURL:       serverURL,
		CurrentVersion:  curVer,
		LatestVersion:   latestVer,
		UpdateAvailable: updateAvail,
		Package:         *entry,
	}, nil
}

// InstallInPlace downloads, verifies (SHA-256 + macOS ad-hoc sign + `<tmp> version` smoke test),
// and atomically replaces the binary on disk without touching node.json or local data and
// without invoking exec/exit.
func InstallInPlace(ctx context.Context, cfg InPlaceConfig) (*InstallResult, error) {
	emit := func(ev ProgressEvent) {
		if ev.CurrentVersion == "" {
			ev.CurrentVersion = NormalizeSemver(cfg.CurrentVersion)
		}
		if cfg.OnProgress != nil {
			cfg.OnProgress(ev)
		}
	}
	fail := func(code, msg, target string, cause error) (*InstallResult, error) {
		ue := &UpgradeError{
			Code:    code,
			Message: msg,
			Err:     cause,
		}
		emit(ProgressEvent{
			Stage:         "failed",
			TargetVersion: target,
			Code:          code,
			Message:       msg,
		})
		return nil, ue
	}

	goos := cfg.GOOS
	if goos == "" {
		goos = runtime.GOOS
	}
	goarch := cfg.GOARCH
	if goarch == "" {
		goarch = runtime.GOARCH
	}

	exePath := strings.TrimSpace(cfg.ExePath)
	if exePath == "" {
		resolved, exeErr := os.Executable()
		if exeErr != nil || strings.TrimSpace(resolved) == "" {
			return fail("exe_path_unavailable", "failed to resolve current executable path", "", exeErr)
		}
		if eval, eErr := filepath.EvalSymlinks(resolved); eErr == nil && eval != "" {
			resolved = eval
		}
		exePath = resolved
	}

	httpClient := cfg.HTTPClient
	if httpClient == nil {
		httpClient = &http.Client{}
	}
	maxBytes := cfg.MaxBinaryBytes
	if maxBytes <= 0 {
		maxBytes = DefaultMaxBinaryBytes
	}

	emit(ProgressEvent{
		Stage:   "checking",
		Percent: 0,
		Message: "Checking latest version from server",
	})

	checkRes, err := Check(ctx, CheckConfig{
		ServerURL:      cfg.ServerURL,
		CurrentVersion: cfg.CurrentVersion,
		GOOS:           goos,
		GOARCH:         goarch,
		HTTPClient:     httpClient,
	})
	if err != nil {
		code := "manifest_unavailable"
		var ue *UpgradeError
		if errors.As(err, &ue) && ue.Code != "" {
			code = ue.Code
		}
		return fail(code, err.Error(), "", err)
	}

	if !cfg.Force && !checkRes.UpdateAvailable {
		emit(ProgressEvent{
			Stage:         "completed",
			Percent:       100,
			TargetVersion: checkRes.LatestVersion,
			Message:       "Already up to date",
		})
		return &InstallResult{
			ServerURL:       checkRes.ServerURL,
			ExePath:         exePath,
			PreviousVersion: checkRes.CurrentVersion,
			TargetVersion:   checkRes.LatestVersion,
			AlreadyUpToDate: true,
			Replaced:        false,
		}, nil
	}

	expectedFilename := checkRes.Package.Filename
	downloadURL := checkRes.ServerURL + "/downloads/" + expectedFilename
	tmpPath := upgradeTempPath(exePath, os.Getpid(), goos)
	_ = os.Remove(tmpPath)

	cleanupTmp := true
	defer func() {
		if cleanupTmp {
			_ = os.Remove(tmpPath)
		}
	}()

	gotSHA, err := downloadAndHash(ctx, httpClient, downloadURL, tmpPath, checkRes.Package.Size, maxBytes, func(pct int) {
		emit(ProgressEvent{
			Stage:         "downloading",
			Percent:       pct,
			TargetVersion: checkRes.LatestVersion,
			Message:       fmt.Sprintf("Downloading %s (%d%%)", checkRes.LatestVersion, pct),
		})
	})
	if err != nil {
		code := "download_failed"
		var ue *UpgradeError
		if errors.As(err, &ue) && ue.Code != "" {
			code = ue.Code
		}
		return fail(code, err.Error(), checkRes.LatestVersion, err)
	}

	emit(ProgressEvent{
		Stage:         "verifying",
		Percent:       92,
		TargetVersion: checkRes.LatestVersion,
		Message:       "Verifying SHA-256 checksum",
	})
	if !strings.EqualFold(gotSHA, checkRes.Package.SHA256) {
		return fail("checksum_mismatch", fmt.Sprintf("SHA-256 mismatch: expected %s, got %s", checkRes.Package.SHA256, gotSHA), checkRes.LatestVersion, nil)
	}

	prepareFn := cfg.PrepareBinary
	if prepareFn == nil {
		prepareFn = defaultPrepareBinary
	}
	if err := prepareFn(ctx, tmpPath, goos); err != nil {
		return fail("prepare_failed", err.Error(), checkRes.LatestVersion, err)
	}

	smokeFn := cfg.RunSmokeTest
	if smokeFn == nil {
		smokeFn = defaultRunSmokeTest
	}
	if err := smokeFn(ctx, tmpPath, checkRes.LatestVersion); err != nil {
		return fail("smoke_test_failed", err.Error(), checkRes.LatestVersion, err)
	}

	replaceFn := cfg.ReplaceBinary
	if replaceFn == nil {
		replaceFn = replaceBinaryOnlyPlatform
	}
	if err := replaceFn(exePath, tmpPath); err != nil {
		code := "replace_failed"
		var ue *UpgradeError
		if errors.As(err, &ue) && ue.Code != "" {
			code = ue.Code
		}
		return fail(code, err.Error(), checkRes.LatestVersion, err)
	}
	cleanupTmp = false

	emit(ProgressEvent{
		Stage:         "completed",
		Percent:       100,
		TargetVersion: checkRes.LatestVersion,
		Message:       fmt.Sprintf("Replaced binary with v%s", checkRes.LatestVersion),
	})
	return &InstallResult{
		ServerURL:       checkRes.ServerURL,
		ExePath:         exePath,
		PreviousVersion: checkRes.CurrentVersion,
		TargetVersion:   checkRes.LatestVersion,
		AlreadyUpToDate: false,
		Replaced:        true,
	}, nil
}

func fetchVerifiedManifest(ctx context.Context, client *http.Client, serverURL, goos, goarch, expectedFilename string) (*Manifest, *ManifestFile, error) {
	reqCtx, cancel := context.WithTimeout(ctx, manifestTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, serverURL+"/downloads/manifest.json", nil)
	if err != nil {
		return nil, nil, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, nil, fmt.Errorf("fetch manifest: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, nil, fmt.Errorf("manifest returned HTTP %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, manifestMaxBytes))
	if err != nil {
		return nil, nil, fmt.Errorf("read manifest: %w", err)
	}
	var m Manifest
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, nil, fmt.Errorf("parse manifest: %w", err)
	}
	if NormalizeSemver(m.Version) == "" {
		return nil, nil, fmt.Errorf("manifest missing version")
	}
	expectedURL := "/downloads/" + expectedFilename
	for i := range m.Files {
		f := m.Files[i]
		if f.OS == goos && f.Arch == goarch && f.Filename == expectedFilename && f.URL == expectedURL && IsValidSHA256Hex(f.SHA256) {
			cp := f
			return &m, &cp, nil
		}
	}
	return nil, nil, fmt.Errorf("no verified package for %s/%s (%s) in manifest", goos, goarch, expectedFilename)
}

func downloadAndHash(ctx context.Context, client *http.Client, downloadURL, tmpPath string, expectedSize, maxBytes int64, onPercent func(int)) (string, error) {
	reqCtx, cancel := context.WithTimeout(ctx, downloadTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, downloadURL, nil)
	if err != nil {
		return "", err
	}
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("download binary: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("binary download returned HTTP %d", resp.StatusCode)
	}
	total := resp.ContentLength
	if total <= 0 {
		total = expectedSize
	}
	if total > maxBytes {
		return "", &UpgradeError{Code: "binary_too_large", Message: fmt.Sprintf("binary exceeds %d byte safety limit", maxBytes)}
	}

	out, err := os.OpenFile(tmpPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o700)
	if err != nil {
		return "", fmt.Errorf("create temp file: %w", err)
	}
	defer out.Close()

	hasher := sha256.New()
	limited := io.LimitReader(resp.Body, maxBytes+1)
	buf := make([]byte, 32*1024)
	var written int64
	lastPct := -10
	lastEmit := time.Time{}

	if onPercent != nil {
		onPercent(0)
		lastPct = 0
		lastEmit = time.Now()
	}

	for {
		n, rerr := limited.Read(buf)
		if n > 0 {
			written += int64(n)
			if written > maxBytes {
				return "", &UpgradeError{Code: "binary_too_large", Message: fmt.Sprintf("binary exceeds %d byte safety limit", maxBytes)}
			}
			if _, werr := out.Write(buf[:n]); werr != nil {
				return "", fmt.Errorf("write temp binary: %w", werr)
			}
			_, _ = hasher.Write(buf[:n])

			if onPercent != nil && total > 0 {
				pct := int((written * 90) / total)
				if pct > 90 {
					pct = 90
				}
				if pct-lastPct >= 10 || time.Since(lastEmit) >= 300*time.Millisecond {
					onPercent(pct)
					lastPct = pct
					lastEmit = time.Now()
				}
			}
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			return "", fmt.Errorf("read binary stream: %w", rerr)
		}
	}
	if err := out.Sync(); err != nil {
		return "", fmt.Errorf("sync temp binary: %w", err)
	}
	if err := out.Close(); err != nil {
		return "", fmt.Errorf("close temp binary: %w", err)
	}
	if onPercent != nil && lastPct < 90 {
		onPercent(90)
	}
	return hex.EncodeToString(hasher.Sum(nil)), nil
}

func defaultPrepareBinary(ctx context.Context, binPath, goos string) error {
	if goos != "windows" {
		if err := os.Chmod(binPath, 0o755); err != nil {
			return fmt.Errorf("chmod temp binary: %w", err)
		}
	}
	if goos == "darwin" {
		// Best-effort remove macOS quarantine attribute and apply ad-hoc signature so Gatekeeper allows launch.
		xCtx, cancel1 := context.WithTimeout(ctx, 5*time.Second)
		_ = exec.CommandContext(xCtx, "xattr", "-d", "com.apple.quarantine", binPath).Run()
		cancel1()

		cCtx, cancel2 := context.WithTimeout(ctx, 10*time.Second)
		_ = exec.CommandContext(cCtx, "codesign", "--force", "--sign", "-", binPath).Run()
		cancel2()
	}
	return nil
}

func defaultRunSmokeTest(ctx context.Context, binPath, expectedVersion string) error {
	runCtx, cancel := context.WithTimeout(ctx, smokeTestTimeout)
	defer cancel()

	out, err := exec.CommandContext(runCtx, binPath, "version").CombinedOutput()
	if err != nil {
		return fmt.Errorf("smoke test `%s version` failed: %w (%s)", filepath.Base(binPath), err, strings.TrimSpace(string(out)))
	}
	text := strings.TrimSpace(string(out))
	normExpected := NormalizeSemver(expectedVersion)
	if normExpected == "" || !strings.Contains(text, normExpected) {
		return fmt.Errorf("smoke test version output %q does not contain expected version %q", text, normExpected)
	}
	return nil
}
