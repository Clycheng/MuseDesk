package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/diagnostics"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestDoctorExportStdoutAnd0600FileRedactsAllSentinels(t *testing.T) {
	homeDir := t.TempDir()
	t.Setenv("MUSEDESK_HOME", homeDir)

	// Seed node.json with sensitive tokens & URL userinfo.
	cfg := &config.NodeConfig{
		ServerURL:        "https://admin:pass@musedesk.cc/ws/host?token=CLI_DEV_TOKEN_SECRET_9999",
		HostID:           "hst_cli_diag",
		DeviceToken:      "CLI_DEV_TOKEN_SECRET_9999",
		HostName:         "test-host",
		PublicKeyHex:     "ed25519:pub",
		PrivateKeyHex:    "CLI_PRIVATE_KEY_SECRET_7777",
		DefaultWorkspace: homeDir,
	}
	if err := config.Save(cfg); err != nil {
		t.Fatalf("config.Save: %v", err)
	}

	// Seed engines.json with API key & plugin CLI env secret.
	engStore := config.NewEngineConfigStore(homeDir)
	enabled := true
	if _, err := engStore.Upsert(config.UpsertEngineInput{
		ID:          "deepseek",
		DisplayName: "DeepSeek",
		Kind:        protocol.EngineKindAPIOpenAI,
		Provider:    "deepseek",
		BaseURL:     "https://api.deepseek.com/v1",
		Model:       "deepseek-chat",
		APIKey:      "sk-deepseek-CLI-SECRET-12345678",
		Enabled:     &enabled,
	}); err != nil {
		t.Fatalf("engStore.Upsert api: %v", err)
	}
	if _, err := engStore.Upsert(config.UpsertEngineInput{
		ID:          "myplug",
		DisplayName: "MyPlugin",
		Kind:        protocol.EngineKindPluginCLI,
		Provider:    "custom",
		Command:     "echo",
		Args:        []string{"hello"},
		PromptMode:  config.PluginPromptModeStdin,
		OutputMode:  config.PluginOutputModePlainStream,
		Env:         map[string]string{"PLUGIN_TOKEN": "ghp_PluginEnvSecretValue123456"},
		Enabled:     &enabled,
	}); err != nil {
		t.Fatalf("engStore.Upsert plugin: %v", err)
	}

	// Seed node.db with private chat text that MUST NEVER appear in diagnostics.
	st, err := storage.Open(filepath.Join(homeDir, "data"))
	if err != nil {
		t.Fatalf("storage.Open: %v", err)
	}
	_ = st.SaveAgent(storage.AgentRow{ID: "ag_1", Name: "Dev", Role: "Eng", Engine: "deepseek", WorkspacePath: homeDir, Status: "idle"})
	_ = st.SaveThread(storage.ThreadRow{ID: "th_1", Type: "dm", Name: "DM", AgentID: "ag_1", WorkspacePath: homeDir})
	_ = st.AppendMessage(storage.MessageRow{ThreadID: "th_1", From: "user", Text: "SUPER_PRIVATE_USER_CHAT_CONTENT_999", TS: 1})
	_ = st.Close()

	sentinels := []string{
		"CLI_DEV_TOKEN_SECRET_9999",
		"CLI_PRIVATE_KEY_SECRET_7777",
		"sk-deepseek-CLI-SECRET-12345678",
		"ghp_PluginEnvSecretValue123456",
		"SUPER_PRIVATE_USER_CHAT_CONTENT_999",
		"admin:pass",
	}

	// 1. --export (default stdout '-') must output pure valid JSON with zero secrets.
	var stdoutBuf bytes.Buffer
	cmd := newDoctorCmd()
	cmd.SetOut(&stdoutBuf)
	cmd.SetErr(&bytes.Buffer{})
	cmd.SetArgs([]string{"--export"})
	if err := cmd.Execute(); err != nil {
		t.Fatalf("doctor --export stdout failed: %v", err)
	}
	rawStdout := stdoutBuf.String()
	var rep diagnostics.Report
	if err := json.Unmarshal([]byte(rawStdout), &rep); err != nil {
		t.Fatalf("doctor --export stdout is not pure valid JSON: %v\n%s", err, rawStdout)
	}
	if rep.SchemaVersion != 1 || rep.Source != "cli_doctor" || rep.ServerHost != "musedesk.cc" {
		t.Fatalf("unexpected doctor export report: %+v", rep)
	}
	if rep.Runtime.AgentCount != 1 || rep.Runtime.ThreadCount != 1 {
		t.Fatalf("expected agentCount=1 threadCount=1, got %+v", rep.Runtime)
	}
	for _, s := range sentinels {
		if strings.Contains(rawStdout, s) {
			t.Fatalf("SECURITY VIOLATION: sentinel %q leaked in stdout JSON", s)
		}
	}

	// 2. --export <file> must atomically write 0600 file and print redacted path notice.
	outFile := filepath.Join(t.TempDir(), "musedesk-diag.json")
	var fileNoticeBuf bytes.Buffer
	cmd2 := newDoctorCmd()
	cmd2.SetOut(&fileNoticeBuf)
	cmd2.SetErr(&bytes.Buffer{})
	cmd2.SetArgs([]string{"--export", outFile})
	if err := cmd2.Execute(); err != nil {
		t.Fatalf("doctor --export file failed: %v", err)
	}
	info, err := os.Stat(outFile)
	if err != nil {
		t.Fatalf("stat exported file: %v", err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Fatalf("expected exported file permission 0600, got %#o", info.Mode().Perm())
	}
	fileBytes, err := os.ReadFile(outFile)
	if err != nil {
		t.Fatalf("read exported file: %v", err)
	}
	if !json.Valid(fileBytes) {
		t.Fatalf("exported file is not valid JSON")
	}
	for _, s := range sentinels {
		if strings.Contains(string(fileBytes), s) {
			t.Fatalf("SECURITY VIOLATION: sentinel %q leaked in exported file", s)
		}
	}
}
