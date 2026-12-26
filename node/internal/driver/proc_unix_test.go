//go:build !windows

package driver

import "syscall"

func testProcessAliveAndForceKill(pid int) bool {
	if err := syscall.Kill(pid, 0); err == nil {
		_ = syscall.Kill(pid, syscall.SIGKILL)
		return true
	}
	return false
}
