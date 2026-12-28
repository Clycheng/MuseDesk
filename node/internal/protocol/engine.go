package protocol

import (
	"fmt"
	"regexp"
	"strings"
)

var engineIDSlugRe = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{1,39}$`)

// BuiltinEngineOrder defines the canonical display order for built-in CLI engines.
var BuiltinEngineOrder = []EngineID{
	EngineClaude,
	EngineCodex,
	EngineAntigravity,
}

// IsPluginCLI returns true when the engine kind is a declarative local plugin CLI.
func (k EngineKind) IsPluginCLI() bool {
	return k == EngineKindPluginCLI
}

// IsAPI returns true when the engine kind is an OpenAI- or Anthropic-compatible HTTP API.
func (k EngineKind) IsAPI() bool {
	return k == EngineKindAPIOpenAI || k == EngineKindAPIAnthropic
}

// IsClaudeCompat returns true when the engine kind runs native Claude Code against an Anthropic-compatible endpoint.
func (k EngineKind) IsClaudeCompat() bool {
	return k == EngineKindClaudeCompat
}

// IsBuiltinEngineID returns true if id is one of the three built-in CLI engines.
func IsBuiltinEngineID(id EngineID) bool {
	switch EngineID(strings.ToLower(strings.TrimSpace(string(id)))) {
	case EngineClaude, EngineCodex, EngineAntigravity:
		return true
	default:
		return false
	}
}

// ValidateEngineID validates any engine ID against the slug rule.
func ValidateEngineID(id string) error {
	clean := strings.ToLower(strings.TrimSpace(id))
	if !engineIDSlugRe.MatchString(clean) {
		return fmt.Errorf("invalid engine id %q: must match ^[a-z0-9][a-z0-9_-]{1,39}$", id)
	}
	return nil
}

// ValidateCustomEngineID validates a custom engine slug and rejects built-in IDs.
func ValidateCustomEngineID(id string) error {
	clean := strings.ToLower(strings.TrimSpace(id))
	if err := ValidateEngineID(clean); err != nil {
		return err
	}
	if IsBuiltinEngineID(EngineID(clean)) {
		return fmt.Errorf("engine id %q is reserved for built-in engines", clean)
	}
	return nil
}

// BuiltinEngineMeta enriches a built-in EngineStatus with non-sensitive metadata.
func BuiltinEngineMeta(st EngineStatus) EngineStatus {
	enabled := true
	caps := &EngineCapabilities{
		SupportsQuota:    true,
		SupportsTools:    true,
		SupportsThinking: true,
		SupportsVision:   true,
	}
	st.Kind = EngineKindBuiltinCLI
	st.Source = "local"
	st.Enabled = &enabled
	st.Capabilities = caps
	switch st.Engine {
	case EngineClaude:
		if st.DisplayName == "" {
			st.DisplayName = "Claude"
		}
		if st.Provider == "" {
			st.Provider = "claude"
		}
		if st.AccentColor == "" {
			st.AccentColor = "#ff9f0a"
		}
		if st.ContextWindow == 0 {
			st.ContextWindow = 200000
		}
	case EngineCodex:
		if st.DisplayName == "" {
			st.DisplayName = "Codex"
		}
		if st.Provider == "" {
			st.Provider = "codex"
		}
		if st.AccentColor == "" {
			st.AccentColor = "#40c8e0"
		}
		if st.ContextWindow == 0 {
			st.ContextWindow = 200000
		}
	case EngineAntigravity:
		if st.DisplayName == "" {
			st.DisplayName = "Antigravity"
		}
		if st.Provider == "" {
			st.Provider = "antigravity"
		}
		if st.AccentColor == "" {
			st.AccentColor = "#7d7aff"
		}
		if st.ContextWindow == 0 {
			st.ContextWindow = 200000
		}
	}
	return st
}
