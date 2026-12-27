//go:build windows

package driver

import (
	"os/exec"
	"testing"
)

func TestPrepareToolCmdProcessGroupWindows(t *testing.T) {
	rawCmd := `python -c "import sys; print('你好')"`
	shellName, shellArgs := buildToolShellCommand("windows", rawCmd)
	cmd := exec.Command(shellName, shellArgs...)
	prepareToolCmdProcessGroup(cmd, rawCmd)

	if cmd.SysProcAttr == nil {
		t.Fatalf("expected non-nil SysProcAttr on Windows")
	}
	if !cmd.SysProcAttr.HideWindow {
		t.Fatalf("expected HideWindow=true on Windows")
	}
	want := buildWindowsToolCmdLine(rawCmd)
	if cmd.SysProcAttr.CmdLine != want {
		t.Fatalf("SysProcAttr.CmdLine = %q, want %q", cmd.SysProcAttr.CmdLine, want)
	}
}
