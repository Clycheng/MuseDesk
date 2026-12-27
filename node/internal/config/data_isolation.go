package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const dataOwnerFilename = ".owner"

// DataOwner records non-sensitive binding ownership metadata inside
// <baseDir>/data/.owner (mode 0600) so cross-account or cross-server re-pairing
// always archives prior tenant data before opening node.db.
type DataOwner struct {
	ServerURL    string `json:"serverUrl"`
	HostID       string `json:"hostId"`
	AccountScope string `json:"accountScope,omitempty"`
	UpdatedAt    int64  `json:"updatedAt"`
}

func DataOwnerPath(dataDir string) string {
	return filepath.Join(dataDir, dataOwnerFilename)
}

func LoadDataOwner(dataDir string) (*DataOwner, error) {
	raw, err := os.ReadFile(DataOwnerPath(dataDir))
	if err != nil {
		return nil, err
	}
	var owner DataOwner
	if err := json.Unmarshal(raw, &owner); err != nil {
		return nil, err
	}
	return &owner, nil
}

func SaveDataOwner(dataDir string, owner *DataOwner) error {
	if owner == nil {
		return fmt.Errorf("owner metadata is nil")
	}
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(owner, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dataDir, ".owner-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	if err := os.Rename(tmpName, DataOwnerPath(dataDir)); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	return nil
}

// NormalizeServerURL canonicalizes a server URL for ownership comparisons.
func NormalizeServerURL(raw string) string {
	trimmed := strings.TrimRight(strings.TrimSpace(raw), "/")
	if trimmed == "" {
		return ""
	}
	u, err := url.Parse(trimmed)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return strings.ToLower(trimmed)
	}
	u.Scheme = strings.ToLower(u.Scheme)
	u.Host = strings.ToLower(u.Host)
	u.Path = strings.TrimRight(u.Path, "/")
	return strings.TrimRight(u.String(), "/")
}

// HasUserData reports whether dataDir contains any entries other than `.owner`.
func HasUserData(dataDir string) (bool, error) {
	entries, err := os.ReadDir(dataDir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return false, nil
		}
		return false, err
	}
	for _, entry := range entries {
		if entry.Name() != dataOwnerFilename {
			return true, nil
		}
	}
	return false, nil
}

// ShouldArchiveOnPair implements the 4-state Fail-Closed ownership truth table
// deciding whether existing <baseDir>/data must be atomically archived before
// starting a newly paired binding.
func ShouldArchiveOnPair(
	hasUserData bool,
	prevOwner *DataOwner,
	prevCfg *NodeConfig,
	newServerURL, newHostID, newAccountScope string,
	forceArchive bool,
) (bool, string) {
	// Rule 1: Never create an empty archive when there is no actual user data.
	if !hasUserData {
		return false, ""
	}
	// Rule 2: Explicit --archive-data always archives.
	if forceArchive {
		return true, "requested via --archive-data"
	}

	var prevScope, prevServer, prevHostID string
	if prevOwner != nil {
		prevScope = strings.TrimSpace(prevOwner.AccountScope)
		prevServer = strings.TrimSpace(prevOwner.ServerURL)
		prevHostID = strings.TrimSpace(prevOwner.HostID)
	}
	if prevCfg != nil {
		if prevScope == "" {
			prevScope = strings.TrimSpace(prevCfg.AccountScope)
		}
		if prevServer == "" {
			prevServer = strings.TrimSpace(prevCfg.ServerURL)
		}
		if prevHostID == "" {
			prevHostID = strings.TrimSpace(prevCfg.HostID)
		}
	}

	normPrevServer := NormalizeServerURL(prevServer)
	normNewServer := NormalizeServerURL(newServerURL)
	trimmedNewScope := strings.TrimSpace(newAccountScope)
	trimmedNewHostID := strings.TrimSpace(newHostID)

	// Rule 3: Known prior Cloud accountScope -> keep ONLY on exact same server + same accountScope.
	if prevScope != "" {
		if normPrevServer != "" && normPrevServer == normNewServer &&
			trimmedNewScope != "" && prevScope == trimmedNewScope {
			return false, ""
		}
		return true, "account or server changed"
	}

	// Rule 4: Legacy data (no accountScope) -> Fail-Closed unless exact same server + same hostId.
	if prevHostID != "" && trimmedNewHostID != "" &&
		prevHostID == trimmedNewHostID &&
		normPrevServer != "" && normPrevServer == normNewServer {
		return false, ""
	}
	return true, "unverified legacy data owner"
}

func sanitizeArchiveHostLabel(raw string) string {
	var b strings.Builder
	for i := 0; i < len(raw) && b.Len() < 48; i++ {
		c := raw[i]
		if (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
			(c >= '0' && c <= '9') || c == '.' || c == '_' || c == '-' {
			b.WriteByte(c)
		}
	}
	cleaned := strings.Trim(b.String(), ".")
	if cleaned == "" {
		return "unbound"
	}
	return cleaned
}

// ArchiveDataDir atomically renames <baseDir>/data into
// <baseDir>/archive/<sanitizedHostID>-<YYYYMMDD-HHMMSS> (mode 0700) and
// recreates a clean empty <baseDir>/data directory. It never deletes user data.
func ArchiveDataDir(baseDir, hostIDLabel string, now time.Time) (string, error) {
	trimmed := strings.TrimSpace(baseDir)
	if trimmed == "" {
		return "", fmt.Errorf("baseDir is required for archiving")
	}
	absBase, err := filepath.Abs(filepath.Clean(trimmed))
	if err != nil {
		return "", fmt.Errorf("resolve baseDir: %w", err)
	}
	dataDir := filepath.Join(absBase, "data")

	hasData, err := HasUserData(dataDir)
	if err != nil {
		return "", fmt.Errorf("inspect dataDir: %w", err)
	}
	if !hasData {
		_ = os.Remove(DataOwnerPath(dataDir))
		if err := os.MkdirAll(dataDir, 0o700); err != nil {
			return "", fmt.Errorf("ensure empty dataDir: %w", err)
		}
		return "", nil
	}

	archiveRoot := filepath.Join(absBase, "archive")
	if err := os.MkdirAll(archiveRoot, 0o700); err != nil {
		return "", fmt.Errorf("create archive root: %w", err)
	}
	_ = os.Chmod(archiveRoot, 0o700)

	label := sanitizeArchiveHostLabel(hostIDLabel)
	baseName := fmt.Sprintf("%s-%s", label, now.Format("20060102-150405"))
	targetDir := filepath.Join(archiveRoot, baseName)
	for seq := 1; ; seq++ {
		_, statErr := os.Lstat(targetDir)
		if errors.Is(statErr, os.ErrNotExist) {
			break
		}
		if statErr != nil {
			return "", fmt.Errorf("stat archive target %s: %w", targetDir, statErr)
		}
		if seq > 10000 {
			return "", fmt.Errorf("could not allocate unique archive directory for %s", baseName)
		}
		targetDir = filepath.Join(archiveRoot, fmt.Sprintf("%s-%d", baseName, seq))
	}

	if err := os.Rename(dataDir, targetDir); err != nil {
		return "", fmt.Errorf("archive data directory to %s: %w", targetDir, err)
	}
	_ = os.Chmod(targetDir, 0o700)
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return "", fmt.Errorf("recreate clean data directory: %w", err)
	}
	_ = os.Chmod(dataDir, 0o700)
	return targetDir, nil
}
