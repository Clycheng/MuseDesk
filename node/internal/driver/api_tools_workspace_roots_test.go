package driver

import (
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
