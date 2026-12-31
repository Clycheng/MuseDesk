package orchestrator

import (
	"runtime"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/diagnostics"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func (o *Orchestrator) knownDiagnosticSecrets() []string {
	var secrets []string
	o.mu.Lock()
	if s := strings.TrimSpace(o.syncDeviceToken); s != "" {
		secrets = append(secrets, s)
	}
	if o.ipcSrv != nil && strings.TrimSpace(o.ipcSrv.token) != "" {
		secrets = append(secrets, strings.TrimSpace(o.ipcSrv.token))
	}
	o.mu.Unlock()
	return secrets
}

func (o *Orchestrator) countThreadDiagnosticsLocked() (activeWorkflowCount, pausedCheckpoints int) {
	for _, th := range o.threads {
		if th == nil {
			continue
		}
		if th.Workflow != nil {
			st := th.Workflow.Status
			if st == protocol.WorkflowStatusRunning || st == protocol.WorkflowStatusWaitingApproval || st == protocol.WorkflowStatusBlocked {
				activeWorkflowCount++
			}
		}
		if th.RelayCheckpoint != nil && th.RelayCheckpoint.Status == protocol.RelayCheckpointPaused {
			pausedCheckpoints++
		}
	}
	return activeWorkflowCount, pausedCheckpoints
}

func buildCachedEngineDiagnostics(cachedEngines []protocol.EngineStatus) (map[string]diagnostics.EngineItem, []string) {
	engineMap := map[string]diagnostics.EngineItem{}
	var engineOrder []string
	for _, st := range cachedEngines {
		kind := string(st.Kind)
		if kind == "" {
			kind = string(protocol.EngineKindBuiltinCLI)
		}
		ver := ""
		if st.Version != nil {
			ver = strings.TrimSpace(*st.Version)
		}
		enabled := st.Enabled == nil || *st.Enabled
		id := string(st.Engine)
		if _, exists := engineMap[id]; !exists {
			engineOrder = append(engineOrder, id)
		}
		engineMap[id] = diagnostics.EngineItem{
			ID: id, DisplayName: st.DisplayName, Kind: kind,
			Installed: st.Installed, Ready: st.Installed && st.LoggedIn && enabled,
			Enabled: enabled, Version: ver, Model: st.Model,
		}
	}
	return engineMap, engineOrder
}

func applyCustomEngineDiagnosticsFields(item *diagnostics.EngineItem, pub config.PublicEngineConfig, exists bool) {
	apiStatus := "none"
	if pub.HasAPIKey {
		apiStatus = "configured"
	}
	switch pub.Kind {
	case protocol.EngineKindAPIOpenAI, protocol.EngineKindAPIAnthropic:
		item.Installed = true
		item.APIKeyStatus = apiStatus
		item.Ready = pub.Enabled && pub.HasAPIKey && !pub.EnvVarMissing
	case protocol.EngineKindClaudeCompat:
		item.APIKeyStatus = apiStatus
		if !exists {
			item.Installed = pub.Installed != nil && *pub.Installed
			item.Ready = pub.Enabled && item.Installed && pub.HasAPIKey && !pub.EnvVarMissing
		}
	case protocol.EngineKindPluginCLI:
		item.EnvKeyCount = len(pub.EnvKeys)
		if !exists {
			item.Installed = pub.Installed != nil && *pub.Installed
			item.Ready = pub.Enabled && item.Installed && !pub.EnvVarMissing
		}
	}
}

func mergeCustomEngineDiagnostics(engStore *config.EngineConfigStore, engineMap map[string]diagnostics.EngineItem, engineOrder *[]string) []string {
	if engStore == nil {
		return nil
	}
	ef, err := engStore.Load()
	if err != nil || ef == nil {
		return nil
	}
	var extraSecrets []string
	for _, raw := range ef.Engines {
		if k := strings.TrimSpace(raw.APIKey); k != "" {
			extraSecrets = append(extraSecrets, k)
		}
		for _, v := range raw.Env {
			if trimmed := strings.TrimSpace(v); trimmed != "" {
				extraSecrets = append(extraSecrets, trimmed)
			}
		}
		pub := raw.ToPublic()
		item, exists := engineMap[pub.ID]
		if !exists {
			*engineOrder = append(*engineOrder, pub.ID)
			item = diagnostics.EngineItem{ID: pub.ID, DisplayName: pub.DisplayName, Kind: string(pub.Kind), Enabled: pub.Enabled, Model: pub.Model}
		} else {
			item.DisplayName, item.Kind, item.Enabled = pub.DisplayName, string(pub.Kind), pub.Enabled
			if pub.Model != "" {
				item.Model = pub.Model
			}
		}
		applyCustomEngineDiagnosticsFields(&item, pub, exists)
		engineMap[pub.ID] = item
	}
	return extraSecrets
}

func (o *Orchestrator) BuildDiagnosticsReport(source string) *diagnostics.Report {
	if strings.TrimSpace(source) == "" {
		source = "node_live"
	}

	o.mu.Lock()
	nodeVer := o.nodeVersion
	if nodeVer == "" {
		nodeVer = "dev"
	}
	uptimeSec := max(int64(time.Since(o.startedAt).Seconds()), int64(0))
	serverURL := o.syncServerURL
	agentCount, threadCount, activeSessionCount := len(o.agents), len(o.threads), len(o.sessions)
	activeWorkflowCount, pausedCheckpoints := o.countThreadDiagnosticsLocked()
	cachedEngines := append([]protocol.EngineStatus(nil), o.lastEngines...)
	engStore, dataDir := o.engineStore, o.dataDir
	o.mu.Unlock()

	engineMap, engineOrder := buildCachedEngineDiagnostics(cachedEngines)
	extraSecrets := mergeCustomEngineDiagnostics(engStore, engineMap, &engineOrder)
	engines := make([]diagnostics.EngineItem, 0, len(engineOrder))
	for _, id := range engineOrder {
		engines = append(engines, engineMap[id])
	}

	dbStats := diagnostics.CollectSQLiteStats(dataDir)
	rep := &diagnostics.Report{
		SchemaVersion: diagnostics.SchemaVersion,
		GeneratedAt:   time.Now().UTC().Format(time.RFC3339),
		Source:        source,
		NodeVersion:   nodeVer,
		OS:            runtime.GOOS,
		Arch:          runtime.GOARCH,
		GoVersion:     runtime.Version(),
		UptimeSec:     uptimeSec,
		ServerHost:    diagnostics.SanitizeServerHost(serverURL),
		Engines:       engines,
		Runtime: diagnostics.Runtime{
			AgentCount:             agentCount,
			ThreadCount:            threadCount,
			ActiveSessionCount:     activeSessionCount,
			EvictedIdleSessions:    o.evictedIdleSessions.Load(),
			ActiveWorkflowCount:    activeWorkflowCount,
			PausedRelayCheckpoints: pausedCheckpoints,
			SQLiteSizeBytes:        dbStats.SizeBytes,
			SQLiteWritable:         dbStats.Writable,
		},
		RecentErrors: o.recentErrors.Snapshot(),
	}
	secrets := append(o.knownDiagnosticSecrets(), extraSecrets...)
	return diagnostics.SanitizeReport(rep, secrets...)
}

func (o *Orchestrator) handleHostDiagnostics(requestID string) {
	rep := o.BuildDiagnosticsReport("node_live")
	body := map[string]any{"ok": true, "report": rep}
	if strings.TrimSpace(requestID) != "" {
		body["requestId"] = strings.TrimSpace(requestID)
	}
	o.sendEnv("host.diagnostics.result", "", "", body)
}
