package orchestrator

import (
	"context"
	"sort"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

type EvolutionEngineScore struct {
	Engine          string  `json:"engine"`
	DisplayName     string  `json:"displayName"`
	TotalTurns      int     `json:"totalTurns"`
	OKTurns         int     `json:"okTurns"`
	ErrorTurns      int     `json:"errorTurns"`
	RateLimitTurns  int     `json:"rateLimitTurns"`
	TimeoutTurns    int     `json:"timeoutTurns"`
	AvgDurationMs   int64   `json:"avgDurationMs"`
	RecentErrorRate float64 `json:"recentErrorRate"`
	CoolingDown     bool    `json:"coolingDown"`
	CooldownUntil   int64   `json:"cooldownUntil"`
	CooldownReason  string  `json:"cooldownReason"`
	Status          string  `json:"status"` // "healthy" | "degraded" | "cooling_down"
}

type EvolutionAgentScore struct {
	AgentID        string  `json:"agentId"`
	Name           string  `json:"name"`
	Role           string  `json:"role"`
	Engine         string  `json:"engine"`
	TotalSteps     int     `json:"totalSteps"`
	FirstPassSteps int     `json:"firstPassSteps"`
	FirstPassRate  float64 `json:"firstPassRate"`
	ReworkCount    int     `json:"reworkCount"`
	LastActiveAt   int64   `json:"lastActiveAt"`
	IdleDays       int     `json:"idleDays"`
}

type EvolutionSkillScore struct {
	SkillID     string `json:"skillId"`
	DisplayName string `json:"displayName"`
	ReadCount   int    `json:"readCount"`
	LastUsedAt  int64  `json:"lastUsedAt"`
}

func (o *Orchestrator) handleIncomingEvolution(ctx context.Context, env protocol.Envelope) bool {
	if o.handleIncomingEvolutionDrafts(env) || o.handleIncomingEvolutionPatrol(ctx, env) {
		return true
	}
	if env.Type != "evolution.scoreboard.get" {
		return false
	}
	if isMemberOrigin(env) {
		return true
	}
	wsID, _ := env.Body["workspaceId"].(string)
	windowDays := int(int64Field(env.Body, "windowDays"))
	if windowDays <= 0 {
		windowDays = 7
	}
	if windowDays > 90 {
		windowDays = 90
	}
	o.handleEvolutionScoreboardGet(resolveActorClientID(env), wsID, windowDays)
	return true
}

func (o *Orchestrator) buildEngineScores(engAgg map[string]storage.EvolutionAggregateRow, nowMs int64) []EvolutionEngineScore {
	recentSince := nowMs - evoEngineWindow.Milliseconds()
	out := make([]EvolutionEngineScore, 0, 3)
	for _, eid := range []protocol.EngineID{protocol.EngineAntigravity, protocol.EngineClaude, protocol.EngineCodex} {
		row := engAgg[string(eid)]
		avgDur := int64(0)
		if row.Total > 0 {
			avgDur = row.TotalDurationMs / int64(row.Total)
		}
		recentRate := 0.0
		if win, err := o.store.QueryRecentEngineWindow(string(eid), recentSince); err == nil && win.Total > 0 {
			recentRate = roundRate(float64(win.Failures) / float64(win.Total))
		}
		cooling, until, reason := o.isEngineEvolutionCoolingDown(eid)
		status, untilMs := "healthy", int64(0)
		if cooling {
			status, untilMs = "cooling_down", until.UnixMilli()
		} else if recentRate > 0.20 {
			status = "degraded"
		}
		out = append(out, EvolutionEngineScore{
			Engine: string(eid), DisplayName: engineDisplayCN(string(eid)),
			TotalTurns: row.Total, OKTurns: row.OKCount, ErrorTurns: row.ErrorCount,
			RateLimitTurns: row.RateLimitCount, TimeoutTurns: row.TimeoutCount,
			AvgDurationMs: avgDur, RecentErrorRate: recentRate,
			CoolingDown: cooling, CooldownUntil: untilMs, CooldownReason: reason, Status: status,
		})
	}
	return out
}

func (o *Orchestrator) buildAgentScores(wsID string, agAgg map[string]storage.EvolutionAggregateRow, nowMs int64) []EvolutionAgentScore {
	o.mu.Lock()
	var scopedAgents []*AgentRecord
	for _, a := range o.agents {
		if a != nil && o.resolveAgentWorkspaceScopeLocked(a) == wsID {
			cp := *a
			scopedAgents = append(scopedAgents, &cp)
		}
	}
	o.mu.Unlock()
	out := make([]EvolutionAgentScore, 0, len(scopedAgents))
	for _, a := range scopedAgents {
		row := agAgg[a.ID]
		totalSteps := row.FirstPassCount + row.ReworkPassCount + row.RejectedCount
		rate := 1.0
		if totalSteps > 0 {
			rate = roundRate(float64(row.FirstPassCount) / float64(totalSteps))
		}
		idleDays := 0
		if row.LastAt > 0 && nowMs > row.LastAt {
			idleDays = int((nowMs - row.LastAt) / (24 * 3600 * 1000))
		}
		out = append(out, EvolutionAgentScore{
			AgentID: a.ID, Name: a.Name, Role: a.Role, Engine: string(a.Engine),
			TotalSteps: totalSteps, FirstPassSteps: row.FirstPassCount, FirstPassRate: rate,
			ReworkCount: row.RejectedCount + row.ReworkPassCount, LastActiveAt: row.LastAt, IdleDays: idleDays,
		})
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].TotalSteps > out[j].TotalSteps || (out[i].TotalSteps == out[j].TotalSteps && out[i].Name < out[j].Name)
	})
	return out
}

func (o *Orchestrator) handleEvolutionScoreboardGet(targetClientID, rawWorkspaceID string, windowDays int) {
	wsID := storage.NormalizeWorkspaceScope(strings.TrimSpace(rawWorkspaceID))
	if wsID == "" {
		wsID = storage.GeneralWorkspaceID
	}
	nowMs := o.evoHealth.now().UnixMilli()
	sinceMs := nowMs - int64(windowDays)*24*3600*1000
	engAgg, agAgg, skills := map[string]storage.EvolutionAggregateRow{}, map[string]storage.EvolutionAggregateRow{}, make([]EvolutionSkillScore, 0)
	if o.store != nil {
		_, _ = o.store.PruneOldEvolutionTelemetry(nowMs - 90*24*3600*1000)
		if rows, err := o.store.QueryEvolutionAggregates(wsID, sinceMs); err == nil {
			for _, r := range rows {
				switch r.Kind {
				case storage.EvolutionKindEngineTurn:
					engAgg[r.SubjectID] = r
				case storage.EvolutionKindAgentStep:
					agAgg[r.SubjectID] = r
				case storage.EvolutionKindSkillRead:
					skills = append(skills, EvolutionSkillScore{SkillID: r.SubjectID, DisplayName: r.SubjectID, ReadCount: r.Total, LastUsedAt: r.LastAt})
				}
			}
		}
	}
	engines := o.buildEngineScores(engAgg, nowMs)
	agents := o.buildAgentScores(wsID, agAgg, nowMs)
	recs := buildEvolutionRecommendations(engines, agents)
	o.sendTargetedEnv(targetClientID, "evolution.scoreboard.state", "", "", map[string]any{
		"workspaceId": wsID, "windowDays": windowDays, "generatedAt": nowMs,
		"engines": engines, "agents": agents, "skills": skills, "recommendations": recs,
	})
}
