//go:build !windows

package driver

import (
	"os/exec"

	"github.com/musedesk/musedesk/node/internal/procguard"
)

func prepareToolCmdProcessGroup(cmd *exec.Cmd, _ string) {
	procguard.PrepareProcessGroup(cmd)
}
