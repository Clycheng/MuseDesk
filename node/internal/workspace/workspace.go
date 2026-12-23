package workspace

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
)

var ErrLeaseHeld = errors.New("workspace write lease is held by another agent")

// LeaseManager guarantees that at most one Agent holds write access to a given
// workspace directory at any time, preventing concurrent edit collisions.
type LeaseManager struct {
	mu      sync.Mutex
	holders map[string]string // cleanAbsPath -> agentID
}

func NewLeaseManager() *LeaseManager {
	return &LeaseManager{holders: map[string]string{}}
}

func (m *LeaseManager) Acquire(dir, agentID string) error {
	key := normalize(dir)
	m.mu.Lock()
	defer m.mu.Unlock()
	if cur, ok := m.holders[key]; ok && cur != agentID {
		return fmt.Errorf("%w (%s)", ErrLeaseHeld, cur)
	}
	m.holders[key] = agentID
	return nil
}

func (m *LeaseManager) Release(dir, agentID string) {
	key := normalize(dir)
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.holders[key] == agentID {
		delete(m.holders, key)
	}
}

func (m *LeaseManager) Holder(dir string) string {
	key := normalize(dir)
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.holders[key]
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

func runGit(ctx context.Context, dir string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, "git", args...)
	cmd.Dir = dir
	var out, errBuf bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &errBuf
	if err := cmd.Run(); err != nil {
		return "", fmt.Errorf("git %s: %w (%s)", strings.Join(args, " "), err, strings.TrimSpace(errBuf.String()))
	}
	return out.String(), nil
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
	if strings.TrimSpace(message) == "" {
		message = "chore: update via MuseDesk"
	}
	if _, err := runGit(ctx, dir, "add", "-A"); err != nil {
		return "", err
	}
	return runGit(ctx, dir, "commit", "-m", message)
}
