package workspace

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
)

var ErrLeaseHeld = errors.New("workspace write lease is held by another agent")

type leaseEntry struct {
	holder string
	count  int
}

// LeaseManager guarantees that at most one Agent holds write access to a given
// workspace directory at any time, preventing concurrent edit collisions.
// Same-agent reentrant acquisitions increment the reference count so nested or
// concurrent turns by the same agent never prematurely release the lease.
type LeaseManager struct {
	mu      sync.Mutex
	holders map[string]*leaseEntry // cleanAbsPath -> {holder, count}
}

func NewLeaseManager() *LeaseManager {
	return &LeaseManager{holders: map[string]*leaseEntry{}}
}

func (m *LeaseManager) Acquire(dir, agentID string) error {
	key := normalize(dir)
	m.mu.Lock()
	defer m.mu.Unlock()
	if cur, ok := m.holders[key]; ok && cur != nil && cur.count > 0 {
		if cur.holder != agentID {
			return fmt.Errorf("%w (%s)", ErrLeaseHeld, cur.holder)
		}
		cur.count++
		return nil
	}
	m.holders[key] = &leaseEntry{holder: agentID, count: 1}
	return nil
}

func (m *LeaseManager) Release(dir, agentID string) {
	key := normalize(dir)
	m.mu.Lock()
	defer m.mu.Unlock()
	if cur, ok := m.holders[key]; ok && cur != nil && cur.holder == agentID {
		cur.count--
		if cur.count <= 0 {
			delete(m.holders, key)
		}
	}
}

func (m *LeaseManager) Holder(dir string) string {
	key := normalize(dir)
	m.mu.Lock()
	defer m.mu.Unlock()
	if cur, ok := m.holders[key]; ok && cur != nil && cur.count > 0 {
		return cur.holder
	}
	return ""
}

func (m *LeaseManager) Count(dir string) int {
	key := normalize(dir)
	m.mu.Lock()
	defer m.mu.Unlock()
	if cur, ok := m.holders[key]; ok && cur != nil && cur.count > 0 {
		return cur.count
	}
	return 0
}

func normalize(dir string) string {
	abs, err := filepath.Abs(dir)
	if err != nil {
		return filepath.Clean(dir)
	}
	return abs
}

type DiffSummary struct {
	Branch       string   `json:"branch"`
	ChangedFiles []string `json:"changedFiles"`
	DiffText     string   `json:"diffText"`
}

func runGitWithEnv(ctx context.Context, dir string, extraEnv []string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, "git", args...)
	cmd.Dir = dir
	if len(extraEnv) > 0 {
		cmd.Env = append(os.Environ(), extraEnv...)
	}
	var out, errBuf bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &errBuf
	if err := cmd.Run(); err != nil {
		return "", fmt.Errorf("git %s: %w (%s)", strings.Join(args, " "), err, strings.TrimSpace(errBuf.String()))
	}
	return out.String(), nil
}

func runGit(ctx context.Context, dir string, args ...string) (string, error) {
	return runGitWithEnv(ctx, dir, nil, args...)
}

func InspectDiff(ctx context.Context, dir string) (*DiffSummary, error) {
	branch, err := runGit(ctx, dir, "rev-parse", "--abbrev-ref", "HEAD")
	if err != nil {
		return &DiffSummary{Branch: "none"}, nil
	}
	statusOut, _ := runGit(ctx, dir, "status", "--porcelain")
	var files []string
	for _, line := range strings.Split(statusOut, "\n") {
		line = strings.TrimRight(line, "\r")
		if len(line) > 3 {
			files = append(files, strings.TrimSpace(line[3:]))
		}
	}
	diffOut, _ := runGit(ctx, dir, "diff", "HEAD")
	if len(diffOut) > 64*1024 {
		diffOut = diffOut[:64*1024] + "\n... (diff truncated at 64 KiB)"
	}
	return &DiffSummary{
		Branch:       strings.TrimSpace(branch),
		ChangedFiles: files,
		DiffText:     diffOut,
	}, nil
}

func CommitAll(ctx context.Context, dir, message string) (string, error) {
	return CommitAllWithIdentity(ctx, dir, message, "", "")
}

// CommitAllWithIdentity stages and commits changes in dir, enforcing the workspace's
// configured Git author name and email when provided to prevent cross-account commits.
func CommitAllWithIdentity(ctx context.Context, dir, message, authorName, authorEmail string) (string, error) {
	if strings.TrimSpace(message) == "" {
		message = "chore: update via MuseDesk"
	}
	if _, err := runGit(ctx, dir, "add", "-A"); err != nil {
		return "", err
	}
	args := make([]string, 0, 8)
	var extraEnv []string
	if n := strings.TrimSpace(authorName); n != "" {
		args = append(args, "-c", "user.name="+n)
		extraEnv = append(extraEnv, "GIT_AUTHOR_NAME="+n, "GIT_COMMITTER_NAME="+n)
	}
	if e := strings.TrimSpace(authorEmail); e != "" {
		args = append(args, "-c", "user.email="+e)
		extraEnv = append(extraEnv, "GIT_AUTHOR_EMAIL="+e, "GIT_COMMITTER_EMAIL="+e)
	}
	args = append(args, "commit", "-m", message)
	return runGitWithEnv(ctx, dir, extraEnv, args...)
}
