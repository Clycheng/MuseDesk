package driver

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/procguard"
)

func writeFakeCLIScript(t *testing.T, dir, name, pidFile string) string {
	t.Helper()
	p := filepath.Join(dir, name)
	body := "#!/bin/sh\n" +
		"/bin/sh -c 'trap \"\" TERM; sleep 60' &\n" +
		"echo $! > \"" + pidFile + "\"\n" +
		"sleep 60\n"
	if err := os.WriteFile(p, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	return p
}

func waitForPIDFile(t *testing.T, pidFile string, errCh <-chan error) int {
	t.Helper()
	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		if raw, err := os.ReadFile(pidFile); err == nil {
			if n, convErr := strconv.Atoi(strings.TrimSpace(string(raw))); convErr == nil && n > 0 {
				return n
			}
		}
		if errCh != nil {
			select {
			case err := <-errCh:
				t.Fatalf("OpenSession returned early before grandchild started: %v", err)
			default:
			}
		}
		time.Sleep(15 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for grandchild pid file %s", pidFile)
	return 0
}

func waitPIDDead(t *testing.T, pid int) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if !procguard.IsProcessAlive(pid) {
			return
		}
		time.Sleep(15 * time.Millisecond)
	}
	t.Fatalf("PID %d leaked alive/zombie after session teardown", pid)
}

func TestBuiltinCLISessionsReapProcessTreeOnHandshakeFailAndClose(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("unix shell fake CLI integration test")
	}
	binDir := t.TempDir()

	// 1. Antigravity handshake cancel -> OpenSession fails, Close() kills & reaps child + stubborn grandchild
	agyGrandFile := filepath.Join(t.TempDir(), "agy-grand.pid")
	agyBin := writeFakeCLIScript(t, binDir, "fake-agy", agyGrandFile)
	origAgy := findAgyBinaryFn
	findAgyBinaryFn = func() string { return agyBin }
	t.Cleanup(func() { findAgyBinaryFn = origAgy })

	agyCtx, agyCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer agyCancel()
	agyErrCh := make(chan error, 1)
	go func() {
		_, err := NewAntigravityDriver().OpenSession(agyCtx, SessionOptions{WorkspacePath: t.TempDir()})
		agyErrCh <- err
	}()
	agyGrandPID := waitForPIDFile(t, agyGrandFile, agyErrCh)
	agyCancel()
	if err := <-agyErrCh; err == nil {
		t.Fatalf("expected antigravity handshake error on cancel")
	}
	waitPIDDead(t, agyGrandPID)

	// 2. Codex handshake cancel -> OpenSession fails, Close() kills & reaps child + stubborn grandchild
	codexGrandFile := filepath.Join(t.TempDir(), "codex-grand.pid")
	codexBin := writeFakeCLIScript(t, binDir, "fake-codex", codexGrandFile)
	origCodex := findCodexBinaryFn
	findCodexBinaryFn = func() string { return codexBin }
	t.Cleanup(func() { findCodexBinaryFn = origCodex })

	codexCtx, codexCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer codexCancel()
	codexErrCh := make(chan error, 1)
	go func() {
		_, err := NewCodexDriver().OpenSession(codexCtx, SessionOptions{WorkspacePath: t.TempDir()})
		codexErrCh <- err
	}()
	codexGrandPID := waitForPIDFile(t, codexGrandFile, codexErrCh)
	codexCancel()
	if err := <-codexErrCh; err == nil {
		t.Fatalf("expected codex handshake error on cancel")
	}
	waitPIDDead(t, codexGrandPID)

	// 3. Claude session OpenSession + Close() -> kills & reaps child + stubborn grandchild
	claudeGrandFile := filepath.Join(t.TempDir(), "claude-grand.pid")
	claudeBin := writeFakeCLIScript(t, binDir, "fake-claude", claudeGrandFile)
	origClaude := findClaudeBinaryFn
	findClaudeBinaryFn = func() string { return claudeBin }
	t.Cleanup(func() { findClaudeBinaryFn = origClaude })

	sess, err := NewClaudeDriver().OpenSession(context.Background(), SessionOptions{WorkspacePath: t.TempDir()})
	if err != nil {
		t.Fatalf("claude OpenSession failed: %v", err)
	}
	t.Cleanup(func() { _ = sess.Close() })
	cs := sess.(*claudeSession)
	claudeChildPID := cs.proc.PID()
	claudeGrandPID := waitForPIDFile(t, claudeGrandFile, nil)
	if err := sess.Close(); err != nil {
		t.Fatalf("claude Close failed: %v", err)
	}
	waitPIDDead(t, claudeChildPID)
	waitPIDDead(t, claudeGrandPID)
}
