package config

import (
	"os"
	"sort"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

// ResolveAPIKey expands $ENV_VAR references from the local host process environment.
func ResolveAPIKey(raw string) (secret string, envVarName string, missing bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", "", false
	}
	if m := envVarRefRe.FindStringSubmatch(trimmed); len(m) == 2 {
		name := m[1]
		val := strings.TrimSpace(os.Getenv(name))
		return val, name, val == ""
	}
	return trimmed, "", false
}

// MaskAPIKey returns a safe preview string for UI display.
func MaskAPIKey(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if envVarRefRe.MatchString(trimmed) {
		return trimmed
	}
	runes := []rune(trimmed)
	if len(runes) <= 8 {
		return "****"
	}
	suffix := string(runes[len(runes)-4:])
	prefix := string(runes[:3])
	switch {
	case strings.HasPrefix(trimmed, "sk-ant-") && len(runes) > 11:
		prefix = "sk-ant-"
	case strings.HasPrefix(trimmed, "sk-") && len(runes) > 7:
		prefix = "sk-"
	}
	return prefix + "****" + suffix
}

// SanitizeSecret removes any plaintext secret values and common API key patterns from text.
func SanitizeSecret(text string, secrets ...string) string {
	out := text
	for _, sec := range secrets {
		s := strings.TrimSpace(sec)
		if s != "" && !envVarRefRe.MatchString(s) {
			out = strings.ReplaceAll(out, s, "[REDACTED]")
		}
	}
	out = secretBearerRe.ReplaceAllString(out, "Bearer [REDACTED]")
	out = secretAnthropicRe.ReplaceAllString(out, "${1}[REDACTED]")
	out = secretSKRe.ReplaceAllString(out, "[REDACTED]")
	return out
}

