//go:build windows

package driver

import (
	"context"
	"os/exec"
	"strconv"
	"syscall"
	"time"
)

func prepareToolCmdProcessGroup(cmd *exec.Cmd, command string) {
	if cmd == nil {
		return
	}
	cmd.SysProcAttr = &syscall.SysProcAttr{
		HideWindow: true,
		CmdLine:    buildWindowsToolCmdLine(command),
	}
}

func killToolCmdProcessGroup(cmd *exec.Cmd) {
	if cmd == nil || cmd.Process == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	tk := exec.CommandContext(ctx, "taskkill", "/PID", strconv.Itoa(cmd.Process.Pid), "/T", "/F")
	tk.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	_ = tk.Run()
	_ = cmd.Process.Kill()
}
