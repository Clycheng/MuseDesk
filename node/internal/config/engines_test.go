package config

import (
	"encoding/json"
	"os"
	"strings"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestEngineConfigStorePersistencePermissionsAndValidation(t *testing.T) {
	dir := t.TempDir()
	store := NewEngineConfigStore(dir)

	// Missing file loads cleanly as empty list.
	initial, err := store.Load()
	if err != nil {
		t.Fatalf("Load empty: %v", err)
	}
	if len(initial.Engines) != 0 {
		t.Fatalf("expected 0 engines, got %d", len(initial.Engines))
	}

	// Reject built-in IDs and invalid slugs.
	for _, badID := range []string{"claude", "codex", "antigravity", "A", "bad slug!", "-leading"} {
		_, err := store.Upsert(UpsertEngineInput{
			ID:          badID,
			DisplayName: "Bad",
			Kind:        protocol.EngineKindAPIOpenAI,
			Provider:    "custom",
			BaseURL:     "https://api.example.com/v1",
			Model:       "test-model",
			APIKey:      "sk-secret-1234567890",
		})
		if err == nil {
			t.Fatalf("expected error for invalid/builtin id %q", badID)
		}
	}

	// Reject invalid URLs and embedded credentials in URL.
	for _, badURL := range []string{
		"ftp://example.com/v1",
		"file:///etc/passwd",
		"https://user:pass@api.example.com/v1",
		"not-a-url",
	} {
		_, err := store.Upsert(UpsertEngineInput{
			ID:          "bad-url",
			DisplayName: "Bad URL",
			Kind:        protocol.EngineKindAPIOpenAI,
			Provider:    "custom",
			BaseURL:     badURL,
			Model:       "test-model",
			APIKey:      "sk-secret-1234567890",
		})
		if err == nil {
			t.Fatalf("expected error for bad baseUrl %q", badURL)
		}
	}

	// Reject missing API key on remote endpoint.
	if _, err := store.Upsert(UpsertEngineInput{
		ID:          "deepseek",
		DisplayName: "DeepSeek",
		Kind:        protocol.EngineKindAPIOpenAI,
		Provider:    "deepseek",
		BaseURL:     "https://api.deepseek.com/v1/",
		Model:       "deepseek-chat",
		APIKey:      "",
	}); err == nil {
		t.Fatalf("expected error for missing apiKey on remote endpoint")
	}

	// Allow empty API key on Ollama / localhost endpoint.
	ollama, err := store.Upsert(UpsertEngineInput{
		ID:          "ollama-local",
		DisplayName: "Ollama 本地",
		Kind:        protocol.EngineKindAPIOpenAI,
		Provider:    "ollama",
		BaseURL:     "http://127.0.0.1:11434/v1/",
		Model:       "qwen2.5:14b",
		APIKey:      "",
	})
	if err != nil {
		t.Fatalf("expected ollama without key to succeed: %v", err)
	}
	if ollama.BaseURL != "http://127.0.0.1:11434/v1" {
		t.Fatalf("expected trailing slash trimmed, got %q", ollama.BaseURL)
	}
	if ollama.ContextWindow != 32768 {
		t.Fatalf("expected default ollama contextWindow 32768, got %d", ollama.ContextWindow)
	}

	// Verify 0600 file permissions on engines.json.
	info, err := os.Stat(store.Path())
	if err != nil {
		t.Fatalf("stat engines.json: %v", err)
	}
	if perm := info.Mode().Perm(); perm != 0o600 {
		t.Fatalf("expected 0600 permissions, got %o", perm)
	}

	// Save DeepSeek with secret key and verify ToPublic never serializes plaintext key.
	secretKey := "sk-live-deepseek-supersecret-3f9a"
	saved, err := store.Upsert(UpsertEngineInput{
		ID:          "deepseek",
		DisplayName: "DeepSeek",
		Kind:        protocol.EngineKindAPIOpenAI,
		Provider:    "deepseek",
		BaseURL:     "https://api.deepseek.com/v1",
		Model:       "deepseek-chat",
		APIKey:      secretKey,
	})
	if err != nil {
		t.Fatalf("upsert deepseek: %v", err)
	}
	pub := saved.ToPublic()
	rawPub, _ := json.Marshal(pub)
	if strings.Contains(string(rawPub), secretKey) {
		t.Fatalf("PublicEngineConfig leaked plaintext key: %s", string(rawPub))
	}
	if !pub.HasAPIKey || pub.APIKeyPreview != "sk-****3f9a" {
		t.Fatalf("unexpected key preview: has=%v preview=%q", pub.HasAPIKey, pub.APIKeyPreview)
	}

	// Edit with blank APIKey must preserve existing key.
	updated, err := store.Upsert(UpsertEngineInput{
		ID:          "deepseek",
		DisplayName: "DeepSeek R1",
		Kind:        protocol.EngineKindAPIOpenAI,
		Provider:    "deepseek",
		BaseURL:     "https://api.deepseek.com/v1",
		Model:       "deepseek-reasoner",
		APIKey:      "",
	})
	if err != nil {
		t.Fatalf("update deepseek without key: %v", err)
	}
	if updated.APIKey != secretKey {
		t.Fatalf("expected existing apiKey preserved on blank edit, got %q", updated.APIKey)
	}

	// Clearing API key on remote endpoint must be rejected.
	if _, err := store.Upsert(UpsertEngineInput{
		ID:          "deepseek",
		DisplayName: "DeepSeek R1",
		Kind:        protocol.EngineKindAPIOpenAI,
		Provider:    "deepseek",
		BaseURL:     "https://api.deepseek.com/v1",
		Model:       "deepseek-reasoner",
		ClearAPIKey: true,
	}); err == nil {
		t.Fatalf("expected error clearing apiKey on remote endpoint")
	}

	// Local endpoint can set and then explicitly clear API key.
	if _, err := store.Upsert(UpsertEngineInput{
		ID:          "ollama-local",
		DisplayName: "Ollama 本地",
		Kind:        protocol.EngineKindAPIOpenAI,
		Provider:    "ollama",
		BaseURL:     "http://127.0.0.1:11434/v1",
		Model:       "qwen2.5:14b",
		APIKey:      "local-token-9999",
	}); err != nil {
		t.Fatalf("set local token: %v", err)
	}
	cleared, err := store.Upsert(UpsertEngineInput{
		ID:          "ollama-local",
		DisplayName: "Ollama 本地",
		Kind:        protocol.EngineKindAPIOpenAI,
		Provider:    "ollama",
		BaseURL:     "http://127.0.0.1:11434/v1",
		Model:       "qwen2.5:14b",
		ClearAPIKey: true,
	})
	if err != nil {
		t.Fatalf("clear local token: %v", err)
	}
	if cleared.APIKey != "" {
		t.Fatalf("expected cleared apiKey to be empty, got %q", cleared.APIKey)
	}

	// Delete built-in fails, delete custom succeeds.
	if _, err := store.Delete("claude"); err == nil {
		t.Fatalf("expected deleting built-in engine to fail")
	}
	removed, err := store.Delete("ollama-local")
	if err != nil || !removed {
		t.Fatalf("expected deleting ollama-local to succeed: removed=%v err=%v", removed, err)
	}
}

func TestMaskResolveAndSanitizeSecret(t *testing.T) {
	t.Setenv("TEST_MUSEDESK_KEY", "sk-env-secret-9876")
	sec, envName, missing := ResolveAPIKey("$TEST_MUSEDESK_KEY")
	if sec != "sk-env-secret-9876" || envName != "TEST_MUSEDESK_KEY" || missing {
		t.Fatalf("unexpected env resolve: sec=%q env=%q missing=%v", sec, envName, missing)
	}

	_, missingEnv, isMissing := ResolveAPIKey("$MUSEDESK_NON_EXISTENT_KEY_XYZ")
	if missingEnv != "MUSEDESK_NON_EXISTENT_KEY_XYZ" || !isMissing {
		t.Fatalf("expected missing env var flag, got env=%q missing=%v", missingEnv, isMissing)
	}

	if got := MaskAPIKey("$DEEPSEEK_API_KEY"); got != "$DEEPSEEK_API_KEY" {
		t.Fatalf("env mask mismatch: %q", got)
	}
	if got := MaskAPIKey("short"); got != "****" {
		t.Fatalf("short mask mismatch: %q", got)
	}
	if got := MaskAPIKey("sk-ant-api03-abcdef1234"); got != "sk-ant-****1234" {
		t.Fatalf("anthropic mask mismatch: %q", got)
	}

	rawErr := `HTTP 401: invalid Bearer sk-top-secret-99998888 and key="my-custom-raw-secret"`
	clean := SanitizeSecret(rawErr, "my-custom-raw-secret")
	if strings.Contains(clean, "sk-top-secret-99998888") || strings.Contains(clean, "my-custom-raw-secret") {
		t.Fatalf("SanitizeSecret failed to redact: %q", clean)
	}
}

func TestEnableToolsBackwardCompatibilityAndPathGuard(t *testing.T) {
	dir := t.TempDir()
	store := NewEngineConfigStore(dir)

	// Simulate legacy US-0301 engines.json without enableTools field -> must default to true.
	legacyJSON := `{
  "version": 1,
  "engines": [
    {
      "id": "deepseek",
      "displayName": "DeepSeek",
      "kind": "api_openai",
      "provider": "deepseek",
      "baseUrl": "https://api.deepseek.com/v1",
      "model": "deepseek-chat",
      "apiKey": "sk-legacy-key-12345678",
      "contextWindow": 128000,
      "enabled": true,
      "source": "local"
    }
  ]
}`
	if err := os.WriteFile(store.Path(), []byte(legacyJSON), 0o600); err != nil {
		t.Fatalf("write legacy engines.json: %v", err)
	}
	cfg, ok := store.Get("deepseek")
	if !ok || !cfg.ToolsEnabled() || !cfg.ToPublic().EnableTools {
		t.Fatalf("legacy engine without enableTools must default to true: ok=%v cfg=%+v", ok, cfg)
	}

	// Explicitly disable enableTools and confirm persistence + blank edit preservation.
	disable := false
	updated, err := store.Upsert(UpsertEngineInput{
		ID:          "deepseek",
		DisplayName: "DeepSeek",
		Kind:        protocol.EngineKindAPIOpenAI,
		Provider:    "deepseek",
		BaseURL:     "https://api.deepseek.com/v1",
		Model:       "deepseek-chat",
		EnableTools: &disable,
	})
	if err != nil {
		t.Fatalf("disable enableTools: %v", err)
	}
	if updated.ToolsEnabled() || updated.ToPublic().EnableTools {
		t.Fatalf("expected enableTools=false after explicit disable")
	}
	// Editing displayName with nil EnableTools must preserve false.
	edited, err := store.Upsert(UpsertEngineInput{
		ID:          "deepseek",
		DisplayName: "DeepSeek ChatOnly",
		Kind:        protocol.EngineKindAPIOpenAI,
		Provider:    "deepseek",
		BaseURL:     "https://api.deepseek.com/v1",
		Model:       "deepseek-chat",
	})
	if err != nil {
		t.Fatalf("edit preserving enableTools: %v", err)
	}
	if edited.ToolsEnabled() {
		t.Fatalf("expected enableTools=false preserved on nil update")
	}

	// Path guard must block engines.json and all sensitive paths.
	blocked := []string{
		"/Users/test/.musedesk/engines.json",
		"/tmp/ws/engines.json",
		"/tmp/ws/.env",
		"/tmp/ws/.env.local",
		"/tmp/ws/.git/config",
		"/tmp/ws/.git/hooks/pre-commit",
		"/Users/test/.musedesk/data/node.db",
		"/Users/test/.ssh/id_rsa",
		"/tmp/ws/cert.pem",
		"/tmp/ws/tls.key",
	}
	for _, p := range blocked {
		if !IsSensitiveLocalPath(p) {
			t.Fatalf("expected IsSensitiveLocalPath(%q) = true", p)
		}
	}
	if IsSensitiveLocalPath("/tmp/ws/reports/Q4销售明细.csv") {
		t.Fatalf("normal workspace CSV must not be flagged sensitive")
	}
}

func TestPluginCLIConfigPersistenceRedactionAndValidation(t *testing.T) {
	dir := t.TempDir()
	store := NewEngineConfigStore(dir)
	t.Setenv("TEST_PLUGIN_HOST_TOKEN", "tok-host-secret-9988")

	// 1. Create a plugin_cli config with plaintext secret + $HOST_VAR + benign short value
	saved, err := store.Upsert(UpsertEngineInput{
		ID:          "kimi-cli",
		DisplayName: "Kimi CLI",
		Kind:        protocol.EngineKindPluginCLI,
		Provider:    "kimi_cli",
		Command:     "kimi",
		Args:        []string{"--print"},
		PromptMode:  PluginPromptModeStdin,
		OutputMode:  PluginOutputModePlainStream,
		ResumeArgs:  []string{"--resume", "{{session_id}}"},
		VersionArgs: []string{"--version"},
		TimeoutSec:  120,
		Env: map[string]string{
			"MOONSHOT_API_KEY": "sk-kimi-secret-abcdef1234",
			"HOST_TOKEN":       "$TEST_PLUGIN_HOST_TOKEN",
			"DEBUG_FLAG":       "1",
		},
	})
	if err != nil {
		t.Fatalf("upsert plugin_cli: %v", err)
	}
	if saved.Kind != protocol.EngineKindPluginCLI || saved.Command != "kimi" || saved.TimeoutSec != 120 {
		t.Fatalf("unexpected saved plugin_cli: %+v", saved)
	}
	info, err := os.Stat(store.Path())
	if err != nil {
		t.Fatalf("stat engines.json: %v", err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("expected engines.json permission 0600, got %o", info.Mode().Perm())
	}

	// 2. ToPublic() MUST NEVER marshal any plaintext env values; only sorted envKeys & hasEnv.
	pub := saved.ToPublic()
	rawPub, err := json.Marshal(pub)
	if err != nil {
		t.Fatalf("marshal public: %v", err)
	}
	pubStr := string(rawPub)
	if strings.Contains(pubStr, "sk-kimi-secret-abcdef1234") || strings.Contains(pubStr, "tok-host-secret-9988") {
		t.Fatalf("PublicEngineConfig leaked plaintext env secret: %s", pubStr)
	}
	if !pub.HasEnv || len(pub.EnvKeys) != 3 || pub.EnvKeys[0] != "DEBUG_FLAG" || pub.EnvKeys[1] != "HOST_TOKEN" || pub.EnvKeys[2] != "MOONSHOT_API_KEY" {
		t.Fatalf("expected sorted envKeys [DEBUG_FLAG HOST_TOKEN MOONSHOT_API_KEY], got %+v (hasEnv=%v)", pub.EnvKeys, pub.HasEnv)
	}
	if pub.EnvVarMissing {
		t.Fatalf("expected EnvVarMissing=false when TEST_PLUGIN_HOST_TOKEN is set")
	}

	// 3. CollectEnvSecrets must include secrets & resolved host secrets, but NOT short benign "1".
	secrets := CollectEnvSecrets(saved.Env)
	redacted := SanitizeSecret("debug=1 err=sk-kimi-secret-abcdef1234 host=tok-host-secret-9988", secrets...)
	if !strings.Contains(redacted, "debug=1") {
		t.Fatalf("benign short env value '1' should not be redacted: %q", redacted)
	}
	if strings.Contains(redacted, "sk-kimi-secret-abcdef1234") || strings.Contains(redacted, "tok-host-secret-9988") {
		t.Fatalf("expected secrets redacted: %q", redacted)
	}

	// 4. Edit preserving existing secrets when omitted or blank, and removing single key via removeEnvKeys.
	edited, err := store.Upsert(UpsertEngineInput{
		ID:          "kimi-cli",
		DisplayName: "Kimi CLI Pro",
		Kind:        protocol.EngineKindPluginCLI,
		Provider:    "kimi_cli",
		Command:     "kimi",
		Args:        []string{"--print"},
		PromptMode:  PluginPromptModeStdin,
		OutputMode:  PluginOutputModePlainStream,
		Env: map[string]string{
			"MOONSHOT_API_KEY": "", // blank must preserve existing
			"NEW_VAR":          "$MISSING_HOST_ENV_XYZ",
		},
		RemoveEnvKeys: []string{"DEBUG_FLAG"},
	})
	if err != nil {
		t.Fatalf("edit plugin_cli preserving secrets: %v", err)
	}
	if edited.Env["MOONSHOT_API_KEY"] != "sk-kimi-secret-abcdef1234" {
		t.Fatalf("blank edit failed to preserve MOONSHOT_API_KEY: %+v", edited.Env)
	}
	if _, exists := edited.Env["DEBUG_FLAG"]; exists {
		t.Fatalf("expected DEBUG_FLAG removed via removeEnvKeys")
	}
	if !edited.ToPublic().EnvVarMissing {
		t.Fatalf("expected EnvVarMissing=true when referencing unset $MISSING_HOST_ENV_XYZ")
	}

	// 5. ClearEnv removes all prior env keys.
	cleared, err := store.Upsert(UpsertEngineInput{
		ID:          "kimi-cli",
		DisplayName: "Kimi CLI Clean",
		Kind:        protocol.EngineKindPluginCLI,
		Provider:    "kimi_cli",
		Command:     "kimi",
		ClearEnv:    true,
	})
	if err != nil {
		t.Fatalf("clearEnv upsert: %v", err)
	}
	if len(cleared.Env) != 0 || cleared.ToPublic().HasEnv {
		t.Fatalf("expected env cleared, got %+v", cleared.Env)
	}

	// 6. Cross-category conversion (plugin_cli -> api_openai) MUST fail.
	if _, err := store.Upsert(UpsertEngineInput{
		ID:          "kimi-cli",
		DisplayName: "Bad Convert",
		Kind:        protocol.EngineKindAPIOpenAI,
		Provider:    "custom",
		BaseURL:     "https://api.example.com/v1",
		Model:       "gpt-4o",
		APIKey:      "sk-test-12345678",
	}); err == nil {
		t.Fatalf("expected error converting plugin_cli to api_openai")
	}

	// 7. Validation rejects invalid commands, too many args, invalid modes, and out-of-range timeoutSec.
	invalidCases := []UpsertEngineInput{
		{ID: "bad-nl", DisplayName: "Bad", Kind: protocol.EngineKindPluginCLI, Command: "kimi\nrm -rf /"},
		{ID: "bad-nul", DisplayName: "Bad", Kind: protocol.EngineKindPluginCLI, Command: "kimi\x00x"},
		{ID: "bad-args", DisplayName: "Bad", Kind: protocol.EngineKindPluginCLI, Command: "kimi", Args: make([]string, MaxPluginArgsCount+1)},
		{ID: "bad-pm", DisplayName: "Bad", Kind: protocol.EngineKindPluginCLI, Command: "kimi", PromptMode: "shell"},
		{ID: "bad-om", DisplayName: "Bad", Kind: protocol.EngineKindPluginCLI, Command: "kimi", OutputMode: "xml"},
		{ID: "bad-to-low", DisplayName: "Bad", Kind: protocol.EngineKindPluginCLI, Command: "kimi", TimeoutSec: 5},
		{ID: "bad-to-high", DisplayName: "Bad", Kind: protocol.EngineKindPluginCLI, Command: "kimi", TimeoutSec: 9999},
		{ID: "bad-env-key", DisplayName: "Bad", Kind: protocol.EngineKindPluginCLI, Command: "kimi", Env: map[string]string{"123BAD": "val"}},
		{ID: "bad-jsonl", DisplayName: "Bad", Kind: protocol.EngineKindPluginCLI, Command: "kimi", OutputMode: PluginOutputModeJSONL, JSONLTextField: "a;rm -rf"},
	}
	for _, tc := range invalidCases {
		if _, err := store.Upsert(tc); err == nil {
			t.Fatalf("expected validation error for case %s", tc.ID)
		}
	}
}
