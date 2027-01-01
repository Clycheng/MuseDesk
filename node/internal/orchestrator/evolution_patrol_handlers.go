package orchestrator

import (
	"context"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) handleIncomingEvolutionPatrol(ctx context.Context, env protocol.Envelope) bool {
	switch env.Type {
	case "evolution.patrol.get", "evolution.patrol.run", "evolution.defect.dismiss",
		"evolution.selfheal.setEnabled", "evolution.selfheal.start", "evolution.selfheal.cleanup":
		if isMemberOrigin(env) {
			return true
		}
		targetClientID := resolveActorClientID(env)
		switch env.Type {
		case "evolution.patrol.get":
			o.sendEvolutionPatrolState(targetClientID, strField(env.Body, "workspaceId"))
		case "evolution.patrol.run":
			o.handleEvolutionPatrolRun(ctx, targetClientID, env.Body)
		case "evolution.defect.dismiss":
			o.handleEvolutionDefectDismiss(targetClientID, env.Body)
		case "evolution.selfheal.setEnabled":
			o.handleEvolutionSelfHealSetEnabled(targetClientID, env.Body)
		case "evolution.selfheal.start":
			o.handleEvolutionSelfHealStart(ctx, targetClientID, env.Body)
		case "evolution.selfheal.cleanup":
			o.handleEvolutionSelfHealCleanup(ctx, targetClientID, env.Body)
		}
		return true
	default:
		return false
	}
}

func (o *Orchestrator) sendEvolutionPatrolState(targetClientID, rawWorkspaceID string) {
	wsID := resolveEvolutionWS(rawWorkspaceID)
	nowMs := o.evoHealth.now().UnixMilli()
	sandboxBlocked := isCloudSandboxMode()
	cfg, _ := o.store.GetEvolutionPatrolConfig(wsID)
	defects, _ := o.store.ListEvolutionDefects(wsID)
	if defects == nil {
		defects = []storage.EvolutionDefectRow{}
	}
	runs24h, _ := o.store.CountSelfHealRunsSince(wsID, nowMs-24*3600*1000)
	remaining := storage.EvolutionSelfHealDailyLimit - runs24h
	if remaining < 0 || sandboxBlocked {
		remaining = 0
	}
	latestRun, _ := o.store.GetLatestSelfHealRun(wsID)
	body := map[string]any{
		"workspaceId":         wsID,
		"selfHealEnabled":     cfg.SelfHealEnabled && !sandboxBlocked,
		"cloudSandboxBlocked": sandboxBlocked,
		"dailyLimit":          storage.EvolutionSelfHealDailyLimit,
		"runsLast24h":         runs24h,
		"remainingToday":      remaining,
		"lastPatrolAt":        cfg.LastPatrolAt,
		"defects":             defects,
	}
	if latestRun != nil {
		body["latestRun"] = latestRun
	}
	o.sendTargetedEnv(targetClientID, "evolution.patrol.state", "", "", body)
}

func (o *Orchestrator) sendEvolutionPatrolResult(targetClientID, action, wsID string, ok bool, errMsg string, extra map[string]any) {
	body := map[string]any{"ok": ok, "action": action, "workspaceId": wsID}
	if errMsg != "" {
		body["error"] = errMsg
	}
	for k, v := range extra {
		body[k] = v
	}
	o.sendTargetedEnv(targetClientID, "evolution.patrol.action.result", "", "", body)
	o.sendEvolutionPatrolState(targetClientID, wsID)
}

func (o *Orchestrator) handleEvolutionPatrolRun(ctx context.Context, targetClientID string, body map[string]any) {
	wsID := resolveEvolutionWS(strField(body, "workspaceId"))
	newCnt, updCnt, err := o.runDeterministicPatrol(ctx, wsID)
	if err != nil {
		o.sendEvolutionPatrolResult(targetClientID, "patrol", wsID, false, err.Error(), nil)
		return
	}
	o.sendEvolutionPatrolResult(targetClientID, "patrol", wsID, true, "", map[string]any{
		"newCount": newCnt, "updatedCount": updCnt,
	})
}

func (o *Orchestrator) handleEvolutionDefectDismiss(targetClientID string, body map[string]any) {
	wsID, defectID := resolveEvolutionWS(strField(body, "workspaceId")), strings.TrimSpace(strField(body, "defectId"))
	if err := o.store.UpdateEvolutionDefectStatus(wsID, defectID, storage.EvolutionDefectStatusOpen, storage.EvolutionDefectStatusDismissed, o.evoHealth.now().UnixMilli()); err != nil {
		o.sendEvolutionPatrolResult(targetClientID, "dismiss", wsID, false, "缺陷不存在或不可忽略", nil)
		return
	}
	o.sendEvolutionPatrolResult(targetClientID, "dismiss", wsID, true, "", map[string]any{"defectId": defectID})
}

func (o *Orchestrator) handleEvolutionSelfHealSetEnabled(targetClientID string, body map[string]any) {
	wsID := resolveEvolutionWS(strField(body, "workspaceId"))
	if isCloudSandboxMode() {
		o.sendEvolutionPatrolResult(targetClientID, "setEnabled", wsID, false, "云端托管沙箱模式下已永久禁用受控自愈", map[string]any{"cloudSandboxBlocked": true})
		return
	}
	enabled, _ := body["enabled"].(bool)
	if err := o.store.SetEvolutionSelfHealEnabled(wsID, enabled); err != nil {
		o.sendEvolutionPatrolResult(targetClientID, "setEnabled", wsID, false, err.Error(), nil)
		return
	}
	o.sendEvolutionPatrolResult(targetClientID, "setEnabled", wsID, true, "", map[string]any{"selfHealEnabled": enabled})
}

func (o *Orchestrator) handleEvolutionSelfHealStart(ctx context.Context, targetClientID string, body map[string]any) {
	wsID, defectID := resolveEvolutionWS(strField(body, "workspaceId")), strings.TrimSpace(strField(body, "defectId"))
	run, err := o.startControlledSelfHeal(ctx, wsID, defectID)
	extra := map[string]any{}
	if run != nil {
		extra["run"] = run
	}
	if err != nil {
		o.sendEvolutionPatrolResult(targetClientID, "start", wsID, false, err.Error(), extra)
		return
	}
	o.sendEvolutionPatrolResult(targetClientID, "start", wsID, true, "", extra)
}

func (o *Orchestrator) handleEvolutionSelfHealCleanup(ctx context.Context, targetClientID string, body map[string]any) {
	wsID, runID := resolveEvolutionWS(strField(body, "workspaceId")), strings.TrimSpace(strField(body, "runId"))
	run, err := o.cleanupSelfHealWorktree(ctx, wsID, runID)
	extra := map[string]any{}
	if run != nil {
		extra["run"] = run
	}
	if err != nil {
		o.sendEvolutionPatrolResult(targetClientID, "cleanup", wsID, false, err.Error(), extra)
		return
	}
	o.sendEvolutionPatrolResult(targetClientID, "cleanup", wsID, true, "", extra)
}
