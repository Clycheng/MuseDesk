package diagnostics

import (
	"fmt"
	"os"
	"strings"
	"testing"
)

func TestSpillLargeToolOutputUnderThresholdUnchanged(t *testing.T) {
	small := strings.Repeat("a", MaxInlineToolOutputBytes)
	got := SpillLargeToolOutput("fs_read", small, true, t.TempDir())
	if got != small {
		t.Fatalf("expected output <= 4KB to remain unchanged")
	}
}

func TestSpillLargeToolOutputOver4KBPersistsAndReturnsHeadTail(t *testing.T) {
	spillDir := t.TempDir()
	var lines []string
	for i := 1; i <= 150; i++ {
		lines = append(lines, fmt.Sprintf("line-%03d: %s", i, strings.Repeat("x", 40)))
	}
	big := strings.Join(lines, "\n")
	if len(big) <= MaxInlineToolOutputBytes {
		t.Fatalf("test fixture too small: %d", len(big))
	}

	got := SpillLargeToolOutput("run_command", big, true, spillDir)
	if len(got) >= len(big) {
		t.Fatalf("expected spilled summary to be much smaller than raw (%d vs %d)", len(got), len(big))
	}
	if !strings.Contains(got, "status=ok") || !strings.Contains(got, "Full output saved to: ") {
		t.Fatalf("missing status or saved path in summary:\n%s", got)
	}
	if !strings.Contains(got, "line-001:") || !strings.Contains(got, "line-150:") {
		t.Fatalf("expected head and tail lines in summary:\n%s", got)
	}
	if strings.Contains(got, "line-075:") {
		t.Fatalf("expected middle line to be omitted from inline summary")
	}

	// Extract full path and verify exact original content was written on disk.
	var savedPath string
	for _, line := range strings.Split(got, "\n") {
		if strings.HasPrefix(line, "Full output saved to: ") {
			savedPath = strings.TrimSpace(strings.TrimPrefix(line, "Full output saved to: "))
			break
		}
	}
	if savedPath == "" {
		t.Fatalf("could not parse saved path from summary")
	}
	diskRaw, err := os.ReadFile(savedPath)
	if err != nil {
		t.Fatalf("read spilled output file %q: %v", savedPath, err)
	}
	if string(diskRaw) != big {
		t.Fatalf("spilled file content mismatch: got %d bytes, want %d bytes", len(diskRaw), len(big))
	}
}
