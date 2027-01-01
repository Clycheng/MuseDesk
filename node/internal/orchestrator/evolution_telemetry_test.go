package orchestrator

import (
	"context"
	"encoding/json"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestEvolutionSlidingWindowCooldownRecoveryAndRecommendations(t *testing.T) {
	tmp := t.TempDir()
	orch := New("hst_evo", filepath.Join(tmp, "data"), filepath.Join(tmp, "ws"), nil, nil, nil)
	defer func() { _ = orch.Close() }()

	var clockMu sync.Mutex
	now := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	orch.evoHealth.nowFn = func() time.Time { clockMu.Lock(); defer clockMu.Unlock(); return now }
	// 0. Empty-error failedTurn must classify as "error" (never "ok" to avoid clearing cooldown)
	if out, code := classifyEvolutionTurnOutcome(turnStreamResult{failedTurn: true}, ""); out != "error" || code != "turn_error" {
		t.Fatalf("expected failedTurn with empty error to classify as error/turn_error, got %q/%q", out, code)
	}
	// 1. 3 turns in 15m with 2 rate_limit failures (66.7% > 40%) trips 10m cooldown
	orch.recordEvolutionTurnTelemetry("ws_a", protocol.EngineClaude, "ok", "", 500)
	orch.recordEvolutionTurnTelemetry("ws_a", protocol.EngineClaude, "rate_limit", "rate_limit_429", 200)
	if cool, _, _ := orch.isEngineEvolutionCoolingDown(protocol.EngineClaude); cool {
		t.Fatalf("expected no cooldown below minSamples=3")
	}
	orch.recordEvolutionTurnTelemetry("ws_a", protocol.EngineClaude, "rate_limit", "rate_limit_429", 250)
	cool, until, reason := orch.isEngineEvolutionCoolingDown(protocol.EngineClaude)
	if !cool || !until.Equal(now.Add(evoEngineCooldownDuration)) || reason == "" {
		t.Fatalf("expected 10m cooldown after 2/3 failures, got cool=%v until=%v reason=%q", cool, until, reason)
	}

	// 2. Fallback engine selection skips cooling-down engine
	orch.mu.Lock()
	orch.lastQuotas[protocol.EngineAntigravity] = &protocol.EngineQuota{LoggedIn: true, Buckets: []protocol.QuotaBucket{{UsedPercent: 99}}}
	orch.lastQuotas[protocol.EngineClaude] = &protocol.EngineQuota{LoggedIn: true, Buckets: []protocol.QuotaBucket{{UsedPercent: 10}}}
	orch.lastQuotas[protocol.EngineCodex] = &protocol.EngineQuota{LoggedIn: true, Buckets: []protocol.QuotaBucket{{UsedPercent: 20}}}
	picked := orch.findQuotaFallbackEngineLocked(protocol.EngineAntigravity)
	orch.mu.Unlock()
	if picked != protocol.EngineCodex {
		t.Fatalf("expected fallback to skip cooling claude and pick codex, got %q", picked)
	}

	// 3. Recovery: successful turn immediately clears cooldown (never permanent blacklist)
	orch.recordEvolutionTurnTelemetry("ws_a", protocol.EngineClaude, "ok", "", 400)
	if cool, _, _ := orch.isEngineEvolutionCoolingDown(protocol.EngineClaude); cool {
		t.Fatalf("expected ok turn to immediately clear cooldown")
	}

	// 4. Auto-expiry after 10m cooldown elapses
	orch.recordEvolutionTurnTelemetry("ws_a", protocol.EngineCodex, "timeout", "turn_timeout", 9000)
	orch.recordEvolutionTurnTelemetry("ws_a", protocol.EngineCodex, "timeout", "turn_timeout", 9000)
	orch.recordEvolutionTurnTelemetry("ws_a", protocol.EngineCodex, "timeout", "turn_timeout", 9000)
	if cool, _, _ := orch.isEngineEvolutionCoolingDown(protocol.EngineCodex); !cool {
		t.Fatalf("expected codex cooldown after 3/3 timeouts")
	}
	clockMu.Lock()
	now = now.Add(evoEngineCooldownDuration + time.Second)
	clockMu.Unlock()
	if cool, _, _ := orch.isEngineEvolutionCoolingDown(protocol.EngineCodex); cool {
		t.Fatalf("expected codex cooldown to auto-expire after 10m")
	}

	// 5. Recommendations: high rework + idle prune are read-only suggestions
	recs := buildEvolutionRecommendations(
		[]EvolutionEngineScore{{Engine: "claude", DisplayName: "Claude Code", Status: "cooling_down", RecentErrorRate: 0.67}, {Engine: "codex", DisplayName: "Codex", Status: "healthy"}},
		[]EvolutionAgentScore{{AgentID: "ag_rw", Name: "研发A", TotalSteps: 4, FirstPassSteps: 1, FirstPassRate: 0.25, ReworkCount: 3}, {AgentID: "ag_idle", Name: "闲置B", IdleDays: 20}},
	)
	if len(recs) != 3 || recs[0].SuggestedAlternative != "codex" || recs[1].Category != "agent_prompt_tune" || recs[2].Category != "agent_idle_prune" {
		t.Fatalf("unexpected recommendations: %+v", recs)
	}
}

func TestEvolutionScoreboardHandlerIsolationAuthAndRace(t *testing.T) {
	tmp := t.TempDir()
	wsA := filepath.Join(tmp, "wsA")
	wsB := filepath.Join(tmp, "wsB")
	var mu sync.Mutex
	var emitted []protocol.Envelope
	orch := New("hst_evo2", filepath.Join(tmp, "data"), wsA, nil, nil, func(env protocol.Envelope) {
		if env.Type == "evolution.scoreboard.state" {
			mu.Lock()
			emitted = append(emitted, env)
			mu.Unlock()
		}
	})
	defer func() { _ = orch.Close() }()

	orch.mu.Lock()
	orch.agents["ag_a"] = &AgentRecord{ID: "ag_a", Name: "A员工", Role: "研发", Engine: protocol.EngineClaude, WorkspacePath: wsA}
	orch.threads["dm-ag_a"] = &ThreadRecord{ID: "dm-ag_a", Type: "dm", AgentID: "ag_a", WorkspaceID: "ws_a", WorkspacePath: wsA}
	orch.agents["ag_b"] = &AgentRecord{ID: "ag_b", Name: "B员工", Role: "设计", Engine: protocol.EngineCodex, WorkspacePath: wsB}
	orch.threads["dm-ag_b"] = &ThreadRecord{ID: "dm-ag_b", Type: "dm", AgentID: "ag_b", WorkspaceID: "ws_b", WorkspacePath: wsB}
	orch.mu.Unlock()

	orch.recordEvolutionWorkflowTelemetry("ws_a", "ag_a", "rejected")
	orch.recordEvolutionWorkflowTelemetry("ws_a", "ag_a", "rejected")
	orch.recordEvolutionWorkflowTelemetry("ws_b", "ag_b", "first_pass")
	_ = orch.store.RecordEvolutionTelemetry(storage.EvolutionTelemetryEvent{WorkspaceID: "ws_a", Kind: storage.EvolutionKindSkillRead, SubjectID: "oil-tone", Outcome: "read"})

	// 1. Member origin is rejected (emits nothing)
	memberRaw, _ := json.Marshal(protocol.Envelope{Type: "evolution.scoreboard.get", Body: map[string]any{"workspaceId": "ws_a", "memberOrigin": true}})
	orch.HandleIncoming(context.Background(), memberRaw)
	mu.Lock()
	if len(emitted) != 0 {
		mu.Unlock()
		t.Fatalf("expected memberOrigin request rejected, got %d emissions", len(emitted))
	}
	mu.Unlock()
	// 2. Owner request receives targeted response strictly isolated to ws_a (never includes ag_b, never deletes ag_a)
	ownerRaw, _ := json.Marshal(protocol.Envelope{Type: "evolution.scoreboard.get", Body: map[string]any{"workspaceId": "ws_a", "windowDays": float64(7), "_actor": map[string]any{"clientId": "cli_owner_1"}}})
	var wg sync.WaitGroup
	wg.Add(2)
	go func() { defer wg.Done(); orch.HandleIncoming(context.Background(), ownerRaw) }()
	go func() {
		defer wg.Done()
		orch.recordEvolutionTurnTelemetry("ws_a", protocol.EngineClaude, "ok", "", 300)
	}()
	wg.Wait()

	mu.Lock()
	if len(emitted) != 1 || emitted[0].TargetClientID != "cli_owner_1" {
		mu.Unlock()
		t.Fatalf("expected 1 targeted scoreboard response to cli_owner_1, got %+v", emitted)
	}
	body := emitted[0].Body
	mu.Unlock()
	agents, _ := body["agents"].([]EvolutionAgentScore)
	skills, _ := body["skills"].([]EvolutionSkillScore)
	if len(agents) != 1 || agents[0].AgentID != "ag_a" || agents[0].ReworkCount != 2 || len(skills) != 1 || skills[0].SkillID != "oil-tone" {
		t.Fatalf("expected strict ws_a scoreboard isolation, got agents=%+v skills=%+v", agents, skills)
	}
	orch.mu.Lock()
	bothAlive := orch.agents["ag_a"] != nil && orch.agents["ag_b"] != nil
	orch.mu.Unlock()
	if !bothAlive {
		t.Fatalf("scoreboard query must never delete agents")
	}
	// 3. Empty wsID + real workspacePath resolves to path-scoped runScope (never leaks into ws_general)
	runScope := orch.resolveEffectiveScope("", filepath.Join(tmp, "proj_alpha"))
	orch.recordEvolutionTurnTelemetry(runScope, protocol.EngineClaude, "ok", "", 180)
	if genRows, _ := orch.store.QueryEvolutionAggregates(storage.GeneralWorkspaceID, time.Now().Add(-time.Hour).UnixMilli()); len(genRows) != 0 {
		t.Fatalf("path-scoped turn telemetry leaked into ws_general: %+v", genRows)
	}
	if alphaRows, _ := orch.store.QueryEvolutionAggregates(runScope, time.Now().Add(-time.Hour).UnixMilli()); len(alphaRows) != 1 {
		t.Fatalf("expected path-scoped turn telemetry in %s, got %+v", runScope, alphaRows)
	}
}
