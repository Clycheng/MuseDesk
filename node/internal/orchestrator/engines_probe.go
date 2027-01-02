package orchestrator

import (
	"context"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func (o *Orchestrator) enrichPublicCustomEngines(ctx context.Context, list []config.PublicEngineConfig, cachedEngines []protocol.EngineStatus) []config.PublicEngineConfig {
	if len(list) == 0 {
		return list
	}
	statusByID := make(map[protocol.EngineID]protocol.EngineStatus, len(cachedEngines))
	for _, st := range cachedEngines {
		statusByID[st.Engine] = st
	}
	o.mu.Lock()
	drvs := make(map[protocol.EngineID]driver.EngineDriver, len(list))
	for _, item := range list {
		eid := protocol.EngineID(item.ID)
		if d, ok := o.drivers[eid]; ok {
			drvs[eid] = d
		}
	}
	o.mu.Unlock()

	out := make([]config.PublicEngineConfig, len(list))
	for i, item := range list {
		if item.Kind == protocol.EngineKindPluginCLI || item.Kind == protocol.EngineKindClaudeCompat {
			eid := protocol.EngineID(item.ID)
			st, ok := statusByID[eid]
			if !ok {
				if drv, hasDrv := drvs[eid]; hasDrv {
					st, _ = drv.Detect(ctx)
					ok = true
				}
			}
			if ok {
				inst := st.Installed
				item.Installed = &inst
				if st.Version != nil {
					item.Version = *st.Version
				}
				if st.BinPath != nil {
					item.ResolvedPath = *st.BinPath
				}
			}
		}
		out[i] = item
	}
	return out
}

func firstNonEmptyString(primary, fallback string) string {
	if strings.TrimSpace(primary) != "" {
		return primary
	}
	return fallback
}

func firstNonNilSlice(primary, fallback []string) []string {
	if primary != nil {
		return primary
	}
	if fallback != nil {
		return append([]string(nil), fallback...)
	}
	return nil
}

func buildPluginCLITestConfig(testID, displayName string, in config.UpsertEngineInput, existing *config.CustomEngineConfig) (config.CustomEngineConfig, map[string]string) {
	var ex config.CustomEngineConfig
	var existingEnv map[string]string
	if existing != nil {
		ex = *existing
		if existing.Kind == protocol.EngineKindPluginCLI {
			existingEnv = existing.Env
		}
	}
	mergedEnv := config.MergePluginEnv(existingEnv, in.Env, in.RemoveEnvKeys, in.ClearEnv)
	timeoutSec := in.TimeoutSec
	if timeoutSec <= 0 {
		timeoutSec = ex.TimeoutSec
	}
	cfg := config.CustomEngineConfig{
		ID:             testID,
		DisplayName:    displayName,
		Kind:           protocol.EngineKindPluginCLI,
		Provider:       in.Provider,
		ContextWindow:  in.ContextWindow,
		AccentColor:    in.AccentColor,
		Enabled:        true,
		Source:         "local",
		Command:        firstNonEmptyString(in.Command, ex.Command),
		Args:           firstNonNilSlice(in.Args, ex.Args),
		PromptMode:     firstNonEmptyString(in.PromptMode, ex.PromptMode),
		OutputMode:     firstNonEmptyString(in.OutputMode, ex.OutputMode),
		JSONLTextField: firstNonEmptyString(in.JSONLTextField, ex.JSONLTextField),
		ResumeArgs:     firstNonNilSlice(in.ResumeArgs, ex.ResumeArgs),
		VersionArgs:    firstNonNilSlice(in.VersionArgs, ex.VersionArgs),
		TimeoutSec:     timeoutSec,
		Env:            mergedEnv,
	}
	return cfg, mergedEnv
}

func (o *Orchestrator) handlePluginCLIEngineTest(ctx context.Context, targetID, testID, displayName string, in config.UpsertEngineInput, existing *config.CustomEngineConfig) {
	cfg, mergedEnv := buildPluginCLITestConfig(testID, displayName, in, existing)
	allSecrets := append(config.CollectEnvSecrets(in.Env), config.CollectEnvSecrets(mergedEnv)...)
	res, err := driver.TestPluginCLIEngine(ctx, cfg)
	if err != nil {
		o.sendEnv("engines.test.result", "", "", map[string]any{
			"ok":    false,
			"id":    targetID,
			"error": config.SanitizeSecret(err.Error(), allSecrets...),
		})
		return
	}
	if targetID != "" && existing != nil && existing.Kind == protocol.EngineKindPluginCLI {
		eid := protocol.EngineID(targetID)
		o.mu.Lock()
		drv := o.drivers[eid]
		o.mu.Unlock()
		if pdrv, ok := drv.(*driver.PluginCLIDriver); ok {
			pdrv.InvalidateProbeCache()
			o.broadcastEngineCapabilitiesAndQuota(ctx, eid, pdrv)
		}
	}
	models, _, _ := driver.DiscoverEngineModels(ctx, cfg)
	o.sendEnv("engines.test.result", "", "", map[string]any{
		"ok":           true,
		"id":           targetID,
		"latencyMs":    res.LatencyMs,
		"version":      res.Version,
		"resolvedPath": res.ResolvedPath,
		"models":       models,
	})
}

func (o *Orchestrator) handleClaudeCompatEngineTest(ctx context.Context, targetID, testID, displayName, apiKey string, in config.UpsertEngineInput, existing *config.CustomEngineConfig) {
	var exBase, exModel string
	if existing != nil {
		exBase, exModel = existing.BaseURL, existing.Model
	}
	cfg := config.CustomEngineConfig{
		ID:            testID,
		DisplayName:   displayName,
		Kind:          protocol.EngineKindClaudeCompat,
		Provider:      in.Provider,
		BaseURL:       firstNonEmptyString(in.BaseURL, exBase),
		Model:         firstNonEmptyString(in.Model, exModel),
		APIKey:        apiKey,
		ContextWindow: in.ContextWindow,
		AccentColor:   in.AccentColor,
		Enabled:       true,
		Source:        "local",
	}
	res, err := driver.TestClaudeCompatEngine(ctx, cfg)
	if err != nil {
		o.sendEnv("engines.test.result", "", "", map[string]any{
			"ok":    false,
			"id":    targetID,
			"error": config.SanitizeSecret(err.Error(), in.APIKey, apiKey),
		})
		return
	}
	models, _, _ := driver.DiscoverEngineModels(ctx, cfg)
	o.sendEnv("engines.test.result", "", "", map[string]any{
		"ok":           true,
		"id":           targetID,
		"latencyMs":    res.LatencyMs,
		"version":      res.Version,
		"resolvedPath": res.ResolvedPath,
		"models":       models,
	})
}

func (o *Orchestrator) handleEnginesTest(ctx context.Context, body map[string]any) {
	if isCloudSandboxMode() {
		o.sendEnv("engines.test.result", "", "", map[string]any{
			"ok":    false,
			"error": cloudSandboxEngineLockMsg,
		})
		return
	}
	in := parseUpsertEngineInput(body)
	targetID := strings.ToLower(strings.TrimSpace(in.ID))
	var existing *config.CustomEngineConfig
	if targetID != "" && o.engineStore != nil {
		if ex, ok := o.engineStore.Get(targetID); ok && ex != nil {
			existing = ex
		}
	}
	testID := firstNonEmptyString(targetID, "test-preview")
	displayName := firstNonEmptyString(strings.TrimSpace(in.DisplayName), "Test Engine")
	effectiveKind := in.Kind
	if effectiveKind == "" && existing != nil {
		effectiveKind = existing.Kind
	}
	if effectiveKind == protocol.EngineKindPluginCLI {
		o.handlePluginCLIEngineTest(ctx, targetID, testID, displayName, in, existing)
		return
	}
	apiKey := strings.TrimSpace(in.APIKey)
	if apiKey == "" && !in.ClearAPIKey && existing != nil {
		apiKey = existing.APIKey
	}
	if effectiveKind == protocol.EngineKindClaudeCompat {
		o.handleClaudeCompatEngineTest(ctx, targetID, testID, displayName, apiKey, in, existing)
		return
	}
	cfg := config.CustomEngineConfig{
		ID:            testID,
		DisplayName:   displayName,
		Kind:          effectiveKind,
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
	models, _, _ := driver.DiscoverEngineModels(ctx, cfg)
	o.sendEnv("engines.test.result", "", "", map[string]any{
		"ok":        true,
		"id":        targetID,
		"latencyMs": latencyMs,
		"models":    models,
	})
}

type dynamicModelLister interface {
	AvailableModels() ([]string, bool)
}

func (o *Orchestrator) resolveBuiltinEngineModels(eid protocol.EngineID) ([]string, string) {
	defaults := driver.BuiltinEngineModels(eid)
	if len(defaults) == 0 {
		return nil, ""
	}
	o.mu.Lock()
	drv := o.drivers[eid]
	o.mu.Unlock()
	if lister, ok := drv.(dynamicModelLister); ok {
		models, hasLive := lister.AvailableModels()
		if len(models) > 0 {
			if hasLive {
				return models, "live"
			}
			return models, "builtin"
		}
	}
	return defaults, "builtin"
}

func (o *Orchestrator) syncEngineModelsInCapabilities(eid protocol.EngineID, models []string) {
	if eid == "" || len(models) == 0 {
		return
	}
	o.mu.Lock()
	var caps []protocol.EngineStatus
	for i := range o.lastEngines {
		if o.lastEngines[i].Engine == eid {
			o.lastEngines[i].AvailableModels = append([]string(nil), models...)
			caps = append([]protocol.EngineStatus(nil), o.lastEngines...)
			break
		}
	}
	o.mu.Unlock()
	if len(caps) > 0 {
		o.sendHostCapabilities(caps)
	}
}

func (o *Orchestrator) handleEnginesModelsList(ctx context.Context, body map[string]any) {
	if isCloudSandboxMode() {
		o.sendEnv("engines.models.result", "", "", map[string]any{
			"ok":    false,
			"error": cloudSandboxEngineLockMsg,
		})
		return
	}
	in := parseUpsertEngineInput(body)
	targetID := strings.ToLower(strings.TrimSpace(in.ID))
	if targetID == "" {
		if engStr, ok := body["engine"].(string); ok {
			targetID = strings.ToLower(strings.TrimSpace(engStr))
		}
	}
	eid := protocol.EngineID(targetID)
	if builtinModels, src := o.resolveBuiltinEngineModels(eid); len(builtinModels) > 0 {
		o.syncEngineModelsInCapabilities(eid, builtinModels)
		o.sendEnv("engines.models.result", "", "", map[string]any{
			"ok":     true,
			"id":     targetID,
			"models": builtinModels,
			"source": src,
		})
		return
	}
	var existing *config.CustomEngineConfig
	if targetID != "" && o.engineStore != nil {
		if ex, ok := o.engineStore.Get(targetID); ok && ex != nil {
			existing = ex
		}
	}
	effectiveKind := in.Kind
	if effectiveKind == "" && existing != nil {
		effectiveKind = existing.Kind
	}
	apiKey := strings.TrimSpace(in.APIKey)
	if apiKey == "" && !in.ClearAPIKey && existing != nil {
		apiKey = existing.APIKey
	}
	var exProvider, exBase, exModel string
	if existing != nil {
		exProvider, exBase, exModel = existing.Provider, existing.BaseURL, existing.Model
	}
	cfg := config.CustomEngineConfig{
		ID:       firstNonEmptyString(targetID, "models-probe"),
		Kind:     effectiveKind,
		Provider: firstNonEmptyString(in.Provider, exProvider),
		BaseURL:  firstNonEmptyString(in.BaseURL, exBase),
		Model:    firstNonEmptyString(in.Model, exModel),
		APIKey:   apiKey,
		Enabled:  true,
		Source:   "local",
	}
	models, source, warn := driver.DiscoverEngineModels(ctx, cfg)
	if targetID != "" && len(models) > 0 {
		o.syncEngineModelsInCapabilities(eid, models)
	}
	payload := map[string]any{
		"ok":     true,
		"id":     targetID,
		"models": models,
		"source": source,
	}
	if warn != "" {
		payload["warning"] = warn
	}
	o.sendEnv("engines.models.result", "", "", payload)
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
	o.sendHostCapabilities(caps)
	if q != nil {
		o.sendEnv("agent.event", "", "", map[string]any{
			"kind":  "quota.updated",
			"quota": q,
		})
	}
}
