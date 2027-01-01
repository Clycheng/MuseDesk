package orchestrator

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func (o *Orchestrator) buildTurnPrompt(
	threadID, agentID, threadType, prompt string,
	freshWithBootstrap bool,
	prevSynced, priorCount int,
	attachments []driver.PromptAttachment,
	citedSessionIDs []string,
) (string, []protocol.MemoryCitation) {
	var prefixParts []string
	if freshWithBootstrap {
		o.clearCompactionRescue(threadID, agentID)
	} else {
		if threadType == "group" {
			if idHeader := o.buildAgentIdentityHeader(threadID, agentID); idHeader != "" {
				prefixParts = append(prefixParts, idHeader)
			}
		}
		if rescue := o.consumeCompactionRescuePrefix(threadID, agentID); rescue != "" {
			prefixParts = append(prefixParts, rescue)
		}
		if hb := o.buildConstraintHeartbeat(threadID); hb != "" {
			prefixParts = append(prefixParts, hb)
		}
		if prevSynced > 0 && priorCount > prevSynced {
			if delta := o.BuildDeltaSyncContext(threadID, prevSynced, priorCount); delta != "" {
				prefixParts = append(prefixParts, delta)
			}
		}
	}
	var turnCitations []protocol.MemoryCitation
	if len(citedSessionIDs) > 0 {
		citedText, cits := o.buildManualCitations(citedSessionIDs)
		if citedText != "" {
			prefixParts = append(prefixParts, citedText)
		}
		turnCitations = append(turnCitations, cits...)
	}
	if len(attachments) > 0 {
		var attLines []string
		for _, att := range attachments {
			attLines = append(attLines, fmt.Sprintf("- %s (%s): %s", att.Name, att.MimeType, att.Path))
		}
		prefixParts = append(prefixParts, "<attached_files>\nThe user attached the following file(s), saved locally on disk:\n"+strings.Join(attLines, "\n")+"\n</attached_files>")
	}
	finalPrompt := prompt
	if len(prefixParts) > 0 {
		finalPrompt = strings.Join(prefixParts, "\n\n") + "\n\n" + prompt
	}
	return finalPrompt, turnCitations
}

func (o *Orchestrator) sendPromptWithRetry(
	ctx context.Context,
	threadID, agentID string,
	drv driver.EngineDriver,
	wsPath, syncKey string,
	activeAcct AccountProfile,
	permOverride protocol.PermissionMode,
	sess driver.EngineSession,
	curRelease *func(),
	finalPrompt string,
	attachments []driver.PromptAttachment,
) (driver.EngineSession, bool) {
	err := sess.SendPrompt(ctx, finalPrompt, attachments...)
	if err == nil {
		return sess, true
	}
	if curRelease != nil && *curRelease != nil {
		(*curRelease)()
		*curRelease = nil
	}
	if permOverride == "" {
		o.evictSession(threadID, agentID)
	}
	retrySess, _, retryRelease, rerr := o.getOrOpenSession(ctx, threadID, agentID, drv, wsPath, syncKey, activeAcct, permOverride)
	if rerr != nil {
		o.recordWorkflowTurnError(threadID, err.Error())
		o.sendEnv("agent.event", threadID, agentID, map[string]any{"kind": "error", "code": "send_failed", "message": err.Error()})
		o.sendEnv("agent.event", threadID, agentID, map[string]any{"kind": "turn.completed", "status": "failed"})
		return nil, false
	}
	if curRelease != nil {
		*curRelease = retryRelease
	}
	if err2 := retrySess.SendPrompt(ctx, finalPrompt, attachments...); err2 != nil {
		if permOverride == "" {
			o.evictSession(threadID, agentID)
		}
		o.recordWorkflowTurnError(threadID, err2.Error())
		o.sendEnv("agent.event", threadID, agentID, map[string]any{"kind": "error", "code": "send_failed", "message": err2.Error()})
		o.sendEnv("agent.event", threadID, agentID, map[string]any{"kind": "turn.completed", "status": "failed"})
		return nil, false
	}
	return retrySess, true
}

