package orchestrator

import (
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) autopilotNow() time.Time {
	if o != nil && o.auto.autopilotNowFn != nil {
		return o.auto.autopilotNowFn()
	}
	return time.Now()
}

func (o *Orchestrator) syncThreadAutopilotToMemoryLocked(threadID string, ap *protocol.ThreadAutopilotState) {
	if th, ok := o.threads[threadID]; ok && th != nil {
		next := ap.Clone()
		if next != nil && th.Autopilot != nil {
			next.ConstitutionFound = th.Autopilot.ConstitutionFound
			next.LastSignalCount = th.Autopilot.LastSignalCount
			next.LastSignals = slices.Clone(th.Autopilot.LastSignals)
		}
		th.Autopilot = next
	}
}

func (o *Orchestrator) loadThreadAutopilot(threadID string) (storage.ThreadRunAutopilotRow, bool) {
	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok || th == nil || th.Type != "group" || th.Workflow != nil {
		o.mu.Unlock()
		return storage.ThreadRunAutopilotRow{}, false
	}
	wsID := o.resolveThreadWorkspaceIDLocked(th)
	o.mu.Unlock()

	if o.store != nil {
		if row, err := o.store.GetThreadRunAutopilot(threadID, wsID, o.autopilotNow()); err == nil && row != nil {
			return *row, true
		}
	}
	return storage.ThreadRunAutopilotRow{ThreadID: threadID, WorkspaceID: wsID, Config: protocol.DefaultAutopilotConfig()}, true
}

func parseAutopilotConfigBody(body map[string]any) (*protocol.ThreadAutopilotConfig, error) {
	raw, ok := body["config"].(map[string]any)
	if !ok || len(raw) == 0 {
		return nil, nil
	}
	intField := func(k string) int {
		switch v := raw[k].(type) {
		case float64:
			return int(v)
		case int:
			return v
		}
		return 0
	}
	cfg := protocol.ThreadAutopilotConfig{
		MaxWavesPerDay:         intField("maxWavesPerDay"),
		MaxTurnsPerWave:        intField("maxTurnsPerWave"),
		MaxConsecutiveFailures: intField("maxConsecutiveFailures"),
		CooldownSec:            intField("cooldownSec"),
	}
	if rawVal, hasPath := raw["constitutionPath"]; hasPath {
		strVal, isStr := rawVal.(string)
		if !isStr {
			return nil, fmt.Errorf("constitutionPath must be a string")
		}
		cleanPath, err := validateAutopilotConstitutionRelPath(strVal)
		if err != nil {
			return nil, err
		}
		cfg.ConstitutionPath = cleanPath
	}
	return &cfg, nil
}

func mergeAutopilotConfig(base protocol.ThreadAutopilotConfig, patch *protocol.ThreadAutopilotConfig) protocol.ThreadAutopilotConfig {
	merged := protocol.NormalizeAutopilotConfig(base)
	if patch == nil {
		return merged
	}
	if patch.MaxWavesPerDay > 0 {
		merged.MaxWavesPerDay = patch.MaxWavesPerDay
	}
	if patch.MaxTurnsPerWave > 0 {
		merged.MaxTurnsPerWave = patch.MaxTurnsPerWave
	}
	if patch.MaxConsecutiveFailures > 0 {
		merged.MaxConsecutiveFailures = patch.MaxConsecutiveFailures
	}
	if patch.CooldownSec > 0 {
		merged.CooldownSec = patch.CooldownSec
	}
	if strings.TrimSpace(patch.ConstitutionPath) != "" {
		merged.ConstitutionPath = patch.ConstitutionPath
	}
	return protocol.NormalizeAutopilotConfig(merged)
}

