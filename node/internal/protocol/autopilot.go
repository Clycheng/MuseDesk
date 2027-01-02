package protocol

import (
	"fmt"
	"slices"
	"strings"
)

const (
	EnvelopeTypeRuntimeSetAutopilot                                                                                                    = "runtime.setAutopilot"
	EnvelopeTypeRuntimeInitAutopilotConstitution                                                                                       = "runtime.initAutopilotConstitution"
	EnvelopeTypeRuntimeReadAutopilotConstitution                                                                                       = "runtime.readAutopilotConstitution"
	EnvelopeTypeRuntimeSaveAutopilotConstitution                                                                                       = "runtime.saveAutopilotConstitution"
	EnvelopeTypeRuntimeAutopilotConstitution                                                                                           = "runtime.autopilotConstitution"
	EnvelopeTypeRuntimeTriggerAutopilotWave                                                                                            = "runtime.triggerAutopilotWave"
	EnvelopeTypeRuntimePreviewAutopilotSignals                                                                                         = "runtime.previewAutopilotSignals"
	CodeAutopilotBudgetExhausted, CodeAutopilotWaveLimit, CodeAutopilotResourceGuard                                                   = "autopilot_budget_exhausted", "autopilot_wave_limit", "autopilot_resource_guard"
	CodeAutopilotWaveBusy, CodeAutopilotNotEnabled                                                                                     = "autopilot_wave_busy", "autopilot_not_enabled"
	MaxAutopilotPreWaveSignals, MaxAutopilotSignalRunes                                                                                = 5, 160
	AutopilotWaveOutcomeCompleted, AutopilotWaveOutcomeBudgetExhausted, AutopilotWaveOutcomeStalled, AutopilotWaveOutcomeResourceGuard = "completed", "budget_exhausted", "stalled", "resource_guard"
	ErrCodeConstitutionConflict, ErrCodeConstitutionTruncated, ErrCodeConstitutionTooLarge                                             = "conflict", "truncated", "too_large"
	ErrCodeConstitutionInvalidPath, ErrCodeConstitutionInvalidUTF8, ErrCodeConstitutionNotFound                                        = "invalid_path", "invalid_utf8", "not_found"
	DefaultAutopilotMaxWavesPerDay, MinAutopilotMaxWavesPerDay, MaxAutopilotMaxWavesPerDay                                             = 6, 1, 20
	DefaultAutopilotMaxTurnsPerWave, MinAutopilotMaxTurnsPerWave, MaxAutopilotMaxTurnsPerWave                                          = 30, 5, 60
	DefaultAutopilotMaxConsecutiveFailures, MinAutopilotMaxConsecutiveFailures, MaxAutopilotMaxConsecutiveFailures                     = 2, 1, 5
	DefaultAutopilotCooldownSec, MinAutopilotCooldownSec, MaxAutopilotCooldownSec                                                      = 60, 10, 600
	DefaultAutopilotConstitutionPath, MaxAutopilotConstitutionPathLen, MaxAutopilotRecentWaves, MaxAutopilotConstitutionBytes          = "EVOLUTION.md", 160, 10, 32 * 1024
)

// AutopilotConstitutionPayload is the wire response for runtime.read/saveAutopilotConstitution.
type AutopilotConstitutionPayload struct {
	ThreadID         string `json:"threadId"`
	ConstitutionPath string `json:"constitutionPath"`
	Found            bool   `json:"found"`
	Content          string `json:"content"`
	SHA256           string `json:"sha256"`
	SizeBytes        int64  `json:"sizeBytes"`
	Truncated        bool   `json:"truncated"`
	Action           string `json:"action"`
	Saved            bool   `json:"saved"`
	ErrorCode        string `json:"errorCode,omitempty"`
	Error            string `json:"error,omitempty"`
}

// ThreadAutopilotWaveRecord captures a compact audit entry for a finished or halted wave.
type ThreadAutopilotWaveRecord struct {
	WaveIndex    int    `json:"waveIndex"`
	Outcome      string `json:"outcome"`
	Turns        int    `json:"turns"`
	SignalCount  int    `json:"signalCount"`
	FinishedAtMs int64  `json:"finishedAtMs"`
	Reason       string `json:"reason,omitempty"`
}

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
	Enabled             bool                        `json:"enabled"`
	Config              ThreadAutopilotConfig       `json:"config"`
	WaveIndex           int                         `json:"waveIndex"`
	WavesToday          int                         `json:"wavesToday"`
	WavesDayKey         string                      `json:"wavesDayKey,omitempty"`
	WaveTurns           int                         `json:"waveTurns"`
	ConsecutiveFailures int                         `json:"consecutiveFailures"`
	HandoffStreak       int                         `json:"handoffStreak"`
	CooldownUntilMs     int64                       `json:"cooldownUntilMs,omitempty"`
	LastStopReason      string                      `json:"lastStopReason,omitempty"`
	ConstitutionFound   bool                        `json:"constitutionFound"`
	LastSignalCount     int                         `json:"lastSignalCount"`
	LastSignals         []string                    `json:"lastSignals,omitempty"`
	RecentWaves         []ThreadAutopilotWaveRecord `json:"recentWaves,omitempty"`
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

// NormalizeAutopilotRecentWaves validates, clamps, and deep-copies recent wave audit records.
func NormalizeAutopilotRecentWaves(in []ThreadAutopilotWaveRecord) []ThreadAutopilotWaveRecord {
	if len(in) == 0 {
		return nil
	}
	out := make([]ThreadAutopilotWaveRecord, 0, min(len(in), MaxAutopilotRecentWaves))
	for _, r := range in {
		switch r.Outcome {
		case AutopilotWaveOutcomeCompleted, AutopilotWaveOutcomeBudgetExhausted, AutopilotWaveOutcomeStalled, AutopilotWaveOutcomeResourceGuard:
		default:
			continue
		}
		reason := strings.TrimSpace(r.Reason)
		if rs := []rune(reason); len(rs) > 120 {
			reason = string(rs[:120])
		}
		out = append(out, ThreadAutopilotWaveRecord{
			WaveIndex: max(1, r.WaveIndex), Outcome: r.Outcome,
			Turns: max(0, r.Turns), SignalCount: max(0, r.SignalCount),
			FinishedAtMs: max(0, r.FinishedAtMs), Reason: reason,
		})
		if len(out) >= MaxAutopilotRecentWaves {
			break
		}
	}
	return out
}

// NormalizeAutopilotSignals trims, drops blanks, clips each item to <=160 runes, and caps at 5 entries.
func NormalizeAutopilotSignals(in []string) []string {
	out := make([]string, 0, min(len(in), MaxAutopilotPreWaveSignals))
	for _, raw := range in {
		s := strings.TrimSpace(raw)
		if s == "" {
			continue
		}
		if rs := []rune(s); len(rs) > MaxAutopilotSignalRunes {
			s = string(rs[:MaxAutopilotSignalRunes])
		}
		if out = append(out, s); len(out) >= MaxAutopilotPreWaveSignals {
			break
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

// Clone returns a deep-copied ThreadAutopilotState safe for cross-goroutine broadcast.
func (s *ThreadAutopilotState) Clone() *ThreadAutopilotState {
	if s == nil {
		return nil
	}
	cp := *s
	cp.LastSignals = slices.Clone(s.LastSignals)
	cp.RecentWaves = slices.Clone(s.RecentWaves)
	return &cp
}
