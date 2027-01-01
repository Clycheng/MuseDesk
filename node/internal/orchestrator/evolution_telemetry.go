package orchestrator

import (
	"context"
	"fmt"
	"math"
	"strings"
	"sync"
	"time"

	"github.com/musedesk/musedesk/node/internal/procguard"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	evoEngineWindow             = 15 * time.Minute
	evoEngineCooldownDuration   = 10 * time.Minute
	evoEngineMinSamples         = 3
	evoEngineErrorRateThreshold = 0.40
	evoAgentIdleDaysThreshold   = 14
)

type evolutionEngineHealth struct {
	mu               sync.Mutex
	draftMu          sync.Mutex
	selfHealMu       sync.Mutex
	selfHealActive   map[string]bool
	cooldownUntil    map[protocol.EngineID]time.Time
	cooldownReason   map[protocol.EngineID]string
	nowFn            func() time.Time
	nprocFn          func() procguard.NProcSnapshot
	maintStatusFn    func(context.Context) (protocol.MaintenanceReport, error)
	selfHealVerifyFn func(context.Context, string, *storage.EvolutionDefectRow) (string, error)
}

func (h *evolutionEngineHealth) now() time.Time {
	if h.nowFn != nil {
		return h.nowFn()
	}
	return time.Now()
}

func (h *evolutionEngineHealth) clearCooldown(engineID protocol.EngineID) {
	h.mu.Lock()
	delete(h.cooldownUntil, engineID)
	delete(h.cooldownReason, engineID)
	h.mu.Unlock()
}

func (h *evolutionEngineHealth) setCooldown(engineID protocol.EngineID, until time.Time, reason string) {
	h.mu.Lock()
	if h.cooldownUntil == nil {
		h.cooldownUntil = map[protocol.EngineID]time.Time{}
		h.cooldownReason = map[protocol.EngineID]string{}
	}
	h.cooldownUntil[engineID] = until
	h.cooldownReason[engineID] = reason
	h.mu.Unlock()
}

func (h *evolutionEngineHealth) status(engineID protocol.EngineID) (bool, time.Time, string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	until, ok := h.cooldownUntil[engineID]
	if !ok {
		return false, time.Time{}, ""
	}
	if !h.now().Before(until) {
		delete(h.cooldownUntil, engineID)
		delete(h.cooldownReason, engineID)
		return false, time.Time{}, ""
	}
	return true, until, h.cooldownReason[engineID]
}

func classifyEvolutionTurnOutcome(res turnStreamResult, errText string) (outcome, errCode string) {
	sample := strings.TrimSpace(errText)
	if sample == "" {
		sample = strings.TrimSpace(res.lastErrorMsg)
	}
	low := strings.ToLower(sample)
	if !res.failedTurn && !res.canceledByCtx && sample == "" {
		return "ok", ""
	}
	if strings.Contains(low, "429") || strings.Contains(low, "rate limit") || strings.Contains(low, "too many requests") || strings.Contains(low, "quota") {
		return "rate_limit", "rate_limit_429"
	}
	if res.canceledByCtx || strings.Contains(low, "timeout") || strings.Contains(low, "deadline exceeded") {
		return "timeout", "turn_timeout"
	}
	if res.failedTurn || sample != "" {
		return "error", "turn_error"
	}
	return "ok", ""
}

func (o *Orchestrator) isEngineEvolutionCoolingDown(engineID protocol.EngineID) (bool, time.Time, string) {
	return o.evoHealth.status(engineID)
}

func (o *Orchestrator) recordEvolutionTurnTelemetry(wsID string, engineID protocol.EngineID, outcome, errCode string, durationMs int64) {
	if o == nil || o.store == nil || engineID == "" {
		return
	}
	now := o.evoHealth.now()
	_ = o.store.RecordEvolutionTelemetry(storage.EvolutionTelemetryEvent{
		WorkspaceID: wsID,
		Kind:        storage.EvolutionKindEngineTurn,
		SubjectID:   string(engineID),
		Outcome:     outcome,
		DurationMs:  durationMs,
		ErrorCode:   errCode,
		CreatedAt:   now.UnixMilli(),
	})
	if outcome == "ok" {
		// Recovery probe: successful turn immediately clears temporary cooldown (never permanent blacklist).
		o.evoHealth.clearCooldown(engineID)
		return
	}
	win, err := o.store.QueryRecentEngineWindow(string(engineID), now.Add(-evoEngineWindow).UnixMilli())
	if err != nil || win.Total < evoEngineMinSamples {
		return
	}
	rate := float64(win.Failures) / float64(win.Total)
	if rate > evoEngineErrorRateThreshold {
		reason := fmt.Sprintf("近15分钟异常率 %.0f%%（%d/%d，429:%d 超时:%d）", rate*100, win.Failures, win.Total, win.RateLimits, win.Timeouts)
		o.evoHealth.setCooldown(engineID, now.Add(evoEngineCooldownDuration), reason)
	}
}

