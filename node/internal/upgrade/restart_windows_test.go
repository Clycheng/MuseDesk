//go:build windows

package upgrade

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestWindowsReplaceAndRestartRollbackOnStartFailure(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "musedesk-node.exe")
	tmp := filepath.Join(dir, "musedesk-node.exe.upgrade.tmp.1")
	if err := os.WriteFile(exe, []byte("original-good-win"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(tmp, []byte("new-bad-win"), 0o755); err != nil {
		t.Fatal(err)
	}
	beforeCalled := false
	exitCalled := false
	err := replaceAndRestartWindows(
		exe,
		tmp,
		[]string{"start"},
		func() error {
			beforeCalled = true
			return nil
		},
		func(string, []string) error {
			return fmt.Errorf("simulated Start failure")
		},
		func(int) { exitCalled = true },
	)
	var ue *UpgradeError
	if !errors.As(err, &ue) || ue.Code != "restart_failed" {
		t.Fatalf("expected restart_failed, got %v", err)
	}
	if !beforeCalled || exitCalled {
		t.Fatalf("unexpected callbacks: beforeCalled=%v exitCalled=%v", beforeCalled, exitCalled)
	}
	raw, err := os.ReadFile(exe)
	if err != nil || string(raw) != "original-good-win" {
		t.Fatalf("expected automatic rollback to original-good-win, got %q (err=%v)", string(raw), err)
	}
}
