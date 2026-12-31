package config

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestEnginesValidateAcrossAllThreeFamilies(t *testing.T) {
	apiCred := CustomEngineConfig{ID: "my-api", DisplayName: "API", Kind: protocol.EngineKindAPIOpenAI, BaseURL: "https://user:pass@api.example.com/v1", Model: "gpt-4o", APIKey: "sk-1234567890"}
	if err := ValidateCustomEngineConfig(&apiCred); err == nil {
		t.Fatalf("expected embedded credentials in baseUrl to fail")
	}
	apiNoKey := CustomEngineConfig{ID: "my-api", DisplayName: "API", Kind: protocol.EngineKindAPIOpenAI, BaseURL: "https://api.example.com/v1", Model: "gpt-4o"}
	if err := ValidateCustomEngineConfig(&apiNoKey); err == nil {
		t.Fatalf("expected empty apiKey on non-local API endpoint to fail")
	}
	cc := CustomEngineConfig{ID: "my-cc", DisplayName: "CC", Kind: protocol.EngineKindClaudeCompat, BaseURL: "https://api.deepseek.com/anthropic", Model: "deepseek-chat", APIKey: "sk-1234567890", Command: "bad", Args: []string{"-x"}, Env: map[string]string{"A": "B"}}
	if err := ValidateCustomEngineConfig(&cc); err != nil {
		t.Fatalf("expected valid claude_compat, got %v", err)
	}
	if cc.Command != "" || cc.Args != nil || cc.Env != nil {
		t.Fatalf("expected claude_compat to clear plugin_cli fields, got cmd=%q args=%v env=%v", cc.Command, cc.Args, cc.Env)
	}
	pNil := CustomEngineConfig{ID: "p-nil", DisplayName: "PNil", Kind: protocol.EngineKindPluginCLI, Command: "mycli"}
	if err := ValidateCustomEngineConfig(&pNil); err != nil || len(pNil.VersionArgs) != 1 || pNil.VersionArgs[0] != "--version" {
		t.Fatalf("expected nil VersionArgs to default to [--version], got err=%v args=%v", err, pNil.VersionArgs)
	}
	pEmpty := CustomEngineConfig{ID: "p-empty", DisplayName: "PEmpty", Kind: protocol.EngineKindPluginCLI, Command: "mycli", VersionArgs: []string{}}
	if err := ValidateCustomEngineConfig(&pEmpty); err != nil || pEmpty.VersionArgs == nil || len(pEmpty.VersionArgs) != 0 {
		t.Fatalf("expected explicit empty VersionArgs []string{} to stay non-nil empty, got err=%v args=%#v", err, pEmpty.VersionArgs)
	}
	for _, bad := range []CustomEngineConfig{
		{ID: "p-nul", DisplayName: "Bad", Kind: protocol.EngineKindPluginCLI, Command: "cli", Args: []string{"ok\x00bad"}},
		{ID: "p-env", DisplayName: "Bad", Kind: protocol.EngineKindPluginCLI, Command: "cli", Env: map[string]string{"FOO": ""}},
		{ID: "p-fld", DisplayName: "Bad", Kind: protocol.EngineKindPluginCLI, Command: "cli", JSONLTextField: "bad field!"},
	} {
		if err := ValidateCustomEngineConfig(&bad); err == nil {
			t.Fatalf("expected invalid plugin_cli %s to fail", bad.ID)
		}
	}
}

