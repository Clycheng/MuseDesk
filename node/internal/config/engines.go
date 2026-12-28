package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

const (
	enginesFileVersion = 1
	maxContextWindow   = 2000000

	PluginPromptModeStdin    = "stdin"
	PluginPromptModeArg      = "arg"
	PluginPromptModeTempFile = "temp_file"

	PluginOutputModePlainStream = "plain_stream"
	PluginOutputModeJSONL       = "jsonl"

	DefaultPluginTimeoutSec = 300
	MinPluginTimeoutSec     = 15
	MaxPluginTimeoutSec     = 1800
	MaxPluginArgsCount      = 32
	MaxPluginVersionArgs    = 16
	MaxPluginArgLen         = 1024
	MaxPluginEnvEntries     = 64
	MaxPluginEnvValLen      = 4096
	MaxPluginCommandLen     = 260
)

var (
	envVarRefRe       = regexp.MustCompile(`^\$([A-Za-z_][A-Za-z0-9_]*)$`)
	envKeyRe          = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]{0,127}$`)
	jsonlFieldPathRe  = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,128}$`)
	secretSKRe        = regexp.MustCompile(`sk-[A-Za-z0-9_-]{8,}`)
	secretBearerRe    = regexp.MustCompile(`(?i)Bearer\s+[^\s"']+`)
	secretAnthropicRe = regexp.MustCompile(`(?i)(x-api-key["']?\s*[:=]\s*["']?)([^\s"',}]+)`)
)

// CustomEngineConfig is persisted ONLY on the local host in ~/.musedesk/engines.json (0600).
// It is NEVER sent to cloud or web clients directly; use ToPublic() for outbound DTOs.
type CustomEngineConfig struct {
	ID            string              `json:"id"`
	DisplayName   string              `json:"displayName"`
	Kind          protocol.EngineKind `json:"kind"`
	Provider      string              `json:"provider"`
	BaseURL       string              `json:"baseUrl,omitempty"`
	Model         string              `json:"model,omitempty"`
	APIKey        string              `json:"apiKey,omitempty"`
	ContextWindow int                 `json:"contextWindow"`
	AccentColor   string              `json:"accentColor,omitempty"`
	Enabled       bool                `json:"enabled"`
	EnableTools   *bool               `json:"enableTools,omitempty"`
	Source        string              `json:"source,omitempty"`
	// plugin_cli declarative fields (only persisted for kind == "plugin_cli")
	Command        string            `json:"command,omitempty"`
	Args           []string          `json:"args,omitempty"`
	PromptMode     string            `json:"promptMode,omitempty"`
	OutputMode     string            `json:"outputMode,omitempty"`
	JSONLTextField string            `json:"jsonlTextField,omitempty"`
	ResumeArgs     []string          `json:"resumeArgs,omitempty"`
	VersionArgs    []string          `json:"versionArgs,omitempty"`
	TimeoutSec     int               `json:"timeoutSec,omitempty"`
	Env            map[string]string `json:"env,omitempty"`
	CreatedAt      int64             `json:"createdAt"`
	UpdatedAt      int64             `json:"updatedAt"`
}

// ToolsEnabled returns whether local workspace tool calling is enabled for this engine.
// Missing/nil values default to true so US-0301 engines.json configs upgrade seamlessly.
func (c CustomEngineConfig) ToolsEnabled() bool {
	if c.Kind == protocol.EngineKindPluginCLI || c.Kind == protocol.EngineKindClaudeCompat {
		return true
	}
	return c.EnableTools == nil || *c.EnableTools
}

