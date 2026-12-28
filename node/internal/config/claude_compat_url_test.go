package config

import (
	"os"
	"strings"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestValidateClaudeCompatBaseURLAndSSRF(t *testing.T) {
	allowed := []struct {
		in   string
		want string
	}{
		{"https://api.deepseek.com/anthropic/", "https://api.deepseek.com/anthropic"},
		{"https://api.moonshot.cn/anthropic", "https://api.moonshot.cn/anthropic"},
		{"https://open.bigmodel.cn/api/anthropic", "https://open.bigmodel.cn/api/anthropic"},
		{"https://dashscope.aliyuncs.com/apps/anthropic", "https://dashscope.aliyuncs.com/apps/anthropic"},
		{"http://127.0.0.1:8080/anthropic/", "http://127.0.0.1:8080/anthropic"},
		{"http://localhost:11434", "http://localhost:11434"},
		{"http://[::1]:8080", "http://[::1]:8080"},
	}
	for _, tc := range allowed {
		got, err := ValidateClaudeCompatBaseURL(tc.in)
		if err != nil {
			t.Fatalf("ValidateClaudeCompatBaseURL(%q) unexpected err: %v", tc.in, err)
		}
		if got != tc.want {
			t.Fatalf("ValidateClaudeCompatBaseURL(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}

	blocked := []string{
		"",
		"ftp://api.deepseek.com/anthropic",
		"http://api.deepseek.com/anthropic",
		"https://user:pass@api.deepseek.com/anthropic",
		"https://169.254.169.254/latest/meta-data",
		"http://169.254.169.254/latest/meta-data",
		"https://10.0.0.1/anthropic",
		"https://172.16.0.10/anthropic",
		"https://192.168.1.1/anthropic",
		"https://100.64.0.1/anthropic",
		"https://0.0.0.0/anthropic",
		"https://[fe80::1]/anthropic",
		"https://[fc00::1]/anthropic",
		"https://metadata.google.internal/computeMetadata/v1",
	}
	for _, raw := range blocked {
		if got, err := ValidateClaudeCompatBaseURL(raw); err == nil {
			t.Fatalf("ValidateClaudeCompatBaseURL(%q) expected error, got %q", raw, got)
		}
	}
}

func TestClaudeCompatStorePersistencePermissionsAndKindLock(t *testing.T) {
	baseDir := t.TempDir()
	store := NewEngineConfigStore(baseDir)

	secret := "sk-deepseek-secret-9988776655"
	saved, err := store.Upsert(UpsertEngineInput{
		ID:          "cc-deepseek",
		DisplayName: "DeepSeek CC",
		Kind:        protocol.EngineKindClaudeCompat,
		Provider:    "deepseek_cc",
		BaseURL:     "https://api.deepseek.com/anthropic/",
		Model:       "deepseek-chat",
		APIKey:      secret,
	})
	if err != nil {
		t.Fatalf("Upsert claude_compat failed: %v", err)
	}
	if saved.BaseURL != "https://api.deepseek.com/anthropic" || saved.ContextWindow != 128000 || !saved.ToolsEnabled() {
		t.Fatalf("unexpected saved config: %+v", saved)
	}

	// File permission must strictly be 0600.
	info, err := os.Stat(store.Path())
	if err != nil {
		t.Fatalf("stat engines.json: %v", err)
	}
	if perm := info.Mode().Perm(); perm != 0o600 {
		t.Fatalf("engines.json mode = %04o, want 0600", perm)
	}

	// ToPublic must never expose plaintext key.
	pub := saved.ToPublic()
	if !pub.HasAPIKey || strings.Contains(pub.APIKeyPreview, secret) || !strings.Contains(pub.APIKeyPreview, "****") {
		t.Fatalf("unexpected ToPublic secret masking: %+v", pub)
	}

	// Cross-kind update on existing ID must be rejected.
	if _, err := store.Upsert(UpsertEngineInput{
		ID:          "cc-deepseek",
		DisplayName: "DeepSeek API",
		Kind:        protocol.EngineKindAPIOpenAI,
		Provider:    "deepseek",
		BaseURL:     "https://api.deepseek.com/v1",
		Model:       "deepseek-chat",
		APIKey:      secret,
	}); err == nil {
		t.Fatalf("expected error switching existing claude_compat ID to api_openai")
	}

	// Empty APIKey on non-local claude_compat must be rejected.
	if _, err := store.Upsert(UpsertEngineInput{
		ID:          "cc-empty",
		DisplayName: "Empty Key",
		Kind:        protocol.EngineKindClaudeCompat,
		Provider:    "custom_cc",
		BaseURL:     "https://api.deepseek.com/anthropic",
		Model:       "deepseek-chat",
	}); err == nil {
		t.Fatalf("expected error for non-local claude_compat without apiKey")
	}
}
