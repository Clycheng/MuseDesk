package driver

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

// TestPluginCLIHelperProcess acts as a cross-platform mock local CLI binary when
// invoked with GO_WANT_PLUGIN_HELPER=1 via os.Args[0].
func TestPluginCLIHelperProcess(t *testing.T) {
	if os.Getenv("GO_WANT_PLUGIN_HELPER") != "1" {
		return
	}
	args := os.Args
	sep := -1
	for i, a := range args {
		if a == "--" {
			sep = i
			break
		}
	}
	if sep < 0 || sep+1 >= len(args) {
		os.Exit(2)
	}
	mode := args[sep+1]
	rest := args[sep+2:]

	switch mode {
	case "version":
		fmt.Println("\x1b[32mmock-cli v2.4.1\x1b[0m")
		os.Exit(0)

	case "version_fail_secret":
		fmt.Fprintf(os.Stderr, "fatal auth failed with secret=%s and debug=%s\n", os.Getenv("MOCK_API_KEY"), os.Getenv("MOCK_DEBUG"))
		os.Exit(1)

	case "echo_stdin":
		raw, _ := io.ReadAll(os.Stdin)
		fmt.Print(string(raw))
		os.Exit(0)

	case "echo_arg":
		if len(rest) > 0 {
			fmt.Print(rest[0])
		}
		os.Exit(0)

	case "echo_file":
		if len(rest) > 0 {
			raw, err := os.ReadFile(rest[0])
			if err != nil {
				fmt.Fprintln(os.Stderr, err.Error())
				os.Exit(1)
			}
			fmt.Print(string(raw))
		}
		os.Exit(0)

	case "plain_stream_ansi_utf8":
		// Emit split UTF-8 Chinese characters + ANSI escape sequences across flushed writes.
		raw := []byte("\x1b[36m你好世界\x1b[0m，这是\x1b[1;33m流式中文输出\x1b[0m！debug=" + os.Getenv("MOCK_DEBUG"))
		// Deliberately slice mid-rune (2 bytes at a time) to verify UTF-8 boundary buffering.
		for i := 0; i < len(raw); i += 2 {
			end := i + 2
			if end > len(raw) {
				end = len(raw)
			}
			_, _ = os.Stdout.Write(raw[i:end])
			time.Sleep(5 * time.Millisecond)
		}
		os.Exit(0)

	case "jsonl_session":
		// Check if invoked in resume mode: rest = ["resume", "<session_id>"]
		if len(rest) >= 2 && rest[0] == "resume" {
			sid := rest[1]
			if os.Getenv("MOCK_RESUME_FAIL") == "1" {
				fmt.Fprintf(os.Stderr, "session expired for key=%s\n", os.Getenv("MOCK_API_KEY"))
				os.Exit(1)
			}
			_ = json.NewEncoder(os.Stdout).Encode(map[string]any{
				"session_id": sid,
				"message":    map[string]any{"content": "resumed:" + sid},
			})
			os.Exit(0)
		}
		_ = json.NewEncoder(os.Stdout).Encode(map[string]any{
			"session_id": "sess_native_7788",
			"delta":      "第一段-",
		})
		_ = json.NewEncoder(os.Stdout).Encode(map[string]any{
			"message": map[string]any{
				"content": []map[string]any{{"type": "text", "text": "第二段"}},
			},
		})
		os.Exit(0)

	case "jsonl_custom_field":
		_ = json.NewEncoder(os.Stdout).Encode(map[string]any{
			"payload": map[string]any{"chunk": map[string]any{"body": "custom-path-ok"}},
		})
		os.Exit(0)

	case "sleep_parent":
		// Spawn a sleeping grandchild process and record its PID to rest[0].
		pidFile := rest[0]
		child := exec.Command(os.Args[0], "-test.run=^TestPluginCLIHelperProcess$", "--", "sleep_child")
		child.Env = append(os.Environ(), "GO_WANT_PLUGIN_HELPER=1")
		if err := child.Start(); err != nil {
			fmt.Fprintln(os.Stderr, err.Error())
			os.Exit(1)
		}
		_ = os.WriteFile(pidFile, []byte(strconv.Itoa(child.Process.Pid)), 0o600)
		fmt.Println("ready")
		_ = os.Stdout.Sync()
		time.Sleep(30 * time.Second)
		_ = child.Wait()
		os.Exit(0)

	case "sleep_child":
		time.Sleep(30 * time.Second)
		os.Exit(0)

	case "hang_silent":
		time.Sleep(30 * time.Second)
		os.Exit(0)
	}
	os.Exit(2)
}

