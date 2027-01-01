//go:build windows

package upgrade

import (
	"fmt"
	"os"
	"os/exec"
	"syscall"
)

func replaceAndRestartPlatform(exePath, tmpPath string, onBeforeRestart func() error) error {
	return replaceAndRestartWindows(exePath, tmpPath, os.Args[1:], onBeforeRestart, defaultStartDetachedWindows, os.Exit)
}

func replaceBinaryOnlyPlatform(exePath, tmpPath string) error {
	return replaceBinaryOnlyWindows(exePath, tmpPath)
}

func replaceBinaryOnlyWindows(exePath, tmpPath string) error {
	oldPath := exePath + ".old"
	_ = os.Remove(oldPath)

	// Windows allows renaming a running executable even though it cannot be deleted in-place.
	if err := os.Rename(exePath, oldPath); err != nil {
		return &UpgradeError{Code: "replace_failed", Message: fmt.Sprintf("rename running binary to .old failed: %v", err), Err: err}
	}
	if err := os.Rename(tmpPath, exePath); err != nil {
		_ = os.Rename(oldPath, exePath)
		return &UpgradeError{Code: "replace_failed", Message: fmt.Sprintf("move new binary into place failed: %v", err), Err: err}
	}
	return nil
}

func defaultStartDetachedWindows(exePath string, args []string) error {
	cmd := exec.Command(exePath, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return cmd.Start() // procguard:allow-detached-start
}

func replaceAndRestartWindows(
	exePath, tmpPath string,
	args []string,
	onBeforeRestart func() error,
	startFn func(exePath string, args []string) error,
	exitFn func(code int),
) error {
	oldPath := exePath + ".old"
	_ = os.Remove(oldPath)

	// Windows allows renaming a running executable even though it cannot be deleted in-place.
	if err := os.Rename(exePath, oldPath); err != nil {
		return &UpgradeError{Code: "replace_failed", Message: fmt.Sprintf("rename running binary to .old failed: %v", err), Err: err}
	}
	if err := os.Rename(tmpPath, exePath); err != nil {
		_ = os.Rename(oldPath, exePath)
		return &UpgradeError{Code: "replace_failed", Message: fmt.Sprintf("move new binary into place failed: %v", err), Err: err}
	}

	if onBeforeRestart != nil {
		_ = onBeforeRestart()
	}
	if err := startFn(exePath, args); err != nil {
		// Rollback if starting the updated executable fails.
		_ = os.Remove(exePath)
		_ = os.Rename(oldPath, exePath)
		return &UpgradeError{Code: "restart_failed", Message: fmt.Sprintf("launch updated binary failed: %v", err), Err: err}
	}
	if exitFn != nil {
		exitFn(0)
	}
	return nil
}