type turnPrepContext struct {
	engineID        protocol.EngineID
	agentName       string
	agentRole       string
	wsPath          string
	wsID            string
	threadType      string
	curDefaultQuota *protocol.EngineQuota
}

func (o *Orchestrator) snapshotTurnPrep(threadID, agentID string) (turnPrepContext, bool) {
	o.mu.Lock()
	defer o.mu.Unlock()
	a, ok := o.agents[agentID]
	t := o.threads[threadID]
	if !ok || t == nil {
		return turnPrepContext{}, false
	}
	return turnPrepContext{
		engineID: a.Engine, agentName: a.Name, agentRole: a.Role,
		wsPath: t.WorkspacePath, wsID: t.WorkspaceID, threadType: t.Type,
		curDefaultQuota: o.lastQuotas[a.Engine],
	}, true
}

func (o *Orchestrator) beginTurnSyncWindow(threadID, agentID, syncKey string) (prevSynced, priorCount int, drv driver.EngineDriver, supportsTools bool, agentPerm protocol.PermissionMode, ok bool) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if t := o.threads[threadID]; t != nil {
		if t.SyncedCounts != nil {
			prevSynced = t.SyncedCounts[syncKey]
		}
		if n := len(t.Messages) - 1; n > 0 {
			priorCount = n
		}
	}
	o.beginAgentTurnLocked(agentID, threadID)
	drv, ok = o.drivers[o.agents[agentID].Engine]
	supportsTools = o.driverSupportsToolsLocked(o.agents[agentID].Engine)
	agentPerm = protocol.PermissionAuto
	if ag, aok := o.agents[agentID]; aok && ag.PermissionMode != "" {
		agentPerm = ag.PermissionMode
	}
	return prevSynced, priorCount, drv, supportsTools, agentPerm, ok
}

func (o *Orchestrator) registerActiveTurn(threadID, agentID string, engineID protocol.EngineID, meta a2aTurnMeta, startedAt time.Time) (*activeTurnState, *liveTurnSnapshot, func()) {
	triggerMode := strings.TrimSpace(meta.TriggerMode)
	if triggerMode == "" {
		triggerMode = "user"
	}
	visited := append([]string(nil), meta.VisitedThreads...)
	if threadID != "" && !containsString(visited, threadID) {
		visited = append(visited, threadID)
	}
	turnState := &activeTurnState{
		TurnID:   fmt.Sprintf("aturn_%d_%s", startedAt.UnixNano(), randomHexToken(4)),
		ThreadID: threadID, AgentID: agentID, HopCount: meta.HopCount, GroupRelayHop: meta.GroupRelayHop,
		CorrelationID: meta.CorrelationID, TriggerMode: triggerMode, VoiceOrigin: meta.VoiceOrigin, MemberOrigin: meta.MemberOrigin, VisitedThreads: visited,
	}
	liveSnap := &liveTurnSnapshot{ThreadID: threadID, AgentID: agentID, Engine: engineID, StartedAt: startedAt.UnixMilli()}
	sKey := sessionKey(threadID, agentID)
	o.mu.Lock()
	turnState.ChainMinPerm = o.resolveTurnChainMinPermLocked(meta, agentID, meta.GroupRelayHop)
	if o.activeTurns == nil {
		o.activeTurns = map[string]*activeTurnState{}
	}
	o.activeTurns[sKey] = turnState
	if o.liveTurns == nil {
		o.liveTurns = map[string]*liveTurnSnapshot{}
	}
	o.liveTurns[threadID] = liveSnap
	o.mu.Unlock()
	return turnState, liveSnap, func() {
		o.mu.Lock()
		if o.activeTurns[sKey] == turnState {
			delete(o.activeTurns, sKey)
		}
		if o.liveTurns[threadID] == liveSnap {
			delete(o.liveTurns, threadID)
		}
		o.mu.Unlock()
	}
}
