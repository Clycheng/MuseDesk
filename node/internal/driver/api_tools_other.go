//go:build windows

package driver

import "os/exec"

func prepareToolCmdProcessGroup(_ *exec.Cmd) {}

func killToolCmdProcessGroup(cmd *exec.Cmd) {
	if cmd == nil || cmd.Process == nil {
		return
	}
	_ = cmd.Process.Kill()
}
