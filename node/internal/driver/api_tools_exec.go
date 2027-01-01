package driver

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/procguard"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func argBoolDefault(m map[string]any, key string, def bool) bool {
	if m == nil {
		return def
	}
	raw, exists := m[key]
	if !exists || raw == nil {
		return def
	}
	if v, ok := raw.(bool); ok {
		return v
	}
	return def
}

func argStringSlice(m map[string]any, key string) []string {
	if m == nil {
		return nil
	}
	raw, exists := m[key]
	if !exists || raw == nil {
		return nil
	}
	switch arr := raw.(type) {
	case []string:
		out := make([]string, 0, len(arr))
		for _, item := range arr {
			if s := strings.TrimSpace(item); s != "" {
				out = append(out, s)
			}
		}
		return out
	case []any:
		out := make([]string, 0, len(arr))
		for _, item := range arr {
			if s, ok := item.(string); ok {
				if trimmed := strings.TrimSpace(s); trimmed != "" {
					out = append(out, trimmed)
				}
			}
		}
		return out
	default:
		return nil
	}
}

func refineRelaySendToolSummary(rawOut string, args map[string]any) (string, bool, bool) {
	var parsed struct {
		OK         bool   `json:"ok"`
		Status     string `json:"status"`
		TargetName string `json:"targetName"`
		Mode       string `json:"mode"`
	}
	if err := json.Unmarshal([]byte(strings.TrimSpace(rawOut)), &parsed); err != nil {
		return "", true, false
	}
	mode := strings.ToLower(strings.TrimSpace(parsed.Mode))
	if mode == "" {
		mode = strings.ToLower(strings.TrimSpace(argString(args, "mode")))
	}
	verb := "通知"
	if mode == "handoff" {
		verb = "转交"
	}
	if parsed.OK {
		if name := strings.TrimSpace(parsed.TargetName); name != "" {
			return fmt.Sprintf("musedesk_send_message · %s %s", verb, compactToolSummary(name, 60)), true, true
		}
		return "musedesk_send_message · 已" + verb, true, true
	}
	switch parsed.Status {
	case "blocked_hop_limit":
		return "musedesk_send_message · 已拦截（达到跳数上限 2/2）", false, true
	case "blocked_notify_terminal":
		return "musedesk_send_message · 已拦截（同步通知终点禁止继续外发）", false, true
	case "blocked_rate_limit":
		return "musedesk_send_message · 已拦截（达到单轮 3 次上限）", false, true
	case "rejected_by_user":
		return "musedesk_send_message · 用户已暂不转交", false, true
	default:
		return "musedesk_send_message · 发送未完成", false, true
	}
}

func (s *apiSession) toolRelayListTargets(ctx context.Context, args map[string]any) (string, error) {
	if s.opts.RelayListTargets == nil {
		return "", fmt.Errorf("cross-thread collaboration is unavailable in this session")
	}
	query := strings.TrimSpace(argString(args, "query"))
	includeGroups := argBoolDefault(args, "includeGroups", true)
	return s.opts.RelayListTargets(ctx, query, includeGroups)
}

func (s *apiSession) toolRelaySendMessage(ctx context.Context, args map[string]any) (string, error) {
	if s.opts.RelaySendMessage == nil {
		return "", fmt.Errorf("cross-thread collaboration is unavailable in this session")
	}
	req := RelaySendRequest{
		TargetThreadID:  strings.TrimSpace(argString(args, "targetThreadId")),
		Content:         argString(args, "content"),
		Mode:            strings.TrimSpace(argString(args, "mode")),
		MentionAgentIDs: argStringSlice(args, "mentionAgentIds"),
		ArtifactPaths:   argStringSlice(args, "artifactPaths"),
	}
	if req.TargetThreadID == "" {
		return "", fmt.Errorf("targetThreadId is required")
	}
	if strings.TrimSpace(req.Content) == "" {
		return "", fmt.Errorf("content is required")
	}
	return s.opts.RelaySendMessage(ctx, req)
}

func (s *apiSession) toolWorkflowUpdate(ctx context.Context, args map[string]any) (string, error) {
	if s.opts.WorkflowUpdate == nil {
		return "", fmt.Errorf("workflow update is only available inside an active automated project group")
	}
	req := WorkflowUpdateRequest{
		Action:           strings.ToLower(strings.TrimSpace(argString(args, "action"))),
		Summary:          strings.TrimSpace(argString(args, "summary")),
		DeliverableTitle: strings.TrimSpace(argString(args, "deliverableTitle")),
		DeliverablePath:  strings.TrimSpace(argString(args, "deliverablePath")),
		Reason:           strings.TrimSpace(argString(args, "reason")),
	}
	if req.Action != "complete" && req.Action != "reject" && req.Action != "block" {
		return "", fmt.Errorf("action must be 'complete', 'reject', or 'block'")
	}
	return s.opts.WorkflowUpdate(ctx, req)
}

