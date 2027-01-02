package driver

import (
	"encoding/json"
	"fmt"
	"slices"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestParseAvailableModelItemsSupportsStringsObjectsAndFiltersUnsafe(t *testing.T) {
	raws := []json.RawMessage{
		json.RawMessage(`"gemini-2.5-pro"`),
		json.RawMessage(`{"modelId":"claude-sonnet-4-5"}`),
		json.RawMessage(`{"id":"gpt-5.4"}`),
		json.RawMessage(`{"name":"gemini-2.5-flash"}`),
		json.RawMessage(`{"modelId":"--evil-flag"}`),
		json.RawMessage(`"bad model with space"`),
		json.RawMessage(`"gemini-2.5-pro"`),
		json.RawMessage(`{invalid json`),
	}
	got := ParseAvailableModelItems(raws)
	want := []string{"gemini-2.5-pro", "claude-sonnet-4-5", "gpt-5.4", "gemini-2.5-flash"}
	if !slices.Equal(got, want) {
		t.Fatalf("ParseAvailableModelItems = %v, want %v", got, want)
	}
}

func TestAntigravitySessionCapturesAvailableModelsAndConcurrentCacheSafety(t *testing.T) {
	drv := NewAntigravityDriver()

	// Before any ACP session, gracefully falls back to curated built-in catalog.
	initModels, hasLive := drv.AvailableModels()
	if hasLive {
		t.Fatalf("expected hasLive=false before ACP discovery, got true (%v)", initModels)
	}
	if !slices.Equal(initModels, BuiltinEngineModels(protocol.EngineAntigravity)) {
		t.Fatalf("unexpected default models: %v", initModels)
	}

	sess := &agySession{driver: drv}
	// Malformed or empty response must not panic or pollute cache.
	sess.initContextWindowFromSessionResp(json.RawMessage(`{bad`))
	sess.initContextWindowFromSessionResp(json.RawMessage(`{}`))
	if _, live := drv.AvailableModels(); live {
		t.Fatalf("malformed/empty responses must keep hasLive=false")
	}

	// ACP session/new response with object + string availableModels.
	resp := json.RawMessage(`{
		"sessionId": "s-1",
		"models": {
			"currentModelId": "gemini-3-pro",
			"availableModels": [
				{"modelId": "gemini-3-pro", "name": "Gemini 3 Pro"},
				{"id": "claude-opus-4-6"},
				"gemini-2.5-flash",
				{"modelId": "--inject"}
			]
		}
	}`)
	sess.initContextWindowFromSessionResp(resp)

	models, live := drv.AvailableModels()
	if !live {
		t.Fatalf("expected hasLive=true after ACP response")
	}
	if len(models) == 0 || models[0] != "gemini-3-pro" {
		t.Fatalf("expected currentModelId first, got %v", models)
	}
	for _, expected := range []string{"gemini-3-pro", "claude-opus-4-6", "gemini-2.5-flash", "gemini-2.5-pro"} {
		if !slices.Contains(models, expected) {
			t.Fatalf("expected %q in merged models %v", expected, models)
		}
	}
	if slices.Contains(models, "--inject") {
		t.Fatalf("unsafe flag-like model must be stripped: %v", models)
	}

	// Concurrent read/write under -race.
	var wg sync.WaitGroup
	for i := range 6 {
		wg.Add(2)
		go func(idx int) {
			defer wg.Done()
			for j := range 50 {
				drv.RecordDiscoveredModels(fmt.Sprintf("model-%d", idx), []string{fmt.Sprintf("model-%d-%d", idx, j)})
			}
		}(i)
		go func() {
			defer wg.Done()
			for range 50 {
				ms, ok := drv.AvailableModels()
				if !ok || len(ms) == 0 {
					t.Errorf("expected live non-empty models during concurrent reads")
					return
				}
			}
		}()
	}
	wg.Wait()
}
