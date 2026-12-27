//go:build windows

package driver

import (
	"context"
	"os"
	"os/exec"
	"strconv"
	"syscall"
	"time"
)

func preparePluginCmdProcessGroup(cmd *exec.Cmd) {
	if cmd == nil {
		return
	}
	// Never set SysProcAttr.CmdLine here so Go passes discrete escaped OS arguments.
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
}

func terminatePluginCmdProcessGroup(cmd *exec.Cmd, _ <-chan struct{}) {
	if cmd == nil || cmd.Process == nil || cmd.Process.Pid <= 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	tk := exec.CommandContext(ctx, "taskkill", "/PID", strconv.Itoa(cmd.Process.Pid), "/T", "/F")
	tk.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	_ = tk.Run()
	_ = cmd.Process.Kill()
}

func isPluginProcessAlive(pid int) bool {
	if pid <= 0 {
		return false
	}
	p, err := os.FindProcess(pid)
	return err == nil && p != nil
}
