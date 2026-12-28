package orchestrator

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func (o *Orchestrator) pluginTmpDir() string {
	return filepath.Join(filepath.Dir(o.dataDir), "tmp", "plugin-cli")
}

func (o *Orchestrator) newCustomDriver(cfg config.CustomEngineConfig) driver.EngineDriver {
	if cfg.Kind == protocol.EngineKindPluginCLI {
		return driver.NewPluginCLIDriver(cfg, o.pluginTmpDir())
	}
	if cfg.Kind == protocol.EngineKindClaudeCompat {
		return driver.NewClaudeCompatDriver(cfg)
	}
	return driver.NewAPIEngineDriver(cfg)
}

// loadCustomEnginesLocked loads persisted custom API and plugin CLI engines from engines.json into o.drivers.
func (o *Orchestrator) loadCustomEnginesLocked() {
	driver.CleanupStalePluginTempFiles(o.pluginTmpDir(), time.Hour)
	if o.engineStore == nil {
		return
	}
	file, err := o.engineStore.Load()
	if err != nil || file == nil {
		return
	}
	o.customOrder = o.customOrder[:0]
	for _, cfg := range file.Engines {
		cp := cfg
		if err := config.ValidateCustomEngineConfig(&cp); err != nil {
			continue
		}
		if isCloudSandboxMode() && !config.IsCloudSandboxAllowedEngineKind(cp.Kind) {
			continue
		}
		eid := protocol.EngineID(cp.ID)
		o.drivers[eid] = o.newCustomDriver(cp)
		o.customOrder = append(o.customOrder, eid)
	}
}

// driverOrderLocked returns built-in engines first, followed by custom engines in configured order.
func (o *Orchestrator) driverOrderLocked() []protocol.EngineID {
	seen := make(map[protocol.EngineID]bool, len(o.drivers))
	out := make([]protocol.EngineID, 0, len(o.drivers))
	for _, id := range protocol.BuiltinEngineOrder {
		if _, ok := o.drivers[id]; ok {
			out = append(out, id)
			seen[id] = true
		}
	}
	for _, id := range o.customOrder {
		if _, ok := o.drivers[id]; ok && !seen[id] {
			out = append(out, id)
			seen[id] = true
		}
	}
	for id := range o.drivers {
		if !seen[id] {
			out = append(out, id)
			seen[id] = true
		}
	}
	return out
}

func (o *Orchestrator) snapshotDrivers() ([]protocol.EngineID, map[protocol.EngineID]driver.EngineDriver) {
	o.mu.Lock()
	defer o.mu.Unlock()
	order := o.driverOrderLocked()
	drvs := make(map[protocol.EngineID]driver.EngineDriver, len(order))
	for _, id := range order {
		if d, ok := o.drivers[id]; ok {
			drvs[id] = d
		}
	}
	return order, drvs
}

func (o *Orchestrator) engineDisplayNameLocked(eng protocol.EngineID) string {
	if drv, ok := o.drivers[eng]; ok {
		if cp, ok := drv.(driver.CapabilityProvider); ok {
			if name := strings.TrimSpace(cp.DisplayName()); name != "" {
				return name
			}
		}
	}
	return engineDisplayCN(string(eng))
}

func (o *Orchestrator) driverSupportsToolsLocked(eng protocol.EngineID) bool {
	if drv, ok := o.drivers[eng]; ok {
		if cp, ok := drv.(driver.CapabilityProvider); ok {
			return cp.Capabilities().SupportsTools
		}
	}
	return true
}

func (o *Orchestrator) pickFallbackEngineLocked(excluded protocol.EngineID) protocol.EngineID {
	// 1. Prefer first logged-in built-in CLI engine from lastEngines.
	cachedByID := make(map[protocol.EngineID]protocol.EngineStatus, len(o.lastEngines))
	for _, st := range o.lastEngines {
		cachedByID[st.Engine] = st
		if st.Engine == excluded || !protocol.IsBuiltinEngineID(st.Engine) {
			continue
		}
		if st.LoggedIn {
			if _, ok := o.drivers[st.Engine]; ok {
				return st.Engine
			}
		}
	}
	// 2. Fallback to first enabled & ready custom engine (API or plugin_cli).
	// Prefer cached o.lastEngines status to avoid spawning subprocesses under o.mu.
	for _, id := range o.customOrder {
		if id == excluded {
			continue
		}
		drv, ok := o.drivers[id]
		if !ok {
			continue
		}
		if st, hasCached := cachedByID[id]; hasCached {
			if st.LoggedIn && (st.Enabled == nil || *st.Enabled) {
				return id
			}
			continue
		}
		if pdrv, isPlugin := drv.(*driver.PluginCLIDriver); isPlugin {
			if pdrv.QuickReady() {
				return id
			}
			continue
		}
		if cdrv, isCompat := drv.(*driver.ClaudeCompatDriver); isCompat {
			if cdrv.QuickReady() {
				return id
			}
			continue
		}
		st, err := drv.Detect(context.Background())
		if err == nil && st.LoggedIn && (st.Enabled == nil || *st.Enabled) {
			return id
		}
	}
	return ""
}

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

