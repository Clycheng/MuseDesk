package upgrade

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"path/filepath"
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

func extractUpgradeErrorCode(err error, fallback string) string {
	var ue *UpgradeError
	if errors.As(err, &ue) && ue.Code != "" {
		return ue.Code
	}
	return fallback
}

func newProgressEmitter(currentVersion string, cb func(ProgressEvent)) func(ProgressEvent) {
	normCur := NormalizeSemver(currentVersion)
	return func(ev ProgressEvent) {
		if ev.CurrentVersion == "" {
			ev.CurrentVersion = normCur
		}
		if cb != nil {
			cb(ev)
		}
	}
}
