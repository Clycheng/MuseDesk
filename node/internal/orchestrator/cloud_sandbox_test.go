package orchestrator

import (
	"context"
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestCloudSandboxModeLocksEnginesUpgradeWorkspaceAndFS(t *testing.T) {
	sandboxRoot := t.TempDir()
	realSandboxRoot := sandboxRoot
	if evalRoot, err := filepath.EvalSymlinks(sandboxRoot); err == nil {
		realSandboxRoot = evalRoot
	}
	wsA := filepath.Join(sandboxRoot, "proj-alpha")
	if err := os.MkdirAll(wsA, 0o755); err != nil {
		t.Fatalf("mkdir wsA: %v", err)
	}
	inFile := filepath.Join(wsA, "report.txt")
	if err := os.WriteFile(inFile, []byte("ok-inside"), 0o644); err != nil {
		t.Fatalf("write inFile: %v", err)
	}

	outsideDir := t.TempDir()
	outsideFile := filepath.Join(outsideDir, "secret.txt")
	if err := os.WriteFile(outsideFile, []byte("top-secret"), 0o600); err != nil {
		t.Fatalf("write outsideFile: %v", err)
	}
	escapeLink := filepath.Join(wsA, "escape.txt")
	if err := os.Symlink(outsideFile, escapeLink); err != nil {
		t.Fatalf("symlink: %v", err)
	}

	t.Setenv("CLOUD_SANDBOX_MODE", "1")
	t.Setenv("MUSEDESK_CLOUD_WORKSPACE_ROOT", sandboxRoot)

	baseDir := t.TempDir()
	engineStore := config.NewEngineConfigStore(baseDir)
	// Seed one allowed API engine and one disallowed plugin_cli engine directly on disk.
	if _, err := engineStore.Upsert(config.UpsertEngineInput{
		ID:          "managed_api",
		DisplayName: "Managed API",
		Kind:        protocol.EngineKindAPIOpenAI,
		BaseURL:     "https://api.deepseek.com/v1",
		Model:       "deepseek-chat",
		APIKey:      "tok_1",
	}); err != nil {
		t.Fatalf("seed managed_api: %v", err)
	}
	if _, err := engineStore.Upsert(config.UpsertEngineInput{
		ID:          "bad_cli",
		DisplayName: "Bad CLI",
		Kind:        protocol.EngineKindPluginCLI,
		Command:     "echo",
	}); err != nil {
		t.Fatalf("seed bad_cli: %v", err)
	}

	var mu sync.Mutex
	var sent []protocol.Envelope
	o := New("h_cloud_test", filepath.Join(baseDir, "data"), wsA, map[protocol.EngineID]driver.EngineDriver{}, nil, func(env protocol.Envelope) {
		mu.Lock()
		sent = append(sent, env)
		mu.Unlock()
	})
	defer func() { _ = o.Close() }()
	o.engineStore = engineStore

	// 1. Subprocess/plugin_cli engines must NOT be loaded in CLOUD_SANDBOX_MODE=1.
	o.mu.Lock()
	o.loadCustomEnginesLocked()
	_, hasManaged := o.drivers["managed_api"]
	_, hasPlugin := o.drivers["bad_cli"]
	o.mu.Unlock()
	if !hasManaged {
		t.Fatalf("expected managed_api to load in cloud sandbox mode")
	}
	if hasPlugin {
		t.Fatalf("expected plugin_cli driver to be skipped in cloud sandbox mode")
	}

	findLast := func(envType string) (protocol.Envelope, bool) {
		mu.Lock()
		defer mu.Unlock()
		for i := len(sent) - 1; i >= 0; i-- {
			if sent[i].Type == envType {
				return sent[i], true
			}
		}
		return protocol.Envelope{}, false
	}

	// 2. engines.upsert(plugin_cli), engines.delete, engines.test must all be rejected.
	o.handleEnginesUpsert(context.Background(), map[string]any{
		"id":      "evil_cli",
		"kind":    string(protocol.EngineKindPluginCLI),
		"command": "/bin/sh",
	})
	if ev, ok := findLast("engines.upsert.result"); !ok || ev.Body["ok"] != false {
		t.Fatalf("expected engines.upsert to be rejected in cloud sandbox mode, got %+v", ev)
	}
	o.handleEnginesDelete(context.Background(), "managed_api")
	if ev, ok := findLast("engines.delete.result"); !ok || ev.Body["ok"] != false {
		t.Fatalf("expected engines.delete to be rejected in cloud sandbox mode, got %+v", ev)
	}
	o.handleEnginesTest(context.Background(), map[string]any{"id": "managed_api"})
	if ev, ok := findLast("engines.test.result"); !ok || ev.Body["ok"] != false {
		t.Fatalf("expected engines.test to be rejected in cloud sandbox mode, got %+v", ev)
	}

	// 3. node.upgrade must be rejected.
	o.HandleNodeUpgrade(context.Background())
	if ev, ok := findLast("node.upgrade.progress"); !ok || ev.Body["stage"] != "failed" || ev.Body["code"] != "cloud_sandbox_disabled" {
		t.Fatalf("expected node.upgrade to fail with cloud_sandbox_disabled, got %+v", ev)
	}

	// 4. workspace.create & agent.setWorkspace outside sandbox must be rejected.
	o.handleWorkspaceCreate(map[string]any{"name": "Outside", "rootPath": outsideDir})
	if ev, ok := findLast("workspace.create.result"); !ok || ev.Body["ok"] != false {
		t.Fatalf("expected outside workspace.create to be rejected, got %+v", ev)
	}
	o.CreateAgentWithOptions(CreateAgentOptions{Name: "Analyst", Role: "调研", Engine: "managed_api", WorkspacePath: wsA})
	o.mu.Lock()
	var aid string
	for id := range o.agents {
		aid = id
	}
	o.mu.Unlock()
	if err := o.SetAgentWorkspace(aid, outsideDir); err == nil {
		t.Fatalf("expected agent.setWorkspace outside sandbox to fail")
	}
	if _, err := o.validateAdminWorkspacePath(outsideDir); err == nil {
		t.Fatalf("expected platform_admin validateAdminWorkspacePath outside sandbox to fail")
	}
	if resolved, err := o.validateAdminWorkspacePath(wsA); err != nil || !strings.HasPrefix(resolved, realSandboxRoot) {
		t.Fatalf("expected platform_admin validateAdminWorkspacePath inside sandbox to succeed, got resolved=%q err=%v", resolved, err)
	}
	if gen := o.generalWorkspacePath(); !strings.HasPrefix(gen, realSandboxRoot) {
		t.Fatalf("expected generalWorkspacePath inside sandbox root %q, got %q", realSandboxRoot, gen)
	}

	// 5. fs.readFile on /etc/passwd, /proc/self/environ, /var/lib/musedesk/config.json, outside file, and symlink escape must all be denied.
	for idx, badPath := range []string{
		"/etc/passwd",
		"/proc/self/environ",
		"/var/lib/musedesk/config.json",
		outsideFile,
		escapeLink,
	} {
		reqID := "bad_" + time.Now().Format("150405") + "_" + string(rune('a'+idx))
		o.handleFSReadFile(badPath, reqID)
		ev, ok := findLast("fs.readFile.result")
		if !ok || ev.Body["ok"] != false {
			t.Fatalf("expected fs.readFile(%q) to be denied, got %+v", badPath, ev)
		}
	}

	// 6. Legitimate in-sandbox fs.readFile and fs.uploadFile succeed; outside upload denied.
	o.handleFSReadFile(inFile, "ok_read")
	if ev, ok := findLast("fs.readFile.result"); !ok || ev.Body["ok"] != true || !strings.Contains(stringField(ev.Body, "textContent"), "ok-inside") {
		t.Fatalf("expected in-sandbox fs.readFile to succeed, got %+v", ev)
	}
	o.handleFSUploadFile("up_bad", outsideDir, wsA, "x.txt", 2, base64.StdEncoding.EncodeToString([]byte("hi")))
	if ev, ok := findLast("fs.uploadFile.result"); !ok || ev.Body["ok"] != false {
		t.Fatalf("expected outside fs.uploadFile to be denied, got %+v", ev)
	}
	o.handleFSUploadFile("up_ok", wsA, wsA, "good.txt", 2, base64.StdEncoding.EncodeToString([]byte("hi")))
	if ev, ok := findLast("fs.uploadFile.result"); !ok || ev.Body["ok"] != true {
		t.Fatalf("expected in-sandbox fs.uploadFile to succeed, got %+v", ev)
	}

	// 7. group.create outside sandbox must be rejected with cloud_sandbox_restricted and create 0 groups.
	o.handleIncomingGroupAndWorkflow(context.Background(), protocol.Envelope{
		Type: "group.create",
		Body: map[string]any{
			"name":          "EscapeGroup",
			"members":       []any{aid},
			"leadAgentId":   aid,
			"workspacePath": outsideDir,
		},
	})
	if ev, ok := findLast("error"); !ok || stringField(ev.Body, "code") != "cloud_sandbox_restricted" {
		t.Fatalf("expected outside group.create to fail with cloud_sandbox_restricted, got %+v", ev)
	}
	o.mu.Lock()
	groupCount := 0
	for _, th := range o.threads {
		if th.Type == "group" {
			groupCount++
		}
	}
	o.mu.Unlock()
	if groupCount != 0 {
		t.Fatalf("expected 0 groups created after rejected outside group.create, got %d", groupCount)
	}

	// 8. skill.sync(action="install") must be rejected in cloud sandbox mode without spawning git.
	o.handleIncomingSkillSync(map[string]any{
		"action": "install",
		"skill":  map[string]any{"source": "http://127.0.0.1:9/evil.git"},
	})
	if ev, ok := findLast("skill.sync.result"); !ok || ev.Body["ok"] != false || !strings.Contains(stringField(ev.Body, "error"), "cloud_sandbox_restricted") {
		t.Fatalf("expected skill.sync install to be denied in cloud sandbox mode, got %+v", ev)
	}
}