func (o *Orchestrator) handleEnginesUpsert(ctx context.Context, body map[string]any) {
	if isCloudSandboxMode() {
		o.sendEnv("engines.upsert.result", "", "", map[string]any{
			"ok":    false,
			"error": cloudSandboxEngineLockMsg,
		})
		return
	}
	if o.engineStore == nil {
		o.sendEnv("engines.upsert.result", "", "", map[string]any{
			"ok":    false,
			"error": "本机引擎配置存储未初始化",
		})
		return
	}
	in := parseUpsertEngineInput(body)
	saved, err := o.engineStore.Upsert(in)
	if err != nil {
		secrets := append([]string{in.APIKey}, config.CollectEnvSecrets(in.Env)...)
		o.sendEnv("engines.upsert.result", "", "", map[string]any{
			"ok":    false,
			"error": config.SanitizeSecret(err.Error(), secrets...),
		})
		return
	}

	eid := protocol.EngineID(saved.ID)
	drv := o.newCustomDriver(*saved)

	o.mu.Lock()
	if o.drivers == nil {
		o.drivers = map[protocol.EngineID]driver.EngineDriver{}
	}
	o.drivers[eid] = drv
	foundOrder := false
	for _, existing := range o.customOrder {
		if existing == eid {
			foundOrder = true
			break
		}
	}
	if !foundOrder {
		o.customOrder = append(o.customOrder, eid)
	}
	o.mu.Unlock()

	o.evictSessionsForEngine(eid)
	o.broadcastEngineCapabilitiesAndQuota(ctx, eid, drv)

	o.mu.Lock()
	cachedEngines := append([]protocol.EngineStatus(nil), o.lastEngines...)
	o.mu.Unlock()

	customList, _ := o.engineStore.ListPublic()
	if customList == nil {
		customList = []config.PublicEngineConfig{}
	}
	customList = o.enrichPublicCustomEngines(ctx, customList, cachedEngines)
	enrichedSaved := o.enrichPublicCustomEngines(ctx, []config.PublicEngineConfig{saved.ToPublic()}, cachedEngines)[0]

	o.sendEnv("engines.upsert.result", "", "", map[string]any{
		"ok":            true,
		"engine":        enrichedSaved,
		"customEngines": customList,
	})
}

func (o *Orchestrator) handleEnginesDelete(ctx context.Context, id string) {
	if isCloudSandboxMode() {
		o.sendEnv("engines.delete.result", "", "", map[string]any{
			"ok":    false,
			"error": cloudSandboxEngineLockMsg,
		})
		return
	}
	if o.engineStore == nil {
		o.sendEnv("engines.delete.result", "", "", map[string]any{
			"ok":    false,
			"error": "本机引擎配置存储未初始化",
		})
		return
	}
	target := strings.ToLower(strings.TrimSpace(id))
	if protocol.IsBuiltinEngineID(protocol.EngineID(target)) {
		o.sendEnv("engines.delete.result", "", "", map[string]any{
			"ok":    false,
			"error": "内置引擎不可删除",
		})
		return
	}
	removed, err := o.engineStore.Delete(target)
	if err != nil {
		o.sendEnv("engines.delete.result", "", "", map[string]any{
			"ok":    false,
			"error": err.Error(),
		})
		return
	}
	if !removed {
		o.sendEnv("engines.delete.result", "", "", map[string]any{
			"ok":    false,
			"error": fmt.Sprintf("引擎 %q 不存在", target),
		})
		return
	}

	eid := protocol.EngineID(target)
	o.evictSessionsForEngine(eid)

	o.mu.Lock()
	delete(o.drivers, eid)
	delete(o.lastQuotas, eid)
	filteredOrder := make([]protocol.EngineID, 0, len(o.customOrder))
	for _, item := range o.customOrder {
		if item != eid {
			filteredOrder = append(filteredOrder, item)
		}
	}
	o.customOrder = filteredOrder

	// Filter removed engine out of cached lastEngines immediately.
	filteredEngines := make([]protocol.EngineStatus, 0, len(o.lastEngines))
	for _, st := range o.lastEngines {
		if st.Engine != eid {
			filteredEngines = append(filteredEngines, st)
		}
	}
	o.lastEngines = filteredEngines

	fallback := o.pickFallbackEngineLocked(eid)
	affectedIDs := []string{}
	for _, a := range o.agents {
		if a.Engine == eid {
			affectedIDs = append(affectedIDs, a.ID)
			if fallback != "" {
				a.Engine = fallback
				o.persistAgentLocked(a)
			}
		}
	}
	caps := append([]protocol.EngineStatus(nil), o.lastEngines...)
	o.mu.Unlock()

	if len(caps) == 0 {
		caps = o.DetectAll(ctx)
	}
	o.sendHostCapabilities(caps)
	if len(affectedIDs) > 0 {
		o.handleSync(ctx)
	}

	customList, _ := o.engineStore.ListPublic()
	if customList == nil {
		customList = []config.PublicEngineConfig{}
	}
	customList = o.enrichPublicCustomEngines(ctx, customList, caps)
	o.sendEnv("engines.delete.result", "", "", map[string]any{
		"ok":               true,
		"deletedId":        target,
		"fallbackEngine":   string(fallback),
		"affectedAgentIds": affectedIDs,
		"customEngines":    customList,
	})
}
