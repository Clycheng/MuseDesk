//go:build windows

package config

import (
	"errors"
	"os"

	"golang.org/x/sys/windows"
)

// windowsLockOffset locks a single byte at 1 GiB (similar to SQLite's
// PENDING_BYTE) so another process contending for the lock can still read the
// small diagnostic JSON metadata at offset 0 without hitting ERROR_LOCK_VIOLATION.
const windowsLockOffset uint32 = 0x40000000

func tryLockFile(f *os.File) error {
	ol := &windows.Overlapped{Offset: windowsLockOffset}
	flags := uint32(windows.LOCKFILE_EXCLUSIVE_LOCK | windows.LOCKFILE_FAIL_IMMEDIATELY)
	if err := windows.LockFileEx(windows.Handle(f.Fd()), flags, 0, 1, 0, ol); err != nil {
		if errors.Is(err, windows.ERROR_LOCK_VIOLATION) || errors.Is(err, windows.ERROR_SHARING_VIOLATION) {
			return errInstanceLockBusy
		}
		return err
	}
	return nil
}

func unlockFile(f *os.File) error {
	ol := &windows.Overlapped{Offset: windowsLockOffset}
	return windows.UnlockFileEx(windows.Handle(f.Fd()), 0, 1, 0, ol)
}
