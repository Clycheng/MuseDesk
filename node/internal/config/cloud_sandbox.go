package config

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

const (
	// DefaultCloudSandboxWorkspaceRoot is the sole writable/readable directory root
	// allowed for tenant workspaces inside hosted cloud containers.
	DefaultCloudSandboxWorkspaceRoot = "/tenant/workspaces"
)

// IsCloudSandboxMode returns true when CLOUD_SANDBOX_MODE enables strict hosted
// container isolation (no shell execution, no subprocess drivers, chroot-style FS).
func IsCloudSandboxMode() bool {
	v := strings.ToLower(strings.TrimSpace(os.Getenv("CLOUD_SANDBOX_MODE")))
	return v == "1" || v == "true" || v == "yes" || v == "on"
}

// CloudSandboxWorkspaceRoot returns the canonical tenant workspace root directory
// enforced when CLOUD_SANDBOX_MODE is enabled.
func CloudSandboxWorkspaceRoot() string {
	if raw := strings.TrimSpace(os.Getenv("MUSEDESK_CLOUD_WORKSPACE_ROOT")); raw != "" {
		return filepath.Clean(raw)
	}
	return DefaultCloudSandboxWorkspaceRoot
}

// IsCloudSandboxAllowedEngineKind restricts hosted cloud containers strictly to
// managed HTTP API engines (zero local subprocess/CLI execution).
func IsCloudSandboxAllowedEngineKind(kind protocol.EngineKind) bool {
	switch kind {
	case protocol.EngineKindAPIOpenAI, protocol.EngineKindAPIAnthropic:
		return true
	default:
		return false
	}
}

func isPathWithinRoot(target, root string) bool {
	target = filepath.Clean(target)
	root = filepath.Clean(root)
	if target == root {
		return true
	}
	if root == string(filepath.Separator) {
		return strings.HasPrefix(target, root)
	}
	return strings.HasPrefix(target, root+string(filepath.Separator))
}

func isCloudForbiddenSystemPath(p string) bool {
	clean := filepath.ToSlash(filepath.Clean(p))
	low := strings.ToLower(clean)
	forbiddenPrefixes := []string{
		"/etc",
		"/proc",
		"/sys",
		"/dev",
		"/var/lib/musedesk",
		"/root",
	}
	for _, pref := range forbiddenPrefixes {
		if low == pref || strings.HasPrefix(low, pref+"/") {
			return true
		}
	}
	if strings.Contains(low, "/.musedesk/") || strings.HasSuffix(low, "/.musedesk") {
		return true
	}
	return false
}

// ResolveCloudSandboxRoot resolves the real (symlink-evaluated) sandbox root path.
func ResolveCloudSandboxRoot() (string, error) {
	raw := CloudSandboxWorkspaceRoot()
	abs, err := filepath.Abs(raw)
	if err != nil {
		return "", fmt.Errorf("cloud sandbox root invalid: %w", err)
	}
	if realRoot, err := filepath.EvalSymlinks(abs); err == nil {
		return filepath.Clean(realRoot), nil
	}
	return filepath.Clean(abs), nil
}

// ValidateCloudSandboxPath validates rawPath against the tenant workspace root
// with full symlink-escape defense (including nonexistent leaf targets).
// When CLOUD_SANDBOX_MODE is disabled, it returns filepath.Clean(rawPath), nil.
func ValidateCloudSandboxPath(rawPath string) (string, error) {
	trimmed := strings.TrimSpace(rawPath)
	if !IsCloudSandboxMode() {
		return filepath.Clean(trimmed), nil
	}
	if trimmed == "" {
		return "", fmt.Errorf("access denied: path is required in cloud sandbox mode")
	}
	if err := ValidateUnsafeWindowsPath(trimmed); err != nil {
		return "", fmt.Errorf("access denied: unsafe path format in cloud sandbox mode")
	}
	if !filepath.IsAbs(trimmed) {
		return "", fmt.Errorf("access denied: absolute path required in cloud sandbox mode")
	}
	clean := filepath.Clean(trimmed)
	if isCloudForbiddenSystemPath(clean) {
		return "", fmt.Errorf("access denied: path %q is outside tenant workspace sandbox", clean)
	}
	realRoot, err := ResolveCloudSandboxRoot()
	if err != nil {
		return "", err
	}

	// Walk up to the nearest existing ancestor so both existing symlinks and
	// newly created files under symlinked parent directories cannot escape.
	ancestor := clean
	for {
		_, lerr := os.Lstat(ancestor)
		if lerr == nil {
			break
		}
		if !errors.Is(lerr, os.ErrNotExist) {
			return "", fmt.Errorf("access denied: cannot inspect path in cloud sandbox: %w", lerr)
		}
		parent := filepath.Dir(ancestor)
		if parent == ancestor {
			return "", fmt.Errorf("access denied: path %q has no valid ancestor inside tenant sandbox", clean)
		}
		ancestor = parent
	}

	realAncestor, err := filepath.EvalSymlinks(ancestor)
	if err != nil {
		return "", fmt.Errorf("access denied: broken or unsafe symlink in cloud sandbox")
	}
	realAncestor = filepath.Clean(realAncestor)
	finalPath := realAncestor
	if ancestor != clean {
		relTail, err := filepath.Rel(ancestor, clean)
		if err != nil {
			return "", fmt.Errorf("access denied: invalid relative tail in cloud sandbox")
		}
		finalPath = filepath.Clean(filepath.Join(realAncestor, relTail))
	}

	if isCloudForbiddenSystemPath(finalPath) || !isPathWithinRoot(finalPath, realRoot) {
		return "", fmt.Errorf("access denied: path escapes tenant workspace sandbox (%s)", realRoot)
	}
	return finalPath, nil
}
