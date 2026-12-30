package driver

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
)

// isSessionShellDisabled returns true when shell execution (run_command) MUST be
// hidden from tool definitions and rejected at execution time.
func isSessionShellDisabled(opts SessionOptions) bool {
	return opts.DisableShell ||
		strings.TrimSpace(opts.StrictSandboxRoot) != "" ||
		strings.TrimSpace(opts.IsolatedTenantID) != "" ||
		config.IsCloudSandboxMode()
}

// checkSessionRunCommand enforces per-session and global shell disablement.
func checkSessionRunCommand(opts SessionOptions) error {
	if opts.DisableShell || strings.TrimSpace(opts.StrictSandboxRoot) != "" || strings.TrimSpace(opts.IsolatedTenantID) != "" {
		return errors.New("access denied: shell command execution is disabled in isolated tenant sandbox")
	}
	return checkCloudSandboxRunCommand()
}

// filterSessionToolDefs removes run_command from tool definitions whenever
// shell execution is disabled for the session.
func filterSessionToolDefs(opts SessionOptions, defs []apiToolDef) []apiToolDef {
	if !isSessionShellDisabled(opts) || len(defs) == 0 {
		return defs
	}
	out := make([]apiToolDef, 0, len(defs))
	for _, d := range defs {
		if d.Name == "run_command" {
			continue
		}
		out = append(out, d)
	}
	return out
}

func resolveRealStrictSandboxRoot(opts SessionOptions) (string, error) {
	raw := strings.TrimSpace(opts.StrictSandboxRoot)
	if raw == "" {
		return "", nil
	}
	abs, err := filepath.Abs(filepath.Clean(raw))
	if err != nil {
		return "", fmt.Errorf("access denied: invalid sandbox root")
	}
	realRoot, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return "", fmt.Errorf("access denied: sandbox root unavailable")
	}
	return filepath.Clean(realRoot), nil
}

// rejectTildeInStrictSandbox blocks "~" home expansion inside an isolated tenant
// sandbox so host $HOME can never be addressed even indirectly.
func rejectTildeInStrictSandbox(opts SessionOptions, rawPath string) error {
	if strings.TrimSpace(opts.StrictSandboxRoot) == "" {
		return nil
	}
	trimmed := strings.TrimSpace(rawPath)
	if trimmed == "~" || strings.HasPrefix(trimmed, "~/") || strings.HasPrefix(trimmed, `~\`) {
		return errors.New("access denied: home path expansion is blocked in isolated tenant sandbox")
	}
	return nil
}

// filterSessionAllowedRoots intersects allowed roots with opts.StrictSandboxRoot
// when strict per-session sandboxing is active (fail-closed if sandbox root is invalid).
func filterSessionAllowedRoots(opts SessionOptions, roots []string) []string {
	if strings.TrimSpace(opts.StrictSandboxRoot) == "" {
		return roots
	}
	realStrictRoot, err := resolveRealStrictSandboxRoot(opts)
	if err != nil || realStrictRoot == "" {
		return nil
	}
	out := make([]string, 0, len(roots))
	for _, r := range roots {
		clean := filepath.Clean(r)
		if isWithinRoot(clean, realStrictRoot) {
			out = append(out, clean)
		}
	}
	return out
}

// resolveStrictSandboxAttachmentsDir returns opts.AttachmentsDir ONLY when it
// resides strictly inside opts.StrictSandboxRoot (ignoring host ExtraDirs).
func resolveStrictSandboxAttachmentsDir(opts SessionOptions) string {
	if strings.TrimSpace(opts.StrictSandboxRoot) == "" {
		return resolveSandboxSafeAttachmentsDir(opts)
	}
	attRaw := strings.TrimSpace(opts.AttachmentsDir)
	if attRaw == "" {
		return ""
	}
	if err := rejectTildeInStrictSandbox(opts, attRaw); err != nil {
		return ""
	}
	realStrictRoot, err := resolveRealStrictSandboxRoot(opts)
	if err != nil || realStrictRoot == "" {
		return ""
	}
	absAtt, err := filepath.Abs(filepath.Clean(attRaw))
	if err != nil {
		return ""
	}
	// Resolve symlinks if attachments dir already exists; otherwise validate its nearest ancestor.
	if realAtt, err := filepath.EvalSymlinks(absAtt); err == nil {
		realAtt = filepath.Clean(realAtt)
		if isWithinRoot(realAtt, realStrictRoot) {
			return filepath.Clean(attRaw)
		}
		return ""
	}
	anc, err := findNearestExistingAncestor(absAtt)
	if err != nil {
		return ""
	}
	realAnc, err := filepath.EvalSymlinks(anc)
	if err != nil {
		return ""
	}
	relTail, err := filepath.Rel(anc, absAtt)
	if err != nil {
		return ""
	}
	resolved := filepath.Clean(filepath.Join(realAnc, relTail))
	if !isWithinRoot(resolved, realStrictRoot) {
		return ""
	}
	if _, err := os.Stat(resolved); err != nil {
		return ""
	}
	return filepath.Clean(attRaw)
}

// ensureWithinStrictSandboxRoot verifies a resolved target path stays inside
// opts.StrictSandboxRoot when strict per-session sandboxing is enabled.
func ensureWithinStrictSandboxRoot(opts SessionOptions, resolvedPath string) error {
	if strings.TrimSpace(opts.StrictSandboxRoot) == "" {
		return nil
	}
	realStrictRoot, err := resolveRealStrictSandboxRoot(opts)
	if err != nil || realStrictRoot == "" {
		return errors.New("access denied: isolated tenant sandbox root is unavailable")
	}
	if !isWithinRoot(filepath.Clean(resolvedPath), realStrictRoot) {
		return errors.New("access denied: path escapes isolated tenant sandbox")
	}
	return nil
}
