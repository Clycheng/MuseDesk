package driver

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
)

func expandHomePath(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "~" || strings.HasPrefix(trimmed, "~/") || strings.HasPrefix(trimmed, `~\`) {
		if home, err := os.UserHomeDir(); err == nil && home != "" {
			if trimmed == "~" {
				return home
			}
			return filepath.Join(home, filepath.FromSlash(strings.ReplaceAll(trimmed[2:], "\\", "/")))
		}
	}
	return trimmed
}

func isWithinRoot(target, root string) bool {
	return config.IsWithinRootCrossPlatform(target, root)
}

func evalExistingPath(raw string) (string, error) {
	cleaned := filepath.Clean(expandHomePath(raw))
	abs, err := filepath.Abs(cleaned)
	if err != nil {
		return "", err
	}
	realPath, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return "", err
	}
	return filepath.Clean(realPath), nil
}

func resolveAttachmentsDir(opts SessionOptions) string {
	if strings.TrimSpace(opts.AttachmentsDir) != "" {
		return filepath.Clean(expandHomePath(opts.AttachmentsDir))
	}
	for _, d := range opts.ExtraDirs {
		clean := filepath.Clean(expandHomePath(d))
		if strings.EqualFold(filepath.Base(clean), "attachments") {
			return clean
		}
	}
	return ""
}

func hasSensitiveRelativeSegment(rel string) bool {
	slashed := "/" + strings.TrimPrefix(strings.ToLower(filepath.ToSlash(rel)), "/")
	return config.IsSensitiveDir(slashed)
}

func normalizeCandidateAgainstAllowedRoots(candidate string, opts SessionOptions, cleanWorkspace, realWorkspace string) string {
	if !filepath.IsAbs(candidate) {
		return candidate
	}
	if !isWithinRoot(candidate, realWorkspace) && isWithinRoot(candidate, cleanWorkspace) {
		if rel, rErr := filepath.Rel(cleanWorkspace, candidate); rErr == nil {
			return filepath.Clean(filepath.Join(realWorkspace, rel))
		}
	}
	for _, raw := range opts.AllowedRoots {
		cleanRoot, err := filepath.Abs(filepath.Clean(expandHomePath(raw)))
		if err != nil || cleanRoot == "" {
			continue
		}
		realRoot, err := evalExistingPath(raw)
		if err != nil || realRoot == "" {
			continue
		}
		if !isWithinRoot(candidate, realRoot) && isWithinRoot(candidate, cleanRoot) {
			if rel, rErr := filepath.Rel(cleanRoot, candidate); rErr == nil {
				return filepath.Clean(filepath.Join(realRoot, rel))
			}
		}
	}
	return candidate
}

func resolveAllowedWorkspaceRoots(opts SessionOptions, realWorkspace string) []string {
	roots := []string{realWorkspace}
	seen := map[string]bool{realWorkspace: true}
	for _, raw := range opts.AllowedRoots {
		r, err := evalExistingPath(raw)
		if err != nil || r == "" || seen[r] {
			continue
		}
		if config.IsSensitiveDir(r) || config.IsSensitiveLocalPath(r) {
			continue
		}
		seen[r] = true
		roots = append(roots, r)
	}
	return filterSessionAllowedRoots(opts, filterCloudSandboxAllowedRoots(roots))
}

func matchingAllowedRoot(target string, roots []string) (string, bool) {
	for _, root := range roots {
		if isWithinRoot(target, root) {
			return root, true
		}
	}
	return "", false
}

func resolveAttachmentReadPath(opts SessionOptions, expanded, candidate string) (string, string, bool, error) {
	if !filepath.IsAbs(expanded) {
		return "", "", false, nil
	}
	attDirRaw := resolveStrictSandboxAttachmentsDir(opts)
	if attDirRaw == "" {
		return "", "", false, nil
	}
	realAttDir, aErr := evalExistingPath(attDirRaw)
	if aErr != nil {
		return "", "", false, nil
	}
	if !isWithinRoot(candidate, realAttDir) && !isWithinRoot(candidate, filepath.Clean(attDirRaw)) {
		return "", "", false, nil
	}
	if config.IsSensitiveFilename(filepath.Base(candidate)) {
		return "", "", true, fmt.Errorf("access denied: sensitive file is blocked by security policy")
	}
	realTarget, err := filepath.EvalSymlinks(candidate)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return "", "", true, fmt.Errorf("file not found: %s", filepath.Base(candidate))
		}
		return "", "", true, fmt.Errorf("failed to resolve path: %w", err)
	}
	realTarget = filepath.Clean(realTarget)
	if !isWithinRoot(realTarget, realAttDir) {
		return "", "", true, fmt.Errorf("access denied: path escapes allowed attachments directory")
	}
	if config.IsSensitiveFilename(filepath.Base(realTarget)) {
		return "", "", true, fmt.Errorf("access denied: sensitive file is blocked by security policy")
	}
	if relAtt, rErr := filepath.Rel(realAttDir, realTarget); rErr != nil || hasSensitiveRelativeSegment(relAtt) {
		return "", "", true, fmt.Errorf("access denied: sensitive path is blocked by security policy")
	}
	return realTarget, filepath.Base(realTarget), true, nil
}

func resolveWorkspaceReadPath(opts SessionOptions, rawPath string, allowEmptyRoot bool, allowAttachments bool) (string, string, error) {
	wsRaw := strings.TrimSpace(opts.WorkspacePath)
	if wsRaw == "" {
		return "", "", fmt.Errorf("workspace path is not configured")
	}
	realWorkspace, err := evalExistingPath(wsRaw)
	if err != nil {
		return "", "", fmt.Errorf("workspace directory unavailable: %w", err)
	}
	cleanWorkspace, err := filepath.Abs(filepath.Clean(expandHomePath(wsRaw)))
	if err != nil {
		return "", "", fmt.Errorf("workspace path invalid: %w", err)
	}
	allowedRoots := resolveAllowedWorkspaceRoots(opts, realWorkspace)
	if err := rejectTildeInStrictSandbox(opts, rawPath); err != nil {
		return "", "", err
	}

	expanded := expandHomePath(rawPath)
	if expanded == "" {
		return resolveEmptyWorkspaceRoot(realWorkspace, allowEmptyRoot, allowedRoots)
	}
	if err := config.ValidateUnsafeWindowsPath(expanded); err != nil {
		return "", "", fmt.Errorf("access denied: unsafe path format is blocked by security policy")
	}

	var candidate string
	if filepath.IsAbs(expanded) {
		candidate = filepath.Clean(expanded)
	} else {
		candidate = filepath.Clean(filepath.Join(realWorkspace, expanded))
	}

	// Check attachment directory allowlist first only for explicit absolute paths on fs_read.
	if allowAttachments {
		if attTarget, attDisp, matched, attErr := resolveAttachmentReadPath(opts, expanded, candidate); matched {
			return attTarget, attDisp, attErr
		}
	}

	// Normalize absolute paths passed under a symlinked workspace or allowed root (e.g. macOS /var -> /private/var)
	// before running all workspace boundary and security checks.
	if filepath.IsAbs(expanded) {
		candidate = normalizeCandidateAgainstAllowedRoots(candidate, opts, cleanWorkspace, realWorkspace)
	}

	// Regular workspace check: block sensitive paths and out-of-workspace targets before touching disk.
	if config.IsSensitiveLocalPath(candidate) {
		return "", "", fmt.Errorf("access denied: sensitive path is blocked by security policy")
	}
	matchedRoot, okRoot := matchingAllowedRoot(candidate, allowedRoots)
	if !okRoot {
		return "", "", fmt.Errorf("access denied: path is outside workspace boundary")
	}

	realTarget, err := filepath.EvalSymlinks(candidate)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			rel, _ := filepath.Rel(matchedRoot, candidate)
			return "", "", fmt.Errorf("path not found: %s", filepath.ToSlash(rel))
		}
		return "", "", fmt.Errorf("failed to resolve path: %w", err)
	}
	realTarget = filepath.Clean(realTarget)
	finalRoot, okFinal := matchingAllowedRoot(realTarget, allowedRoots)
	if !okFinal {
		return "", "", fmt.Errorf("access denied: symlink escapes workspace boundary")
	}
	if err := ensureWithinStrictSandboxRoot(opts, realTarget); err != nil {
		return "", "", err
	}
	if config.IsSensitiveLocalPath(realTarget) {
		return "", "", fmt.Errorf("access denied: sensitive path is blocked by security policy")
	}

	rel, err := filepath.Rel(finalRoot, realTarget)
	if err != nil || rel == "" {
		rel = "."
	}
	return realTarget, filepath.ToSlash(rel), nil
}

func findNearestExistingAncestor(candidate string) (string, error) {
	ancestor := candidate
	for {
		_, lerr := os.Lstat(ancestor)
		if lerr == nil {
			return ancestor, nil
		}
		if !errors.Is(lerr, os.ErrNotExist) {
			return "", fmt.Errorf("write denied: cannot inspect target path: %w", lerr)
		}
		parent := filepath.Dir(ancestor)
		if parent == ancestor {
			return "", fmt.Errorf("write denied: no valid ancestor inside workspace")
		}
		ancestor = parent
	}
}

func resolveExistingWriteTarget(candidate string, allowedRoots []string) (string, string, error) {
	st, err := os.Lstat(candidate)
	if err != nil {
		return "", "", fmt.Errorf("write denied: cannot stat target: %w", err)
	}
	if st.IsDir() {
		return "", "", fmt.Errorf("write denied: target path is a directory")
	}
	realTarget, err := filepath.EvalSymlinks(candidate)
	if err != nil {
		return "", "", fmt.Errorf("write denied: broken or unsafe symlink target")
	}
	realTarget = filepath.Clean(realTarget)
	finalWriteRoot, okFinalWrite := matchingAllowedRoot(realTarget, allowedRoots)
	if !okFinalWrite {
		return "", "", fmt.Errorf("write denied: symlink target escapes workspace boundary")
	}
	if config.IsSensitiveLocalPath(realTarget) || config.IsSensitiveDir(realTarget) {
		return "", "", fmt.Errorf("write denied: symlink targets sensitive path")
	}
	rel, _ := filepath.Rel(finalWriteRoot, realTarget)
	return realTarget, filepath.ToSlash(rel), nil
}

func resolveNewWriteTarget(ancestor, candidate string, allowedRoots []string) (string, string, error) {
	realAncestor, err := filepath.EvalSymlinks(ancestor)
	if err != nil {
		return "", "", fmt.Errorf("write denied: cannot resolve parent directory: %w", err)
	}
	realAncestor = filepath.Clean(realAncestor)
	if _, okAnc := matchingAllowedRoot(realAncestor, allowedRoots); !okAnc {
		return "", "", fmt.Errorf("write denied: parent symlink escapes workspace boundary")
	}
	if config.IsSensitiveLocalPath(realAncestor) || config.IsSensitiveDir(realAncestor) {
		return "", "", fmt.Errorf("write denied: parent directory is sensitive")
	}

	relTail, err := filepath.Rel(ancestor, candidate)
	if err != nil {
		return "", "", fmt.Errorf("write denied: invalid relative target path")
	}
	finalPath := filepath.Clean(filepath.Join(realAncestor, relTail))
	finalRoot, okFinalPath := matchingAllowedRoot(finalPath, allowedRoots)
	if !okFinalPath {
		return "", "", fmt.Errorf("write denied: resolved target escapes workspace boundary")
	}
	if config.IsSensitiveLocalPath(finalPath) || config.IsSensitiveDir(finalPath) {
		return "", "", fmt.Errorf("write denied: resolved target is sensitive")
	}
	rel, _ := filepath.Rel(finalRoot, finalPath)
	return finalPath, filepath.ToSlash(rel), nil
}

func resolveWorkspaceWritePath(opts SessionOptions, rawPath string) (string, string, error) {
	wsRaw := strings.TrimSpace(opts.WorkspacePath)
	if wsRaw == "" {
		return "", "", fmt.Errorf("workspace path is not configured")
	}
	realWorkspace, err := evalExistingPath(wsRaw)
	if err != nil {
		return "", "", fmt.Errorf("workspace directory unavailable: %w", err)
	}
	cleanWorkspace, err := filepath.Abs(filepath.Clean(expandHomePath(wsRaw)))
	if err != nil {
		return "", "", fmt.Errorf("workspace path invalid: %w", err)
	}
	allowedRoots := resolveAllowedWorkspaceRoots(opts, realWorkspace)
	if err := rejectTildeInStrictSandbox(opts, rawPath); err != nil {
		return "", "", err
	}

	expanded := expandHomePath(rawPath)
	if expanded == "" {
		return "", "", fmt.Errorf("path is required")
	}
	if err := config.ValidateUnsafeWindowsPath(expanded); err != nil {
		return "", "", fmt.Errorf("access denied: unsafe path format is blocked by security policy")
	}
	var candidate string
	if filepath.IsAbs(expanded) {
		candidate = normalizeCandidateAgainstAllowedRoots(filepath.Clean(expanded), opts, cleanWorkspace, realWorkspace)
	} else {
		candidate = filepath.Clean(filepath.Join(realWorkspace, expanded))
	}

	if config.IsSensitiveLocalPath(candidate) || config.IsSensitiveDir(candidate) {
		return "", "", fmt.Errorf("write denied: sensitive path is blocked by security policy")
	}
	matchedWriteRoot, okWriteRoot := matchingAllowedRoot(candidate, allowedRoots)
	if !okWriteRoot {
		return "", "", fmt.Errorf("write denied: path is outside workspace boundary")
	}
	if candidate == matchedWriteRoot {
		return "", "", fmt.Errorf("write denied: cannot overwrite workspace root directory")
	}

	// Walk up to the nearest existing ancestor to block symlinked parent escape on newly created files.
	ancestor, err := findNearestExistingAncestor(candidate)
	if err != nil {
		return "", "", err
	}
	// If the target itself already exists, inspect it directly (including symlinks).
	var targetPath, disp string
	if ancestor == candidate {
		targetPath, disp, err = resolveExistingWriteTarget(candidate, allowedRoots)
	} else {
		targetPath, disp, err = resolveNewWriteTarget(ancestor, candidate, allowedRoots)
	}
	if err != nil {
		return "", "", err
	}
	if err := ensureWithinStrictSandboxRoot(opts, targetPath); err != nil {
		return "", "", err
	}
	return targetPath, disp, nil
}

func resolveSkillFile(skillsDir, name string) (string, error) {
	if strings.TrimSpace(skillsDir) == "" {
		return "", fmt.Errorf("skills directory is not configured")
	}
	cleanName := strings.TrimSpace(name)
	if cleanName == "" {
		return "", fmt.Errorf("skill name is required")
	}
	if strings.ContainsAny(cleanName, "/\\\x00") || strings.Contains(cleanName, "..") || cleanName == "." {
		return "", fmt.Errorf("invalid skill name %q", name)
	}
	realRoot, err := evalExistingPath(skillsDir)
	if err != nil {
		return "", fmt.Errorf("skills directory unavailable: %w", err)
	}
	target := filepath.Join(realRoot, cleanName, "SKILL.md")
	realTarget, err := filepath.EvalSymlinks(target)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return "", fmt.Errorf("skill %q not found", cleanName)
		}
		return "", fmt.Errorf("failed to resolve skill %q: %w", cleanName, err)
	}
	realTarget = filepath.Clean(realTarget)
	if !isWithinRoot(realTarget, realRoot) {
		return "", fmt.Errorf("access denied: skill symlink escapes skills directory")
	}
	return realTarget, nil
}

func formatWorkspaceDisplayPath(target, realWorkspace string) string {
	clean := filepath.Clean(target)
	if realWorkspace != "" && isWithinRoot(clean, realWorkspace) {
		if rel, err := filepath.Rel(realWorkspace, clean); err == nil && rel != "" {
			return filepath.ToSlash(rel)
		}
	}
	return filepath.ToSlash(clean)
}