func TestEnginesUpsertFamilyLockClearKeyMergeEnvAndSlug(t *testing.T) {
	store := NewEngineConfigStore(t.TempDir())
	created, err := store.Upsert(UpsertEngineInput{ID: "ext-api", DisplayName: "Ext", Kind: protocol.EngineKindAPIOpenAI, BaseURL: "https://api.example.com/v1", Model: "m1", APIKey: "sk-secret123456"})
	if err != nil {
		t.Fatalf("initial upsert failed: %v", err)
	}
	if _, err := store.Upsert(UpsertEngineInput{ID: created.ID, DisplayName: "Ext", Kind: protocol.EngineKindPluginCLI, Command: "cli"}); err == nil {
		t.Fatalf("expected cross-family kind change to fail")
	}
	if _, err := store.Upsert(UpsertEngineInput{ID: created.ID, DisplayName: "Ext", Kind: protocol.EngineKindAPIOpenAI, BaseURL: "https://api.example.com/v1", Model: "m1", ClearAPIKey: true}); err == nil {
		t.Fatalf("expected ClearAPIKey on non-local endpoint to fail")
	}
	local, err := store.Upsert(UpsertEngineInput{ID: "loc-api", DisplayName: "Loc", Kind: protocol.EngineKindAPIOpenAI, BaseURL: "http://127.0.0.1:11434/v1", Model: "llama3", APIKey: "sk-temp123456"})
	if err != nil {
		t.Fatal(err)
	}
	if cleared, err := store.Upsert(UpsertEngineInput{ID: local.ID, DisplayName: "Loc", Kind: protocol.EngineKindAPIOpenAI, BaseURL: "http://127.0.0.1:11434/v1", Model: "llama3", ClearAPIKey: true}); err != nil || cleared.APIKey != "" {
		t.Fatalf("expected localhost ClearAPIKey to succeed, err=%v key=%q", err, cleared.APIKey)
	}
	merged := MergePluginEnv(map[string]string{"API_KEY": "keepme", "DROP": "old"}, map[string]string{"API_KEY": ""}, []string{"DROP"}, false)
	if merged["API_KEY"] != "keepme" || merged["DROP"] != "" {
		t.Fatalf("unexpected MergePluginEnv: %v", merged)
	}
	if cleared := MergePluginEnv(merged, nil, nil, true); cleared != nil {
		t.Fatalf("expected clearEnv=true to return nil, got %v", cleared)
	}
	if slug := generateUniqueSlug(protocol.EngineKindAPIOpenAI, "codex", "Codex", nil); slug != "codex-api" {
		t.Fatalf("builtin collision api slug = %q, want codex-api", slug)
	}
	if slug := generateUniqueSlug(protocol.EngineKindPluginCLI, "claude", "Claude", nil); slug != "claude-cli" {
		t.Fatalf("builtin collision cli slug = %q, want claude-cli", slug)
	}
	if slug := generateUniqueSlug(protocol.EngineKindClaudeCompat, "codex", "Codex", nil); slug != "codex-cc" {
		t.Fatalf("builtin collision cc slug = %q, want codex-cc", slug)
	}
}

func TestEnginesSanitizeAndCollectEnvSecrets(t *testing.T) {
	secrets := CollectEnvSecrets(map[string]string{"FLAG": "true", "COUNT": "1", "MY_KEY": "abcd", "LONG_VAL": "12345678", "REF_KEY": "$HOST_ENV_REF"})
	joined := strings.Join(secrets, ",")
	if strings.Contains(joined, "true") || strings.Contains(joined, "1,") || strings.Contains(joined, "$HOST_ENV_REF") {
		t.Fatalf("benign or env ref should not be collected: %v", secrets)
	}
	if !strings.Contains(joined, "abcd") || !strings.Contains(joined, "12345678") {
		t.Fatalf("expected sensitive >=4 and generic >=8 secrets, got %v", secrets)
	}
	redacted := SanitizeSecret("key=abcd val=12345678 ref=$HOST_ENV_REF Bearer tok123", append(secrets, "$HOST_ENV_REF")...)
	if strings.Contains(redacted, "abcd") || strings.Contains(redacted, "12345678") || strings.Contains(redacted, "tok123") || !strings.Contains(redacted, "$HOST_ENV_REF") {
		t.Fatalf("unexpected SanitizeSecret output: %q", redacted)
	}
}

func TestEnginesStoreConcurrentRaceAnd0600Atomicity(t *testing.T) {
	dir := t.TempDir()
	store := NewEngineConfigStore(dir)
	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			id := fmt.Sprintf("conc-%d", idx)
			if _, err := store.Upsert(UpsertEngineInput{ID: id, DisplayName: "Conc", Kind: protocol.EngineKindAPIOpenAI, BaseURL: "http://localhost:8080/v1", Model: "m1"}); err != nil {
				t.Errorf("Upsert %s: %v", id, err)
				return
			}
			_, _ = store.Get(id)
			_, _ = store.ListPublic()
			if idx%2 == 1 {
				_, _ = store.Delete(id)
			}
		}(i)
	}
	wg.Wait()
	st, err := os.Stat(store.Path())
	if err != nil || st.Mode().Perm() != 0o600 {
		t.Fatalf("expected engines.json 0600, err=%v mode=%o", err, st.Mode().Perm())
	}
	if tmps, _ := filepath.Glob(filepath.Join(dir, "engines-*.tmp")); len(tmps) != 0 {
		t.Fatalf("expected zero leftover tmp files, found %v", tmps)
	}
}
