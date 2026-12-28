package diagnostics

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	// MaxInlineToolOutputBytes is the 4 KiB threshold above which tool outputs are spilled
	// to a temporary file and replaced with a compact head/tail summary + full file path.
	MaxInlineToolOutputBytes = 4096
	spillHeadLines           = 30
	spillTailLines           = 30
	spillMaxSegmentBytes     = 1400
	defaultSpillRetention    = 2 * time.Hour
)

// PruneOldToolOutputs removes spilled tool-*.log files older than maxAge from dir.
func PruneOldToolOutputs(dir string, maxAge time.Duration) {
	if strings.TrimSpace(dir) == "" || maxAge <= 0 {
		return
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	cutoff := time.Now().Add(-maxAge)
	for _, e := range entries {
		if e.IsDir() || !strings.HasPrefix(e.Name(), "tool-") || !strings.HasSuffix(e.Name(), ".log") {
			continue
		}
		info, ierr := e.Info()
		if ierr != nil {
			continue
		}
		if info.ModTime().Before(cutoff) {
			_ = os.Remove(filepath.Join(dir, e.Name()))
		}
	}
}

func sanitizeToolSlug(name string) string {
	var b strings.Builder
	for _, r := range strings.TrimSpace(name) {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		} else {
			b.WriteByte('_')
		}
		if b.Len() >= 32 {
			break
		}
	}
	if b.Len() == 0 {
		return "tool"
	}
	return b.String()
}

func randomHex4() string {
	var buf [4]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return fmt.Sprintf("%08x", time.Now().UnixNano()&0xffffffff)
	}
	return hex.EncodeToString(buf[:])
}

func clampUTF8Prefix(s string, maxBytes int) string {
	if len(s) <= maxBytes {
		return s
	}
	cut := maxBytes
	for cut > 0 && !utf8.ValidString(s[:cut]) {
		cut--
	}
	return s[:cut] + "…"
}

func clampUTF8Suffix(s string, maxBytes int) string {
	if len(s) <= maxBytes {
		return s
	}
	start := len(s) - maxBytes
	for start < len(s) && !utf8.ValidString(s[start:]) {
		start++
	}
	return "…" + s[start:]
}

// SpillLargeToolOutput returns raw unchanged if len(raw) <= MaxInlineToolOutputBytes.
// When raw exceeds 4 KiB, it persists the full payload under spillDir (defaulting to
// os.TempDir()/musedesk-tool-outputs) with 0600 permissions and returns a compact summary
// containing status, first 30 lines, last 30 lines, and the full disk path.
func SpillLargeToolOutput(toolName, raw string, ok bool, spillDir string) string {
	if len(raw) <= MaxInlineToolOutputBytes {
		return raw
	}
	dir := strings.TrimSpace(spillDir)
	if dir == "" {
		dir = filepath.Join(os.TempDir(), "musedesk-tool-outputs")
	}
	savedPath := ""
	if err := os.MkdirAll(dir, 0o700); err == nil {
		PruneOldToolOutputs(dir, defaultSpillRetention)
		fname := fmt.Sprintf("tool-%s-%d-%s.log", sanitizeToolSlug(toolName), time.Now().UnixMilli(), randomHex4())
		fullPath := filepath.Join(dir, fname)
		if werr := os.WriteFile(fullPath, []byte(raw), 0o600); werr == nil {
			savedPath = fullPath
		}
	}

	status := "ok"
	if !ok {
		status = "error"
	}
	lines := strings.Split(raw, "\n")
	totalLines := len(lines)

	var headText, tailText string
	if totalLines <= spillHeadLines+spillTailLines {
		headText = clampUTF8Prefix(raw, spillMaxSegmentBytes)
		tailText = clampUTF8Suffix(raw, spillMaxSegmentBytes)
	} else {
		headText = clampUTF8Prefix(strings.Join(lines[:spillHeadLines], "\n"), spillMaxSegmentBytes)
		tailText = clampUTF8Suffix(strings.Join(lines[totalLines-spillTailLines:], "\n"), spillMaxSegmentBytes)
	}

	var sb strings.Builder
	fmt.Fprintf(&sb, "[output truncated: status=%s tool=%s bytes=%d lines=%d]\n", status, sanitizeToolSlug(toolName), len(raw), totalLines)
	if savedPath != "" {
		fmt.Fprintf(&sb, "Full output saved to: %s\n", savedPath)
	}
	sb.WriteString("--- First 30 lines ---\n")
	sb.WriteString(headText)
	sb.WriteString("\n...\n--- Last 30 lines ---\n")
	sb.WriteString(tailText)
	return sb.String()
}