// ResolveEnvMap expands $HOST_ENV_VAR values in a plugin CLI environment map.
// Returns the resolved key-value map and sorted names of any missing host env vars.
func ResolveEnvMap(env map[string]string) (resolved map[string]string, missingVars []string) {
	if len(env) == 0 {
		return nil, nil
	}
	keys := make([]string, 0, len(env))
	for k := range env {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	resolved = make(map[string]string, len(env))
	missingSeen := map[string]bool{}
	for _, k := range keys {
		rawVal := env[k]
		trimmed := strings.TrimSpace(rawVal)
		if m := envVarRefRe.FindStringSubmatch(trimmed); len(m) == 2 {
			refName := m[1]
			val := os.Getenv(refName)
			if strings.TrimSpace(val) == "" {
				if !missingSeen[refName] {
					missingSeen[refName] = true
					missingVars = append(missingVars, refName)
				}
				continue
			}
			resolved[k] = val
			continue
		}
		resolved[k] = rawVal
	}
	sort.Strings(missingVars)
	return resolved, missingVars
}

func isSensitiveEnvKey(key string) bool {
	up := strings.ToUpper(strings.TrimSpace(key))
	for _, needle := range []string{"KEY", "TOKEN", "SECRET", "PASS", "AUTH", "CREDENTIAL", "COOKIE", "BEARER"} {
		if strings.Contains(up, needle) {
			return true
		}
	}
	return false
}

// CollectEnvSecrets extracts secret-like values from an env map (and their resolved host values)
// while avoiding short benign values (such as "1" or "true") that would corrupt ordinary output.
func CollectEnvSecrets(env map[string]string) []string {
	if len(env) == 0 {
		return nil
	}
	seen := map[string]bool{}
	var out []string
	addIfSecret := func(k, rawVal string) {
		v := strings.TrimSpace(rawVal)
		if v == "" || envVarRefRe.MatchString(v) {
			return
		}
		if (isSensitiveEnvKey(k) && len(v) >= 4) || len(v) >= 8 {
			if !seen[v] {
				seen[v] = true
				out = append(out, v)
			}
		}
	}
	for k, rawVal := range env {
		addIfSecret(k, rawVal)
	}
	resolved, _ := ResolveEnvMap(env)
	for k, val := range resolved {
		addIfSecret(k, val)
	}
	return out
}

// MergePluginEnv merges existing stored env entries with incoming updates, preserving
// existing values when omitted or blank unless explicitly listed in removeKeys or clearEnv.
func MergePluginEnv(existing map[string]string, incoming map[string]string, removeKeys []string, clearEnv bool) map[string]string {
	out := map[string]string{}
	if !clearEnv {
		for k, v := range existing {
			out[k] = v
		}
		for _, rk := range removeKeys {
			if cleanKey := strings.TrimSpace(rk); cleanKey != "" {
				delete(out, cleanKey)
			}
		}
	}
	for k, v := range incoming {
		cleanKey := strings.TrimSpace(k)
		if cleanKey == "" {
			continue
		}
		if v == "" {
			// Blank value on an existing key keeps the stored secret intact.
			if _, exists := out[cleanKey]; exists {
				continue
			}
		}
		out[cleanKey] = v
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func cloneStringSlice(src []string) []string {
	if len(src) == 0 {
		return nil
	}
	cp := make([]string, len(src))
	copy(cp, src)
	return cp
}

func cloneStringMap(src map[string]string) map[string]string {
	if len(src) == 0 {
		return nil
	}
	cp := make(map[string]string, len(src))
	for k, v := range src {
		cp[k] = v
	}
	return cp
}

func cloneCustomEngineConfig(src CustomEngineConfig) *CustomEngineConfig {
	cp := src
	cp.Args = cloneStringSlice(src.Args)
	cp.ResumeArgs = cloneStringSlice(src.ResumeArgs)
	cp.VersionArgs = cloneStringSlice(src.VersionArgs)
	cp.Env = cloneStringMap(src.Env)
	return &cp
}

// ToPublic converts a CustomEngineConfig into a secret-free PublicEngineConfig.
func (c CustomEngineConfig) ToPublic() PublicEngineConfig {
	if c.Kind == protocol.EngineKindPluginCLI {
		envKeys := make([]string, 0, len(c.Env))
		for k := range c.Env {
			envKeys = append(envKeys, k)
		}
		sort.Strings(envKeys)
		_, missingVars := ResolveEnvMap(c.Env)
		return PublicEngineConfig{
			ID: c.ID, DisplayName: c.DisplayName, Kind: c.Kind, Provider: c.Provider,
			ContextWindow: c.ContextWindow, AccentColor: c.AccentColor, Enabled: c.Enabled,
			EnableTools: true, Source: c.Source, EnvVarMissing: len(missingVars) > 0,
			Command: c.Command, Args: cloneStringSlice(c.Args), PromptMode: c.PromptMode,
			OutputMode: c.OutputMode, JSONLTextField: c.JSONLTextField,
			ResumeArgs: cloneStringSlice(c.ResumeArgs), VersionArgs: cloneStringSlice(c.VersionArgs),
			TimeoutSec: c.TimeoutSec, EnvKeys: envKeys, HasEnv: len(envKeys) > 0,
			CreatedAt: c.CreatedAt, UpdatedAt: c.UpdatedAt,
		}
	}
	_, _, missing := ResolveAPIKey(c.APIKey)
	return PublicEngineConfig{
		ID: c.ID, DisplayName: c.DisplayName, Kind: c.Kind, Provider: c.Provider,
		BaseURL: c.BaseURL, Model: c.Model, ContextWindow: c.ContextWindow,
		AccentColor: c.AccentColor, Enabled: c.Enabled, EnableTools: c.ToolsEnabled(),
		Source: c.Source, HasAPIKey: strings.TrimSpace(c.APIKey) != "",
		APIKeyPreview: MaskAPIKey(c.APIKey), EnvVarMissing: missing,
		CreatedAt: c.CreatedAt, UpdatedAt: c.UpdatedAt,
	}
}

func buildNextEngineConfig(targetID string, req UpsertEngineInput, existing *CustomEngineConfig, now int64) CustomEngineConfig {
	enabled, enableTools := true, true
	if existing != nil {
		enabled, enableTools = existing.Enabled, existing.ToolsEnabled()
	}
	if req.Enabled != nil {
		enabled = *req.Enabled
	}
	if req.EnableTools != nil {
		enableTools = *req.EnableTools
	}
	return CustomEngineConfig{
		ID: targetID, DisplayName: req.DisplayName, Kind: req.Kind, Provider: req.Provider,
		BaseURL: req.BaseURL, Model: req.Model, APIKey: strings.TrimSpace(req.APIKey),
		ContextWindow: req.ContextWindow, AccentColor: req.AccentColor,
		Enabled: enabled, EnableTools: &enableTools, Source: "local",
		Command: req.Command, Args: cloneStringSlice(req.Args),
		PromptMode: req.PromptMode, OutputMode: req.OutputMode, JSONLTextField: req.JSONLTextField,
		ResumeArgs: cloneStringSlice(req.ResumeArgs), VersionArgs: req.VersionArgs,
		TimeoutSec: req.TimeoutSec, CreatedAt: now, UpdatedAt: now,
	}
}
