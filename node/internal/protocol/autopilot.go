package protocol

const (
	EnvelopeTypeRuntimeSetAutopilot = "runtime.setAutopilot"

	CodeAutopilotBudgetExhausted = "autopilot_budget_exhausted"
	CodeAutopilotWaveLimit       = "autopilot_wave_limit"
	CodeAutopilotResourceGuard   = "autopilot_resource_guard"

	DefaultAutopilotMaxWavesPerDay         = 6
	MinAutopilotMaxWavesPerDay             = 1
	MaxAutopilotMaxWavesPerDay             = 20
	DefaultAutopilotMaxTurnsPerWave        = 30
	MinAutopilotMaxTurnsPerWave            = 5
	MaxAutopilotMaxTurnsPerWave            = 60
	DefaultAutopilotMaxConsecutiveFailures = 2
	MinAutopilotMaxConsecutiveFailures     = 1
	MaxAutopilotMaxConsecutiveFailures     = 5
	DefaultAutopilotCooldownSec            = 60
	MinAutopilotCooldownSec                = 10
	MaxAutopilotCooldownSec                = 600
)

// ThreadAutopilotConfig defines per-group Wave Autopilot safety budgets.
type ThreadAutopilotConfig struct {
	MaxWavesPerDay         int `json:"maxWavesPerDay"`
	MaxTurnsPerWave        int `json:"maxTurnsPerWave"`
	MaxConsecutiveFailures int `json:"maxConsecutiveFailures"`
	CooldownSec            int `json:"cooldownSec"`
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
}

// DefaultAutopilotConfig returns safe default budgets for Wave Autopilot.
func DefaultAutopilotConfig() ThreadAutopilotConfig {
	return ThreadAutopilotConfig{
		MaxWavesPerDay:         DefaultAutopilotMaxWavesPerDay,
		MaxTurnsPerWave:        DefaultAutopilotMaxTurnsPerWave,
		MaxConsecutiveFailures: DefaultAutopilotMaxConsecutiveFailures,
		CooldownSec:            DefaultAutopilotCooldownSec,
	}
}

func clampInt(v, defVal, minVal, maxVal int) int {
	if v <= 0 {
		return defVal
	}
	return min(max(v, minVal), maxVal)
}

// NormalizeAutopilotConfig clamps all budget fields into safe bounds.
func NormalizeAutopilotConfig(cfg ThreadAutopilotConfig) ThreadAutopilotConfig {
	return ThreadAutopilotConfig{
		MaxWavesPerDay:         clampInt(cfg.MaxWavesPerDay, DefaultAutopilotMaxWavesPerDay, MinAutopilotMaxWavesPerDay, MaxAutopilotMaxWavesPerDay),
		MaxTurnsPerWave:        clampInt(cfg.MaxTurnsPerWave, DefaultAutopilotMaxTurnsPerWave, MinAutopilotMaxTurnsPerWave, MaxAutopilotMaxTurnsPerWave),
		MaxConsecutiveFailures: clampInt(cfg.MaxConsecutiveFailures, DefaultAutopilotMaxConsecutiveFailures, MinAutopilotMaxConsecutiveFailures, MaxAutopilotMaxConsecutiveFailures),
		CooldownSec:            clampInt(cfg.CooldownSec, DefaultAutopilotCooldownSec, MinAutopilotCooldownSec, MaxAutopilotCooldownSec),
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
