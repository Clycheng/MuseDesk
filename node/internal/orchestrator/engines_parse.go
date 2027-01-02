package orchestrator

import (
	"context"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func (o *Orchestrator) handleEnginesList(ctx context.Context) {
	var custom []config.PublicEngineConfig
	cfgPath := ""
	if o.engineStore != nil {
		cfgPath = o.engineStore.Path()
		list, err := o.engineStore.ListPublic()
		if err != nil {
			o.sendEnv("engines.list.result", "", "", map[string]any{
				"ok":    false,
				"error": err.Error(),
			})
			return
		}
		custom = list
	}
	if custom == nil {
		custom = []config.PublicEngineConfig{}
	}

	o.mu.Lock()
	cachedEngines := append([]protocol.EngineStatus(nil), o.lastEngines...)
	o.mu.Unlock()

	custom = o.enrichPublicCustomEngines(ctx, custom, cachedEngines)

	builtins := make([]protocol.EngineStatus, 0, len(protocol.BuiltinEngineOrder))
	builtinSeen := map[protocol.EngineID]bool{}
	for _, st := range cachedEngines {
		if protocol.IsBuiltinEngineID(st.Engine) {
			builtins = append(builtins, protocol.BuiltinEngineMeta(st))
			builtinSeen[st.Engine] = true
		}
	}
	if len(builtins) == 0 {
		detected := o.DetectAll(ctx)
		for _, st := range detected {
			if protocol.IsBuiltinEngineID(st.Engine) && !builtinSeen[st.Engine] {
				builtins = append(builtins, protocol.BuiltinEngineMeta(st))
				builtinSeen[st.Engine] = true
			}
		}
	}
	for _, id := range protocol.BuiltinEngineOrder {
		if !builtinSeen[id] {
			builtins = append(builtins, protocol.BuiltinEngineMeta(protocol.EngineStatus{Engine: id}))
		}
	}

	o.sendEnv("engines.list.result", "", "", map[string]any{
		"ok":             true,
		"configPath":     cfgPath,
		"builtinEngines": builtins,
		"customEngines":  custom,
	})
}

func parseUpsertEngineInput(body map[string]any) config.UpsertEngineInput {
	in := config.UpsertEngineInput{
		ID:             stringField(body, "id"),
		DisplayName:    stringField(body, "displayName"),
		Kind:           protocol.EngineKind(stringField(body, "kind")),
		Provider:       stringField(body, "provider"),
		BaseURL:        stringField(body, "baseUrl"),
		Model:          stringField(body, "model"),
		APIKey:         stringField(body, "apiKey"),
		AccentColor:    stringField(body, "accentColor"),
		Command:        stringField(body, "command"),
		PromptMode:     stringField(body, "promptMode"),
		OutputMode:     stringField(body, "outputMode"),
		JSONLTextField: stringField(body, "jsonlTextField"),
	}
	if v, ok := body["clearApiKey"].(bool); ok {
		in.ClearAPIKey = v
	}
	if v, ok := body["contextWindow"].(float64); ok {
		in.ContextWindow = int(v)
	}
	if v, ok := body["enabled"].(bool); ok {
		in.Enabled = &v
	}
	if v, ok := body["enableTools"].(bool); ok {
		in.EnableTools = &v
	}
	if v, ok := body["args"]; ok {
		in.Args = stringSliceField(v)
	}
	if v, ok := body["resumeArgs"]; ok {
		in.ResumeArgs = stringSliceField(v)
	}
	if v, ok := body["versionArgs"]; ok && v != nil {
		if list := stringSliceField(v); list != nil {
			in.VersionArgs = list
		} else {
			in.VersionArgs = []string{}
		}
	}
	if v, ok := body["timeoutSec"].(float64); ok {
		in.TimeoutSec = int(v)
	}
	if v, ok := body["env"]; ok {
		in.Env = stringMapField(v)
	}
	if v, ok := body["removeEnvKeys"]; ok {
		in.RemoveEnvKeys = stringSliceField(v)
	}
	if v, ok := body["clearEnv"].(bool); ok {
		in.ClearEnv = v
	}
	return in
}

func stringSliceField(raw any) []string {
	switch arr := raw.(type) {
	case []string:
		cp := make([]string, len(arr))
		copy(cp, arr)
		return cp
	case []any:
		out := make([]string, 0, len(arr))
		for _, item := range arr {
			if s, ok := item.(string); ok {
				out = append(out, s)
			}
		}
		return out
	default:
		return nil
	}
}

func stringMapField(raw any) map[string]string {
	switch m := raw.(type) {
	case map[string]string:
		cp := make(map[string]string, len(m))
		for k, v := range m {
			cp[k] = v
		}
		return cp
	case map[string]any:
		out := make(map[string]string, len(m))
		for k, v := range m {
			if s, ok := v.(string); ok {
				out[k] = s
			}
		}
		return out
	default:
		return nil
	}
}

func stringField(body map[string]any, key string) string {
	if body == nil {
		return ""
	}
	s, _ := body[key].(string)
	return s
}