func refineAdminToolSummary(toolName, rawOut string) (string, bool, bool) {
	var parsed struct {
		OK     bool   `json:"ok"`
		Status string `json:"status"`
	}
	if err := json.Unmarshal([]byte(strings.TrimSpace(rawOut)), &parsed); err != nil {
		return "", true, false
	}
	if toolName == "musedesk_admin_list_resources" {
		if parsed.OK {
			return "musedesk_admin_list_resources · 已获取当前团队与能力配置", true, true
		}
		return "musedesk_admin_list_resources · 已拦截（" + parsed.Status + "）", false, true
	}
	if parsed.OK {
		return "musedesk_admin_apply_plan · 已完成团队组建", true, true
	}
	switch parsed.Status {
	case "rejected_by_user":
		return "musedesk_admin_apply_plan · 用户已取消执行", false, true
	case "partial_failed":
		return "musedesk_admin_apply_plan · 部分已完成", false, true
	default:
		return "musedesk_admin_apply_plan · 已拦截（" + parsed.Status + "）", false, true
	}
}

func (s *apiSession) toolAdminListResources(ctx context.Context, args map[string]any) (string, error) {
	if s.opts.AdminAuthorized == nil || !s.opts.AdminAuthorized() || s.opts.AdminListResources == nil {
		return `{"ok":false,"status":"blocked_not_admin","message":"platform secretary privileges are not enabled for this agent"}`, nil
	}
	scopes := argStringSlice(args, "scopes")
	query := strings.TrimSpace(argString(args, "query"))
	return s.opts.AdminListResources(ctx, scopes, query)
}

func (s *apiSession) toolAdminApplyPlan(ctx context.Context, rawArgs string) (string, error) {
	if s.opts.AdminAuthorized == nil || !s.opts.AdminAuthorized() || s.opts.AdminApplyPlan == nil {
		return `{"ok":false,"status":"blocked_not_admin","message":"platform secretary privileges are not enabled for this agent"}`, nil
	}
	raw := strings.TrimSpace(rawArgs)
	if raw == "" {
		raw = "{}"
	}
	return s.opts.AdminApplyPlan(ctx, []byte(raw))
}

func prepareFSWriteContent(mode, targetPath, displayRel string, args map[string]any) (string, error) {
	switch mode {
	case "overwrite":
		finalContent := argString(args, "content")
		if len(finalContent) > apiMaxWriteBytes {
			return "", fmt.Errorf("write denied: content exceeds %s limit", humanBytes(apiMaxWriteBytes))
		}
		return finalContent, nil
	case "replace":
		oldText := argString(args, "old_text")
		newText := argString(args, "new_text")
		if oldText == "" {
			return "", fmt.Errorf("old_text is required for replace mode")
		}
		existingRaw, err := os.ReadFile(targetPath)
		if err != nil {
			return "", fmt.Errorf("failed to read %s for replace: %w", displayRel, err)
		}
		existing := string(existingRaw)
		count := strings.Count(existing, oldText)
		if count == 0 {
			return "", fmt.Errorf("old_text not found in %s", displayRel)
		}
		if count > 1 {
			return "", fmt.Errorf("old_text matched %d times in %s; provide more surrounding context", count, displayRel)
		}
		finalContent := strings.Replace(existing, oldText, newText, 1)
		if len(finalContent) > apiMaxWriteBytes {
			return "", fmt.Errorf("write denied: resulting file exceeds %s limit", humanBytes(apiMaxWriteBytes))
		}
		return finalContent, nil
	default:
		return "", fmt.Errorf("invalid mode %q: expected 'overwrite' or 'replace'", mode)
	}
}

func commitAtomicFileWrite(targetPath, finalContent string) error {
	parentDir := filepath.Dir(targetPath)
	if err := os.MkdirAll(parentDir, 0o755); err != nil {
		return fmt.Errorf("failed to create parent directory: %w", err)
	}
	tmp, err := os.CreateTemp(parentDir, ".musedesk-write-*.tmp")
	if err != nil {
		return fmt.Errorf("failed to stage write: %w", err)
	}
	tmpName := tmp.Name()
	cleanup := func() {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
	}
	if _, err := tmp.WriteString(finalContent); err != nil {
		cleanup()
		return fmt.Errorf("failed to write content: %w", err)
	}
	if err := tmp.Sync(); err != nil {
		cleanup()
		return fmt.Errorf("failed to sync file: %w", err)
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return fmt.Errorf("failed to close staged file: %w", err)
	}
	if err := os.Rename(tmpName, targetPath); err != nil {
		_ = os.Remove(tmpName)
		return fmt.Errorf("failed to commit file write: %w", err)
	}
	return nil
}

