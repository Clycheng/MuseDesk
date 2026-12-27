package driver

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestResolveWorkspaceAllowedRootsGate4(t *testing.T) {
	tmp := t.TempDir()
	wsMain := filepath.Join(tmp, "ws-main")
	wsExtra := filepath.Join(tmp, "ws-extra")
	wsOther := filepath.Join(tmp, "ws-other-space")
	_ = os.MkdirAll(wsMain, 0o755)
	_ = os.MkdirAll(wsExtra, 0o755)
	_ = os.MkdirAll(wsOther, 0o755)

	extraFile := filepath.Join(wsExtra, "notes.md")
	otherFile := filepath.Join(wsOther, "secret.md")
	_ = os.WriteFile(extraFile, []byte("extra ok"), 0o644)
	_ = os.WriteFile(otherFile, []byte("other secret"), 0o644)

	opts := SessionOptions{
		WorkspacePath: wsMain,
		AllowedRoots:  []string{wsExtra},
	}

	// Read inside AllowedRoots succeeds.
	got, _, err := resolveWorkspaceReadPath(opts, extraFile, false, false)
	if err != nil || filepath.Base(got) != "notes.md" {
		t.Fatalf("expected AllowedRoots read to succeed, got=%q err=%v", got, err)
	}

	// Read outside WorkspacePath and AllowedRoots MUST fail closed.
	if _, _, err := resolveWorkspaceReadPath(opts, otherFile, false, false); err == nil || !strings.Contains(err.Error(), "outside workspace boundary") {
		t.Fatalf("expected cross-workspace read outside AllowedRoots to be denied, got err=%v", err)
	}

	// Write inside AllowedRoots succeeds; write outside MUST fail closed.
	extraOut := filepath.Join(wsExtra, "new-report.md")
	if gotW, _, err := resolveWorkspaceWritePath(opts, extraOut); err != nil || filepath.Base(gotW) != "new-report.md" {
		t.Fatalf("expected AllowedRoots write to succeed, got=%q err=%v", gotW, err)
	}
	otherOut := filepath.Join(wsOther, "inject.md")
	if _, _, err := resolveWorkspaceWritePath(opts, otherOut); err == nil || !strings.Contains(err.Error(), "outside workspace boundary") {
		t.Fatalf("expected write outside AllowedRoots to be denied, got err=%v", err)
	}
}

func TestFSListAndFSSearchAllowedRootsRoundTripToFSRead(t *testing.T) {
	tmp := t.TempDir()
	wsMain := filepath.Join(tmp, "ws-main")
	wsExtra := filepath.Join(tmp, "ws-extra")
	wsOther := filepath.Join(tmp, "ws-other")
	_ = os.MkdirAll(wsMain, 0o755)
	_ = os.MkdirAll(filepath.Join(wsExtra, "sub"), 0o755)
	_ = os.MkdirAll(wsOther, 0o755)

	extraFile := filepath.Join(wsExtra, "sub", "guide.md")
	otherFile := filepath.Join(wsOther, "forbidden.md")
	_ = os.WriteFile(extraFile, []byte("ALLOWED_ROOT_NEEDLE_9001\nline two\n"), 0o644)
	_ = os.WriteFile(otherFile, []byte("OTHER_SECRET_SHOULD_NOT_APPEAR\n"), 0o644)

	// Valid internal symlink inside wsExtra + escaping symlink to wsOther.
	validLink := filepath.Join(wsExtra, "guide-link.md")
	escapeLink := filepath.Join(wsExtra, "escape-link.md")
	_ = os.Symlink(extraFile, validLink)
	_ = os.Symlink(otherFile, escapeLink)

	sess := &apiSession{
		opts: SessionOptions{
			WorkspacePath: wsMain,
			AllowedRoots:  []string{wsExtra},
		},
	}

	listOut, err := sess.toolFSList(map[string]any{"path": wsExtra, "max_depth": 3})
	if err != nil {
		t.Fatalf("toolFSList on AllowedRoot failed: %v", err)
	}
	if strings.Contains(listOut, "..") {
		t.Fatalf("toolFSList emitted relative ../ path for AllowedRoot:\n%s", listOut)
	}
	if strings.Contains(listOut, "escape-link.md") {
		t.Fatalf("toolFSList exposed escaping symlink:\n%s", listOut)
	}
	if !strings.Contains(listOut, "guide-link.md") {
		t.Fatalf("toolFSList erroneously skipped valid internal symlink in AllowedRoot:\n%s", listOut)
	}

	// Extract returned path for guide.md from toolFSList and feed it straight back into toolFSRead.
	var returnedPath string
	for _, line := range strings.Split(listOut, "\n") {
		if strings.HasPrefix(line, "[FILE] ") && strings.Contains(line, "guide.md") {
			rest := strings.TrimPrefix(line, "[FILE] ")
			if idx := strings.LastIndex(rest, " ("); idx > 0 {
				returnedPath = strings.TrimSpace(rest[:idx])
			}
			break
		}
	}
	if returnedPath == "" {
		t.Fatalf("could not find guide.md path in toolFSList output:\n%s", listOut)
	}
	readOut, err := sess.toolFSRead(map[string]any{"path": returnedPath})
	if err != nil || !strings.Contains(readOut, "ALLOWED_ROOT_NEEDLE_9001") {
		t.Fatalf("toolFSRead(%q) round-trip from toolFSList failed: out=%q err=%v", returnedPath, readOut, err)
	}

	// toolFSSearch on AllowedRoot finds content, skips escaping symlink, and returns readable paths.
	searchOut, err := sess.toolFSSearch(context.Background(), map[string]any{
		"path":  wsExtra,
		"query": "ALLOWED_ROOT_NEEDLE_9001",
	})
	if err != nil {
		t.Fatalf("toolFSSearch on AllowedRoot failed: %v", err)
	}
	if strings.Contains(searchOut, "..") || strings.Contains(searchOut, "OTHER_SECRET") {
		t.Fatalf("toolFSSearch returned unsafe or relative ../ path:\n%s", searchOut)
	}
	if !strings.Contains(searchOut, "guide.md") || !strings.Contains(searchOut, "guide-link.md") {
		t.Fatalf("toolFSSearch missed AllowedRoot file or valid internal symlink:\n%s", searchOut)
	}
	// Verify path from toolFSSearch line ("<path>:1: ...") feeds straight into toolFSRead.
	var searchPath string
	for _, line := range strings.Split(searchOut, "\n") {
		if strings.Contains(line, "guide.md:1:") {
			searchPath = strings.SplitN(line, ":1:", 2)[0]
			break
		}
	}
	if searchPath == "" {
		t.Fatalf("could not extract path from toolFSSearch output:\n%s", searchOut)
	}
	readOut2, err := sess.toolFSRead(map[string]any{"path": searchPath})
	if err != nil || !strings.Contains(readOut2, "ALLOWED_ROOT_NEEDLE_9001") {
		t.Fatalf("toolFSRead(%q) round-trip from toolFSSearch failed: out=%q err=%v", searchPath, readOut2, err)
	}
}
