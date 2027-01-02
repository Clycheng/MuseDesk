package orchestrator

import (
	"context"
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
