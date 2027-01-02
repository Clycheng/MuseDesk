package driver

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestValidateModelNameRejectsFlagInjectionAndControlChars(t *testing.T) {
	valid := []string{"", "  ", "deepseek-chat", "gpt-5.3-codex", "claude-sonnet-4-5", "qwen2.5-coder:14b", "anthropic/claude-sonnet-4"}
	for _, v := range valid {
		got, err := ValidateModelName(v)
		if err != nil {
			t.Fatalf("expected %q valid, got err=%v", v, err)
		}
		if got != strings.TrimSpace(v) {
			t.Fatalf("got %q, want %q", got, strings.TrimSpace(v))
		}
	}

	invalid := []string{
		"-x",
		"--dangerously-skip-permissions",
		"gpt-4o --extra",
		"model\nnewline",
		"model\"quote",
		"model`cmd`",
		"model\\escape",
		strings.Repeat("a", 129),
	}
	for _, bad := range invalid {
		if got, err := ValidateModelName(bad); err == nil || got != "" {
			t.Fatalf("expected %q rejected, got (%q, %v)", bad, got, err)
		}
	}
}

func TestBuildClaudeAndCodexArgsWithModel(t *testing.T) {
	claudeArgs := buildClaudeSessionArgs(SessionOptions{Model: "claude-opus-4-1"}, "")
	idx := slices.Index(claudeArgs, "--model")
	if idx < 0 || idx+1 >= len(claudeArgs) || claudeArgs[idx+1] != "claude-opus-4-1" {
		t.Fatalf("expected --model claude-opus-4-1 in %v", claudeArgs)
	}
	unsafeClaude := buildClaudeSessionArgs(SessionOptions{Model: "--evil-flag"}, "")
	if slices.Contains(unsafeClaude, "--model") || slices.Contains(unsafeClaude, "--evil-flag") {
		t.Fatalf("unsafe flag-like model must never reach claude args: %v", unsafeClaude)
	}

	codexArgs := buildCodexAppServerArgsWithModel(nil, "gpt-5.4")
	if !slices.Contains(codexArgs, `model="gpt-5.4"`) {
		t.Fatalf("expected -c model=\"gpt-5.4\" in %v", codexArgs)
	}
	unsafeCodex := buildCodexAppServerArgsWithModel(nil, "-evil")
	for _, a := range unsafeCodex {
		if strings.Contains(a, "-evil") {
			t.Fatalf("unsafe flag-like model must never reach codex args: %v", unsafeCodex)
		}
	}
}

