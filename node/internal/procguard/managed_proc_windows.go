//go:build windows

package procguard

import (
	"context"
	"os"
	"os/exec"
	"strconv"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

type platformHandle struct {
	mu  sync.Mutex
	job windows.Handle
}

// PrepareProcessGroup hides console windows on Windows while preserving any custom CmdLine.
func PrepareProcessGroup(cmd *exec.Cmd) {
	if cmd == nil {
		return
	}
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
		return
	}
	attr := *cmd.SysProcAttr
	attr.HideWindow = true
	cmd.SysProcAttr = &attr
}

func (p *ManagedProc) attachPlatform() {
	if p == nil || p.pid <= 0 {
		return
	}
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return
	}
	info := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
	info.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	_, err = windows.SetInformationJobObject(
		job,
		windows.JobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&info)),
		uint32(unsafe.Sizeof(info)),
	)
	if err != nil {
		_ = windows.CloseHandle(job)
		return
	}
	procHandle, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(p.pid))
	if err != nil {
		_ = windows.CloseHandle(job)
		return
	}
	defer func() { _ = windows.CloseHandle(procHandle) }()
	if err := windows.AssignProcessToJobObject(job, procHandle); err != nil {
		_ = windows.CloseHandle(job)
		return
	}
	p.platform.mu.Lock()
	p.platform.job = job
	p.platform.mu.Unlock()
}

func (p *ManagedProc) releasePlatform() {
	if p == nil {
		return
	}
	p.platform.mu.Lock()
	job := p.platform.job
	p.platform.job = 0
	p.platform.mu.Unlock()
	if job != 0 {
		_ = windows.CloseHandle(job)
	}
}

func taskkillTree(pid int) {
	if pid <= 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	tk := exec.CommandContext(ctx, "taskkill", "/PID", strconv.Itoa(pid), "/T", "/F")
	tk.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	_ = tk.Run()
}

// TerminateProcessGroup forcefully terminates the process tree on Windows via taskkill /T /F.
func TerminateProcessGroup(cmd *exec.Cmd, _ <-chan struct{}, _ time.Duration) {
	if cmd == nil || cmd.Process == nil || cmd.Process.Pid <= 0 {
		return
	}
	taskkillTree(cmd.Process.Pid)
	_ = cmd.Process.Kill()
}

// KillProcessGroupImmediate forcefully terminates the process tree on Windows.
func KillProcessGroupImmediate(cmd *exec.Cmd) {
	TerminateProcessGroup(cmd, nil, 0)
}

func terminatePlatformTree(cmd *exec.Cmd, pid int, _ <-chan struct{}, _ time.Duration, h *platformHandle) {
	if h != nil {
		h.mu.Lock()
		job := h.job
		h.job = 0
		h.mu.Unlock()
		if job != 0 {
			_ = windows.TerminateJobObject(job, 1)
			_ = windows.CloseHandle(job)
		}
	}
	if pid > 0 {
		taskkillTree(pid)
	}
	if cmd != nil && cmd.Process != nil {
		_ = cmd.Process.Kill()
	}
}

func killPlatformTreeImmediate(cmd *exec.Cmd, pid int, h *platformHandle) {
	terminatePlatformTree(cmd, pid, nil, 0, h)
}

// IsProcessAlive reports whether a Windows process handle can be opened for pid.
func IsProcessAlive(pid int) bool {
	if pid <= 0 {
		return false
	}
	p, err := os.FindProcess(pid)
	if err != nil || p == nil {
		return false
	}
	_ = p.Release()
	return true
}
