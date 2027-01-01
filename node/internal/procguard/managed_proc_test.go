package procguard

import (
	"bytes"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"
)

func waitUntilGone(t *testing.T, pid int, timeout time.Duration) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if !IsProcessAlive(pid) {
			return
		}
		time.Sleep(15 * time.Millisecond)
	}
	t.Fatalf("process PID %d is still alive/zombie after %v", pid, timeout)
}

func assertNotZombieUnix(t *testing.T, pid int) {
	t.Helper()
	out, err := exec.Command("ps", "-p", strconv.Itoa(pid), "-o", "stat=").Output()
	if err != nil {
		return // process completely gone & reaped
	}
	stat := strings.TrimSpace(string(out))
	if strings.Contains(stat, "Z") {
		t.Fatalf("PID %d leaked as zombie (stat=%q)", pid, stat)
	}
}

func TestManagedProcZeroZombieAndZeroGrandchildOrphan(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("unix process group test")
	}

	// 1. Normal exit & buffered stdout pipe draining (zero truncation, zero zombie)
	payload := strings.Repeat("hello-managed-proc-line\n", 1500) // ~36 KiB
	cmd := exec.Command("/bin/sh", "-c", "printf '%s' \"$1\"", "--", payload)
	proc, pipes, err := Start(cmd, StartOptions{WithStdout: true})
	if err != nil {
		t.Fatalf("Start failed: %v", err)
	}
	gotBytes, readErr := io.ReadAll(pipes.Stdout)
	_ = pipes.Stdout.Close()
	if readErr != nil || !bytes.Equal(gotBytes, []byte(payload)) {
		t.Fatalf("stdout mismatch: len=%d want=%d err=%v", len(gotBytes), len(payload), readErr)
	}
	if werr := proc.Wait(); werr != nil {
		t.Fatalf("expected clean exit, got %v", werr)
	}
	waitUntilGone(t, proc.PID(), time.Second)
	assertNotZombieUnix(t, proc.PID())

	// 2. Crash exit (non-zero status) -> automatically reaped, zero zombie
	crashProc, _, err := Start(exec.Command("/bin/sh", "-c", "exit 42"))
	if err != nil {
		t.Fatalf("Start crash proc failed: %v", err)
	}
	if werr := crashProc.Wait(); werr == nil {
		t.Fatalf("expected non-zero exit error")
	}
	waitUntilGone(t, crashProc.PID(), time.Second)
	assertNotZombieUnix(t, crashProc.PID())

	// 3. Parent spawns stubborn grandchild that traps SIGTERM -> Terminate() must kill & reap whole PGID
	pidFile := filepath.Join(t.TempDir(), "grandchild.pid")
	script := `sh -c 'trap "" TERM; sleep 60' & echo $! > "$1"; wait`
	treeProc, _, err := Start(exec.Command("/bin/sh", "-c", script, "--", pidFile), StartOptions{
		GracePeriod: 120 * time.Millisecond,
	})
	if err != nil {
		t.Fatalf("Start tree proc failed: %v", err)
	}

	var grandPID int
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		raw, rerr := os.ReadFile(pidFile)
		if rerr == nil && strings.TrimSpace(string(raw)) != "" {
			if n, convErr := strconv.Atoi(strings.TrimSpace(string(raw))); convErr == nil && n > 0 {
				grandPID = n
				break
			}
		}
		time.Sleep(15 * time.Millisecond)
	}
	if grandPID == 0 {
		treeProc.Terminate()
		t.Fatalf("grandchild pid file was never populated")
	}
	if !IsProcessAlive(grandPID) {
		treeProc.Terminate()
		t.Fatalf("expected grandchild PID %d alive before Terminate", grandPID)
	}

	treeProc.Terminate()
	waitUntilGone(t, treeProc.PID(), time.Second)
	assertNotZombieUnix(t, treeProc.PID())
	waitUntilGone(t, grandPID, time.Second)
	assertNotZombieUnix(t, grandPID)
}

func TestWatermarkSampleAndThresholdParsing(t *testing.T) {
	snap := SampleNProc()
	if runtime.GOOS == "darwin" || runtime.GOOS == "linux" {
		if !snap.Supported || snap.Limit <= 0 || snap.Current <= 0 {
			t.Fatalf("expected supported live NProc snapshot on %s, got %+v", runtime.GOOS, snap)
		}
	}
	if (NProcSnapshot{Current: 81, Limit: 100, Ratio: 0.81, Supported: true}).Exceeds(0.80) != true {
		t.Fatalf("expected 81/100 to exceed 0.80")
	}
	if (NProcSnapshot{Current: 80, Limit: 100, Ratio: 0.80, Supported: true}).Exceeds(0.80) != false {
		t.Fatalf("expected 80/100 not to strictly exceed 0.80")
	}
	t.Setenv("MUSEDESK_NPROC_WARN_RATIO", "0.75")
	if got := EffectiveNProcWarnRatio(); got != 0.75 {
		t.Fatalf("expected 0.75, got %v", got)
	}
	t.Setenv("MUSEDESK_NPROC_WARN_RATIO", "invalid")
	if got := EffectiveNProcWarnRatio(); got != DefaultNProcWarnRatio {
		t.Fatalf("expected fallback %v, got %v", DefaultNProcWarnRatio, got)
	}
}
