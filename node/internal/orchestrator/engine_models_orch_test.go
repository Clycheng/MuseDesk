package orchestrator

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestAgentModelPersistenceSwitchAndModelsListRPC(t *testing.T) {
	dataDir := t.TempDir()
	wsDir := t.TempDir()

	var mu sync.Mutex
	var events []protocol.Envelope
	orch := New("h_model", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &stubBuiltinDriver{id: protocol.EngineClaude, loggedIn: true},
		protocol.EngineCodex:  &stubBuiltinDriver{id: protocol.EngineCodex, loggedIn: true},
	}, nil, func(env protocol.Envelope) {
		mu.Lock()
		events = append(events, env)
		mu.Unlock()
	})
	defer func() { _ = orch.Close() }()

	// 1. Create agent with explicit model override -> persisted in SQLite
	ag := orch.CreateAgentWithOptions(CreateAgentOptions{
		Name:   "ModelDev",
		Role:   "全栈开发",
		Engine: protocol.EngineClaude,
		Model:  "claude-opus-4-1",
	})
	if ag.Model != "claude-opus-4-1" {
		t.Fatalf("expected created agent model claude-opus-4-1, got %q", ag.Model)
	}
	rows, _, _, err := orch.Store().LoadAll()
	if err != nil || len(rows) == 0 || rows[0].Model != "claude-opus-4-1" {
		t.Fatalf("expected model persisted in sqlite, rows=%+v err=%v", rows, err)
	}

	// 2. Reject flag-like model override on SetAgentModel & SwitchAgentEngineWithModel
	if err := orch.SetAgentModel(ag.ID, "--dangerously-skip-permissions"); err == nil {
		t.Fatalf("expected leading-dash model rejected")
	}
	if err := orch.SwitchAgentEngineWithModel(ag.ID, protocol.EngineCodex, "gpt-5.4", true); err != nil {
		t.Fatalf("SwitchAgentEngineWithModel failed: %v", err)
	}
	if orch.agents[ag.ID].Engine != protocol.EngineCodex || orch.agents[ag.ID].Model != "gpt-5.4" {
		t.Fatalf("unexpected agent after switch with model: %+v", orch.agents[ag.ID])
	}
	// Switching engine without explicit model clears stale previous-engine model
	// AND explicitly serializes `"model":""` in agent.updated so clients clear cached model names.
	if err := orch.SwitchAgentEngine(ag.ID, protocol.EngineClaude); err != nil {
		t.Fatalf("SwitchAgentEngine failed: %v", err)
	}
	if orch.agents[ag.ID].Model != "" {
		t.Fatalf("expected stale model cleared on engine switch, got %q", orch.agents[ag.ID].Model)
	}
	mu.Lock()
	var lastUpdatedRaw string
	for i := len(events) - 1; i >= 0; i-- {
		if events[i].Type == "agent.updated" && events[i].AgentID == ag.ID {
			b, _ := json.Marshal(events[i])
			lastUpdatedRaw = string(b)
			break
		}
	}
	mu.Unlock()
	if !strings.Contains(lastUpdatedRaw, `"model":""`) {
		t.Fatalf("expected agent.updated JSON to explicitly contain \"model\":\"\" after clear, got: %s", lastUpdatedRaw)
	}

	// 3. engines.models.list for built-in CLI engine
	orch.handleEnginesModelsList(context.Background(), map[string]any{"engine": "claude"})

	// 4. engines.models.list for live OpenAI-compatible draft endpoint
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/models" {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"data": []map[string]string{{"id": "deepseek-chat"}, {"id": "deepseek-reasoner"}},
			})
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()

	orch.handleEnginesModelsList(context.Background(), map[string]any{
		"kind":     "api_openai",
		"provider": "deepseek",
		"baseUrl":  srv.URL + "/v1",
		"apiKey":   "sk-test-123",
	})

	mu.Lock()
	defer mu.Unlock()
	var sawBuiltin, sawLive bool
	for _, ev := range events {
		if ev.Type != "engines.models.result" {
			continue
		}
		models, _ := ev.Body["models"].([]string)
		if ev.Body["id"] == "claude" && ev.Body["source"] == "builtin" && slices.Contains(models, "claude-sonnet-4-5") {
			sawBuiltin = true
		}
		if ev.Body["source"] == "live" && slices.Contains(models, "deepseek-reasoner") {
			sawLive = true
		}
	}
	if !sawBuiltin || !sawLive {
		t.Fatalf("expected builtin and live engines.models.result events (sawBuiltin=%v sawLive=%v, events=%d)", sawBuiltin, sawLive, len(events))
	}
	time.Sleep(10 * time.Millisecond)
}
