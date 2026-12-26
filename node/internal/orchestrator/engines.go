package orchestrator

import (
	"context"
	"fmt"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

// loadCustomEnginesLocked loads persisted custom API engines from engines.json into o.drivers.
func (o *Orchestrator) loadCustomEnginesLocked() {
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
		eid := protocol.EngineID(cp.ID)
		o.drivers[eid] = driver.NewAPIEngineDriver(cp)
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
	for _, st := range o.lastEngines {
		if st.Engine == excluded || !protocol.IsBuiltinEngineID(st.Engine) {
			continue
		}
		if st.LoggedIn {
			if _, ok := o.drivers[st.Engine]; ok {
				return st.Engine
			}
		}
	}
	// 2. Fallback to first enabled & ready custom API engine.
	for _, id := range o.customOrder {
		if id == excluded {
			continue
		}
		drv, ok := o.drivers[id]
		if !ok {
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
		ID:          stringField(body, "id"),
		DisplayName: stringField(body, "displayName"),
		Kind:        protocol.EngineKind(stringField(body, "kind")),
		Provider:    stringField(body, "provider"),
		BaseURL:     stringField(body, "baseUrl"),
		Model:       stringField(body, "model"),
		APIKey:      stringField(body, "apiKey"),
		AccentColor: stringField(body, "accentColor"),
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
	return in
}

func stringField(body map[string]any, key string) string {
	if body == nil {
		return ""
	}
	s, _ := body[key].(string)
	return s
}

func (o *Orchestrator) handleEnginesUpsert(ctx context.Context, body map[string]any) {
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
		o.sendEnv("engines.upsert.result", "", "", map[string]any{
			"ok":    false,
			"error": config.SanitizeSecret(err.Error(), in.APIKey),
		})
		return
	}

	eid := protocol.EngineID(saved.ID)
	drv := driver.NewAPIEngineDriver(*saved)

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

	customList, _ := o.engineStore.ListPublic()
	if customList == nil {
		customList = []config.PublicEngineConfig{}
	}
	o.sendEnv("engines.upsert.result", "", "", map[string]any{
		"ok":            true,
		"engine":        saved.ToPublic(),
		"customEngines": customList,
	})
}

func (o *Orchestrator) handleEnginesDelete(ctx context.Context, id string) {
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
	o.sendEnv("host.capabilities", "", "", map[string]any{"engines": caps})
	if len(affectedIDs) > 0 {
		o.handleSync(ctx)
	}

	customList, _ := o.engineStore.ListPublic()
	if customList == nil {
		customList = []config.PublicEngineConfig{}
	}
	o.sendEnv("engines.delete.result", "", "", map[string]any{
		"ok":               true,
		"deletedId":        target,
		"fallbackEngine":   string(fallback),
		"affectedAgentIds": affectedIDs,
		"customEngines":    customList,
	})
}

func (o *Orchestrator) handleEnginesTest(ctx context.Context, body map[string]any) {
	in := parseUpsertEngineInput(body)
	targetID := strings.ToLower(strings.TrimSpace(in.ID))
	apiKey := strings.TrimSpace(in.APIKey)

	if apiKey == "" && !in.ClearAPIKey && targetID != "" && o.engineStore != nil {
		if existing, ok := o.engineStore.Get(targetID); ok && existing != nil {
			apiKey = existing.APIKey
		}
	}

	testID := targetID
	if testID == "" {
		testID = "test-preview"
	}
	displayName := strings.TrimSpace(in.DisplayName)
	if displayName == "" {
		displayName = "Test Engine"
	}
	cfg := config.CustomEngineConfig{
		ID:            testID,
		DisplayName:   displayName,
		Kind:          in.Kind,
		Provider:      in.Provider,
		BaseURL:       in.BaseURL,
		Model:         in.Model,
		APIKey:        apiKey,
		ContextWindow: in.ContextWindow,
		AccentColor:   in.AccentColor,
		Enabled:       true,
		Source:        "local",
	}

	latencyMs, err := driver.TestAPIEngine(ctx, cfg)
	if err != nil {
		o.sendEnv("engines.test.result", "", "", map[string]any{
			"ok":    false,
			"id":    targetID,
			"error": config.SanitizeSecret(err.Error(), in.APIKey, apiKey),
		})
		return
	}
	o.sendEnv("engines.test.result", "", "", map[string]any{
		"ok":        true,
		"id":        targetID,
		"latencyMs": latencyMs,
	})
}

func (o *Orchestrator) broadcastEngineCapabilitiesAndQuota(ctx context.Context, eid protocol.EngineID, drv driver.EngineDriver) {
	st, _ := drv.Detect(ctx)
	q, _ := drv.Quota(ctx)
	todayCounts := map[string]int{}
	if o.store != nil {
		todayCounts = o.store.CountTodayMessagesByEngine()
	}
	if q != nil {
		if persisted := todayCounts[string(eid)]; persisted > q.TodayMessages {
			q.TodayMessages = persisted
		}
	}

	o.mu.Lock()
	if q != nil {
		o.lastQuotas[eid] = q
	}
	updated := false
	for i := range o.lastEngines {
		if o.lastEngines[i].Engine == eid {
			o.lastEngines[i] = st
			updated = true
			break
		}
	}
	if !updated && len(o.lastEngines) > 0 {
		o.lastEngines = append(o.lastEngines, st)
	}
	caps := append([]protocol.EngineStatus(nil), o.lastEngines...)
	o.mu.Unlock()

	if len(caps) == 0 {
		caps = o.DetectAll(ctx)
	}
	o.sendEnv("host.capabilities", "", "", map[string]any{"engines": caps})
	if q != nil {
		o.sendEnv("agent.event", "", "", map[string]any{
			"kind":  "quota.updated",
			"quota": q,
		})
	}
}
