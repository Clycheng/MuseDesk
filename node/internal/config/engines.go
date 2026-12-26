package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

const (
	enginesFileVersion = 1
	maxContextWindow   = 2000000
)

var (
	envVarRefRe       = regexp.MustCompile(`^\$([A-Za-z_][A-Za-z0-9_]*)$`)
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
	BaseURL       string              `json:"baseUrl"`
	Model         string              `json:"model"`
	APIKey        string              `json:"apiKey,omitempty"`
	ContextWindow int                 `json:"contextWindow"`
	AccentColor   string              `json:"accentColor,omitempty"`
	Enabled       bool                `json:"enabled"`
	EnableTools   *bool               `json:"enableTools,omitempty"`
	Source        string              `json:"source,omitempty"`
	CreatedAt     int64               `json:"createdAt"`
	UpdatedAt     int64               `json:"updatedAt"`
}

// ToolsEnabled returns whether local workspace tool calling is enabled for this API engine.
// Missing/nil values default to true so US-0301 engines.json configs upgrade seamlessly.
func (c CustomEngineConfig) ToolsEnabled() bool {
	return c.EnableTools == nil || *c.EnableTools
}

// PublicEngineConfig is the sanitized outbound representation of CustomEngineConfig.
// Structurally omits APIKey so plaintext secrets can never be marshaled over WSS/HTTP.
type PublicEngineConfig struct {
	ID            string              `json:"id"`
	DisplayName   string              `json:"displayName"`
	Kind          protocol.EngineKind `json:"kind"`
	Provider      string              `json:"provider"`
	BaseURL       string              `json:"baseUrl"`
	Model         string              `json:"model"`
	ContextWindow int                 `json:"contextWindow"`
	AccentColor   string              `json:"accentColor,omitempty"`
	Enabled       bool                `json:"enabled"`
	EnableTools   bool                `json:"enableTools"`
	Source        string              `json:"source,omitempty"`
	HasAPIKey     bool                `json:"hasApiKey"`
	APIKeyPreview string              `json:"apiKeyPreview"`
	EnvVarMissing bool                `json:"envVarMissing,omitempty"`
	CreatedAt     int64               `json:"createdAt"`
	UpdatedAt     int64               `json:"updatedAt"`
}

// UpsertEngineInput represents a create or update request from WSS clients.
type UpsertEngineInput struct {
	ID            string              `json:"id"`
	DisplayName   string              `json:"displayName"`
	Kind          protocol.EngineKind `json:"kind"`
	Provider      string              `json:"provider"`
	BaseURL       string              `json:"baseUrl"`
	Model         string              `json:"model"`
	APIKey        string              `json:"apiKey"`
	ClearAPIKey   bool                `json:"clearApiKey"`
	ContextWindow int                 `json:"contextWindow"`
	AccentColor   string              `json:"accentColor"`
	Enabled       *bool               `json:"enabled"`
	EnableTools   *bool               `json:"enableTools"`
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
	case "anthropic":
		return 200000
	case "ollama":
		return 32768
	case "deepseek", "kimi", "qwen", "openai", "custom":
		return 128000
	default:
		return 128000
	}
}

// DefaultAccentColorForProvider returns the theme accent hex for a preset provider.
func DefaultAccentColorForProvider(provider string) string {
	switch strings.ToLower(strings.TrimSpace(provider)) {
	case "deepseek":
		return "#2563eb"
	case "kimi":
		return "#7c3aed"
	case "qwen":
		return "#0891b2"
	case "openai":
		return "#059669"
	case "anthropic":
		return "#ea580c"
	case "ollama":
		return "#475569"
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

// ToPublic converts a CustomEngineConfig into a secret-free PublicEngineConfig.
func (c CustomEngineConfig) ToPublic() PublicEngineConfig {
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

// ValidateCustomEngineConfig normalizes and validates a custom API engine configuration.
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
	default:
		return fmt.Errorf("unsupported engine kind %q: must be api_openai or api_anthropic", cfg.Kind)
	}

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
		targetID = generateUniqueSlug(req.Provider, req.DisplayName, f.Engines)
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
		ID:            targetID,
		DisplayName:   req.DisplayName,
		Kind:          req.Kind,
		Provider:      req.Provider,
		BaseURL:       req.BaseURL,
		Model:         req.Model,
		APIKey:        strings.TrimSpace(req.APIKey),
		ContextWindow: req.ContextWindow,
		AccentColor:   req.AccentColor,
		Enabled:       enabled,
		EnableTools:   &enableTools,
		Source:        "local",
		CreatedAt:     now,
		UpdatedAt:     now,
	}

	if existingIdx >= 0 {
		existing := f.Engines[existingIdx]
		next.CreatedAt = existing.CreatedAt
		if next.CreatedAt == 0 {
			next.CreatedAt = now
		}
		if req.ClearAPIKey {
			if !AllowsEmptyAPIKey(next.Provider, next.BaseURL) {
				return nil, fmt.Errorf("cannot clear apiKey for non-local endpoint")
			}
			next.APIKey = ""
		} else if next.APIKey == "" {
			next.APIKey = existing.APIKey
		}
		if strings.TrimSpace(next.AccentColor) == "" {
			next.AccentColor = existing.AccentColor
		}
	} else if req.ClearAPIKey {
		next.APIKey = ""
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

func generateUniqueSlug(provider, displayName string, existing []CustomEngineConfig) string {
	taken := make(map[string]bool, len(existing))
	for _, e := range existing {
		taken[strings.ToLower(e.ID)] = true
	}
	seed := strings.ToLower(strings.TrimSpace(provider))
	if seed == "" || seed == "custom" {
		seed = strings.ToLower(strings.TrimSpace(displayName))
	}
	seed = slugSanitizeRe.ReplaceAllString(seed, "-")
	seed = strings.Trim(seed, "-_")
	if len(seed) < 2 {
		seed = "custom-api"
	}
	if len(seed) > 32 {
		seed = seed[:32]
	}
	if protocol.IsBuiltinEngineID(protocol.EngineID(seed)) {
		seed += "-api"
	}
	if !taken[seed] && protocol.ValidateCustomEngineID(seed) == nil {
		return seed
	}
	for i := 2; i <= 999; i++ {
		cand := fmt.Sprintf("%s-%d", seed, i)
		if len(cand) > 40 {
			cand = fmt.Sprintf("api-%d", i)
		}
		if !taken[cand] && protocol.ValidateCustomEngineID(cand) == nil {
			return cand
		}
	}
	return fmt.Sprintf("api-%d", time.Now().Unix()%100000)
}
