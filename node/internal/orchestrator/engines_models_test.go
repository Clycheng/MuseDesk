package orchestrator

import (
	"context"
	"slices"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestHandleEnginesModelsListSupportsBuiltinCLIsAndSyncsCapabilities(t *testing.T) {
	agy := driver.NewAntigravityDriver()
	var envMu sync.Mutex
	var emitted []protocol.Envelope

	o := &Orchestrator{
		drivers: map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineClaude:      driver.NewClaudeDriver(),
			protocol.EngineCodex:       driver.NewCodexDriver(),
			protocol.EngineAntigravity: agy,
		},
		lastEngines: []protocol.EngineStatus{
			{Engine: protocol.EngineClaude, Installed: true, LoggedIn: true},
			{Engine: protocol.EngineCodex, Installed: true, LoggedIn: true},
			{Engine: protocol.EngineAntigravity, Installed: true, LoggedIn: true},
		},
		emit: func(env protocol.Envelope) {
			envMu.Lock()
			emitted = append(emitted, env)
			envMu.Unlock()
		},
	}

	popEnvelopes := func() []protocol.Envelope {
		envMu.Lock()
		defer envMu.Unlock()
		out := append([]protocol.Envelope(nil), emitted...)
		emitted = nil
		return out
	}

	// 1. Built-in claude & codex return curated models without baseUrl error.
	for _, eid := range []string{"claude", "codex"} {
		o.handleEnginesModelsList(context.Background(), map[string]any{"engine": eid})
		evs := popEnvelopes()
		var res *protocol.Envelope
		for i := range evs {
			if evs[i].Type == "engines.models.result" {
				res = &evs[i]
			}
		}
		if res == nil || res.Body["ok"] != true {
			t.Fatalf("%s expected ok engines.models.result, got %+v", eid, evs)
		}
		if res.Body["source"] != "builtin" {
			t.Fatalf("%s expected source=builtin, got %v", eid, res.Body["source"])
		}
		if len(toStringSlice(res.Body["models"])) == 0 {
			t.Fatalf("%s expected non-empty models, got %+v", eid, res.Body)
		}
	}

	// 2. Antigravity transitions from builtin fallback -> live ACP discovered models and refreshes host.capabilities.
	o.handleEnginesModelsList(context.Background(), map[string]any{"id": "antigravity"})
	beforeEvs := popEnvelopes()
	var beforeRes *protocol.Envelope
	for i := range beforeEvs {
		if beforeEvs[i].Type == "engines.models.result" {
			beforeRes = &beforeEvs[i]
		}
	}
	if beforeRes == nil || beforeRes.Body["source"] != "builtin" {
		t.Fatalf("expected antigravity initial source=builtin, got %+v", beforeRes)
	}

	agy.RecordDiscoveredModels("gemini-3-pro", []string{"gemini-3-pro", "claude-opus-4-6"})
	o.handleEnginesModelsList(context.Background(), map[string]any{"id": "antigravity"})
	afterEvs := popEnvelopes()

	var afterRes, capEv *protocol.Envelope
	for i := range afterEvs {
		switch afterEvs[i].Type {
		case "engines.models.result":
			afterRes = &afterEvs[i]
		case "host.capabilities":
			capEv = &afterEvs[i]
		}
	}
	if afterRes == nil || afterRes.Body["ok"] != true || afterRes.Body["source"] != "live" {
		t.Fatalf("expected live antigravity engines.models.result, got %+v", afterRes)
	}
	gotModels := toStringSlice(afterRes.Body["models"])
	if !slices.Contains(gotModels, "gemini-3-pro") || !slices.Contains(gotModels, "claude-opus-4-6") {
		t.Fatalf("expected live ACP models in result, got %v", gotModels)
	}
	if capEv == nil {
		t.Fatalf("expected host.capabilities broadcast after refreshing built-in models")
	}
	o.mu.Lock()
	var synced []string
	for _, st := range o.lastEngines {
		if st.Engine == protocol.EngineAntigravity {
			synced = append([]string(nil), st.AvailableModels...)
		}
	}
	o.mu.Unlock()
	if !slices.Contains(synced, "gemini-3-pro") {
		t.Fatalf("expected lastEngines[antigravity].AvailableModels synced, got %v", synced)
	}
}

func toStringSlice(v any) []string {
	if ss, ok := v.([]string); ok {
		return ss
	}
	arr, ok := v.([]any)
	if !ok {
		return nil
	}
	out := make([]string, 0, len(arr))
	for _, item := range arr {
		if s, ok := item.(string); ok {
			out = append(out, s)
		}
	}
	return out
}