// PublicEngineConfig is the sanitized outbound representation of CustomEngineConfig.
// Structurally omits APIKey and Env values so plaintext secrets can never be marshaled over WSS/HTTP.
type PublicEngineConfig struct {
	ID            string              `json:"id"`
	DisplayName   string              `json:"displayName"`
	Kind          protocol.EngineKind `json:"kind"`
	Provider      string              `json:"provider"`
	BaseURL       string              `json:"baseUrl,omitempty"`
	Model         string              `json:"model,omitempty"`
	ContextWindow int                 `json:"contextWindow"`
	AccentColor   string              `json:"accentColor,omitempty"`
	Enabled       bool                `json:"enabled"`
	EnableTools   bool                `json:"enableTools"`
	Source        string              `json:"source,omitempty"`
	HasAPIKey     bool                `json:"hasApiKey,omitempty"`
	APIKeyPreview string              `json:"apiKeyPreview,omitempty"`
	EnvVarMissing bool                `json:"envVarMissing,omitempty"`
	// plugin_cli read-only sanitized fields
	Command        string   `json:"command,omitempty"`
	Args           []string `json:"args,omitempty"`
	PromptMode     string   `json:"promptMode,omitempty"`
	OutputMode     string   `json:"outputMode,omitempty"`
	JSONLTextField string   `json:"jsonlTextField,omitempty"`
	ResumeArgs     []string `json:"resumeArgs,omitempty"`
	VersionArgs    []string `json:"versionArgs,omitempty"`
	TimeoutSec     int      `json:"timeoutSec,omitempty"`
	EnvKeys        []string `json:"envKeys,omitempty"`
	HasEnv         bool     `json:"hasEnv,omitempty"`
	// Runtime probe enrichment (populated by Orchestrator on engines.list / upsert, omitted when unprobed)
	Installed    *bool  `json:"installed,omitempty"`
	Version      string `json:"version,omitempty"`
	ResolvedPath string `json:"resolvedPath,omitempty"`
	CreatedAt    int64  `json:"createdAt"`
	UpdatedAt    int64  `json:"updatedAt"`
}

// UpsertEngineInput represents a create or update request from WSS clients.
type UpsertEngineInput struct {
	ID             string              `json:"id"`
	DisplayName    string              `json:"displayName"`
	Kind           protocol.EngineKind `json:"kind"`
	Provider       string              `json:"provider"`
	BaseURL        string              `json:"baseUrl"`
	Model          string              `json:"model"`
	APIKey         string              `json:"apiKey"`
	ClearAPIKey    bool                `json:"clearApiKey"`
	ContextWindow  int                 `json:"contextWindow"`
	AccentColor    string              `json:"accentColor"`
	Enabled        *bool               `json:"enabled"`
	EnableTools    *bool               `json:"enableTools"`
	Command        string              `json:"command"`
	Args           []string            `json:"args"`
	PromptMode     string              `json:"promptMode"`
	OutputMode     string              `json:"outputMode"`
	JSONLTextField string              `json:"jsonlTextField"`
	ResumeArgs     []string            `json:"resumeArgs"`
	VersionArgs    []string            `json:"versionArgs"`
	TimeoutSec     int                 `json:"timeoutSec"`
	Env            map[string]string   `json:"env"`
	RemoveEnvKeys  []string            `json:"removeEnvKeys"`
	ClearEnv       bool                `json:"clearEnv"`
}

// EnginesFile is the on-disk JSON schema of ~/.musedesk/engines.json.
type EnginesFile struct {
	Version int                  `json:"version"`
	Engines []CustomEngineConfig `json:"engines"`
}

// EngineConfigStore manages ~/.musedesk/engines.json with 0600 atomic writes.
type EngineConfigStore struct {
	mu   sync.Mutex
	path string
}

// NewEngineConfigStore creates a local store anchored at filepath.Join(baseDir, "engines.json").
func NewEngineConfigStore(baseDir string) *EngineConfigStore {
	return &EngineConfigStore{
		path: filepath.Join(baseDir, "engines.json"),
	}
}

// Path returns the full local file path of engines.json.
func (s *EngineConfigStore) Path() string {
	return s.path
}

