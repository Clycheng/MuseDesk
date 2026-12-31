package config

import (
	"fmt"
	"net/url"
	"strings"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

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

func validateModelName(raw string) (string, error) {
	model := strings.TrimSpace(raw)
	if n := utf8.RuneCountInString(model); n < 1 || n > 128 {
		return "", fmt.Errorf("model must be between 1 and 128 characters")
	}
	return model, nil
}

func clearPluginCLIFields(cfg *CustomEngineConfig) {
	cfg.Command = ""
	cfg.Args = nil
	cfg.PromptMode = ""
	cfg.OutputMode = ""
	cfg.JSONLTextField = ""
	cfg.ResumeArgs = nil
	cfg.VersionArgs = nil
	cfg.TimeoutSec = 0
	cfg.Env = nil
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
	if nameLen := utf8.RuneCountInString(cfg.DisplayName); nameLen < 1 || nameLen > 32 {
		return fmt.Errorf("displayName must be between 1 and 32 characters")
	}

	var err error
	switch cfg.Kind {
	case protocol.EngineKindAPIOpenAI, protocol.EngineKindAPIAnthropic:
		err = validateAPIEngineConfig(cfg)
	case protocol.EngineKindClaudeCompat:
		err = validateClaudeCompatEngineConfig(cfg)
	case protocol.EngineKindPluginCLI:
		err = validatePluginCLIEngineConfig(cfg)
	default:
		return fmt.Errorf("unsupported engine kind %q: must be api_openai, api_anthropic, plugin_cli, or claude_compat", cfg.Kind)
	}
	if err != nil {
		return err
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

func validateAPIEngineConfig(cfg *CustomEngineConfig) error {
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

	if cfg.Model, err = validateModelName(cfg.Model); err != nil {
		return err
	}
	cfg.APIKey = strings.TrimSpace(cfg.APIKey)
	if cfg.APIKey == "" && !AllowsEmptyAPIKey(cfg.Provider, cfg.BaseURL) {
		return fmt.Errorf("apiKey is required for non-local endpoints")
	}
	clearPluginCLIFields(cfg)
	return nil
}

func validateClaudeCompatEngineConfig(cfg *CustomEngineConfig) error {
	cfg.Provider = strings.ToLower(strings.TrimSpace(cfg.Provider))
	if cfg.Provider == "" {
		cfg.Provider = "custom_cc"
	}
	cleanURL, err := ValidateClaudeCompatBaseURL(cfg.BaseURL)
	if err != nil {
		return err
	}
	cfg.BaseURL = cleanURL

	if cfg.Model, err = validateModelName(cfg.Model); err != nil {
		return err
	}
	cfg.APIKey = strings.TrimSpace(cfg.APIKey)
	if cfg.APIKey == "" && !IsLocalhostURL(cfg.BaseURL) {
		return fmt.Errorf("apiKey is required for non-local endpoints")
	}
	clearPluginCLIFields(cfg)
	return nil
}

func validatePluginCLIEngineConfig(cfg *CustomEngineConfig) error {
	cfg.Provider = strings.ToLower(strings.TrimSpace(cfg.Provider))
	if cfg.Provider == "" {
		cfg.Provider = "custom_cli"
	}
	cfg.BaseURL, cfg.Model, cfg.APIKey = "", "", ""

	if strings.ContainsAny(cfg.Command, "\r\n\x00") {
		return fmt.Errorf("command must not contain line breaks or NUL characters")
	}
	cfg.Command = strings.TrimSpace(cfg.Command)
	if cmdLen := utf8.RuneCountInString(cfg.Command); cmdLen < 1 || cmdLen > MaxPluginCommandLen {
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
	if err := validatePluginModes(cfg); err != nil {
		return err
	}
	return validatePluginEnv(cfg)
}

func validatePluginModes(cfg *CustomEngineConfig) error {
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
	return nil
}

func validatePluginEnv(cfg *CustomEngineConfig) error {
	if len(cfg.Env) > MaxPluginEnvEntries {
		return fmt.Errorf("env cannot exceed %d entries", MaxPluginEnvEntries)
	}
	if len(cfg.Env) == 0 {
		cfg.Env = nil
		return nil
	}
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
	return nil
}
