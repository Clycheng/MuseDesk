package maintenance

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

type worktreeEntry struct {
	path     string
	branch   string
	detached bool
	isMain   bool
}

// runWorktreeGC inspects (and optionally removes) stale managed git worktrees under strict 4-gate protection:
// Gate 1: non-main worktree;
// Gate 2: `git status --porcelain` 100% empty;
// Gate 3: branch merged into main with 0 unpushed commits (or detached & stale > worktreeTTLDays);
// Gate 4: path is not active in any running/registered Agent session CWD.
func (s *Scheduler) runWorktreeGC(ctx context.Context, cfg protocol.MaintenanceConfig, apply bool) protocol.MaintenanceCategoryReport {
	cat := protocol.MaintenanceCategoryReport{
		Layer:    "L1",
		ID:       "managed_worktrees",
		Label:    "过期托管 Git Worktree",
		SafeAuto: true,
		Items:    []protocol.MaintenanceItem{},
	}
	roots := s.collectWorkspaceRoots()
	if len(roots) == 0 {
		return cat
	}
	activeCWDs := s.collectActiveCWDs()
	seenCommon := map[string]bool{}
	seenWT := map[string]bool{}
	now := s.now()
	ttl := time.Duration(cfg.WorktreeTTLDays) * 24 * time.Hour

	for _, root := range roots {
		commonDir, ok := gitCommonDir(ctx, root)
		if !ok || seenCommon[commonDir] {
			continue
		}
		seenCommon[commonDir] = true
		entries := listGitWorktrees(ctx, root)
		if len(entries) <= 1 {
			continue
		}
		mainRoot := entries[0].path
		pruned := false
		for _, wt := range entries {
			cleanWT := cleanResolvedPath(wt.path)
			if seenWT[cleanWT] {
				continue
			}
			seenWT[cleanWT] = true
			if wt.isMain || cleanWT == cleanResolvedPath(mainRoot) {
				continue
			}
			item := s.evaluateWorktree(ctx, mainRoot, wt, activeCWDs, now, ttl, apply)
			cat.Items = append(cat.Items, item)
			switch item.Action {
			case "reclaimable":
				cat.ItemCount++
				cat.ReclaimableBytes += item.SizeBytes
			case "freed":
				cat.ItemCount++
				cat.FreedBytes += item.SizeBytes
				pruned = true
			case "skipped":
				cat.SkippedCount++
			}
		}
		if apply && pruned {
			_, _ = runGit(ctx, mainRoot, "worktree", "prune")
		}
	}
	return cat
}

func (s *Scheduler) evaluateWorktree(
	ctx context.Context,
	mainRoot string,
	wt worktreeEntry,
	activeCWDs []string,
	now time.Time,
	ttl time.Duration,
	apply bool,
) protocol.MaintenanceItem {
	size := DirSize(wt.path)
	// Gate 4: active session CWD protection (checked early to avoid touching active work).
	if isPathCoveredByCWDs(wt.path, activeCWDs) {
		return protocol.MaintenanceItem{
			Path: wt.path, SizeBytes: size, Action: "skipped", Reason: "active_session_cwd",
		}
	}
	// Gate 2: working tree must be 100% clean (0 modified/staged/untracked).
	statusOut, err := runGit(ctx, wt.path, "status", "--porcelain")
	if err != nil {
		return protocol.MaintenanceItem{
			Path: wt.path, SizeBytes: size, Action: "skipped", Reason: "git_status_failed",
		}
	}
	if strings.TrimSpace(statusOut) != "" {
		return protocol.MaintenanceItem{
			Path: wt.path, SizeBytes: size, Action: "skipped", Reason: "dirty_worktree",
		}
	}
	// Gate 3: branch merged into main + 0 unpushed commits (or detached & older than TTL).
	eligible, reason := checkWorktreeMergeGate(ctx, mainRoot, wt, now, ttl)
	if !eligible {
		return protocol.MaintenanceItem{
			Path: wt.path, SizeBytes: size, Action: "skipped", Reason: reason,
		}
	}
	if !apply {
		return protocol.MaintenanceItem{
			Path: wt.path, SizeBytes: size, Action: "reclaimable", Reason: reason,
		}
	}
	if _, err := runGit(ctx, mainRoot, "worktree", "remove", wt.path); err != nil {
		return protocol.MaintenanceItem{
			Path: wt.path, SizeBytes: size, Action: "skipped", Reason: "worktree_remove_failed",
		}
	}
	return protocol.MaintenanceItem{
		Path: wt.path, SizeBytes: size, Action: "freed", Reason: reason,
	}
}

