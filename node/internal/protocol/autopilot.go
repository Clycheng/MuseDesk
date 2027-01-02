package protocol

import (
	"fmt"
	"strings"
)

const (
	EnvelopeTypeRuntimeSetAutopilot                                                                                = "runtime.setAutopilot"
	CodeAutopilotBudgetExhausted, CodeAutopilotWaveLimit, CodeAutopilotResourceGuard                               = "autopilot_budget_exhausted", "autopilot_wave_limit", "autopilot_resource_guard"
	DefaultAutopilotMaxWavesPerDay, MinAutopilotMaxWavesPerDay, MaxAutopilotMaxWavesPerDay                         = 6, 1, 20
	DefaultAutopilotMaxTurnsPerWave, MinAutopilotMaxTurnsPerWave, MaxAutopilotMaxTurnsPerWave                      = 30, 5, 60
	DefaultAutopilotMaxConsecutiveFailures, MinAutopilotMaxConsecutiveFailures, MaxAutopilotMaxConsecutiveFailures = 2, 1, 5
	DefaultAutopilotCooldownSec, MinAutopilotCooldownSec, MaxAutopilotCooldownSec                                  = 60, 10, 600
	DefaultAutopilotConstitutionPath, MaxAutopilotConstitutionPathLen                                              = "EVOLUTION.md", 160
)

// ThreadAutopilotConfig defines per-group Wave Autopilot safety budgets and constitution path.
type ThreadAutopilotConfig struct {
	MaxWavesPerDay         int    `json:"maxWavesPerDay"`
	MaxTurnsPerWave        int    `json:"maxTurnsPerWave"`
	MaxConsecutiveFailures int    `json:"maxConsecutiveFailures"`
	CooldownSec            int    `json:"cooldownSec"`
	ConstitutionPath       string `json:"constitutionPath,omitempty"`
}

// ThreadAutopilotState is the wire-visible Wave Autopilot state for a free group.
type ThreadAutopilotState struct {
	Enabled             bool                  `json:"enabled"`
	Config              ThreadAutopilotConfig `json:"config"`
	WaveIndex           int                   `json:"waveIndex"`
	WavesToday          int                   `json:"wavesToday"`
	WavesDayKey         string                `json:"wavesDayKey,omitempty"`
	WaveTurns           int                   `json:"waveTurns"`
	ConsecutiveFailures int                   `json:"consecutiveFailures"`
	HandoffStreak       int                   `json:"handoffStreak"`
	CooldownUntilMs     int64                 `json:"cooldownUntilMs,omitempty"`
	LastStopReason      string                `json:"lastStopReason,omitempty"`
	ConstitutionFound   bool                  `json:"constitutionFound"`
	LastSignalCount     int                   `json:"lastSignalCount"`
}

// DefaultAutopilotConfig returns safe default budgets for Wave Autopilot.
func DefaultAutopilotConfig() ThreadAutopilotConfig {
	return ThreadAutopilotConfig{
		MaxWavesPerDay:         DefaultAutopilotMaxWavesPerDay,
		MaxTurnsPerWave:        DefaultAutopilotMaxTurnsPerWave,
		MaxConsecutiveFailures: DefaultAutopilotMaxConsecutiveFailures,
		CooldownSec:            DefaultAutopilotCooldownSec,
		ConstitutionPath:       DefaultAutopilotConstitutionPath,
	}
}

func isReservedWinDeviceSegment(seg string) bool {
	s := strings.TrimRight(strings.TrimSpace(seg), ". ")
	if idx := strings.IndexByte(s, '.'); idx >= 0 {
		s = strings.TrimSpace(s[:idx])
	}
	switch strings.ToUpper(s) {
	case "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9":
		return true
	}
	return false
}

func hasDrivePrefix(s string) bool {
	return len(s) >= 2 && s[1] == ':' && ((s[0] >= 'a' && s[0] <= 'z') || (s[0] >= 'A' && s[0] <= 'Z'))
}

func isUnsafeConstitutionSegment(seg string) bool {
	return seg == "" || seg == "." || seg == ".." || strings.ContainsRune(seg, ':') || isReservedWinDeviceSegment(seg)
}

// ValidateAutopilotConstitutionPath normalizes and validates a workspace-relative constitution path.
func ValidateAutopilotConstitutionPath(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return DefaultAutopilotConstitutionPath, nil
	}
	if len([]rune(trimmed)) > MaxAutopilotConstitutionPathLen {
		return "", fmt.Errorf("constitutionPath exceeds %d chars", MaxAutopilotConstitutionPathLen)
	}
	if strings.ContainsRune(trimmed, '\x00') || strings.HasPrefix(strings.ToLower(trimmed), "file://") {
		return "", fmt.Errorf("constitutionPath contains illegal scheme or NUL")
	}
	slashed := strings.ReplaceAll(trimmed, "\\", "/")
	if strings.HasPrefix(slashed, "/") || hasDrivePrefix(slashed) {
		return "", fmt.Errorf("constitutionPath must be workspace-relative")
	}
	for strings.HasPrefix(slashed, "./") {
		slashed = strings.TrimPrefix(slashed, "./")
	}
	if slashed == "" || slashed == "." {
		return DefaultAutopilotConstitutionPath, nil
	}
	if strings.HasSuffix(slashed, "/") {
		return "", fmt.Errorf("constitutionPath must point to a file")
	}
	parts := strings.Split(slashed, "/")
	for _, seg := range parts {
		if isUnsafeConstitutionSegment(seg) {
			return "", fmt.Errorf("constitutionPath contains unsafe segment %q", seg)
		}
	}
	return strings.Join(parts, "/"), nil
}

func clampInt(v, defVal, minVal, maxVal int) int {
	if v <= 0 {
		return defVal
	}
	return min(max(v, minVal), maxVal)
}

// NormalizeAutopilotConfig clamps all budget fields into safe bounds and sanitizes ConstitutionPath.
func NormalizeAutopilotConfig(cfg ThreadAutopilotConfig) ThreadAutopilotConfig {
	cPath, err := ValidateAutopilotConstitutionPath(cfg.ConstitutionPath)
	if err != nil {
		cPath = DefaultAutopilotConstitutionPath
	}
	return ThreadAutopilotConfig{
		MaxWavesPerDay:         clampInt(cfg.MaxWavesPerDay, DefaultAutopilotMaxWavesPerDay, MinAutopilotMaxWavesPerDay, MaxAutopilotMaxWavesPerDay),
		MaxTurnsPerWave:        clampInt(cfg.MaxTurnsPerWave, DefaultAutopilotMaxTurnsPerWave, MinAutopilotMaxTurnsPerWave, MaxAutopilotMaxTurnsPerWave),
		MaxConsecutiveFailures: clampInt(cfg.MaxConsecutiveFailures, DefaultAutopilotMaxConsecutiveFailures, MinAutopilotMaxConsecutiveFailures, MaxAutopilotMaxConsecutiveFailures),
		CooldownSec:            clampInt(cfg.CooldownSec, DefaultAutopilotCooldownSec, MinAutopilotCooldownSec, MaxAutopilotCooldownSec),
		ConstitutionPath:       cPath,
	}
}

// Clone returns a shallow copy of ThreadAutopilotState safe for cross-goroutine broadcast.
func (s *ThreadAutopilotState) Clone() *ThreadAutopilotState {
	if s == nil {
		return nil
	}
	cp := *s
	return &cp
}
