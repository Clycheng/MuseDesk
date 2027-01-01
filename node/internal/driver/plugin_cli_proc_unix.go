//go:build !windows

package driver

import (
	"os/exec"
	"time"

	"github.com/musedesk/musedesk/node/internal/procguard"
)

func preparePluginCmdProcessGroup(cmd *exec.Cmd) {
	procguard.PrepareProcessGroup(cmd)
}

func terminatePluginCmdProcessGroup(cmd *exec.Cmd, done <-chan struct{}) {
	procguard.TerminateProcessGroup(cmd, done, 300*time.Millisecond)
}

func isPluginProcessAlive(pid int) bool {
	return procguard.IsProcessAlive(pid)
}
