package config

import (
	"net/url"
	"path/filepath"
	"regexp"
	"strings"
	"sync"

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

	providerAccentColors = map[string]string{
		"deepseek":    "#2563eb",
		"deepseek_cc": "#2563eb",
		"kimi":        "#7c3aed",
		"kimi_cli":    "#7c3aed",
		"kimi_cc":     "#7c3aed",
		"zhipu_cc":    "#0ea5e9",
		"minimax_cc":  "#ec4899",
		"qwen":        "#0891b2",
		"qwen_cc":     "#0891b2",
		"custom_cc":   "#d97706",
		"openai":      "#059669",
		"anthropic":   "#ea580c",
		"ollama":      "#475569",
		"gemini_cli":  "#0284c7",
		"aider":       "#0d9488",
		"opencode":    "#334155",
		"custom_cli":  "#0f766e",
	}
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
func (c CustomEngineConfig) ToolsEnabled() bool {
	if c.Kind == protocol.EngineKindPluginCLI || c.Kind == protocol.EngineKindClaudeCompat {
		return true
	}
	return c.EnableTools == nil || *c.EnableTools
}

// PublicEngineConfig is the sanitized outbound representation of CustomEngineConfig.
// Structurally omits APIKey and Env values so plaintext secrets can never be marshaled over WSS/HTTP.
type PublicEngineConfig struct {
	ID             string              `json:"id"`
	DisplayName    string              `json:"displayName"`
	Kind           protocol.EngineKind `json:"kind"`
	Provider       string              `json:"provider"`
	BaseURL        string              `json:"baseUrl,omitempty"`
	Model          string              `json:"model,omitempty"`
	ContextWindow  int                 `json:"contextWindow"`
	AccentColor    string              `json:"accentColor,omitempty"`
	Enabled        bool                `json:"enabled"`
	EnableTools    bool                `json:"enableTools"`
	Source         string              `json:"source,omitempty"`
	HasAPIKey      bool                `json:"hasApiKey,omitempty"`
	APIKeyPreview  string              `json:"apiKeyPreview,omitempty"`
	EnvVarMissing  bool                `json:"envVarMissing,omitempty"`
	Command        string              `json:"command,omitempty"`
	Args           []string            `json:"args,omitempty"`
	PromptMode     string              `json:"promptMode,omitempty"`
	OutputMode     string              `json:"outputMode,omitempty"`
	JSONLTextField string              `json:"jsonlTextField,omitempty"`
	ResumeArgs     []string            `json:"resumeArgs,omitempty"`
	VersionArgs    []string            `json:"versionArgs,omitempty"`
	TimeoutSec     int                 `json:"timeoutSec,omitempty"`
	EnvKeys        []string            `json:"envKeys,omitempty"`
	HasEnv         bool                `json:"hasEnv,omitempty"`
	Installed      *bool               `json:"installed,omitempty"`
	Version        string              `json:"version,omitempty"`
	ResolvedPath   string              `json:"resolvedPath,omitempty"`
	CreatedAt      int64               `json:"createdAt"`
	UpdatedAt      int64               `json:"updatedAt"`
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
	return &EngineConfigStore{path: filepath.Join(baseDir, "engines.json")}
}

// Path returns the full local file path of engines.json.
func (s *EngineConfigStore) Path() string { return s.path }

// DefaultContextWindowForProvider returns the default context window for a preset provider.
func DefaultContextWindowForProvider(provider string) int {
	switch strings.ToLower(strings.TrimSpace(provider)) {
	case "kimi_cc", "qwen_cc":
		return 256000
	case "anthropic", "minimax_cc", "custom_cc":
		return 200000
	case "ollama":
		return 32768
	default:
		return 128000
	}
}

// DefaultAccentColorForProvider returns the theme accent hex for a preset provider.
func DefaultAccentColorForProvider(provider string) string {
	if color, ok := providerAccentColors[strings.ToLower(strings.TrimSpace(provider))]; ok {
		return color
	}
	return "#0284c7"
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
