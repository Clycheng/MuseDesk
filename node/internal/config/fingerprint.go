package config

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"os/user"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
)

var (
	nativeMachineIDOnce   sync.Once
	cachedNativeMachineID string
	readNativeMachineIDFn = readNativeMachineID
)

func cachedReadNativeMachineID() string {
	nativeMachineIDOnce.Do(func() {
		cachedNativeMachineID = strings.TrimSpace(readNativeMachineIDFn())
	})
	return cachedNativeMachineID
}

const instanceFingerprintPrefix = "musedesk-inst-v1:"

// ValidateInstanceFingerprint validates an optional instance fingerprint.
// Empty input returns ("", nil) for legacy node compatibility. Non-empty values
// must be exactly 64 hexadecimal characters and are normalized to lowercase.
func ValidateInstanceFingerprint(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	if len(trimmed) != 64 {
		return "", fmt.Errorf("instanceFingerprint must be a 64-character hex digest")
	}
	for i := 0; i < len(trimmed); i++ {
		c := trimmed[i]
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')) {
			return "", fmt.Errorf("instanceFingerprint must be a 64-character hex digest")
		}
	}
	return strings.ToLower(trimmed), nil
}

// BuildInstanceFingerprint computes the irreversible 64-character lowercase
// SHA-256 hex digest identifying a (machine, OS user, data directory) instance.
// Raw inputs are never transmitted or logged by MuseDesk.
func BuildInstanceFingerprint(machineID, osUser, absDataDir, goos string) string {
	normMachine := strings.ToLower(strings.TrimSpace(machineID))
	normUser := strings.TrimSpace(osUser)
	normDataDir := filepath.Clean(strings.TrimSpace(absDataDir))
	if strings.EqualFold(strings.TrimSpace(goos), "windows") {
		normUser = strings.ToLower(normUser)
		normDataDir = strings.ToLower(normDataDir)
	}
	sum := sha256.Sum256([]byte(instanceFingerprintPrefix + normMachine + "|" + normUser + "|" + normDataDir))
	return hex.EncodeToString(sum[:])
}

// ComputeInstanceFingerprint calculates the irreversible instance fingerprint
// for the given MuseDesk baseDir without exposing any raw host identifiers.
func ComputeInstanceFingerprint(baseDir string) (string, error) {
	trimmed := strings.TrimSpace(baseDir)
	if trimmed == "" {
		return "", fmt.Errorf("baseDir is required to compute instance fingerprint")
	}
	absBase, err := filepath.Abs(filepath.Clean(trimmed))
	if err != nil {
		return "", fmt.Errorf("resolve baseDir: %w", err)
	}
	absDataDir, err := filepath.Abs(filepath.Join(absBase, "data"))
	if err != nil {
		return "", fmt.Errorf("resolve dataDir: %w", err)
	}
	machineID, err := resolveMachineID(absBase)
	if err != nil {
		return "", err
	}
	osUser := resolveOSUser()
	return BuildInstanceFingerprint(machineID, osUser, absDataDir, runtime.GOOS), nil
}

func resolveMachineID(baseDir string) (string, error) {
	if native := cachedReadNativeMachineID(); native != "" {
		return native, nil
	}
	return loadOrCreateFallbackMachineID(baseDir)
}

func loadOrCreateFallbackMachineID(baseDir string) (string, error) {
	if err := os.MkdirAll(baseDir, 0o700); err != nil {
		return "", fmt.Errorf("create baseDir for machine-id: %w", err)
	}
	p := filepath.Join(baseDir, "machine-id")
	if raw, err := os.ReadFile(p); err == nil {
		if existing := strings.TrimSpace(string(raw)); existing != "" {
			return existing, nil
		}
	}

	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("generate fallback machine-id: %w", err)
	}
	id := hex.EncodeToString(buf)

	f, err := os.OpenFile(p, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		if errors.Is(err, os.ErrExist) {
			if raw, rerr := os.ReadFile(p); rerr == nil {
				if existing := strings.TrimSpace(string(raw)); existing != "" {
					return existing, nil
				}
			}
			// Existing file was empty/corrupted; atomically replace it.
			return writeAtomicMachineID(p, id)
		}
		return "", fmt.Errorf("create fallback machine-id: %w", err)
	}
	if _, err := f.WriteString(id + "\n"); err != nil {
		_ = f.Close()
		return "", err
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		return "", err
	}
	if err := f.Close(); err != nil {
		return "", err
	}
	return id, nil
}

func writeAtomicMachineID(targetPath, id string) (string, error) {
	tmp, err := os.CreateTemp(filepath.Dir(targetPath), "machine-id-*.tmp")
	if err != nil {
		return "", err
	}
	tmpName := tmp.Name()
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return "", err
	}
	if _, err := tmp.WriteString(id + "\n"); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return "", err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return "", err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return "", err
	}
	if err := os.Rename(tmpName, targetPath); err != nil {
		_ = os.Remove(tmpName)
		return "", err
	}
	return id, nil
}

func resolveOSUser() string {
	if u, err := user.Current(); err == nil && strings.TrimSpace(u.Username) != "" {
		return strings.TrimSpace(u.Username)
	}
	if v := strings.TrimSpace(os.Getenv("USER")); v != "" {
		return v
	}
	if v := strings.TrimSpace(os.Getenv("USERNAME")); v != "" {
		return v
	}
	return "unknown"
}

// parseDarwinIOPlatformUUID extracts the IOPlatformUUID value from ioreg output.
func parseDarwinIOPlatformUUID(output string) string {
	for _, line := range strings.Split(output, "\n") {
		if !strings.Contains(line, `"IOPlatformUUID"`) {
			continue
		}
		idx := strings.Index(line, "=")
		if idx < 0 {
			continue
		}
		val := strings.TrimSpace(line[idx+1:])
		val = strings.Trim(val, `"`)
		if val != "" {
			return val
		}
	}
	return ""
}