func (s *apiSession) toolFSWrite(ctx context.Context, turnID string, args map[string]any) (string, error) {
	rawPath := strings.TrimSpace(argString(args, "path"))
	mode := strings.ToLower(strings.TrimSpace(argString(args, "mode")))
	if mode == "" {
		mode = "overwrite"
	}
	if mode != "overwrite" && mode != "replace" {
		return "", fmt.Errorf("invalid mode %q: expected 'overwrite' or 'replace'", mode)
	}

	// Security path validation ALWAYS runs before permission prompts so blocked paths never prompt.
	targetPath, displayRel, err := resolveWorkspaceWritePath(s.opts, rawPath)
	if err != nil {
		return "", err
	}

	finalContent, err := prepareFSWriteContent(mode, targetPath, displayRel, args)
	if err != nil {
		return "", err
	}

	perm := s.opts.Permission
	if perm == "" {
		perm = protocol.PermissionAuto
	}
	if perm == protocol.PermissionReadOnly {
		return "", fmt.Errorf("permission denied: agent is in read-only mode (cannot write %s)", displayRel)
	}
	if perm == protocol.PermissionAsk {
		cmdLabel := fmt.Sprintf("fs_write · %s (约 %s)", displayRel, humanBytes(len(finalContent)))
		allow, err := s.requestToolPermission(ctx, turnID, "写入工作区文件", cmdLabel, "medium")
		if err != nil {
			return "", err
		}
		if !allow {
			return "用户拒绝了本次文件写入操作，未修改任何文件。请根据用户意愿调整方案。", nil
		}
	}

	// Re-verify parent & target safety immediately before writing.
	targetPath, displayRel, err = resolveWorkspaceWritePath(s.opts, rawPath)
	if err != nil {
		return "", err
	}
	if err := commitAtomicFileWrite(targetPath, finalContent); err != nil {
		return "", err
	}
	return fmt.Sprintf("Successfully wrote %s (%s, mode=%s).", displayRel, humanBytes(len(finalContent)), mode), nil
}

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
	hasPyUTF8 := false
	hasPyIO := false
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

	timeoutSec := argInt(args, "timeout_seconds", int(apiMaxCmdTimeout.Seconds()))
	if timeoutSec <= 0 {
		timeoutSec = int(apiMaxCmdTimeout.Seconds())
	}
	if timeoutSec > int(apiMaxCmdTimeout.Seconds()) {
		timeoutSec = int(apiMaxCmdTimeout.Seconds())
	}
	cmdCtx, cancel := context.WithTimeout(ctx, time.Duration(timeoutSec)*time.Second)
	defer cancel()

	shellName, shellArgs := buildToolShellCommand(runtime.GOOS, command)
	cmd := exec.Command(shellName, shellArgs...)
	cmd.Dir = realWorkspace
	cmdEnv := appendUTF8CommandEnv(runtime.GOOS, filteredEnvWithoutSecrets(os.Environ(), s.secret, s.cfg.APIKey))
	if name := strings.TrimSpace(s.opts.GitAuthorName); name != "" {
		cmdEnv = append(cmdEnv, "GIT_AUTHOR_NAME="+name, "GIT_COMMITTER_NAME="+name)
	}
	if email := strings.TrimSpace(s.opts.GitAuthorEmail); email != "" {
		cmdEnv = append(cmdEnv, "GIT_AUTHOR_EMAIL="+email, "GIT_COMMITTER_EMAIL="+email)
	}
	cmd.Env = cmdEnv
	prepareToolCmdProcessGroup(cmd, command)

	outBuf := &boundedBuffer{limit: apiMaxCmdCaptureBytes}
	cmd.Stdout = outBuf
	cmd.Stderr = outBuf

	proc, _, err := procguard.Start(cmd)
	if err != nil {
		return "", fmt.Errorf("failed to start command: %w", err)
	}

	var waitErr error
	timedOut := false
	interrupted := false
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
		fmt.Fprintf(&sb, "Command timed out after %ds and its process group was terminated.\n", timeoutSec)
	} else if waitErr != nil {
		var exitErr *exec.ExitError
		if errors.As(waitErr, &exitErr) {
			fmt.Fprintf(&sb, "Exit code: %d\n", exitErr.ExitCode())
		} else {
			fmt.Fprintf(&sb, "Command failed: %v\n", waitErr)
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
