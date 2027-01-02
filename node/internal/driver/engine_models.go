package driver

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

const (
	modelDiscoveryTimeout = 5 * time.Second
	maxDiscoveredModels   = 100
	maxModelRespBytes     = 2 << 20
)

var providerModelCatalog = map[string][]string{
	"deepseek":    {"deepseek-chat", "deepseek-reasoner"},
	"kimi":        {"kimi-k2-turbo-preview", "kimi-k2-0905-preview", "moonshot-v1-128k"},
	"moonshot":    {"kimi-k2-turbo-preview", "kimi-k2-0905-preview", "moonshot-v1-128k"},
	"glm":         {"glm-4.7", "glm-4.5-air", "glm-4-plus"},
	"zhipu":       {"glm-4.7", "glm-4.5-air", "glm-4-plus"},
	"qwen":        {"qwen3-coder-plus", "qwen-max", "qwen-plus"},
	"dashscope":   {"qwen3-coder-plus", "qwen-max", "qwen-plus"},
	"aliyun":      {"qwen3-coder-plus", "qwen-max", "qwen-plus"},
	"siliconflow": {"deepseek-ai/DeepSeek-V3", "deepseek-ai/DeepSeek-R1", "Qwen/Qwen2.5-Coder-32B-Instruct"},
	"minimax":     {"MiniMax-M2.5", "MiniMax-Text-01"},
	"ollama":      {"qwen2.5-coder:14b", "deepseek-r1:14b", "llama3.1:8b"},
	"anthropic":   {"claude-sonnet-4-5", "claude-opus-4-1", "claude-haiku-4-5"},
	"openai":      {"gpt-4.1", "gpt-4o", "o3-mini"},
	"openrouter":  {"anthropic/claude-sonnet-4", "deepseek/deepseek-chat-v3-0324", "openai/gpt-4.1"},
}

// BuiltinEngineModels returns the curated selectable model catalog for built-in CLI engines.
func BuiltinEngineModels(id protocol.EngineID) []string {
	switch id {
	case protocol.EngineClaude:
		return []string{"claude-sonnet-4-5", "claude-opus-4-1", "claude-haiku-4-5"}
	case protocol.EngineCodex:
		return []string{"gpt-5.4", "gpt-5.3-codex", "o3"}
	case protocol.EngineAntigravity:
		return []string{"gemini-2.5-pro", "gemini-2.5-flash"}
	default:
		return nil
	}
}

// RecommendedModelsForProvider returns curated fallback models for a provider/kind pair.
func RecommendedModelsForProvider(provider string, kind protocol.EngineKind, currentModel string) []string {
	base := providerModelCatalog[strings.ToLower(strings.TrimSpace(provider))]
	if len(base) == 0 && (kind == protocol.EngineKindAPIAnthropic || kind == protocol.EngineKindClaudeCompat) {
		base = providerModelCatalog["anthropic"]
	}
	return mergeModelList(currentModel, base)
}

func mergeModelList(currentModel string, items []string) []string {
	seen := make(map[string]struct{}, len(items)+1)
	out := make([]string, 0, len(items)+1)
	add := func(raw string) {
		if len(out) >= maxDiscoveredModels {
			return
		}
		m, err := ValidateModelName(raw)
		if err != nil || m == "" {
			return
		}
		if _, dup := seen[m]; dup {
			return
		}
		seen[m] = struct{}{}
		out = append(out, m)
	}
	add(currentModel)
	for _, raw := range items {
		add(raw)
	}
	return out
}

// MergeEngineModelLists merges currentModel and multiple model slices with validation, deduplication, and cap.
func MergeEngineModelLists(currentModel string, groups ...[]string) []string {
	total := 0
	for _, g := range groups {
		total += len(g)
	}
	flat := make([]string, 0, total)
	for _, g := range groups {
		flat = append(flat, g...)
	}
	return mergeModelList(currentModel, flat)
}