func checkWorktreeMergeGate(ctx context.Context, mainRoot string, wt worktreeEntry, now time.Time, ttl time.Duration) (bool, string) {
	// Always block if upstream tracking branch has unpushed commits.
	if out, err := runGit(ctx, wt.path, "rev-list", "--count", "@{u}..HEAD"); err == nil {
		if n, convErr := strconv.Atoi(strings.TrimSpace(out)); convErr == nil && n > 0 {
			return false, "unpushed_commits"
		}
	}
	baseRef := resolveMainBranchRef(ctx, mainRoot)
	if baseRef != "" {
		if out, err := runGit(ctx, wt.path, "rev-list", "--count", baseRef+"..HEAD"); err == nil {
			if n, convErr := strconv.Atoi(strings.TrimSpace(out)); convErr == nil && n == 0 {
				return true, "merged_into_" + baseRef
			}
		}
	}
	if wt.detached && ttl > 0 {
		if commitUnix, ok := gitHeadCommitTime(ctx, wt.path); ok && now.Sub(commitUnix) >= ttl {
			return true, "detached_stale_ttl"
		}
	}
	return false, "unmerged_branch"
}

func resolveMainBranchRef(ctx context.Context, repoDir string) string {
	for _, ref := range []string{"origin/main", "main", "origin/master", "master"} {
		if _, err := runGit(ctx, repoDir, "rev-parse", "--verify", "--quiet", ref); err == nil {
			return ref
		}
	}
	return ""
}

func gitHeadCommitTime(ctx context.Context, dir string) (time.Time, bool) {
	out, err := runGit(ctx, dir, "show", "-s", "--format=%ct", "HEAD")
	if err != nil {
		return time.Time{}, false
	}
	sec, err := strconv.ParseInt(strings.TrimSpace(out), 10, 64)
	if err != nil || sec <= 0 {
		return time.Time{}, false
	}
	return time.Unix(sec, 0), true
}

func gitCommonDir(ctx context.Context, dir string) (string, bool) {
	out, err := runGit(ctx, dir, "rev-parse", "--git-common-dir")
	if err != nil {
		return "", false
	}
	raw := strings.TrimSpace(out)
	if raw == "" {
		return "", false
	}
	if !filepath.IsAbs(raw) {
		raw = filepath.Join(dir, raw)
	}
	return cleanResolvedPath(raw), true
}

func listGitWorktrees(ctx context.Context, dir string) []worktreeEntry {
	out, err := runGit(ctx, dir, "worktree", "list", "--porcelain")
	if err != nil {
		return nil
	}
	var entries []worktreeEntry
	var cur *worktreeEntry
	for _, rawLine := range strings.Split(out, "\n") {
		line := strings.TrimSpace(rawLine)
		switch {
		case strings.HasPrefix(line, "worktree "):
			if cur != nil {
				entries = append(entries, *cur)
			}
			cur = &worktreeEntry{
				path:   strings.TrimSpace(strings.TrimPrefix(line, "worktree ")),
				isMain: len(entries) == 0,
			}
		case cur != nil && strings.HasPrefix(line, "branch "):
			cur.branch = strings.TrimSpace(strings.TrimPrefix(line, "branch "))
		case cur != nil && line == "detached":
			cur.detached = true
		}
	}
	if cur != nil {
		entries = append(entries, *cur)
	}
	return entries
}

func runGit(ctx context.Context, dir string, args ...string) (string, error) {
	cmdCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(cmdCtx, "git", args...)
	cmd.Dir = dir
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return "", err
	}
	return stdout.String(), nil
}

func cleanResolvedPath(p string) string {
	clean := filepath.Clean(strings.TrimSpace(p))
	if realPath, err := filepath.EvalSymlinks(clean); err == nil {
		return filepath.Clean(realPath)
	}
	return clean
}

func isPathCoveredByCWDs(wtPath string, cwds []string) bool {
	realWT := cleanResolvedPath(wtPath)
	for _, cwd := range cwds {
		if strings.TrimSpace(cwd) == "" {
			continue
		}
		realCWD := cleanResolvedPath(cwd)
		if realCWD == realWT || isWithinDir(realWT, realCWD) || isWithinDir(realCWD, realWT) {
			return true
		}
	}
	return false
}

func (s *Scheduler) collectWorkspaceRoots() []string {
	if s.hooks.ListWorkspaceRoots == nil {
		return nil
	}
	raw := s.hooks.ListWorkspaceRoots()
	out := make([]string, 0, len(raw))
	for _, r := range raw {
		if strings.TrimSpace(r) == "" {
			continue
		}
		if info, err := os.Stat(r); err == nil && info.IsDir() {
			out = append(out, r)
		}
	}
	return out
}

func (s *Scheduler) collectActiveCWDs() []string {
	if s.hooks.ActiveCWDs == nil {
		return nil
	}
	return s.hooks.ActiveCWDs()
}