// DefaultContextWindowForProvider returns the default context window for a preset provider.
func DefaultContextWindowForProvider(provider string) int {
	switch strings.ToLower(strings.TrimSpace(provider)) {
	case "kimi_cc", "qwen_cc":
		return 256000
	case "anthropic", "minimax_cc", "custom_cc":
		return 200000
	case "ollama":
		return 32768
	case "deepseek", "deepseek_cc", "zhipu_cc", "kimi", "qwen", "openai", "custom":
		return 128000
	default:
		return 128000
	}
}

// DefaultAccentColorForProvider returns the theme accent hex for a preset provider.
func DefaultAccentColorForProvider(provider string) string {
	switch strings.ToLower(strings.TrimSpace(provider)) {
	case "deepseek", "deepseek_cc":
		return "#2563eb"
	case "kimi", "kimi_cli", "kimi_cc":
		return "#7c3aed"
	case "zhipu_cc":
		return "#0ea5e9"
	case "minimax_cc":
		return "#ec4899"
	case "qwen", "qwen_cc":
		return "#0891b2"
	case "custom_cc":
		return "#d97706"
	case "openai":
		return "#059669"
	case "anthropic":
		return "#ea580c"
	case "ollama":
		return "#475569"
	case "gemini_cli":
		return "#0284c7"
	case "aider":
		return "#0d9488"
	case "opencode":
		return "#334155"
	case "custom_cli":
		return "#0f766e"
	default:
		return "#0284c7"
	}
}

// IsLocalhostURL returns true if rawURL targets localhost / 127.0.0.1 / ::1.
func IsLocalhostURL(rawURL string) bool {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || u.Host == "" {
		return false
	}
	host := strings.ToLower(u.Hostname())
	return host == "localhost" || host == "127.0.0.1" || host == "::1"
}

// AllowsEmptyAPIKey returns true for local Ollama or localhost endpoints.
func AllowsEmptyAPIKey(provider, baseURL string) bool {
	return strings.EqualFold(strings.TrimSpace(provider), "ollama") || IsLocalhostURL(baseURL)
}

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
			cleanKey := strings.TrimSpace(rk)
			if cleanKey != "" {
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
			ID:             c.ID,
			DisplayName:    c.DisplayName,
			Kind:           c.Kind,
			Provider:       c.Provider,
			ContextWindow:  c.ContextWindow,
			AccentColor:    c.AccentColor,
			Enabled:        c.Enabled,
			EnableTools:    true,
			Source:         c.Source,
			EnvVarMissing:  len(missingVars) > 0,
			Command:        c.Command,
			Args:           cloneStringSlice(c.Args),
			PromptMode:     c.PromptMode,
			OutputMode:     c.OutputMode,
			JSONLTextField: c.JSONLTextField,
			ResumeArgs:     cloneStringSlice(c.ResumeArgs),
			VersionArgs:    cloneStringSlice(c.VersionArgs),
			TimeoutSec:     c.TimeoutSec,
			EnvKeys:        envKeys,
			HasEnv:         len(envKeys) > 0,
			CreatedAt:      c.CreatedAt,
			UpdatedAt:      c.UpdatedAt,
		}
	}
	_, _, missing := ResolveAPIKey(c.APIKey)
	return PublicEngineConfig{
		ID:            c.ID,
		DisplayName:   c.DisplayName,
		Kind:          c.Kind,
		Provider:      c.Provider,
		BaseURL:       c.BaseURL,
		Model:         c.Model,
		ContextWindow: c.ContextWindow,
		AccentColor:   c.AccentColor,
		Enabled:       c.Enabled,
		EnableTools:   c.ToolsEnabled(),
		Source:        c.Source,
		HasAPIKey:     strings.TrimSpace(c.APIKey) != "",
		APIKeyPreview: MaskAPIKey(c.APIKey),
		EnvVarMissing: missing,
		CreatedAt:     c.CreatedAt,
		UpdatedAt:     c.UpdatedAt,
	}
}

