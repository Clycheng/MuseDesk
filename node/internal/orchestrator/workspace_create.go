package orchestrator

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
)

const (
	maxWorkspaceSlugLen       = 32
	maxAutoWorkspaceDirTrials = 8
)

// sanitizeWorkspaceSlug normalizes a human workspace name into an ASCII
// lowercase directory slug ([a-z0-9-], <=32 chars). Empty, pure non-ASCII,
// and dot-segment names fall back to "ws".
func sanitizeWorkspaceSlug(name string) string {
	trimmed := strings.TrimSpace(strings.ToLower(name))
	if trimmed == "" || trimmed == "." || trimmed == ".." {
		return "ws"
	}
	var sb strings.Builder
	prevDash := false
	for i := 0; i < len(trimmed); i++ {
		c := trimmed[i]
		if (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') {
			sb.WriteByte(c)
			prevDash = false
		} else if sb.Len() > 0 && !prevDash {
			sb.WriteByte('-')
			prevDash = true
		}
		if sb.Len() >= maxWorkspaceSlugLen {
			break
		}
	}
	slug := strings.Trim(sb.String(), "-")
	if len(slug) > maxWorkspaceSlugLen {
		slug = strings.TrimRight(slug[:maxWorkspaceSlugLen], "-")
	}
	if slug == "" || slug == "." || slug == ".." {
		return "ws"
	}
	return slug
}

// resolveWorkspaceManagedRoot returns the canonical symlink-resolved parent
// directory for auto-managed workspaces under --data-dir (or the cloud sandbox
// workspace root when CLOUD_SANDBOX_MODE is enabled).
func resolveWorkspaceManagedRoot(dataDir string) (string, error) {
	var rawRoot string
	if isCloudSandboxMode() {
		resolved, err := config.ResolveCloudSandboxRoot()
		if err == nil && strings.TrimSpace(resolved) != "" {
			rawRoot = resolved
		} else {
			rawRoot = config.CloudSandboxWorkspaceRoot()
		}
	} else {
		cleanData := strings.TrimSpace(dataDir)
		if cleanData == "" {
			home, err := os.UserHomeDir()
			if err != nil || strings.TrimSpace(home) == "" {
				return "", errors.New("workspace managed root is unavailable")
			}
			rawRoot = filepath.Join(home, ".musedesk", "workspaces")
		} else {
			rawRoot = filepath.Join(cleanData, "workspaces")
		}
	}
	rawRoot = filepath.Clean(rawRoot)
	if err := os.MkdirAll(rawRoot, 0o750); err != nil {
		return "", fmt.Errorf("create managed workspace root: %w", err)
	}
	realRoot, err := filepath.EvalSymlinks(rawRoot)
	if err != nil {
		return "", fmt.Errorf("resolve managed workspace root: %w", err)
	}
	return filepath.Clean(realRoot), nil
}

func randomWorkspaceShortID() (string, error) {
	var buf [3]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return "", fmt.Errorf("generate workspace short id: %w", err)
	}
	return hex.EncodeToString(buf[:]), nil
}

func isStrictDirectChildPath(realRoot, realChild string) bool {
	rel, err := filepath.Rel(realRoot, realChild)
	if err != nil || rel == "" || rel == "." || rel == ".." {
		return false
	}
	if filepath.IsAbs(rel) || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || strings.ContainsRune(rel, filepath.Separator) {
		return false
	}
	return config.IsWithinRootCrossPlatform(realChild, realRoot)
}

// allocateAutoWorkspaceDir atomically creates `<managedRoot>/<clean-slug>-<shortId>`
// and verifies symlink-resolved containment inside managedRoot.
func allocateAutoWorkspaceDir(managedRoot, name string) (string, error) {
	realRoot, err := filepath.EvalSymlinks(filepath.Clean(managedRoot))
	if err != nil {
		return "", fmt.Errorf("resolve managed workspace root: %w", err)
	}
	realRoot = filepath.Clean(realRoot)
	slug := sanitizeWorkspaceSlug(name)

	for range maxAutoWorkspaceDirTrials {
		shortID, err := randomWorkspaceShortID()
		if err != nil {
			return "", err
		}
		candidate := filepath.Join(realRoot, slug+"-"+shortID)
		if err := os.Mkdir(candidate, 0o750); err != nil {
			if errors.Is(err, os.ErrExist) {
				continue
			}
			return "", fmt.Errorf("create workspace directory: %w", err)
		}
		realCandidate, err := filepath.EvalSymlinks(candidate)
		if err != nil {
			_ = os.Remove(candidate)
			return "", fmt.Errorf("resolve created workspace directory: %w", err)
		}
		realCandidate = filepath.Clean(realCandidate)
		if !isStrictDirectChildPath(realRoot, realCandidate) {
			_ = os.Remove(candidate)
			return "", errors.New("created workspace directory escaped managed root")
		}
		if config.IsSensitiveDir(realCandidate) || config.IsSensitiveLocalPath(realCandidate) {
			_ = os.Remove(candidate)
			return "", errors.New("created workspace directory is blocked by security policy")
		}
		return realCandidate, nil
	}
	return "", errors.New("failed to allocate unique workspace directory")
}

// resolveWorkspaceCreateRoot resolves or allocates the target directory for
// workspace creation. When forceAutoManaged is true (reserved for Wave 6R
// US-03T3 isolated_tenant) or rawRoot is empty, client-provided paths are
// ignored and a fresh managed directory is allocated under managedRoot.
func resolveWorkspaceCreateRoot(dataDir, name, rawRoot string, forceAutoManaged bool) (string, bool, error) {
	if forceAutoManaged || strings.TrimSpace(rawRoot) == "" {
		if strings.TrimSpace(name) == "" {
			return "", false, errors.New("workspace name is required")
		}
		managedRoot, err := resolveWorkspaceManagedRoot(dataDir)
		if err != nil {
			return "", false, err
		}
		dir, err := allocateAutoWorkspaceDir(managedRoot, name)
		if err != nil {
			return "", false, err
		}
		return dir, true, nil
	}

	rootPath := resolveLocalPath(rawRoot)
	if rootPath == "" {
		return "", false, errors.New("valid rootPath is required")
	}
	if isFilesystemRootPath(rootPath) || config.IsSensitiveDir(rootPath) || config.IsSensitiveLocalPath(rootPath) {
		return "", false, errors.New("rootPath is blocked by security policy")
	}
	if sandboxRoot, serr := validateCloudSandboxWorkspaceDir(rootPath); serr != nil {
		return "", false, serr
	} else if isCloudSandboxMode() {
		rootPath = sandboxRoot
	}
	st, err := os.Stat(rootPath)
	if err != nil || !st.IsDir() {
		return "", false, errors.New("rootPath does not exist or is not a directory")
	}
	realPath, err := filepath.EvalSymlinks(rootPath)
	if err != nil {
		return "", false, errors.New("rootPath could not be resolved")
	}
	realPath = filepath.Clean(realPath)
	if isFilesystemRootPath(realPath) || config.IsSensitiveDir(realPath) || config.IsSensitiveLocalPath(realPath) {
		return "", false, errors.New("rootPath is blocked by security policy")
	}
	if sandboxRoot, serr := validateCloudSandboxWorkspaceDir(realPath); serr != nil {
		return "", false, serr
	} else if isCloudSandboxMode() {
		rootPath = sandboxRoot
	}
	return filepath.Clean(rootPath), false, nil
}
