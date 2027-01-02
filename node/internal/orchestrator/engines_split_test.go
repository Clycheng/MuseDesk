package orchestrator

import (
	"context"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestEnginesSplit_ParseFieldsAndOrderFallback(t *testing.T) {
	in := parseUpsertEngineInput(map[string]any{
		"id":            "eng-1",
		"displayName":   "Custom DeepSeek",
		"kind":          string(protocol.EngineKindAPIOpenAI),
		"provider":      "openai_compat",
		"baseUrl":       "https://api.example.com/v1",
		"model":         "deepseek-chat",
		"apiKey":        "sk-test-secret",
		"clearApiKey":   true,
		"contextWindow": float64(128000),
		"enabled":       true,
		"enableTools":   false,
		"args":          []any{"-p", 123, "--json"},
		"resumeArgs":    []string{"--resume"},
		"versionArgs":   "not-a-slice",
		"timeoutSec":    float64(90),
		"env":           map[string]any{"TOKEN": "abc", "BAD": 42},
		"removeEnvKeys": []string{"OLD"},
		"clearEnv":      true,
	})
	if in.ID != "eng-1" || !in.ClearAPIKey || in.ContextWindow != 128000 || in.Enabled == nil || !*in.Enabled || in.EnableTools == nil || *in.EnableTools {
		t.Fatalf("parseUpsertEngineInput basic fields mismatch: %+v", in)
	}
	if len(in.Args) != 2 || in.Args[1] != "--json" || len(in.ResumeArgs) != 1 || in.VersionArgs == nil || len(in.VersionArgs) != 0 {
		t.Fatalf("parseUpsertEngineInput slice fields mismatch: %+v", in)
	}
	if in.Env["TOKEN"] != "abc" || len(in.Env) != 1 || stringField(nil, "x") != "" {
		t.Fatalf("parseUpsertEngineInput env/stringField mismatch: %+v", in.Env)
	}
	if got := stringMapField(map[string]string{"K": "V"}); got["K"] != "V" {
		t.Fatalf("stringMapField([]string) mismatch: %+v", got)
	}

	enabledTrue := true
	o := &Orchestrator{
		drivers: map[protocol.EngineID]driver.EngineDriver{
			protocol.EngineCodex:  nil,
			protocol.EngineClaude: nil,
			"custom-1":            nil,
			"custom-extra":        nil,
		},
		customOrder: []protocol.EngineID{"custom-1"},
		lastEngines: []protocol.EngineStatus{
			{Engine: protocol.EngineClaude, LoggedIn: true},
			{Engine: "custom-1", LoggedIn: true, Enabled: &enabledTrue},
		},
	}
	order := o.driverOrderLocked()
	if len(order) != 4 || order[0] != protocol.EngineClaude || order[1] != protocol.EngineCodex || order[2] != "custom-1" {
		t.Fatalf("driverOrderLocked order mismatch: %v", order)
	}
	if fb := o.pickFallbackEngineLocked(protocol.EngineCodex); fb != protocol.EngineClaude {
		t.Fatalf("expected claude fallback, got %q", fb)
	}
	if fb := o.pickFallbackEngineLocked(protocol.EngineClaude); fb != "custom-1" {
		t.Fatalf("expected custom-1 fallback when claude excluded, got %q", fb)
	}
}

func TestEnginesSplit_SandboxLockBuiltinDeleteSecretSanitizeAndRace(t *testing.T) {
	var mu sync.Mutex
	var emitted []protocol.Envelope
	store := config.NewEngineConfigStore(t.TempDir())
	o := &Orchestrator{
		engineStore: store,
		drivers:     map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: nil},
		emit: func(env protocol.Envelope) {
			mu.Lock()
			emitted = append(emitted, env)
			mu.Unlock()
		},
	}

	t.Run("CloudSandboxBlocksUpsertAndDelete", func(t *testing.T) {
		t.Setenv("CLOUD_SANDBOX_MODE", "1")
		o.handleEnginesUpsert(context.Background(), map[string]any{"id": "x"})
		o.handleEnginesDelete(context.Background(), "x")
		mu.Lock()
		n := len(emitted)
		e1, e2 := emitted[n-2], emitted[n-1]
		mu.Unlock()
		if ok, _ := e1.Body["ok"].(bool); ok || e1.Body["error"] != cloudSandboxEngineLockMsg {
			t.Fatalf("sandbox upsert not blocked: %+v", e1.Body)
		}
		if ok, _ := e2.Body["ok"].(bool); ok || e2.Body["error"] != cloudSandboxEngineLockMsg {
			t.Fatalf("sandbox delete not blocked: %+v", e2.Body)
		}
	})

	o.handleEnginesDelete(context.Background(), string(protocol.EngineClaude))
	secret := "sk-super-secret-value-123456"
	o.handleEnginesUpsert(context.Background(), map[string]any{
		"id":      "bad",
		"kind":    string(protocol.EngineKindAPIOpenAI),
		"baseUrl": "http://bad-" + secret,
		"apiKey":  secret,
	})
	mu.Lock()
	delEv := emitted[len(emitted)-2]
	upEv := emitted[len(emitted)-1]
	mu.Unlock()
	if delEv.Body["error"] != "内置引擎不可删除" {
		t.Fatalf("expected builtin delete guard, got %+v", delEv.Body)
	}
	if errMsg, _ := upEv.Body["error"].(string); strings.Contains(errMsg, secret) {
		t.Fatalf("upsert error leaked secret: %q", errMsg)
	}

	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			order, drvs := o.snapshotDrivers()
			if len(order) != 1 || len(drvs) != 1 {
				t.Errorf("snapshotDrivers mismatch: %v %v", order, drvs)
			}
		}()
	}
	wg.Wait()
}
