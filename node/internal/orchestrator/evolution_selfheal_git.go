package orchestrator

import (
	"bytes"
	"context"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"

	"github.com/musedesk/musedesk/node/internal/procguard"
)

const evoSelfHealMaxOutBytes = 32 << 10

// runManagedGit runs an allow-listed git command strictly via procguard.Start with bounded output and timeout.
func runManagedGit(ctx context.Context, dir string, args ...string) (string, error) {
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	mp, pipes, err := procguard.Start(cmd, procguard.StartOptions{WithStdout: true, WithStderr: true})
	if err != nil {
		return "", err
	}
	var buf bytes.Buffer
	var bufMu sync.Mutex
	drain := func(r io.ReadCloser) {
		if r == nil {
			return
		}
		defer func() { _ = r.Close() }()
		if chunk, _ := io.ReadAll(io.LimitReader(r, evoSelfHealMaxOutBytes)); len(chunk) > 0 {
			bufMu.Lock()
			if buf.Len() < evoSelfHealMaxOutBytes {
				buf.Write(chunk)
			}
			bufMu.Unlock()
		}
	}
	var wg sync.WaitGroup
	wg.Add(2)
	go func() { defer wg.Done(); drain(pipes.Stdout) }()
	go func() { defer wg.Done(); drain(pipes.Stderr) }()
	doneWait := make(chan error, 1)
	go func() { doneWait <- mp.Wait() }()
	var waitErr error
	select {
	case waitErr = <-doneWait:
	case <-ctx.Done():
		mp.Terminate()
		if reapErr := <-doneWait; reapErr != nil && ctx.Err() == nil {
			waitErr = reapErr
		} else {
			waitErr = ctx.Err()
		}
	}
	wg.Wait()
	return strings.TrimSpace(buf.String()), waitErr
}

func ensureSelfHealGitExclude(ctx context.Context, wsRoot string) {
	gitDir, err := runManagedGit(ctx, wsRoot, "rev-parse", "--git-common-dir")
	if err != nil || gitDir == "" {
		return
	}
	if !filepath.IsAbs(gitDir) {
		gitDir = filepath.Join(wsRoot, gitDir)
	}
	excludePath := filepath.Join(gitDir, "info", "exclude")
	existing, _ := os.ReadFile(excludePath)
	if strings.Contains(string(existing), "**/.musedesk/selfheal/") {
		return
	}
	next := strings.TrimRight(string(existing), "\n")
	if next != "" {
		next += "\n"
	}
	_ = atomicWriteEvolutionFile(excludePath, []byte(next+"**/.musedesk/selfheal/\n"))
}
