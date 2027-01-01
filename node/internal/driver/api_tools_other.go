//go:build windows

package driver

import (
	"os/exec"
	"syscall"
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