func validateArgList(name string, args []string, maxCount int) ([]string, error) {
	if len(args) > maxCount {
		return nil, fmt.Errorf("%s cannot exceed %d items", name, maxCount)
	}
	if len(args) == 0 {
		return nil, nil
	}
	out := make([]string, 0, len(args))
	for i, a := range args {
		if strings.ContainsRune(a, '\x00') {
			return nil, fmt.Errorf("%s[%d] contains forbidden NUL byte", name, i)
		}
		if utf8.RuneCountInString(a) > MaxPluginArgLen {
			return nil, fmt.Errorf("%s[%d] exceeds %d characters", name, i, MaxPluginArgLen)
		}
		out = append(out, a)
	}
	return out, nil
}

// ValidateCustomEngineConfig normalizes and validates a custom API or plugin CLI engine configuration.
func ValidateCustomEngineConfig(cfg *CustomEngineConfig) error {
	if cfg == nil {
		return fmt.Errorf("engine config is required")
	}
	cfg.ID = strings.ToLower(strings.TrimSpace(cfg.ID))
	if err := protocol.ValidateCustomEngineID(cfg.ID); err != nil {
		return err
	}

	cfg.DisplayName = strings.TrimSpace(cfg.DisplayName)
	nameLen := utf8.RuneCountInString(cfg.DisplayName)
	if nameLen < 1 || nameLen > 32 {
		return fmt.Errorf("displayName must be between 1 and 32 characters")
	}

	switch cfg.Kind {
	case protocol.EngineKindAPIOpenAI, protocol.EngineKindAPIAnthropic:
		cfg.Provider = strings.ToLower(strings.TrimSpace(cfg.Provider))
		if cfg.Provider == "" {
			cfg.Provider = "custom"
		}

		rawURL := strings.TrimSpace(cfg.BaseURL)
		u, err := url.Parse(rawURL)
		if err != nil {
			return fmt.Errorf("invalid baseUrl: %w", err)
		}
		if u.Scheme != "http" && u.Scheme != "https" {
			return fmt.Errorf("baseUrl must start with http:// or https://")
		}
		if strings.TrimSpace(u.Host) == "" {
			return fmt.Errorf("baseUrl must include a valid host")
		}
		if u.User != nil {
			return fmt.Errorf("baseUrl must not embed credentials in URL")
		}
		cfg.BaseURL = strings.TrimRight(rawURL, "/")

		cfg.Model = strings.TrimSpace(cfg.Model)
		modelLen := utf8.RuneCountInString(cfg.Model)
		if modelLen < 1 || modelLen > 128 {
			return fmt.Errorf("model must be between 1 and 128 characters")
		}

		cfg.APIKey = strings.TrimSpace(cfg.APIKey)
		if cfg.APIKey == "" && !AllowsEmptyAPIKey(cfg.Provider, cfg.BaseURL) {
			return fmt.Errorf("apiKey is required for non-local endpoints")
		}
		// Clear plugin_cli fields on API configs.
		cfg.Command = ""
		cfg.Args = nil
		cfg.PromptMode = ""
		cfg.OutputMode = ""
		cfg.JSONLTextField = ""
		cfg.ResumeArgs = nil
		cfg.VersionArgs = nil
		cfg.TimeoutSec = 0
		cfg.Env = nil

	case protocol.EngineKindClaudeCompat:
		cfg.Provider = strings.ToLower(strings.TrimSpace(cfg.Provider))
		if cfg.Provider == "" {
			cfg.Provider = "custom_cc"
		}
		cleanURL, err := ValidateClaudeCompatBaseURL(cfg.BaseURL)
		if err != nil {
			return err
		}
		cfg.BaseURL = cleanURL

		cfg.Model = strings.TrimSpace(cfg.Model)
		modelLen := utf8.RuneCountInString(cfg.Model)
		if modelLen < 1 || modelLen > 128 {
			return fmt.Errorf("model must be between 1 and 128 characters")
		}

		cfg.APIKey = strings.TrimSpace(cfg.APIKey)
		if cfg.APIKey == "" && !IsLocalhostURL(cfg.BaseURL) {
			return fmt.Errorf("apiKey is required for non-local endpoints")
		}
		// Clear plugin_cli fields on claude_compat configs.
		cfg.Command = ""
		cfg.Args = nil
		cfg.PromptMode = ""
		cfg.OutputMode = ""
		cfg.JSONLTextField = ""
		cfg.ResumeArgs = nil
		cfg.VersionArgs = nil
		cfg.TimeoutSec = 0
		cfg.Env = nil

	case protocol.EngineKindPluginCLI:
		cfg.Provider = strings.ToLower(strings.TrimSpace(cfg.Provider))
		if cfg.Provider == "" {
			cfg.Provider = "custom_cli"
		}
		// Clear API-only fields.
		cfg.BaseURL = ""
		cfg.Model = ""
		cfg.APIKey = ""

		if strings.ContainsAny(cfg.Command, "\r\n\x00") {
			return fmt.Errorf("command must not contain line breaks or NUL characters")
		}
		cfg.Command = strings.TrimSpace(cfg.Command)
		cmdLen := utf8.RuneCountInString(cfg.Command)
		if cmdLen < 1 || cmdLen > MaxPluginCommandLen {
			return fmt.Errorf("command must be between 1 and %d characters", MaxPluginCommandLen)
		}

		var err error
		if cfg.Args, err = validateArgList("args", cfg.Args, MaxPluginArgsCount); err != nil {
			return err
		}
		if cfg.ResumeArgs, err = validateArgList("resumeArgs", cfg.ResumeArgs, MaxPluginArgsCount); err != nil {
			return err
		}
		if cfg.VersionArgs == nil {
			cfg.VersionArgs = []string{"--version"}
		} else {
			if cfg.VersionArgs, err = validateArgList("versionArgs", cfg.VersionArgs, MaxPluginVersionArgs); err != nil {
				return err
			}
			if cfg.VersionArgs == nil {
				cfg.VersionArgs = []string{}
			}
		}

		cfg.PromptMode = strings.ToLower(strings.TrimSpace(cfg.PromptMode))
		if cfg.PromptMode == "" {
			cfg.PromptMode = PluginPromptModeStdin
		}
		switch cfg.PromptMode {
		case PluginPromptModeStdin, PluginPromptModeArg, PluginPromptModeTempFile:
		default:
			return fmt.Errorf("unsupported promptMode %q: must be stdin, arg, or temp_file", cfg.PromptMode)
		}

		cfg.OutputMode = strings.ToLower(strings.TrimSpace(cfg.OutputMode))
		if cfg.OutputMode == "" {
			cfg.OutputMode = PluginOutputModePlainStream
		}
		switch cfg.OutputMode {
		case PluginOutputModePlainStream, PluginOutputModeJSONL:
		default:
			return fmt.Errorf("unsupported outputMode %q: must be plain_stream or jsonl", cfg.OutputMode)
		}

		cfg.JSONLTextField = strings.TrimSpace(cfg.JSONLTextField)
		if cfg.JSONLTextField != "" && !jsonlFieldPathRe.MatchString(cfg.JSONLTextField) {
			return fmt.Errorf("jsonlTextField must match ^[A-Za-z0-9_.-]{1,128}$")
		}

		if cfg.TimeoutSec <= 0 {
			cfg.TimeoutSec = DefaultPluginTimeoutSec
		}
		if cfg.TimeoutSec < MinPluginTimeoutSec || cfg.TimeoutSec > MaxPluginTimeoutSec {
			return fmt.Errorf("timeoutSec must be between %d and %d", MinPluginTimeoutSec, MaxPluginTimeoutSec)
		}

		if len(cfg.Env) > MaxPluginEnvEntries {
			return fmt.Errorf("env cannot exceed %d entries", MaxPluginEnvEntries)
		}
		if len(cfg.Env) > 0 {
			cleanEnv := make(map[string]string, len(cfg.Env))
			for rawK, rawV := range cfg.Env {
				k := strings.TrimSpace(rawK)
				if !envKeyRe.MatchString(k) {
					return fmt.Errorf("invalid env variable name %q", rawK)
				}
				if rawV == "" {
					return fmt.Errorf("env variable %q value cannot be empty; use removeEnvKeys to delete", k)
				}
				if strings.ContainsRune(rawV, '\x00') {
					return fmt.Errorf("env variable %q value contains forbidden NUL byte", k)
				}
				if len(rawV) > MaxPluginEnvValLen {
					return fmt.Errorf("env variable %q value exceeds %d bytes", k, MaxPluginEnvValLen)
				}
				cleanEnv[k] = rawV
			}
			cfg.Env = cleanEnv
		} else {
			cfg.Env = nil
		}

	default:
		return fmt.Errorf("unsupported engine kind %q: must be api_openai, api_anthropic, plugin_cli, or claude_compat", cfg.Kind)
	}

	if cfg.ContextWindow <= 0 {
		cfg.ContextWindow = DefaultContextWindowForProvider(cfg.Provider)
	}
	if cfg.ContextWindow > maxContextWindow {
		cfg.ContextWindow = maxContextWindow
	}

	if strings.TrimSpace(cfg.AccentColor) == "" {
		cfg.AccentColor = DefaultAccentColorForProvider(cfg.Provider)
	}
	cfg.Source = "local"
	return nil
}