func collectTurnEvents(t *testing.T, sess EngineSession, timeout time.Duration) (turnID string, deltas string, completed protocol.AgentEvent, errEvs []protocol.AgentEvent) {
	t.Helper()
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	var sb strings.Builder
	for {
		select {
		case ev, ok := <-sess.Events():
			if !ok {
				t.Fatalf("events channel closed unexpectedly before turn.completed")
			}
			switch ev.Kind {
			case "turn.started":
				turnID = ev.TurnID
			case "message.delta":
				if turnID != "" && ev.TurnID != turnID {
					t.Fatalf("delta turnID mismatch: got %q want %q", ev.TurnID, turnID)
				}
				sb.WriteString(ev.Delta)
			case "error":
				errEvs = append(errEvs, ev)
			case "turn.completed":
				if turnID != "" && ev.TurnID != turnID {
					t.Fatalf("completed turnID mismatch: got %q want %q", ev.TurnID, turnID)
				}
				return turnID, sb.String(), ev, errEvs
			}
		case <-timer.C:
			t.Fatalf("timed out waiting for turn.completed (deltas so far=%q)", sb.String())
		}
	}
}

func TestPluginCLIZeroShellInjectionAllModes(t *testing.T) {
	wsDir := t.TempDir()
	tmpDir := filepath.Join(t.TempDir(), "plugin-cli")
	sentinel := filepath.Join(t.TempDir(), "pwned_sentinel")

	maliciousPrompt := fmt.Sprintf(
		"line1 `touch %s` $(touch %s); touch %s && 'quoted' \"double\"\nline2 | cat /etc/passwd",
		sentinel, sentinel, sentinel,
	)

	modes := []struct {
		name       string
		promptMode string
		args       []string
	}{
		{
			name:       "stdin",
			promptMode: config.PluginPromptModeStdin,
			args:       []string{"-test.run=^TestPluginCLIHelperProcess$", "--", "echo_stdin"},
		},
		{
			name:       "arg",
			promptMode: config.PluginPromptModeArg,
			args:       []string{"-test.run=^TestPluginCLIHelperProcess$", "--", "echo_arg", "{{prompt}}"},
		},
		{
			name:       "temp_file",
			promptMode: config.PluginPromptModeTempFile,
			args:       []string{"-test.run=^TestPluginCLIHelperProcess$", "--", "echo_file", "{{prompt_file}}"},
		},
	}

	for _, tc := range modes {
		t.Run(tc.name, func(t *testing.T) {
			cfg := config.CustomEngineConfig{
				ID:          "pcli-" + tc.name,
				DisplayName: "Mock CLI",
				Kind:        protocol.EngineKindPluginCLI,
				Provider:    "custom_cli",
				Command:     os.Args[0],
				Args:        tc.args,
				PromptMode:  tc.promptMode,
				OutputMode:  config.PluginOutputModePlainStream,
				TimeoutSec:  30,
				Enabled:     true,
				Env:         map[string]string{"GO_WANT_PLUGIN_HELPER": "1"},
			}
			drv := NewPluginCLIDriver(cfg, tmpDir)
			sess, err := drv.OpenSession(context.Background(), SessionOptions{WorkspacePath: wsDir})
			if err != nil {
				t.Fatalf("OpenSession: %v", err)
			}
			defer sess.Close()

			if err := sess.SendPrompt(context.Background(), maliciousPrompt); err != nil {
				t.Fatalf("SendPrompt: %v", err)
			}
			_, out, done, errEvs := collectTurnEvents(t, sess, 5*time.Second)
			if done.Status != "completed" || len(errEvs) != 0 {
				t.Fatalf("unexpected completion status=%q errEvs=%+v", done.Status, errEvs)
			}
			if out != maliciousPrompt {
				t.Fatalf("prompt mutated in %s mode:\ngot:  %q\nwant: %q", tc.name, out, maliciousPrompt)
			}
			if _, statErr := os.Stat(sentinel); !os.IsNotExist(statErr) {
				t.Fatalf("SECURITY VIOLATION: shell injection sentinel file created in %s mode!", tc.name)
			}
		})
	}
}

