package orchestrator

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/maintenance"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func (o *Orchestrator) getOrInitMaintenance() *maintenance.Scheduler {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.tenantID != "" {
		return nil
	}
	if o.maint != nil {
		return o.maint
	}
	o.maint = maintenance.NewScheduler(maintenance.Hooks{
		BaseDir:               filepath.Dir(filepath.Clean(o.dataDir)),
		DataDir:               o.dataDir,
		HasActiveTurns:        o.hasMaintenanceActiveTurns,
		ActiveCWDs:            o.collectMaintenanceActiveCWDs,
		ListWorkspaceRoots:    o.collectMaintenanceWorkspaceRoots,
		ReferencedAttachments: o.collectMaintenanceReferencedAttachments,
		CheckpointWAL:         o.checkpointMaintenanceWAL,
		ReapIdleSessions:      func(idleTTL time.Duration) int { return o.sweepIdleSessions(idleTTL) },
	})
	return o.maint
}

func (o *Orchestrator) hasMaintenanceActiveTurns() bool {
	o.mu.Lock()
	defer o.mu.Unlock()
	return len(o.activeTurns) > 0 || len(o.liveTurns) > 0
}

func (o *Orchestrator) collectMaintenanceActiveCWDs() []string {
	o.mu.Lock()
	defer o.mu.Unlock()
	seen := map[string]bool{}
	var cwds []string
	add := func(p string) {
		p = strings.TrimSpace(p)
		if p != "" && !seen[p] {
			seen[p] = true
			cwds = append(cwds, p)
		}
	}
	for _, a := range o.agents {
		if a != nil {
			add(a.WorkspacePath)
		}
	}
	for _, t := range o.threads {
		if t != nil {
			add(t.WorkspacePath)
		}
	}
	return cwds
}

func (o *Orchestrator) collectMaintenanceWorkspaceRoots() []string {
	if o.store == nil {
		return nil
	}
	wss, err := o.store.ListWorkspaces()
	if err != nil {
		return nil
	}
	roots := make([]string, 0, len(wss))
	for _, w := range wss {
		if strings.TrimSpace(w.RootPath) != "" {
			roots = append(roots, w.RootPath)
		}
	}
	return roots
}

func (o *Orchestrator) collectMaintenanceReferencedAttachments() (map[string]bool, error) {
	if o.store == nil {
		return nil, errors.New("store_unavailable")
	}
	return o.store.ListReferencedAttachmentNames()
}

func (o *Orchestrator) checkpointMaintenanceWAL() (int64, int64, bool, error) {
	if o.store == nil {
		return 0, 0, false, nil
	}
	return o.store.CheckpointWAL()
}

// StartMaintenanceScheduler activates the low-priority 24h self-maintenance loop on owner host daemons.
func (o *Orchestrator) StartMaintenanceScheduler(ctx context.Context) {
	if m := o.getOrInitMaintenance(); m != nil {
		m.Start(ctx)
	}
}

func (o *Orchestrator) stopMaintenance() {
	o.mu.Lock()
	m := o.maint
	o.mu.Unlock()
	if m != nil {
		m.Stop()
	}
}

func (o *Orchestrator) handleIncomingMaintenance(ctx context.Context, env protocol.Envelope) bool {
	switch env.Type {
	case protocol.CmdMaintenanceStatus:
		o.spawnBG(func() { o.runMaintenanceReportWS(protocol.EvtMaintenanceState, func(m *maintenance.Scheduler) (protocol.MaintenanceReport, error) { return m.Status(ctx) }) })
	case protocol.CmdMaintenanceDryRun:
		includeL4, _ := env.Body["includeDevCaches"].(bool)
		o.spawnBG(func() { o.runMaintenanceReportWS(protocol.EvtMaintenanceDryRunResult, func(m *maintenance.Scheduler) (protocol.MaintenanceReport, error) { return m.DryRun(ctx, includeL4) }) })
	case protocol.CmdMaintenanceRun:
		o.spawnBG(func() { o.runMaintenanceReportWS(protocol.EvtMaintenanceRunResult, func(m *maintenance.Scheduler) (protocol.MaintenanceReport, error) { return m.RunSafeClean(ctx, "manual") }) })
	case protocol.CmdMaintenanceConfigUpdate:
		patch := parseMaintenanceConfigPatch(env.Body)
		o.spawnBG(func() { o.handleMaintenanceConfigUpdate(ctx, patch) })
	default:
		return false
	}
	return true
}

func (o *Orchestrator) runMaintenanceReportWS(evtType string, fn func(*maintenance.Scheduler) (protocol.MaintenanceReport, error)) {
	m := o.getOrInitMaintenance()
	if m == nil {
		o.sendEnv(evtType, "", "", map[string]any{"ok": false, "error": "maintenance_unavailable"})
		return
	}
	report, err := fn(m)
	if err != nil {
		o.sendEnv(evtType, "", "", map[string]any{"ok": false, "error": err.Error()})
		return
	}
	o.sendEnv(evtType, "", "", map[string]any{"ok": true, "report": report})
}

func (o *Orchestrator) handleMaintenanceConfigUpdate(ctx context.Context, patch maintenance.ConfigPatch) {
	m := o.getOrInitMaintenance()
	if m == nil {
		o.sendEnv(protocol.EvtMaintenanceConfigResult, "", "", map[string]any{"ok": false, "error": "maintenance_unavailable"})
		return
	}
	cfg, err := m.UpdateConfig(patch)
	if err != nil {
		o.sendEnv(protocol.EvtMaintenanceConfigResult, "", "", map[string]any{"ok": false, "error": err.Error()})
		return
	}
	report, _ := m.Status(ctx)
	o.sendEnv(protocol.EvtMaintenanceConfigResult, "", "", map[string]any{"ok": true, "config": cfg, "report": report})
}

func parseMaintenanceConfigPatch(body map[string]any) maintenance.ConfigPatch {
	var p maintenance.ConfigPatch
	if v, ok := body["autoEnabled"].(bool); ok {
		p.AutoEnabled = &v
	}
	if v, ok := body["optInDevCaches"].(bool); ok {
		p.OptInDevCaches = &v
	}
	if v, ok := parseIntField(body, "intervalHours"); ok {
		p.IntervalHours = &v
	}
	if v, ok := parseIntField(body, "idleSessionTTLMinutes"); ok {
		p.IdleSessionTTLMinutes = &v
	}
	if v, ok := parseIntField(body, "worktreeTTLDays"); ok {
		p.WorktreeTTLDays = &v
	}
	if v, ok := parseIntField(body, "artifactTTLDays"); ok {
		p.ArtifactTTLDays = &v
	}
	return p
}

func parseIntField(body map[string]any, key string) (int, bool) {
	raw, exists := body[key]
	if !exists {
		return 0, false
	}
	switch v := raw.(type) {
	case float64:
		return int(v), true
	case int:
		return v, true
	case int64:
		return int(v), true
	default:
		return 0, false
	}
}
