package upgrade

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

func resolvePlatformDefaults(goos, goarch string, client *http.Client, maxBytes int64) (string, string, *http.Client, int64) {
	if goos == "" {
		goos = runtime.GOOS
	}
	if goarch == "" {
		goarch = runtime.GOARCH
	}
	if client == nil {
		client = &http.Client{}
	}
	if maxBytes <= 0 {
		maxBytes = DefaultMaxBinaryBytes
	}
	return goos, goarch, client, maxBytes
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
	defer func() { _ = resp.Body.Close() }()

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

func copyAndHashStream(src io.Reader, dst io.Writer, total, maxBytes int64, onPercent func(int)) (string, int, error) {
	hasher := sha256.New()
	limited := io.LimitReader(src, maxBytes+1)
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
				return "", lastPct, &UpgradeError{Code: "binary_too_large", Message: fmt.Sprintf("binary exceeds %d byte safety limit", maxBytes)}
			}
			if _, werr := dst.Write(buf[:n]); werr != nil {
				return "", lastPct, fmt.Errorf("write temp binary: %w", werr)
			}
			_, _ = hasher.Write(buf[:n])
			lastPct, lastEmit = maybeEmitDownloadPercent(written, total, lastPct, lastEmit, onPercent)
		}
		if rerr == io.EOF {
			return hex.EncodeToString(hasher.Sum(nil)), lastPct, nil
		}
		if rerr != nil {
			return "", lastPct, fmt.Errorf("read binary stream: %w", rerr)
		}
	}
}

func maybeEmitDownloadPercent(written, total int64, lastPct int, lastEmit time.Time, onPercent func(int)) (int, time.Time) {
	if onPercent == nil || total <= 0 {
		return lastPct, lastEmit
	}
	pct := min(int((written*90)/total), 90)
	if pct-lastPct >= 10 || time.Since(lastEmit) >= 300*time.Millisecond {
		onPercent(pct)
		return pct, time.Now()
	}
	return lastPct, lastEmit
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
	defer func() { _ = resp.Body.Close() }()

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
	closed := false
	defer func() {
		if !closed {
			_ = out.Close()
		}
	}()

	gotSHA, lastPct, err := copyAndHashStream(resp.Body, out, total, maxBytes, onPercent)
	if err != nil {
		return "", err
	}
	if err := out.Sync(); err != nil {
		return "", fmt.Errorf("sync temp binary: %w", err)
	}
	closed = true
	if err := out.Close(); err != nil {
		return "", fmt.Errorf("close temp binary: %w", err)
	}
	if onPercent != nil && lastPct < 90 {
		onPercent(90)
	}
	return gotSHA, nil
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
