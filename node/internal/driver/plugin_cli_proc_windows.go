//go:build windows

package driver

import (
	"os/exec"

	"github.com/musedesk/musedesk/node/internal/procguard"
)

func preparePluginCmdProcessGroup(cmd *exec.Cmd) {
	procguard.PrepareProcessGroup(cmd)
}

func terminatePluginCmdProcessGroup(cmd *exec.Cmd, done <-chan struct{}) {
	procguard.TerminateProcessGroup(cmd, done, 0)
}

func isPluginProcessAlive(pid int) bool {
	return procguard.IsProcessAlive(pid)
}