func (o *Orchestrator) recordEvolutionWorkflowTelemetry(wsID, agentID, outcome string) {
	if o == nil || o.store == nil || strings.TrimSpace(agentID) == "" {
		return
	}
	_ = o.store.RecordEvolutionTelemetry(storage.EvolutionTelemetryEvent{
		WorkspaceID: wsID,
		Kind:        storage.EvolutionKindAgentStep,
		SubjectID:   strings.TrimSpace(agentID),
		Outcome:     outcome,
		CreatedAt:   o.evoHealth.now().UnixMilli(),
	})
}

func roundRate(v float64) float64 {
	return math.Round(v*1000) / 1000
}

func pickHealthyFallbackEngine(engines []EvolutionEngineScore, exclude string) string {
	for _, e := range engines {
		if e.Engine != exclude && e.Status == "healthy" {
			return e.Engine
		}
	}
	return ""
}

type EvolutionRecommendation struct {
	ID                   string `json:"id"`
	Category             string `json:"category"`
	Severity             string `json:"severity"`
	SubjectID            string `json:"subjectId"`
	Title                string `json:"title"`
	Detail               string `json:"detail"`
	SuggestedAlternative string `json:"suggestedAlternative,omitempty"`
}

func buildEvolutionRecommendations(engines []EvolutionEngineScore, agents []EvolutionAgentScore) []EvolutionRecommendation {
	recs := make([]EvolutionRecommendation, 0, 4)
	for _, e := range engines {
		if e.Status != "cooling_down" && e.Status != "degraded" {
			continue
		}
		alt := pickHealthyFallbackEngine(engines, e.Engine)
		detail := e.CooldownReason
		if detail == "" {
			detail = fmt.Sprintf("近15分钟异常率 %.0f%%，建议在高峰期优先切换到备用引擎。", e.RecentErrorRate*100)
		}
		recs = append(recs, EvolutionRecommendation{
			ID:                   "rec_eng_" + e.Engine,
			Category:             "engine_fallback",
			Severity:             "warn",
			SubjectID:            e.Engine,
			Title:                fmt.Sprintf("%s 近期波动，建议临时切换备用引擎", e.DisplayName),
			Detail:               detail,
			SuggestedAlternative: alt,
		})
	}
	for _, a := range agents {
		if a.ReworkCount >= 2 || (a.TotalSteps >= 3 && a.FirstPassRate < 0.60) {
			recs = append(recs, EvolutionRecommendation{
				ID:        "rec_tune_" + a.AgentID,
				Category:  "agent_prompt_tune",
				Severity:  "warn",
				SubjectID: a.AgentID,
				Title:     fmt.Sprintf("「%s」返工偏高，建议微调职责 Prompt 与验收清单", a.Name),
				Detail:    fmt.Sprintf("近窗口共执行 %d 步，首次通过率 %.0f%%、被打回 %d 次（仅建议，不会自动改动配置）。", a.TotalSteps, a.FirstPassRate*100, a.ReworkCount),
			})
		}
		if a.IdleDays >= evoAgentIdleDaysThreshold {
			recs = append(recs, EvolutionRecommendation{
				ID:        "rec_idle_" + a.AgentID,
				Category:  "agent_idle_prune",
				Severity:  "info",
				SubjectID: a.AgentID,
				Title:     fmt.Sprintf("「%s」已连续 %d 天未参与任务，可评估归档精简", a.Name, a.IdleDays),
				Detail:    "长期闲置角色会增加管理噪音，可由 Owner 按需手动合并或归档（系统绝不自动删除员工）。",
			})
		}
	}
	return recs
}
