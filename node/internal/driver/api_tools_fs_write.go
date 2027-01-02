package driver

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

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