// Load reads ~/.musedesk/engines.json. Missing file returns an empty EnginesFile without error.
func (s *EngineConfigStore) Load() (*EnginesFile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.loadLocked()
}

func (s *EngineConfigStore) loadLocked() (*EnginesFile, error) {
	raw, err := os.ReadFile(s.path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return &EnginesFile{Version: enginesFileVersion, Engines: []CustomEngineConfig{}}, nil
		}
		return nil, err
	}
	var f EnginesFile
	if err := json.Unmarshal(raw, &f); err != nil {
		return nil, err
	}
	if f.Version == 0 {
		f.Version = enginesFileVersion
	}
	if f.Engines == nil {
		f.Engines = []CustomEngineConfig{}
	}
	return &f, nil
}

// Save atomically persists engines.json with 0600 permissions.
func (s *EngineConfigStore) Save(f *EnginesFile) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.saveLocked(f)
}

func (s *EngineConfigStore) saveLocked(f *EnginesFile) error {
	if f == nil {
		f = &EnginesFile{Version: enginesFileVersion, Engines: []CustomEngineConfig{}}
	}
	if f.Version == 0 {
		f.Version = enginesFileVersion
	}
	if f.Engines == nil {
		f.Engines = []CustomEngineConfig{}
	}
	dir := filepath.Dir(s.path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(f, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, "engines-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := func() {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
	}
	if err := tmp.Chmod(0o600); err != nil {
		cleanup()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		cleanup()
		return err
	}
	if err := tmp.Sync(); err != nil {
		cleanup()
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	if err := os.Rename(tmpName, s.path); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	return os.Chmod(s.path, 0o600)
}

// Get returns a copy of a stored custom engine by ID.
func (s *EngineConfigStore) Get(id string) (*CustomEngineConfig, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	f, err := s.loadLocked()
	if err != nil {
		return nil, false
	}
	target := strings.ToLower(strings.TrimSpace(id))
	for _, e := range f.Engines {
		if strings.ToLower(e.ID) == target {
			cp := e
			cp.Args = cloneStringSlice(e.Args)
			cp.ResumeArgs = cloneStringSlice(e.ResumeArgs)
			cp.VersionArgs = cloneStringSlice(e.VersionArgs)
			cp.Env = cloneStringMap(e.Env)
			return &cp, true
		}
	}
	return nil, false
}

// ListPublic returns all stored custom engines as sanitized PublicEngineConfig DTOs.
func (s *EngineConfigStore) ListPublic() ([]PublicEngineConfig, error) {
	f, err := s.Load()
	if err != nil {
		return nil, err
	}
	out := make([]PublicEngineConfig, 0, len(f.Engines))
	for _, e := range f.Engines {
		out = append(out, e.ToPublic())
	}
	return out, nil
}

// Upsert validates and creates or updates a custom API engine configuration.
// On update, an empty APIKey preserves the existing key unless ClearAPIKey is true on a local endpoint.
func (s *EngineConfigStore) Upsert(req UpsertEngineInput) (*CustomEngineConfig, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	f, err := s.loadLocked()
	if err != nil {
		return nil, err
	}

	now := time.Now().UnixMilli()
	targetID := strings.ToLower(strings.TrimSpace(req.ID))
	existingIdx := -1
	for i := range f.Engines {
		if strings.ToLower(f.Engines[i].ID) == targetID && targetID != "" {
			existingIdx = i
			break
		}
	}

	if targetID == "" {
		targetID = generateUniqueSlug(req.Kind, req.Provider, req.DisplayName, f.Engines)
	}

	if existingIdx >= 0 {
		existing := f.Engines[existingIdx]
		if engineKindFamily(existing.Kind) != engineKindFamily(req.Kind) {
			return nil, fmt.Errorf("cannot change engine kind between api, plugin_cli, and claude_compat")
		}
	}

	enabled := true
	if req.Enabled != nil {
		enabled = *req.Enabled
	} else if existingIdx >= 0 {
		enabled = f.Engines[existingIdx].Enabled
	}

	enableTools := true
	if req.EnableTools != nil {
		enableTools = *req.EnableTools
	} else if existingIdx >= 0 {
		enableTools = f.Engines[existingIdx].ToolsEnabled()
	}

	next := CustomEngineConfig{
		ID:             targetID,
		DisplayName:    req.DisplayName,
		Kind:           req.Kind,
		Provider:       req.Provider,
		BaseURL:        req.BaseURL,
		Model:          req.Model,
		APIKey:         strings.TrimSpace(req.APIKey),
		ContextWindow:  req.ContextWindow,
		AccentColor:    req.AccentColor,
		Enabled:        enabled,
		EnableTools:    &enableTools,
		Source:         "local",
		Command:        req.Command,
		Args:           cloneStringSlice(req.Args),
		PromptMode:     req.PromptMode,
		OutputMode:     req.OutputMode,
		JSONLTextField: req.JSONLTextField,
		ResumeArgs:     cloneStringSlice(req.ResumeArgs),
		VersionArgs:    req.VersionArgs,
		TimeoutSec:     req.TimeoutSec,
		CreatedAt:      now,
		UpdatedAt:      now,
	}

	if existingIdx >= 0 {
		existing := f.Engines[existingIdx]
		next.CreatedAt = existing.CreatedAt
		if next.CreatedAt == 0 {
			next.CreatedAt = now
		}
		if req.Kind == protocol.EngineKindPluginCLI {
			next.Env = MergePluginEnv(existing.Env, req.Env, req.RemoveEnvKeys, req.ClearEnv)
			if next.VersionArgs == nil && existing.VersionArgs != nil {
				next.VersionArgs = cloneStringSlice(existing.VersionArgs)
			}
		} else {
			if req.ClearAPIKey {
				if !AllowsEmptyAPIKey(next.Provider, next.BaseURL) {
					return nil, fmt.Errorf("cannot clear apiKey for non-local endpoint")
				}
				next.APIKey = ""
			} else if next.APIKey == "" {
				next.APIKey = existing.APIKey
			}
		}
		if strings.TrimSpace(next.AccentColor) == "" {
			next.AccentColor = existing.AccentColor
		}
	} else {
		if req.Kind == protocol.EngineKindPluginCLI {
			next.Env = MergePluginEnv(nil, req.Env, req.RemoveEnvKeys, req.ClearEnv)
		} else if req.ClearAPIKey {
			next.APIKey = ""
		}
	}

	if err := ValidateCustomEngineConfig(&next); err != nil {
		return nil, err
	}

	if existingIdx >= 0 {
		f.Engines[existingIdx] = next
	} else {
		f.Engines = append(f.Engines, next)
	}

	if err := s.saveLocked(f); err != nil {
		return nil, err
	}
	cp := next
	cp.Args = cloneStringSlice(next.Args)
	cp.ResumeArgs = cloneStringSlice(next.ResumeArgs)
	cp.VersionArgs = cloneStringSlice(next.VersionArgs)
	cp.Env = cloneStringMap(next.Env)
	return &cp, nil
}

// Delete removes a custom engine by ID and atomically persists engines.json.
func (s *EngineConfigStore) Delete(id string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	target := strings.ToLower(strings.TrimSpace(id))
	if protocol.IsBuiltinEngineID(protocol.EngineID(target)) {
		return false, fmt.Errorf("cannot delete built-in engine %q", target)
	}

	f, err := s.loadLocked()
	if err != nil {
		return false, err
	}
	kept := make([]CustomEngineConfig, 0, len(f.Engines))
	removed := false
	for _, e := range f.Engines {
		if strings.ToLower(e.ID) == target {
			removed = true
			continue
		}
		kept = append(kept, e)
	}
	if !removed {
		return false, nil
	}
	f.Engines = kept
	if err := s.saveLocked(f); err != nil {
		return false, err
	}
	return true, nil
}

var slugSanitizeRe = regexp.MustCompile(`[^a-z0-9_-]+`)

func engineKindFamily(kind protocol.EngineKind) string {
	switch {
	case kind.IsPluginCLI():
		return "plugin_cli"
	case kind.IsClaudeCompat():
		return "claude_compat"
	default:
		return "api"
	}
}

func generateUniqueSlug(kind protocol.EngineKind, provider, displayName string, existing []CustomEngineConfig) string {
	taken := make(map[string]bool, len(existing))
	for _, e := range existing {
		taken[strings.ToLower(e.ID)] = true
	}
	defaultSeed := "custom-api"
	reservedSuffix := "-api"
	if kind == protocol.EngineKindPluginCLI {
		defaultSeed = "custom-cli"
		reservedSuffix = "-cli"
	} else if kind == protocol.EngineKindClaudeCompat {
		defaultSeed = "cc-custom"
		reservedSuffix = "-cc"
	}
	seed := strings.ToLower(strings.TrimSpace(provider))
	if seed == "" || seed == "custom" || seed == "custom_cli" || seed == "custom_cc" {
		seed = strings.ToLower(strings.TrimSpace(displayName))
	}
	seed = slugSanitizeRe.ReplaceAllString(seed, "-")
	seed = strings.Trim(seed, "-_")
	if len(seed) < 2 {
		seed = defaultSeed
	}
	if len(seed) > 32 {
		seed = seed[:32]
	}
	if protocol.IsBuiltinEngineID(protocol.EngineID(seed)) {
		seed += reservedSuffix
	}
	if !taken[seed] && protocol.ValidateCustomEngineID(seed) == nil {
		return seed
	}
	for i := 2; i <= 999; i++ {
		cand := fmt.Sprintf("%s-%d", seed, i)
		if len(cand) > 40 {
			cand = fmt.Sprintf("%s-%d", defaultSeed, i)
		}
		if !taken[cand] && protocol.ValidateCustomEngineID(cand) == nil {
			return cand
		}
	}
	return fmt.Sprintf("%s-%d", defaultSeed, time.Now().Unix()%100000)
}