// ParseAvailableModelItems extracts safe model IDs from ACP availableModels JSON items
// (supporting both plain strings and objects with modelId, id, or name fields).
func ParseAvailableModelItems(raws []json.RawMessage) []string {
	if len(raws) == 0 {
		return nil
	}
	candidates := make([]string, 0, len(raws))
	for _, item := range raws {
		if len(item) == 0 {
			continue
		}
		var s string
		if json.Unmarshal(item, &s) == nil {
			candidates = append(candidates, s)
			continue
		}
		var obj struct {
			ModelID string `json:"modelId"`
			ID      string `json:"id"`
			Name    string `json:"name"`
		}
		if json.Unmarshal(item, &obj) != nil {
			continue
		}
		switch {
		case strings.TrimSpace(obj.ModelID) != "":
			candidates = append(candidates, obj.ModelID)
		case strings.TrimSpace(obj.ID) != "":
			candidates = append(candidates, obj.ID)
		case strings.TrimSpace(obj.Name) != "":
			candidates = append(candidates, obj.Name)
		}
	}
	return mergeModelList("", candidates)
}

func resolveModelsEndpoint(provider, baseURL string) (endpoint string, ollama bool, err error) {
	raw := strings.TrimSpace(baseURL)
	u, err := url.Parse(raw)
	if raw == "" || err != nil || u.Scheme == "" || u.Host == "" {
		return "", false, fmt.Errorf("invalid baseUrl")
	}
	if strings.EqualFold(strings.TrimSpace(provider), "ollama") || u.Port() == "11434" {
		return fmt.Sprintf("%s://%s/api/tags", u.Scheme, u.Host), true, nil
	}
	trimmed := strings.TrimSuffix(strings.TrimRight(raw, "/"), "/chat/completions")
	if strings.HasSuffix(trimmed, "/models") {
		return trimmed, false, nil
	}
	return trimmed + "/models", false, nil
}

// DiscoverEngineModels probes an engine endpoint for selectable models with a 5s deadline.
// On network or unsupported-endpoint failure, it degrades gracefully to provider recommendations
// and returns a secret-sanitized warning string without failing the caller.
func DiscoverEngineModels(ctx context.Context, cfg config.CustomEngineConfig) (models []string, source string, warn string) {
	fallback := RecommendedModelsForProvider(cfg.Provider, cfg.Kind, cfg.Model)
	if cfg.Kind == protocol.EngineKindAPIAnthropic || cfg.Kind == protocol.EngineKindClaudeCompat || cfg.Kind == protocol.EngineKindPluginCLI {
		return fallback, "preset", ""
	}
	endpoint, ollama, err := resolveModelsEndpoint(cfg.Provider, cfg.BaseURL)
	if err != nil {
		return fallback, "preset", ""
	}
	secret, _, missingEnv := config.ResolveAPIKey(cfg.APIKey)
	if missingEnv {
		return fallback, "preset", ""
	}
	pctx, cancel := context.WithTimeout(ctx, modelDiscoveryTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(pctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return fallback, "preset", config.SanitizeSecret(err.Error(), cfg.APIKey, secret)
	}
	if !ollama && secret != "" {
		req.Header.Set("Authorization", "Bearer "+secret)
	}
	resp, err := newAPIHTTPClient(endpoint, modelDiscoveryTimeout).Do(req)
	if err != nil {
		return fallback, "preset", config.SanitizeSecret(err.Error(), cfg.APIKey, secret)
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxModelRespBytes))
	if err != nil || resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg := fmt.Sprintf("model probe HTTP %d", resp.StatusCode)
		if err != nil {
			msg = err.Error()
		}
		return fallback, "preset", config.SanitizeSecret(msg, cfg.APIKey, secret)
	}
	parsed := parseDiscoveredModels(body, ollama)
	if len(parsed) == 0 {
		return fallback, "preset", ""
	}
	sort.Strings(parsed)
	return mergeModelList(cfg.Model, parsed), "live", ""
}

func parseDiscoveredModels(body []byte, ollama bool) []string {
	if ollama {
		var res struct {
			Models []struct {
				Name string `json:"name"`
			} `json:"models"`
		}
		if json.Unmarshal(body, &res) != nil {
			return nil
		}
		out := make([]string, 0, len(res.Models))
		for _, m := range res.Models {
			out = append(out, m.Name)
		}
		return out
	}
	var res struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if json.Unmarshal(body, &res) != nil {
		return nil
	}
	out := make([]string, 0, len(res.Data))
	for _, m := range res.Data {
		out = append(out, m.ID)
	}
	return out
}
