package driver

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestCloudSandboxModeBlocksRunCommandDeclarationAndExecution(t *testing.T) {
	sandboxRoot := t.TempDir()
	wsDir := filepath.Join(sandboxRoot, "proj-a")
	if err := os.MkdirAll(wsDir, 0o755); err != nil {
		t.Fatalf("mkdir ws: %v", err)
	}
	t.Setenv("CLOUD_SANDBOX_MODE", "1")
	t.Setenv("MUSEDESK_CLOUD_WORKSPACE_ROOT", sandboxRoot)

	defs := builtinAPIToolDefs(protocol.PermissionAuto, true, true, true)
	for _, d := range defs {
		if d.Name == "run_command" {
			t.Fatalf("expected run_command tool to be stripped in CLOUD_SANDBOX_MODE=1")
		}
	}

	s := &apiSession{
		cfg:     config.CustomEngineConfig{ID: "cloud_gw", Kind: protocol.EngineKindAPIOpenAI},
		opts:    SessionOptions{WorkspacePath: wsDir, Permission: protocol.PermissionAuto},
		events:  make(chan protocol.AgentEvent, 16),
		baseCtx: context.Background(),
	}
	out, ok := s.executeToolCall(context.Background(), "turn_1", apiToolCall{
		ID:        "tc_1",
		Name:      "run_command",
		Arguments: `{"command":"id"}`,
	})
	if ok {
		t.Fatalf("expected run_command execution to fail in CLOUD_SANDBOX_MODE=1, got ok output=%q", out)
	}
	if !strings.Contains(strings.ToLower(out), "cloud sandbox") {
		t.Fatalf("expected cloud sandbox denial message, got %q", out)
	}
}

func TestCloudSandboxModeBlocksFilesystemAndSymlinkEscape(t *testing.T) {
	sandboxRoot := t.TempDir()
	wsDir := filepath.Join(sandboxRoot, "tenant-a")
	if err := os.MkdirAll(wsDir, 0o755); err != nil {
		t.Fatalf("mkdir ws: %v", err)
	}
	insideFile := filepath.Join(wsDir, "notes.md")
	if err := os.WriteFile(insideFile, []byte("hello cloud"), 0o644); err != nil {
		t.Fatalf("write inside file: %v", err)
	}

	outsideDir := t.TempDir()
	outsideSecret := filepath.Join(outsideDir, "config.json")
	if err := os.WriteFile(outsideSecret, []byte(`{"deviceToken":"secret"}`), 0o600); err != nil {
		t.Fatalf("write outside file: %v", err)
	}
	escapeLink := filepath.Join(wsDir, "leak.txt")
	if err := os.Symlink(outsideSecret, escapeLink); err != nil {
		t.Fatalf("symlink: %v", err)
	}

	t.Setenv("CLOUD_SANDBOX_MODE", "1")
	t.Setenv("MUSEDESK_CLOUD_WORKSPACE_ROOT", sandboxRoot)

	opts := SessionOptions{
		WorkspacePath:  wsDir,
		AllowedRoots:   []string{outsideDir, "/etc"},
		AttachmentsDir: outsideDir,
	}

	// Legitimate file inside /tenant/workspaces succeeds.
	if p, _, err := resolveWorkspaceReadPath(opts, "notes.md", false, true); err != nil || !strings.HasSuffix(p, "notes.md") {
		t.Fatalf("expected in-sandbox read to succeed, got p=%q err=%v", p, err)
	}

	// Forbidden system paths, outside allowed roots, and symlink escapes must all be rejected.
	blockedTargets := []string{
		"/etc/passwd",
		"/proc/self/environ",
		"/var/lib/musedesk/config.json",
		outsideSecret,
		"leak.txt",
	}
	for _, target := range blockedTargets {
		if p, _, err := resolveWorkspaceReadPath(opts, target, false, true); err == nil {
			t.Fatalf("expected read of %q to be denied in CLOUD_SANDBOX_MODE=1, got %q", target, p)
		}
		if p, _, err := resolveWorkspaceWritePath(opts, target); err == nil {
			t.Fatalf("expected write to %q to be denied in CLOUD_SANDBOX_MODE=1, got %q", target, p)
		}
	}

	// Empty-root fs_list/fs_search against an outside workspace path must also be denied.
	outsideOpts := SessionOptions{WorkspacePath: outsideDir}
	if p, _, err := resolveWorkspaceReadPath(outsideOpts, "", true, false); err == nil {
		t.Fatalf("expected empty-root read of outside workspace %q to be denied, got %q", outsideDir, p)
	}
}

func TestCloudSandboxHTTP402NoRetryAndPropagatesExactCode(t *testing.T) {
	cases := []struct {
		name     string
		body     string
		wantCode string
	}{
		{
			name:     "quota_exhausted",
			body:     `{"code":"cloud_quota_exhausted","message":"seat budget limit reached"}`,
			wantCode: ErrCodeCloudQuotaExhausted,
		},
		{
			name:     "seat_expired",
			body:     `{"error":"cloud_seat_expired","message":"trial expired"}`,
			wantCode: ErrCodeCloudSeatExpired,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var hits atomic.Int32
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				hits.Add(1)
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusPaymentRequired)
				_, _ = w.Write([]byte(tc.body))
			}))
			defer srv.Close()

			drv := NewAPIEngineDriver(config.CustomEngineConfig{
				ID:      "cloud_gw",
				Kind:    protocol.EngineKindAPIOpenAI,
				BaseURL: srv.URL,
				Model:   "deepseek-chat",
				APIKey:  "proxy_tok_123",
				Enabled: true,
			})
			sess, err := drv.OpenSession(context.Background(), SessionOptions{WorkspacePath: t.TempDir()})
			if err != nil {
				t.Fatalf("StartSession: %v", err)
			}
			defer func() { _ = sess.Close() }()

			if err := sess.SendPrompt(context.Background(), "hello"); err != nil {
				t.Fatalf("SendPrompt: %v", err)
			}

			var gotErrEv *protocol.AgentEvent
			deadline := time.After(5 * time.Second)
		loop:
			for {
				select {
				case ev := <-sess.Events():
					if ev.Kind == "error" {
						cp := ev
						gotErrEv = &cp
					}
					if ev.Kind == "turn.completed" {
						break loop
					}
				case <-deadline:
					t.Fatal("timed out waiting for HTTP 402 turn completion")
				}
			}

			if hits.Load() != 1 {
				t.Fatalf("expected zero retries on HTTP 402 (1 request), got %d", hits.Load())
			}
			if gotErrEv == nil {
				t.Fatalf("expected error event on HTTP 402")
			}
			if gotErrEv.Code != tc.wantCode {
				t.Fatalf("expected error code %q, got %q (msg=%q)", tc.wantCode, gotErrEv.Code, gotErrEv.Message)
			}
		})
	}
}
