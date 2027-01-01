//go:build !windows

package procguard

import (
	"errors"
	"os/exec"
	"syscall"
	"time"
)

type platformHandle struct{}

func (p *ManagedProc) attachPlatform()  {}
func (p *ManagedProc) releasePlatform() {}

// PrepareProcessGroup puts the child process into its own Unix process group (Setpgid: true)
// so negative-PGID signals reach the child and all of its descendants (e.g. mcp-memory).
func PrepareProcessGroup(cmd *exec.Cmd) {
	if cmd == nil {
		return
	}
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
		return
	}
	attr := *cmd.SysProcAttr
	attr.Setpgid = true
	cmd.SysProcAttr = &attr
}

func processGroupGone(pid int) bool {
	if pid <= 0 {
		return true
	}
	err := syscall.Kill(-pid, 0)
	return errors.Is(err, syscall.ESRCH)
}

func waitDoneAndGroupGone(pid int, done <-chan struct{}, grace time.Duration) bool {
	deadline := time.Now().Add(grace)
	if done != nil {
		remaining := time.Until(deadline)
		if remaining > 0 {
			select {
			case <-done:
			case <-time.After(remaining):
				return false
			}
		}
	}
	for {
		if processGroupGone(pid) {
			return true
		}
		if time.Now().After(deadline) {
			return false
		}
		time.Sleep(15 * time.Millisecond)
	}
}

// TerminateProcessGroup sends SIGTERM to the entire process group (-pid), waits up to grace
// for both the direct child and any grandchildren in the group to exit, and escalates to SIGKILL.
func TerminateProcessGroup(cmd *exec.Cmd, done <-chan struct{}, grace time.Duration) {
	if cmd == nil || cmd.Process == nil || cmd.Process.Pid <= 0 {
		return
	}
	if grace <= 0 {
		grace = defaultTerminateGrace
	}
	pid := cmd.Process.Pid
	_ = syscall.Kill(-pid, syscall.SIGTERM)
	if waitDoneAndGroupGone(pid, done, grace) {
		return
	}
	_ = syscall.Kill(-pid, syscall.SIGKILL)
	_ = cmd.Process.Kill()
}

// KillProcessGroupImmediate sends SIGKILL immediately to the entire process group (-pid).
func KillProcessGroupImmediate(cmd *exec.Cmd) {
	if cmd == nil || cmd.Process == nil || cmd.Process.Pid <= 0 {
		return
	}
	_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
	_ = cmd.Process.Kill()
}

func terminatePlatformTree(cmd *exec.Cmd, pid int, done <-chan struct{}, grace time.Duration, _ *platformHandle) {
	if pid <= 0 {
		return
	}
	TerminateProcessGroup(cmd, done, grace)
}

func killPlatformTreeImmediate(cmd *exec.Cmd, pid int, _ *platformHandle) {
	if pid <= 0 {
		return
	}
	KillProcessGroupImmediate(cmd)
}

// IsProcessAlive reports whether a Unix process with the given PID currently exists.
func IsProcessAlive(pid int) bool {
	if pid <= 0 {
		return false
	}
	err := syscall.Kill(pid, 0)
	return err == nil || errors.Is(err, syscall.EPERM)
}
