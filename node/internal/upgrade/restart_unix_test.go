//go:build !windows

package upgrade

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestUnixReplaceAndRestartRollbackOnExecFailure(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "musedesk-node")
	tmp := filepath.Join(dir, "musedesk-node.upgrade.tmp.1")
	if err := os.WriteFile(exe, []byte("original-good"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(tmp, []byte("new-bad-exec"), 0o755); err != nil {
		t.Fatal(err)
	}
	beforeCalled := false
	err := replaceAndRestartUnix(
		exe,
		tmp,
		[]string{exe, "start"},
		os.Environ(),
		func() error {
			beforeCalled = true
			return nil
		},
		func(string, []string, []string) error {
			return fmt.Errorf("simulated exec failure")
		},
	)
	var ue *UpgradeError
	if !errors.As(err, &ue) || ue.Code != "restart_failed" {
		t.Fatalf("expected restart_failed, got %v", err)
	}
	if !beforeCalled {
		t.Fatalf("expected onBeforeRestart to be called")
	}
	raw, err := os.ReadFile(exe)
	if err != nil || string(raw) != "original-good" {
		t.Fatalf("expected automatic rollback to original-good, got %q (err=%v)", string(raw), err)
	}
}
