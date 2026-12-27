//go:build !windows

package upgrade

import (
	"fmt"
	"os"
	"syscall"
)

func replaceAndRestartPlatform(exePath, tmpPath string, onBeforeRestart func() error) error {
	return replaceAndRestartUnix(exePath, tmpPath, os.Args, os.Environ(), onBeforeRestart, syscall.Exec)
}

func replaceBinaryOnlyPlatform(exePath, tmpPath string) error {
	return replaceBinaryOnlyUnix(exePath, tmpPath)
}

func replaceBinaryOnlyUnix(exePath, tmpPath string) error {
	prevPath := exePath + ".prev"
	_ = os.Remove(prevPath)

	if err := os.Rename(exePath, prevPath); err != nil {
		return &UpgradeError{Code: "replace_failed", Message: fmt.Sprintf("backup current binary to .prev failed: %v", err), Err: err}
	}
	if err := os.Rename(tmpPath, exePath); err != nil {
		// Rollback immediately to preserve the working binary.
		_ = os.Rename(prevPath, exePath)
		return &UpgradeError{Code: "replace_failed", Message: fmt.Sprintf("install new binary failed: %v", err), Err: err}
	}
	_ = os.Remove(prevPath)
	return nil
}

func replaceAndRestartUnix(
	exePath, tmpPath string,
	argv, env []string,
	onBeforeRestart func() error,
	execFn func(argv0 string, argv []string, envv []string) error,
) error {
	prevPath := exePath + ".prev"
	_ = os.Remove(prevPath)

	if err := os.Rename(exePath, prevPath); err != nil {
		return &UpgradeError{Code: "replace_failed", Message: fmt.Sprintf("backup current binary to .prev failed: %v", err), Err: err}
	}
	if err := os.Rename(tmpPath, exePath); err != nil {
		// Rollback immediately to preserve the working binary.
		_ = os.Rename(prevPath, exePath)
		return &UpgradeError{Code: "replace_failed", Message: fmt.Sprintf("install new binary failed: %v", err), Err: err}
	}

	if onBeforeRestart != nil {
		_ = onBeforeRestart()
	}
	if err := execFn(exePath, argv, env); err != nil {
		// Rollback if exec fails so the previous binary remains runnable.
		_ = os.Remove(exePath)
		_ = os.Rename(prevPath, exePath)
		return &UpgradeError{Code: "restart_failed", Message: fmt.Sprintf("exec updated binary failed: %v", err), Err: err}
	}
	return nil
}