func TestDiscoverEngineModelsOpenAIAndOllamaAndFallbackSanitized(t *testing.T) {
	// 1. OpenAI-compatible /models with >100 items, dedup & sort + Bearer auth
	var gotAuth string
	openaiSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/models" {
			http.NotFound(w, r)
			return
		}
		gotAuth = r.Header.Get("Authorization")
		data := make([]map[string]string, 0, 115)
		data = append(data, map[string]string{"id": "deepseek-reasoner"}, map[string]string{"id": "deepseek-chat"}, map[string]string{"id": "deepseek-chat"}, map[string]string{"id": "--bad-flag"})
		for i := 0; i < 110; i++ {
			data = append(data, map[string]string{"id": fmt.Sprintf("m-%03d", i)})
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"data": data})
	}))
	defer openaiSrv.Close()

	models, src, warn := DiscoverEngineModels(context.Background(), config.CustomEngineConfig{
		Kind:     protocol.EngineKindAPIOpenAI,
		Provider: "deepseek",
		BaseURL:  openaiSrv.URL + "/v1",
		Model:    "deepseek-chat",
		APIKey:   "sk-secret-live-9999",
	})
	if src != "live" || warn != "" {
		t.Fatalf("expected live discovery with empty warn, got src=%q warn=%q", src, warn)
	}
	if gotAuth != "Bearer sk-secret-live-9999" {
		t.Fatalf("expected Bearer auth header, got %q", gotAuth)
	}
	if len(models) != maxDiscoveredModels {
		t.Fatalf("expected cap at %d models, got %d", maxDiscoveredModels, len(models))
	}
	if models[0] != "deepseek-chat" || slices.Contains(models, "--bad-flag") {
		t.Fatalf("unexpected model list prefix or unsafe entry: %v", models[:5])
	}

	// 2. Ollama /api/tags
	ollamaSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/tags" {
			http.NotFound(w, r)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"models": []map[string]string{
				{"name": "qwen2.5-coder:14b"},
				{"name": "deepseek-r1:7b"},
			},
		})
	}))
	defer ollamaSrv.Close()

	ollamaModels, ollamaSrc, _ := DiscoverEngineModels(context.Background(), config.CustomEngineConfig{
		Kind:     protocol.EngineKindAPIOpenAI,
		Provider: "ollama",
		BaseURL:  ollamaSrv.URL + "/v1",
	})
	if ollamaSrc != "live" || len(ollamaModels) != 2 || ollamaModels[0] != "deepseek-r1:7b" {
		t.Fatalf("unexpected ollama discovery: src=%q models=%v", ollamaSrc, ollamaModels)
	}

	// 3. Failing upstream degrades gracefully to recommended catalog and never leaks API key
	failSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer failSrv.Close()

	fbModels, fbSrc, fbWarn := DiscoverEngineModels(context.Background(), config.CustomEngineConfig{
		Kind:     protocol.EngineKindAPIOpenAI,
		Provider: "kimi",
		BaseURL:  failSrv.URL + "/v1",
		APIKey:   "sk-super-secret-kimi-token",
	})
	if fbSrc != "preset" || len(fbModels) == 0 || !slices.Contains(fbModels, "kimi-k2-turbo-preview") {
		t.Fatalf("expected kimi preset fallback, got src=%q models=%v", fbSrc, fbModels)
	}
	if strings.Contains(fbWarn, "sk-super-secret-kimi-token") {
		t.Fatalf("warning leaked secret: %q", fbWarn)
	}

	// 4. Anthropic / claude_compat returns curated preset list
	ccModels, ccSrc, _ := DiscoverEngineModels(context.Background(), config.CustomEngineConfig{
		Kind:     protocol.EngineKindClaudeCompat,
		Provider: "glm",
		Model:    "glm-4.7",
	})
	if ccSrc != "preset" || len(ccModels) < 2 || ccModels[0] != "glm-4.7" {
		t.Fatalf("unexpected claude_compat models: src=%q models=%v", ccSrc, ccModels)
	}
}

func TestCLIVersionProbeRejectsBrokenShimAndAcceptsValidBinary(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell shim fixture uses POSIX sh")
	}
	dir := t.TempDir()
	badShim := filepath.Join(dir, "bad-cli")
	if err := os.WriteFile(badShim, []byte("#!/bin/sh\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if ver, ok := probeCLIVersion(context.Background(), badShim); ok || ver != "" {
		t.Fatalf("expected broken exit-1 shim rejected, got (%q, %v)", ver, ok)
	}

	emptyShim := filepath.Join(dir, "empty-cli")
	if err := os.WriteFile(emptyShim, []byte("#!/bin/sh\nexit 0\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if ver, ok := probeCLIVersion(context.Background(), emptyShim); ok || ver != "" {
		t.Fatalf("expected empty-stdout shim rejected, got (%q, %v)", ver, ok)
	}

	goodBin := filepath.Join(dir, "good-cli")
	if err := os.WriteFile(goodBin, []byte("#!/bin/sh\necho 'cli 2.1.0'\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if ver, ok := probeCLIVersion(context.Background(), goodBin); !ok || ver != "cli 2.1.0" {
		t.Fatalf("expected valid binary accepted, got (%q, %v)", ver, ok)
	}
}
