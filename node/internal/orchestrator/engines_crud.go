package orchestrator

import (
	"context"
	"fmt"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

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