// SetThreadAutopilot toggles Wave Autopilot for a free group with workspace-scoped persistence.
func (o *Orchestrator) SetThreadAutopilot(threadID string, enabled bool, cfg *protocol.ThreadAutopilotConfig) error {
	tid := strings.TrimSpace(threadID)
	if tid == "" {
		return fmt.Errorf("threadId required")
	}
	if cfg != nil && strings.TrimSpace(cfg.ConstitutionPath) != "" {
		cleanPath, err := validateAutopilotConstitutionRelPath(cfg.ConstitutionPath)
		if err != nil {
			return err
		}
		cp := *cfg
		cp.ConstitutionPath = cleanPath
		cfg = &cp
	}
	o.mu.Lock()
	th := o.threads[tid]
	if th == nil || th.Type != "group" || th.Workflow != nil {
		o.mu.Unlock()
		return fmt.Errorf("free group %s not found", tid)
	}
	wsID := o.resolveThreadWorkspaceIDLocked(th)
	wsRoot := strings.TrimSpace(th.WorkspacePath)
	if wsRoot == "" {
		wsRoot = strings.TrimSpace(o.defaultWorkspace)
	}
	o.mu.Unlock()

	if enabled {
		o.clearUserStoppedLatch(tid)
		o.cancelAutopilotCooldown(tid, true)
	} else {
		o.cancelBrokenChainTimer(tid)
		o.cancelAutopilotCooldown(tid, true)
	}

	o.auto.runtimeMu.Lock()
	var saved storage.ThreadRunAutopilotRow
	var err error
	if o.store != nil {
		var effectiveCfg *protocol.ThreadAutopilotConfig
		if cfg != nil {
			baseCfg := protocol.DefaultAutopilotConfig()
			if existing, gerr := o.store.GetThreadRunAutopilot(tid, wsID, o.autopilotNow()); gerr == nil && existing != nil {
				baseCfg = existing.Config
			}
			m := mergeAutopilotConfig(baseCfg, cfg)
			effectiveCfg = &m
		}
		saved, err = o.store.SetThreadRunAutopilotEnabled(tid, wsID, enabled, effectiveCfg, o.autopilotNow())
	} else {
		saved = storage.ThreadRunAutopilotRow{ThreadID: tid, WorkspaceID: wsID, Enabled: enabled, Config: mergeAutopilotConfig(protocol.DefaultAutopilotConfig(), cfg)}
	}
	if err != nil {
		o.auto.runtimeMu.Unlock()
		return err
	}
	runRow, _ := o.getOrInitThreadRunRow(tid)
	if enabled {
		runRow.RunMode = storage.RunModeExecution
		runRow.NoProgressTurns = 0
		runRow.PausedReason = ""
		if runRow.Status == storage.RunStatusStalled || runRow.Status == storage.RunStatusUserStopped {
			runRow.Status = storage.RunStatusIdle
		}
		runRow = o.persistThreadRunRow(runRow)
	}
	o.mu.Lock()
	o.syncThreadAutopilotToMemoryLocked(tid, saved.ToProtocol())
	o.mu.Unlock()
	o.auto.runtimeMu.Unlock()

	// Probe constitution presence strictly outside locks, preserving existing LastSignalCount
	// and guarding against stale overwrite if ConstitutionPath changed concurrently.
	_, _, found := readAutopilotConstitution(wsRoot, saved.Config.ConstitutionPath)
	o.applyAutopilotContextMeta(tid, saved.Config.ConstitutionPath, found, nil)

	o.broadcastRuntimeState(runRow)
	o.MarkSyncDirty()
	return nil
}

// broadcastAutopilotAuthoritativeState rolls back optimistic client state after an invalid runtime.setAutopilot.
func (o *Orchestrator) broadcastAutopilotAuthoritativeState(threadID string) {
	ap, ok := o.loadThreadAutopilot(threadID)
	if !ok {
		return
	}
	o.mu.Lock()
	var wsRoot string
	if th := o.threads[threadID]; th != nil {
		wsRoot = firstNonEmpty(strings.TrimSpace(th.WorkspacePath), strings.TrimSpace(o.defaultWorkspace))
	}
	o.mu.Unlock()
	_, _, found := readAutopilotConstitution(wsRoot, ap.Config.ConstitutionPath)
	o.mu.Lock()
	if th := o.threads[threadID]; th != nil && th.Type == "group" && th.Workflow == nil {
		if th.Autopilot == nil {
			th.Autopilot = ap.ToProtocol()
		}
		if th.Autopilot.Config.ConstitutionPath == ap.Config.ConstitutionPath {
			th.Autopilot.ConstitutionFound = found
		}
	}
	o.mu.Unlock()
	if row, okRow := o.getOrInitThreadRunRow(threadID); okRow {
		o.broadcastRuntimeState(row)
	}
}

func (o *Orchestrator) disableAutopilotOnStop(threadID, reason string) {
	tid := strings.TrimSpace(threadID)
	if tid == "" {
		return
	}
	o.cancelAutopilotCooldown(tid, false)
	ap, ok := o.loadThreadAutopilot(tid)
	if !ok || !ap.Enabled {
		return
	}
	ap.Enabled = false
	ap.CooldownUntilMs = 0
	ap.LastStopReason = strings.TrimSpace(reason)
	o.persistAndSyncAutopilot(tid, ap)
}

func (o *Orchestrator) resetAutopilotBreakersOnClear(threadID string) {
	ap, ok := o.loadThreadAutopilot(threadID)
	if !ok || !ap.Enabled {
		return
	}
	ap.ConsecutiveFailures, ap.HandoffStreak, ap.LastStopReason = 0, 0, ""
	if ap.WaveTurns >= ap.Config.MaxTurnsPerWave {
		ap.WaveTurns = 0
	}
	o.persistAndSyncAutopilot(threadID, ap)
}

func (o *Orchestrator) persistAndSyncAutopilot(threadID string, ap storage.ThreadRunAutopilotRow) storage.ThreadRunAutopilotRow {
	o.auto.runtimeMu.Lock()
	if o.store != nil {
		if saved, err := o.store.SaveThreadRunAutopilot(ap, o.autopilotNow()); err == nil {
			ap = saved
		}
	}
	o.mu.Lock()
	o.syncThreadAutopilotToMemoryLocked(threadID, ap.ToProtocol())
	o.mu.Unlock()
	o.auto.runtimeMu.Unlock()
	return ap
}
