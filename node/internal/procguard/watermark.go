package procguard

import (
	"os"
	"strconv"
	"strings"
)

// DefaultNProcWarnRatio is the default RLIMIT_NPROC utilization ratio (80%)
// at which MuseDesk triggers emergency idle-session eviction, alerts, and circuit-breaking.
const DefaultNProcWarnRatio = 0.80

// NProcSnapshot reports current user process count vs soft RLIMIT_NPROC.
type NProcSnapshot struct {
	Current   int
	Limit     int
	Ratio     float64
	Supported bool
}

// Exceeds returns true when Supported, Limit > 0, and utilization exceeds thresholdRatio.
func (s NProcSnapshot) Exceeds(thresholdRatio float64) bool {
	if !s.Supported || s.Limit <= 0 || thresholdRatio <= 0 {
		return false
	}
	return s.Ratio > thresholdRatio
}

// EffectiveNProcWarnRatio resolves MUSEDESK_NPROC_WARN_RATIO (default 0.80, clamped [0.10, 0.99]).
func EffectiveNProcWarnRatio() float64 {
	raw := strings.TrimSpace(os.Getenv("MUSEDESK_NPROC_WARN_RATIO"))
	if raw == "" {
		return DefaultNProcWarnRatio
	}
	v, err := strconv.ParseFloat(raw, 64)
	if err != nil || v < 0.10 || v > 0.99 {
		return DefaultNProcWarnRatio
	}
	return v
}
