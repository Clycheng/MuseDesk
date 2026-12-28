package driver

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/diagnostics"
)

const apiStructuredMaxOutputBytes = 64 * 1024

// shouldSpillAPIToolOutput restricts 4 KB disk-spill truncation to bulk command/search/read tools
// so structured JSON and explicit skill reads never get corrupted mid-payload.
func shouldSpillAPIToolOutput(toolName string) bool {
	switch strings.TrimSpace(toolName) {
	case "run_command", "fs_search", "fs_list", "fs_read", "memory_search":
		return true
	default:
		return false
	}
}

func (s *apiSession) ensureSpillDir() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.spillDir != "" {
		return s.spillDir
	}
	dir, err := os.MkdirTemp("", "musedesk-api-spill-*")
	if err != nil {
		return ""
	}
	_ = os.Chmod(dir, 0o700)
	s.spillDir = dir
	return dir
}

func (s *apiSession) cleanupSpillDir() {
	s.mu.Lock()
	dir := s.spillDir
	s.spillDir = ""
	s.mu.Unlock()
	if dir != "" {
		_ = os.RemoveAll(dir)
	}
}

func (s *apiSession) formatToolOutput(toolName, raw string, ok bool) string {
	clean := config.SanitizeSecret(raw, s.secret, s.cfg.APIKey)
	if !shouldSpillAPIToolOutput(toolName) {
		if len(clean) <= apiStructuredMaxOutputBytes {
			return clean
		}
		cut := apiStructuredMaxOutputBytes
		for cut > 0 && !utf8.ValidString(clean[:cut]) {
			cut--
		}
		return clean[:cut] + fmt.Sprintf("\n\n[output truncated: showing %d of %d bytes]", cut, len(clean))
	}
	if len(clean) <= diagnostics.MaxInlineToolOutputBytes {
		return clean
	}
	return diagnostics.SpillLargeToolOutput(toolName, clean, ok, s.ensureSpillDir())
}

// resolveSessionSpillReadPath grants read-only fs_read access strictly to files spilled by
// THIS apiSession inside its isolated temporary spillDir (never writable, never cross-session).
func (s *apiSession) resolveSessionSpillReadPath(rawPath string) (string, string, bool, error) {
	s.mu.Lock()
	dir := s.spillDir
	s.mu.Unlock()
	if dir == "" || !filepath.IsAbs(strings.TrimSpace(rawPath)) {
		return "", "", false, nil
	}
	realDir, err := evalExistingPath(dir)
	if err != nil {
		return "", "", false, nil
	}
	candidate := filepath.Clean(rawPath)
	if !isWithinRoot(candidate, realDir) && !isWithinRoot(candidate, filepath.Clean(dir)) {
		return "", "", false, nil
	}
	if config.IsSensitiveFilename(filepath.Base(candidate)) {
		return "", "", true, fmt.Errorf("access denied: sensitive file is blocked by security policy")
	}
	realTarget, err := filepath.EvalSymlinks(candidate)
	if err != nil {
		return "", "", true, fmt.Errorf("file not found: %s", filepath.Base(candidate))
	}
	realTarget = filepath.Clean(realTarget)
	if !isWithinRoot(realTarget, realDir) {
		return "", "", true, fmt.Errorf("access denied: symlink escapes session tool-output directory")
	}
	return realTarget, filepath.Base(realTarget), true, nil
}