func waitDirEmpty(t *testing.T, dir string, timeout time.Duration) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for {
		entries, err := os.ReadDir(dir)
		if err == nil && len(entries) == 0 {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("expected 0 leftover temp files in %s within %v, got %d (err=%v)", dir, timeout, len(entries), err)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestPluginCLITempFileCleanup(t *testing.T) {
	wsDir := t.TempDir()
	tmpDir := filepath.Join(t.TempDir(), "plugin-cli")

	// 1. Stale temp file cleanup removes old prompt-*.txt files while leaving fresh ones alone.
	if err := os.MkdirAll(tmpDir, 0o700); err != nil {
		t.Fatalf("mkdir tmpDir: %v", err)
	}
	stalePath := filepath.Join(tmpDir, "prompt-old.txt")
	if err := os.WriteFile(stalePath, []byte("old"), 0o600); err != nil {
		t.Fatalf("write stale: %v", err)
	}
	oldTime := time.Now().Add(-2 * time.Hour)
	_ = os.Chtimes(stalePath, oldTime, oldTime)
	CleanupStalePluginTempFiles(tmpDir, time.Hour)
	if _, err := os.Stat(stalePath); !os.IsNotExist(err) {
		t.Fatalf("expected stale prompt temp file to be removed")
	}

	// 2. Normal temp_file turn removes its temp file immediately after completion.
	cfg := config.CustomEngineConfig{
		ID:          "pcli-tmp",
		DisplayName: "Tmp CLI",
		Kind:        protocol.EngineKindPluginCLI,
		Provider:    "aider",
		Command:     os.Args[0],
		Args:        []string{"-test.run=^TestPluginCLIHelperProcess$", "--", "echo_file", "{{prompt_file}}"},
		PromptMode:  config.PluginPromptModeTempFile,
		OutputMode:  config.PluginOutputModePlainStream,
		TimeoutSec:  30,
		Enabled:     true,
		Env:         map[string]string{"GO_WANT_PLUGIN_HELPER": "1"},
	}
	drv := NewPluginCLIDriver(cfg, tmpDir)
	sess, err := drv.OpenSession(context.Background(), SessionOptions{WorkspacePath: wsDir})
	if err != nil {
		t.Fatalf("OpenSession: %v", err)
	}
	defer sess.Close()
	if err := sess.SendPrompt(context.Background(), "hello temp file"); err != nil {
		t.Fatalf("SendPrompt: %v", err)
	}
	_, out, done, _ := collectTurnEvents(t, sess, 5*time.Second)
	if done.Status != "completed" || out != "hello temp file" {
		t.Fatalf("unexpected temp_file result: status=%q out=%q", done.Status, out)
	}
	waitDirEmpty(t, tmpDir, 2*time.Second)

	// 3. Interrupted temp_file turn also removes its temp file.
	pidFile := filepath.Join(t.TempDir(), "child.pid")
	cfgInt := cfg
	cfgInt.Args = []string{"-test.run=^TestPluginCLIHelperProcess$", "--", "sleep_parent", pidFile, "{{prompt_file}}"}
	drvInt := NewPluginCLIDriver(cfgInt, tmpDir)
	sessInt, err := drvInt.OpenSession(context.Background(), SessionOptions{WorkspacePath: wsDir})
	if err != nil {
		t.Fatalf("OpenSession int: %v", err)
	}
	defer sessInt.Close()
	if err := sessInt.SendPrompt(context.Background(), "interrupt me"); err != nil {
		t.Fatalf("SendPrompt int: %v", err)
	}
	// Wait briefly until process starts and writes pidFile.
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if _, err := os.Stat(pidFile); err == nil {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	_ = sessInt.Interrupt(context.Background())
	_, _, doneInt, _ := collectTurnEvents(t, sessInt, 3*time.Second)
	if doneInt.Status != "canceled" {
		t.Fatalf("expected canceled status on interrupt, got %q", doneInt.Status)
	}
	waitDirEmpty(t, tmpDir, 2*time.Second)
}

func TestPluginCLIPlainStreamAndANSIStrip(t *testing.T) {
	wsDir := t.TempDir()
	cfg := config.CustomEngineConfig{
		ID:          "pcli-ansi",
		DisplayName: "ANSI CLI",
		Kind:        protocol.EngineKindPluginCLI,
		Provider:    "kimi_cli",
		Command:     os.Args[0],
		Args:        []string{"-test.run=^TestPluginCLIHelperProcess$", "--", "plain_stream_ansi_utf8"},
		PromptMode:  config.PluginPromptModeStdin,
		OutputMode:  config.PluginOutputModePlainStream,
		TimeoutSec:  30,
		Enabled:     true,
		Env: map[string]string{
			"GO_WANT_PLUGIN_HELPER": "1",
			"MOCK_DEBUG":            "1",
		},
	}
	drv := NewPluginCLIDriver(cfg, filepath.Join(t.TempDir(), "plugin-cli"))
	sess, err := drv.OpenSession(context.Background(), SessionOptions{WorkspacePath: wsDir})
	if err != nil {
		t.Fatalf("OpenSession: %v", err)
	}
	defer sess.Close()

	if err := sess.SendPrompt(context.Background(), "go"); err != nil {
		t.Fatalf("SendPrompt: %v", err)
	}
	_, out, done, errEvs := collectTurnEvents(t, sess, 5*time.Second)
	if done.Status != "completed" || len(errEvs) != 0 {
		t.Fatalf("unexpected completion: %+v errs=%+v", done, errEvs)
	}
	if strings.Contains(out, "\x1b") || strings.Contains(out, "\uFFFD") {
		t.Fatalf("expected clean UTF-8 without ANSI or replacement chars, got %q", out)
	}
	want := "你好世界，这是流式中文输出！debug=1"
	if out != want {
		t.Fatalf("plain_stream mismatch:\ngot:  %q\nwant: %q", out, want)
	}
	// Stateless session (no resumeArgs) must mark Alive()==false after turn completion so next turn re-bootstraps 3-layer memory.
	if sess.Alive() {
		t.Fatalf("expected stateless plugin CLI session Alive()==false after turn")
	}
}

func TestPluginCLIJSONLAndResumeArgs(t *testing.T) {
	wsDir := t.TempDir()
	tmpDir := filepath.Join(t.TempDir(), "plugin-cli")

	// 1. Default JSONL parsing + session_id capture + Turn 2 resumeArgs invocation.
	cfg := config.CustomEngineConfig{
		ID:          "pcli-jsonl",
		DisplayName: "JSONL CLI",
		Kind:        protocol.EngineKindPluginCLI,
		Provider:    "custom_cli",
		Command:     os.Args[0],
		Args:        []string{"-test.run=^TestPluginCLIHelperProcess$", "--", "jsonl_session"},
		ResumeArgs:  []string{"-test.run=^TestPluginCLIHelperProcess$", "--", "jsonl_session", "resume", "{{session_id}}"},
		PromptMode:  config.PluginPromptModeStdin,
		OutputMode:  config.PluginOutputModeJSONL,
		TimeoutSec:  30,
		Enabled:     true,
		Env:         map[string]string{"GO_WANT_PLUGIN_HELPER": "1"},
	}
	drv := NewPluginCLIDriver(cfg, tmpDir)
	sess, err := drv.OpenSession(context.Background(), SessionOptions{WorkspacePath: wsDir})
	if err != nil {
		t.Fatalf("OpenSession: %v", err)
	}
	defer sess.Close()

	if err := sess.SendPrompt(context.Background(), "turn 1"); err != nil {
		t.Fatalf("SendPrompt turn 1: %v", err)
	}
	_, out1, done1, _ := collectTurnEvents(t, sess, 5*time.Second)
	if done1.Status != "completed" || out1 != "第一段-第二段" {
		t.Fatalf("turn 1 jsonl mismatch: status=%q out=%q", done1.Status, out1)
	}
	if sess.NativeID() != "sess_native_7788" || !sess.Alive() {
		t.Fatalf("expected captured nativeID=sess_native_7788 and Alive=true, got id=%q alive=%v", sess.NativeID(), sess.Alive())
	}

	// Turn 2 automatically runs ResumeArgs with {{session_id}} substituted.
	if err := sess.SendPrompt(context.Background(), "turn 2"); err != nil {
		t.Fatalf("SendPrompt turn 2: %v", err)
	}
	_, out2, done2, _ := collectTurnEvents(t, sess, 5*time.Second)
	if done2.Status != "completed" || out2 != "resumed:sess_native_7788" {
		t.Fatalf("turn 2 resume mismatch: status=%q out=%q", done2.Status, out2)
	}

	// 2. Custom jsonlTextField dot-path.
	cfgCustom := cfg
	cfgCustom.Args = []string{"-test.run=^TestPluginCLIHelperProcess$", "--", "jsonl_custom_field"}
	cfgCustom.ResumeArgs = nil
	cfgCustom.JSONLTextField = "payload.chunk.body"
	drvCustom := NewPluginCLIDriver(cfgCustom, tmpDir)
	sessC, err := drvCustom.OpenSession(context.Background(), SessionOptions{WorkspacePath: wsDir})
	if err != nil {
		t.Fatalf("OpenSession custom: %v", err)
	}
	defer sessC.Close()
	if err := sessC.SendPrompt(context.Background(), "custom"); err != nil {
		t.Fatalf("SendPrompt custom: %v", err)
	}
	_, outC, doneC, _ := collectTurnEvents(t, sessC, 5*time.Second)
	if doneC.Status != "completed" || outC != "custom-path-ok" {
		t.Fatalf("custom jsonlTextField mismatch: status=%q out=%q", doneC.Status, outC)
	}
}

func TestPluginCLIInterruptAndTimeoutKillsProcessTree(t *testing.T) {
	wsDir := t.TempDir()
	tmpDir := filepath.Join(t.TempDir(), "plugin-cli")

	t.Run("interrupt_kills_parent_and_grandchild", func(t *testing.T) {
		pidFile := filepath.Join(t.TempDir(), "grandchild_int.pid")
		cfg := config.CustomEngineConfig{
			ID:          "pcli-int",
			DisplayName: "Slow CLI",
			Kind:        protocol.EngineKindPluginCLI,
			Provider:    "custom_cli",
			Command:     os.Args[0],
			Args:        []string{"-test.run=^TestPluginCLIHelperProcess$", "--", "sleep_parent", pidFile},
			PromptMode:  config.PluginPromptModeStdin,
			OutputMode:  config.PluginOutputModePlainStream,
			TimeoutSec:  30,
			Enabled:     true,
			Env:         map[string]string{"GO_WANT_PLUGIN_HELPER": "1"},
		}
		drv := NewPluginCLIDriver(cfg, tmpDir)
		sess, err := drv.OpenSession(context.Background(), SessionOptions{WorkspacePath: wsDir})
		if err != nil {
			t.Fatalf("OpenSession: %v", err)
		}
		defer sess.Close()

		if err := sess.SendPrompt(context.Background(), "start"); err != nil {
			t.Fatalf("SendPrompt: %v", err)
		}
		var childPID int
		deadline := time.Now().Add(3 * time.Second)
		for time.Now().Before(deadline) {
			if raw, err := os.ReadFile(pidFile); err == nil {
				if p, err := strconv.Atoi(strings.TrimSpace(string(raw))); err == nil && p > 0 {
					childPID = p
					break
				}
			}
			time.Sleep(20 * time.Millisecond)
		}
		if childPID <= 0 {
			t.Fatalf("grandchild PID was never written")
		}

		startKill := time.Now()
		_ = sess.Interrupt(context.Background())
		_, _, done, _ := collectTurnEvents(t, sess, 2*time.Second)
		elapsed := time.Since(startKill)
		if done.Status != "canceled" {
			t.Fatalf("expected status=canceled, got %q", done.Status)
		}
		if elapsed > 1500*time.Millisecond {
			t.Fatalf("interrupt teardown took too long: %v", elapsed)
		}
		// Give OS brief moment to reap grandchild after pgid signal.
		reapDeadline := time.Now().Add(800 * time.Millisecond)
		for time.Now().Before(reapDeadline) {
			if !isPluginProcessAlive(childPID) {
				break
			}
			time.Sleep(30 * time.Millisecond)
		}
		if isPluginProcessAlive(childPID) {
			t.Fatalf("grandchild process %d is still alive after Interrupt()", childPID)
		}
	})

	t.Run("timeout_kills_process_tree_and_emits_error", func(t *testing.T) {
		pidFile := filepath.Join(t.TempDir(), "grandchild_to.pid")
		cfg := config.CustomEngineConfig{
			ID:          "pcli-to",
			DisplayName: "Timeout CLI",
			Kind:        protocol.EngineKindPluginCLI,
			Provider:    "custom_cli",
			Command:     os.Args[0],
			Args:        []string{"-test.run=^TestPluginCLIHelperProcess$", "--", "sleep_parent", pidFile},
			PromptMode:  config.PluginPromptModeStdin,
			OutputMode:  config.PluginOutputModePlainStream,
			// Construct directly with 1s timeout (bypassing UI 15s floor) to test timeout path quickly.
			TimeoutSec: 1,
			Enabled:    true,
			Env:        map[string]string{"GO_WANT_PLUGIN_HELPER": "1"},
		}
		drv := NewPluginCLIDriver(cfg, tmpDir)
		sess, err := drv.OpenSession(context.Background(), SessionOptions{WorkspacePath: wsDir})
		if err != nil {
			t.Fatalf("OpenSession: %v", err)
		}
		defer sess.Close()

		if err := sess.SendPrompt(context.Background(), "start"); err != nil {
			t.Fatalf("SendPrompt: %v", err)
		}
		_, _, done, errEvs := collectTurnEvents(t, sess, 4*time.Second)
		if done.Status != "failed" {
			t.Fatalf("expected failed status on timeout, got %q", done.Status)
		}
		if len(errEvs) == 0 || errEvs[0].Code != "timeout" {
			t.Fatalf("expected timeout error event, got %+v", errEvs)
		}
		if raw, err := os.ReadFile(pidFile); err == nil {
			if childPID, err := strconv.Atoi(strings.TrimSpace(string(raw))); err == nil && childPID > 0 {
				reapDeadline := time.Now().Add(800 * time.Millisecond)
				for time.Now().Before(reapDeadline) {
					if !isPluginProcessAlive(childPID) {
						break
					}
					time.Sleep(30 * time.Millisecond)
				}
				if isPluginProcessAlive(childPID) {
					t.Fatalf("grandchild process %d is still alive after timeout", childPID)
				}
			}
		}
	})
}

func TestPluginCLITestProbeAndSecretRedaction(t *testing.T) {
	// 1. Successful probe returns version + resolvedPath + latencyMs.
	res, err := TestPluginCLIEngine(context.Background(), config.CustomEngineConfig{
		ID:          "probe-ok",
		DisplayName: "Probe OK",
		Kind:        protocol.EngineKindPluginCLI,
		Command:     os.Args[0],
		VersionArgs: []string{"-test.run=^TestPluginCLIHelperProcess$", "--", "version"},
		Env:         map[string]string{"GO_WANT_PLUGIN_HELPER": "1"},
	})
	if err != nil {
		t.Fatalf("expected successful probe, got err=%v", err)
	}
	if res.Version != "mock-cli v2.4.1" || res.ResolvedPath != filepath.Clean(os.Args[0]) || res.LatencyMs < 0 {
		t.Fatalf("unexpected probe result: %+v", res)
	}

	// 2. Failing probe MUST redact private env secret while keeping benign short debug value intact.
	_, err = TestPluginCLIEngine(context.Background(), config.CustomEngineConfig{
		ID:          "probe-secret",
		DisplayName: "Probe Secret",
		Kind:        protocol.EngineKindPluginCLI,
		Command:     os.Args[0],
		VersionArgs: []string{"-test.run=^TestPluginCLIHelperProcess$", "--", "version_fail_secret"},
		Env: map[string]string{
			"GO_WANT_PLUGIN_HELPER": "1",
			"MOCK_API_KEY":          "sk-top-secret-plugin-998877",
			"MOCK_DEBUG":            "1",
		},
	})
	if err == nil {
		t.Fatalf("expected failing probe error")
	}
	if strings.Contains(err.Error(), "sk-top-secret-plugin-998877") {
		t.Fatalf("SECURITY VIOLATION: probe error leaked secret: %q", err.Error())
	}
	if !strings.Contains(err.Error(), "[REDACTED]") || !strings.Contains(err.Error(), "debug=1") {
		t.Fatalf("expected [REDACTED] and intact debug=1 in probe error, got: %q", err.Error())
	}

	// 3. Missing executable returns clear error.
	_, err = TestPluginCLIEngine(context.Background(), config.CustomEngineConfig{
		ID:          "probe-missing",
		DisplayName: "Missing",
		Kind:        protocol.EngineKindPluginCLI,
		Command:     "definitely_nonexistent_musedesk_cli_binary_xyz",
	})
	if err == nil {
		t.Fatalf("expected error for missing command")
	}
}

// TestPluginCLISendPromptCloseRace verifies CR-0303-1: concurrent SendPrompt and Close
// never triggers sync.WaitGroup Add/Wait misuse or send-on-closed-channel panic under -race.
func TestPluginCLISendPromptCloseRace(t *testing.T) {
	ws := t.TempDir()
	tmpDir := filepath.Join(t.TempDir(), "tmp")

	for i := 0; i < 20; i++ {
		drv := NewPluginCLIDriver(config.CustomEngineConfig{
			ID:          fmt.Sprintf("race-close-%d", i),
			DisplayName: "Race Close",
			Kind:        protocol.EngineKindPluginCLI,
			Command:     os.Args[0],
			Args:        []string{"-test.run=^TestPluginCLIHelperProcess$", "--", "echo_stdin"},
			PromptMode:  config.PluginPromptModeStdin,
			OutputMode:  config.PluginOutputModePlainStream,
			TimeoutSec:  15,
			Enabled:     true,
			Env:         map[string]string{"GO_WANT_PLUGIN_HELPER": "1"},
		}, tmpDir)
		sess, err := drv.OpenSession(context.Background(), SessionOptions{
			WorkspacePath: ws,
		})
		if err != nil {
			t.Fatalf("OpenSession(%d): %v", i, err)
		}

		// Drain events concurrently while racing SendPrompt and Close.
		drainDone := make(chan struct{})
		go func() {
			defer close(drainDone)
			for range sess.Events() {
			}
		}()

		var raceWG sync.WaitGroup
		raceWG.Add(2)
		go func() {
			defer raceWG.Done()
			_ = sess.SendPrompt(context.Background(), "hello concurrent race")
		}()
		go func() {
			defer raceWG.Done()
			_ = sess.Close()
		}()
		raceWG.Wait()

		select {
		case <-drainDone:
		case <-time.After(10 * time.Second):
			t.Fatalf("events channel did not close after concurrent SendPrompt+Close (iter %d)", i)
		}
	}
}

// TestPluginCLINormalExitNeverTriggersTerminate verifies CR-0303-2: normal subprocess exit
// waits for the kill watcher to exit before cancelling turnCtx, so terminatePluginCmdProcessGroup
// is NEVER invoked on an already-reaped PID.
func TestPluginCLINormalExitNeverTriggersTerminate(t *testing.T) {
	var terminateCalls atomic.Int32
	origFn := terminatePluginCmdProcessGroupFn
	terminatePluginCmdProcessGroupFn = func(cmd *exec.Cmd, done <-chan struct{}) {
		terminateCalls.Add(1)
		origFn(cmd, done)
	}
	t.Cleanup(func() {
		terminatePluginCmdProcessGroupFn = origFn
	})

	ws := t.TempDir()
	tmpDir := filepath.Join(t.TempDir(), "tmp")
	drv := NewPluginCLIDriver(config.CustomEngineConfig{
		ID:          "normal-exit-no-kill",
		DisplayName: "Normal Exit",
		Kind:        protocol.EngineKindPluginCLI,
		Command:     os.Args[0],
		Args:        []string{"-test.run=^TestPluginCLIHelperProcess$", "--", "echo_stdin"},
		PromptMode:  config.PluginPromptModeStdin,
		OutputMode:  config.PluginOutputModePlainStream,
		TimeoutSec:  15,
		Enabled:     true,
		Env:         map[string]string{"GO_WANT_PLUGIN_HELPER": "1"},
	}, tmpDir)

	const iterations = 12
	for i := 0; i < iterations; i++ {
		sess, err := drv.OpenSession(context.Background(), SessionOptions{
			WorkspacePath: ws,
		})
		if err != nil {
			t.Fatalf("OpenSession(%d): %v", i, err)
		}
		if err := sess.SendPrompt(context.Background(), fmt.Sprintf("turn-%d", i)); err != nil {
			_ = sess.Close()
			t.Fatalf("SendPrompt(%d): %v", i, err)
		}
		_, _, completed, _ := collectTurnEvents(t, sess, 10*time.Second)
		_ = sess.Close()
		if completed.Status != "completed" {
			t.Fatalf("iter %d expected completed turn, got %+v", i, completed)
		}
	}

	if got := terminateCalls.Load(); got != 0 {
		t.Fatalf("CR-0303-2 regression: terminatePluginCmdProcessGroup called %d times across %d normal exits (expected 0)", got, iterations)
	}
}

// TestPluginCLIBuildArgsSinglePassNoReexpansion verifies CR-0303-N1: literal
// {{workspace}}, {{session_id}}, and {{prompt_file}} inside user prompt text are
// NOT re-expanded in arg mode while template placeholders still expand normally.
func TestPluginCLIBuildArgsSinglePassNoReexpansion(t *testing.T) {
	literalPrompt := "Explain {{workspace}} and {{session_id}} and {{prompt_file}} verbatim"
	args := buildPluginArgs(
		[]string{"--cwd", "{{workspace}}", "--sid", "{{session_id}}", "-p", "{{prompt}}"},
		config.PluginPromptModeArg,
		literalPrompt,
		"/tmp/should-not-appear.txt",
		"/Users/secret/host/workspace",
		"sess_secret_999",
	)

	want := []string{
		"--cwd", "/Users/secret/host/workspace",
		"--sid", "sess_secret_999",
		"-p", literalPrompt,
	}
	if len(args) != len(want) {
		t.Fatalf("unexpected arg count: got=%v want=%v", args, want)
	}
	for i := range want {
		if args[i] != want[i] {
			t.Fatalf("arg[%d] mismatch: got=%q want=%q", i, args[i], want[i])
		}
	}
}

func TestPluginCLITurnWatchdogTimeoutPreservesNativeIDAndReportsCode(t *testing.T) {
	ws := t.TempDir()
	tmpDir := filepath.Join(t.TempDir(), "plugin-cli")
	cfg := config.CustomEngineConfig{
		ID:          "plugin-wd-test",
		DisplayName: "Watchdog Mock CLI",
		Kind:        protocol.EngineKindPluginCLI,
		Provider:    "custom_cli",
		Enabled:     true,
		Command:     os.Args[0],
		Args:        []string{"-test.run=^TestPluginCLIHelperProcess$", "--", "hang_silent"},
		ResumeArgs:  []string{"-test.run=^TestPluginCLIHelperProcess$", "--", "hang_silent"},
		PromptMode:  config.PluginPromptModeArg,
		OutputMode:  config.PluginOutputModePlainStream,
		TimeoutSec:  30,
		Env:         map[string]string{"GO_WANT_PLUGIN_HELPER": "1"},
	}
	drv := NewPluginCLIDriver(cfg, tmpDir)
	sess, err := drv.OpenSession(context.Background(), SessionOptions{
		WorkspacePath: ws,
		ResumeID:      "sess_keep_me",
		TurnWatchdog: &TurnWatchdogConfig{
			IdleTimeout:     80 * time.Millisecond,
			ToolIdleTimeout: 200 * time.Millisecond,
			HardTurnTimeout: 2 * time.Second,
			TickInterval:    10 * time.Millisecond,
		},
	})
	if err != nil {
		t.Fatalf("OpenSession: %v", err)
	}
	defer func() { _ = sess.Close() }()

	if err := sess.SendPrompt(context.Background(), "hang forever"); err != nil {
		t.Fatalf("SendPrompt: %v", err)
	}
	_, _, completed, errEvs := collectTurnEvents(t, sess, 3*time.Second)
	if completed.Status != "failed" {
		t.Fatalf("expected completed status=failed on watchdog timeout, got %+v", completed)
	}
	foundWD := false
	for _, ev := range errEvs {
		if ev.Code == "turn_watchdog_timeout" {
			foundWD = true
		}
	}
	if !foundWD {
		t.Fatalf("expected error event with code=turn_watchdog_timeout, got %+v", errEvs)
	}
	if got := sess.NativeID(); got != "sess_keep_me" {
		t.Fatalf("expected watchdog timeout to preserve nativeID=sess_keep_me, got %q", got)
	}
}
