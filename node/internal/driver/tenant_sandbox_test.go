package driver

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestTenantSandbox_ShellHiddenAndBlockedPerSession(t *testing.T) {
	normalDefs := filterSessionToolDefs(SessionOptions{}, builtinAPIToolDefs(protocol.PermissionAuto, true, true, false))
	hasRunCmdNormal := false
	for _, d := range normalDefs {
		if d.Name == "run_command" {
			hasRunCmdNormal = true
		}
	}
	if !hasRunCmdNormal {
		t.Fatalf("expected normal host session to include run_command")
	}

	tenantOpts := SessionOptions{
		DisableShell:      true,
		StrictSandboxRoot: t.TempDir(),
		IsolatedTenantID:  "t_alice_1001",
		Permission:        protocol.PermissionAuto,
	}
	tenantDefs := filterSessionToolDefs(tenantOpts, builtinAPIToolDefs(protocol.PermissionAuto, true, true, false))
	for _, d := range tenantDefs {
		if d.Name == "run_command" {
			t.Fatalf("run_command MUST be stripped from isolated tenant tool definitions")
		}
	}
	if err := checkSessionRunCommand(tenantOpts); err == nil {
		t.Fatalf("expected checkSessionRunCommand to reject isolated tenant session")
	}

	// Second-line defense: even invoking toolRunCommand directly on apiSession MUST fail.
	sess := &apiSession{opts: tenantOpts}
	if _, err := sess.toolRunCommand(context.Background(), "turn-1", map[string]any{"command": "id"}); err == nil {
		t.Fatalf("expected direct toolRunCommand call to fail in isolated tenant session")
	}

	// System instruction must not advertise run_command in isolated sandbox.
	instr := buildAPIToolsSystemInstruction(tenantOpts)
	if strings.Contains(instr, "`run_command`") {
		t.Fatalf("expected system instruction to omit run_command when shell disabled, got: %s", instr)
	}
}

func TestTenantSandbox_StrictRootBlocksTildeEscapeSymlinksAndHostAttachments(t *testing.T) {
	base := t.TempDir()
	hostSecretDir := filepath.Join(base, "host_secret")
	tenantRoot := filepath.Join(base, "tenants", "t_alice_1001")
	tenantWS := filepath.Join(tenantRoot, "workspaces", "proj")
	tenantAtt := filepath.Join(tenantRoot, "attachments")
	hostAtt := filepath.Join(base, "host_attachments")
	for _, d := range []string{hostSecretDir, tenantWS, tenantAtt, hostAtt} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	hostSecretFile := filepath.Join(hostSecretDir, "secret.txt")
	if err := os.WriteFile(hostSecretFile, []byte("HOST_SECRET_CANARY"), 0o600); err != nil {
		t.Fatal(err)
	}
	hostAttFile := filepath.Join(hostAtt, "host_note.txt")
	if err := os.WriteFile(hostAttFile, []byte("HOST_ATT_CANARY"), 0o600); err != nil {
		t.Fatal(err)
	}
	tenantInsideFile := filepath.Join(tenantWS, "ok.txt")
	if err := os.WriteFile(tenantInsideFile, []byte("TENANT_OK"), 0o600); err != nil {
		t.Fatal(err)
	}
	tenantAttFile := filepath.Join(tenantAtt, "att.txt")
	if err := os.WriteFile(tenantAttFile, []byte("TENANT_ATT_OK"), 0o600); err != nil {
		t.Fatal(err)
	}

	// Create symlink inside tenant workspace pointing to host secret file & host secret dir.
	symlinkFile := filepath.Join(tenantWS, "escape_file.txt")
	if err := os.Symlink(hostSecretFile, symlinkFile); err != nil {
		t.Fatal(err)
	}
	symlinkDir := filepath.Join(tenantWS, "escape_dir")
	if err := os.Symlink(hostSecretDir, symlinkDir); err != nil {
		t.Fatal(err)
	}

	opts := SessionOptions{
		WorkspacePath:     tenantWS,
		AllowedRoots:      []string{tenantWS, hostSecretDir}, // hostSecretDir MUST be filtered out!
		ExtraDirs:         []string{hostAtt},                 // host ExtraDirs MUST be ignored!
		AttachmentsDir:    tenantAtt,
		StrictSandboxRoot: tenantRoot,
		IsolatedTenantID:  "t_alice_1001",
		DisableShell:      true,
	}

	// Allowed: in-tenant file & in-tenant attachment.
	if _, _, err := resolveWorkspaceReadPath(opts, "ok.txt", false, true); err != nil {
		t.Fatalf("expected in-tenant file read allowed, got %v", err)
	}
	if _, _, err := resolveWorkspaceReadPath(opts, tenantAttFile, false, true); err != nil {
		t.Fatalf("expected in-tenant attachment read allowed, got %v", err)
	}
	if _, _, err := resolveWorkspaceWritePath(opts, "sub/new.txt"); err != nil {
		t.Fatalf("expected in-tenant write allowed, got %v", err)
	}

	// Blocked reads: ~, .., absolute host path, symlink to host file, symlinked dir, host attachment.
	for _, bad := range []string{
		"~",
		"~/.ssh/id_rsa",
		"../../../host_secret/secret.txt",
		hostSecretFile,
		"escape_file.txt",
		"escape_dir/secret.txt",
		hostAttFile,
	} {
		if got, _, err := resolveWorkspaceReadPath(opts, bad, false, true); err == nil {
			t.Fatalf("SECURITY BREACH: expected read %q blocked, resolved to %q", bad, got)
		}
	}

	// Blocked writes: ~, .., host path, symlink file, new file inside symlinked host dir.
	for _, bad := range []string{
		"~/pwn.txt",
		"../../../host_secret/pwn.txt",
		filepath.Join(hostSecretDir, "pwn.txt"),
		"escape_file.txt",
		"escape_dir/pwn_new.txt",
	} {
		if got, _, err := resolveWorkspaceWritePath(opts, bad); err == nil {
			t.Fatalf("SECURITY BREACH: expected write %q blocked, resolved to %q", bad, got)
		}
	}

	// Host AttachmentsDir outside StrictSandboxRoot MUST also be rejected.
	badAttOpts := opts
	badAttOpts.AttachmentsDir = hostAtt
	if got, _, err := resolveWorkspaceReadPath(badAttOpts, hostAttFile, false, true); err == nil {
		t.Fatalf("SECURITY BREACH: host attachment dir outside StrictSandboxRoot resolved to %q", got)
	}
}
