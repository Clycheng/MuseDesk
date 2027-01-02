package driver

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/procguard"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

// buildWindowsToolCmdLine builds the raw Win32 command line for SysProcAttr.CmdLine.
// Using SysProcAttr.CmdLine prevents Go's syscall.EscapeArg from turning inner double
// quotes into \" or doubling trailing backslashes, which cmd.exe /d /s /c does not unescape.
func buildWindowsToolCmdLine(command string) string {
	return `cmd.exe /d /s /c "chcp 65001 >nul 2>&1 & ` + command + `"`
}

func buildToolShellCommand(goos, command string) (string, []string) {
	if goos == "windows" {
		// Args are intentionally nil on Windows: prepareToolCmdProcessGroup sets
		// SysProcAttr.CmdLine via buildWindowsToolCmdLine.
		return "cmd.exe", nil
	}
	return "/bin/sh", []string{"-c", command}
}

func appendUTF8CommandEnv(goos string, baseEnv []string) []string {
	if goos != "windows" {
		return baseEnv
	}
	out := make([]string, 0, len(baseEnv)+2)
	hasPyUTF8, hasPyIO := false, false
	for _, kv := range baseEnv {
		upper := strings.ToUpper(kv)
		if strings.HasPrefix(upper, "PYTHONUTF8=") {
			hasPyUTF8 = true
			out = append(out, "PYTHONUTF8=1")
			continue
		}
		if strings.HasPrefix(upper, "PYTHONIOENCODING=") {
			hasPyIO = true
			out = append(out, "PYTHONIOENCODING=utf-8")
			continue
		}
		out = append(out, kv)
	}
	if !hasPyUTF8 {
		out = append(out, "PYTHONUTF8=1")
	}
	if !hasPyIO {
		out = append(out, "PYTHONIOENCODING=utf-8")
	}
	return out
}

func clampToolCommandTimeout(args map[string]any) int {
	maxSec := int(apiMaxCmdTimeout.Seconds())
	timeoutSec := argInt(args, "timeout_seconds", maxSec)
	if timeoutSec <= 0 || timeoutSec > maxSec {
		return maxSec
	}
	return timeoutSec
}

func buildToolCommandEnv(opts SessionOptions, secret, apiKey string) []string {
	cmdEnv := appendUTF8CommandEnv(runtime.GOOS, filteredEnvWithoutSecrets(os.Environ(), secret, apiKey))
	if name := strings.TrimSpace(opts.GitAuthorName); name != "" {
		cmdEnv = append(cmdEnv, "GIT_AUTHOR_NAME="+name, "GIT_COMMITTER_NAME="+name)
	}
	if email := strings.TrimSpace(opts.GitAuthorEmail); email != "" {
		cmdEnv = append(cmdEnv, "GIT_AUTHOR_EMAIL="+email, "GIT_COMMITTER_EMAIL="+email)
	}
	return cmdEnv
}

func (s *apiSession) toolRunCommand(ctx context.Context, turnID string, args map[string]any) (string, error) {
	if err := checkSessionRunCommand(s.opts); err != nil {
		return "", err
	}
	command := strings.TrimSpace(argString(args, "command"))
	if command == "" {
		return "", fmt.Errorf("command is required")
	}
	wsRaw := strings.TrimSpace(s.opts.WorkspacePath)
	if wsRaw == "" {
		return "", fmt.Errorf("workspace path is not configured")
	}
	realWorkspace, err := evalExistingPath(wsRaw)
	if err != nil {
		return "", fmt.Errorf("workspace directory unavailable: %w", err)
	}

	perm := s.opts.Permission
	if perm == "" {
		perm = protocol.PermissionAuto
	}
	if perm == protocol.PermissionReadOnly {
		return "", fmt.Errorf("permission denied: agent is in read-only mode (cannot execute commands)")
	}
	if perm == protocol.PermissionAsk {
		cmdLabel := "run_command · " + compactToolSummary(command, 180)
		allow, err := s.requestToolPermission(ctx, turnID, "执行本机命令", cmdLabel, "high")
		if err != nil {
			return "", err
		}
		if !allow {
			return "用户拒绝了本次命令执行。请调整方案或向用户说明下一步建议。", nil
		}
	}

	timeoutSec := clampToolCommandTimeout(args)
	cmdCtx, cancel := context.WithTimeout(ctx, time.Duration(timeoutSec)*time.Second)
	defer cancel()

	shellName, shellArgs := buildToolShellCommand(runtime.GOOS, command)
	cmd := exec.Command(shellName, shellArgs...)
	cmd.Dir = realWorkspace
	cmd.Env = buildToolCommandEnv(s.opts, s.secret, s.cfg.APIKey)
	prepareToolCmdProcessGroup(cmd, command)

	outBuf := &boundedBuffer{limit: apiMaxCmdCaptureBytes}
	cmd.Stdout = outBuf
	cmd.Stderr = outBuf

	proc, _, err := procguard.Start(cmd)
	if err != nil {
		return "", fmt.Errorf("failed to start command: %w", err)
	}

	var waitErr error
	timedOut, interrupted := false, false
	select {
	case <-proc.Done():
		waitErr = proc.Wait()
	case <-cmdCtx.Done():
		proc.KillImmediate()
		waitErr = proc.Wait()
		if errors.Is(cmdCtx.Err(), context.DeadlineExceeded) {
			timedOut = true
		} else {
			interrupted = true
		}
	}

	output, bufTruncated := outBuf.StringAndTruncated()
	if interrupted {
		return "", context.Canceled
	}
	return formatToolCommandOutput(timedOut, timeoutSec, waitErr, output, bufTruncated), nil
}

func formatToolCommandOutput(timedOut bool, timeoutSec int, waitErr error, output string, bufTruncated bool) string {
	var sb strings.Builder
	if timedOut {
		_, _ = fmt.Fprintf(&sb, "Command timed out after %ds and its process group was terminated.\n", timeoutSec)
	} else if waitErr != nil {
		var exitErr *exec.ExitError
		if errors.As(waitErr, &exitErr) {
			_, _ = fmt.Fprintf(&sb, "Exit code: %d\n", exitErr.ExitCode())
		} else {
			_, _ = fmt.Fprintf(&sb, "Command failed: %v\n", waitErr)
		}
	} else {
		sb.WriteString("Exit code: 0\n")
	}
	if strings.TrimSpace(output) != "" {
		sb.WriteString(output)
		if !strings.HasSuffix(output, "\n") {
			sb.WriteByte('\n')
		}
	} else {
		sb.WriteString("(no output)\n")
	}
	if bufTruncated {
		sb.WriteString("[command output truncated at 64 KiB capture buffer]\n")
	}
	return sb.String()
}
