package orchestrator

import (
	"context"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func (o *Orchestrator) runAgentTurnWithMeta(ctx context.Context, threadID, agentID, prompt string, attachments []driver.PromptAttachment, citedSessionIDs []string, meta a2aTurnMeta) string {
	reply, _ := o.runAgentTurnWithProgress(ctx, threadID, agentID, prompt, attachments, citedSessionIDs, meta)
	return reply
}

func (o *Orchestrator) handleSessionOpenFailure(threadID, agentID string, engineID protocol.EngineID, accountID string, err error) {
	if st, tripped := o.tripEngineQuotaBreaker(threadID, agentID, engineID, accountID, err.Error()); tripped {
		o.emitQuotaBlockedNotice(threadID, agentID, engineID, st)
		return
	}
	o.recordWorkflowTurnError(threadID, err.Error())
	o.sendEnv("agent.event", threadID, agentID, map[string]any{"kind": "error", "code": "session_open_failed", "message": err.Error()})
}

func (o *Orchestrator) applyTurnQuotaBreakerFallback(threadID, agentID string, engineID protocol.EngineID, accountID string, res *turnStreamResult) {
	errSample := res.lastErrorMsg
	if errSample == "" {
		matched, _ := DetectQuotaErrorFromReply(res.reply, res.failedTurn, res.sawToolProgress)
		if !matched {
			return
		}
		errSample = res.reply
	}
	if st, tripped := o.tripEngineQuotaBreaker(threadID, agentID, engineID, accountID, errSample); tripped {
		if strings.TrimSpace(res.reply) == "" {
			res.reply = formatQuotaCooldownNotice(st, o.getQuotaBreaker().now())
		}
	}
}

func (o *Orchestrator) runAgentTurnWithProgress(ctx context.Context, threadID, agentID, prompt string, attachments []driver.PromptAttachment, citedSessionIDs []string, meta a2aTurnMeta) (string, bool) {
	prep, ok := o.snapshotTurnPrep(threadID, agentID)
	if !ok {
		return "", false
	}
	wsPath, wsID := o.ensureTurnWorkspace(threadID, agentID, prep.wsPath, prep.wsID)
	runScope := o.resolveEffectiveScope(wsID, wsPath)
	activeAcct := o.selectTurnAccount(threadID, prep.engineID, prep.curDefaultQuota)
	if st, cooling := o.checkEngineQuotaCooldown(prep.engineID, activeAcct.ID); cooling {
		o.emitQuotaBlockedNotice(threadID, agentID, prep.engineID, st)
		return "", false
	}
	syncKey := threadSyncKey(prep.threadType, agentID, prep.engineID, activeAcct.ID)

	prevSynced, priorCount, drv, supportsTools, agentPerm, hasDrv := o.beginTurnSyncWindow(threadID, agentID, syncKey)
	defer func() {
		o.mu.Lock()
		o.endAgentTurnLocked(agentID, threadID)
		o.mu.Unlock()
	}()
	if !hasDrv {
		errMsg := "当前助手绑定的引擎已移除或停用，请先在右上角管理模型与引擎中重新配置，或切换其他可用引擎。"
		o.recordWorkflowTurnError(threadID, errMsg)
		o.sendEnv("agent.event", threadID, agentID, map[string]any{"kind": "error", "code": "driver_missing", "message": errMsg})
		return "", false
	}

	permOverride, agentPerm := resolveTurnPermissionOverride(agentPerm, meta)
	if supportsTools && agentPerm != protocol.PermissionReadOnly && needsWorkspaceWriteLease(wsPath, prep.agentName, prep.agentRole) {
		releaseLease, acquired := o.acquireWorkspaceWriteLease(ctx, threadID, agentID, wsPath)
		if !acquired {
			return "", false
		}
		defer releaseLease()
	}

	sess, freshWithBootstrap, releaseSess, err := o.getOrOpenSession(ctx, threadID, agentID, drv, wsPath, syncKey, activeAcct, permOverride)
	if err != nil {
		out, code := classifyEvolutionTurnOutcome(turnStreamResult{failedTurn: true}, err.Error())
		o.recordEvolutionTurnTelemetry(runScope, prep.engineID, out, code, 0)
		o.handleSessionOpenFailure(threadID, agentID, prep.engineID, activeAcct.ID, err)
		return "", false
	}
	curRelease := releaseSess
	defer func() {
		if curRelease != nil {
			curRelease()
		}
	}()

	finalPrompt, turnCitations := o.buildTurnPrompt(threadID, agentID, prep.threadType, prompt, freshWithBootstrap, prevSynced, priorCount, attachments, citedSessionIDs)
	finalPrompt = applyVoiceTurnPromptGuard(finalPrompt, meta)
	finalPrompt = applyMemberTurnPromptGuard(finalPrompt, meta)
	if len(turnCitations) > 0 {
		o.sendEnv("agent.event", threadID, agentID, map[string]any{"kind": "memory.retrieved", "citations": turnCitations})
	}

	turnStartedAt := time.Now()
	turnState, liveSnap, unregisterTurn := o.registerActiveTurn(threadID, agentID, prep.engineID, meta, turnStartedAt)
	defer unregisterTurn()
	if !meta.SkipRunRecord && !o.onTurnStartRuntime(ctx, threadID, runScope, agentID, turnState.TurnID, meta.IsWatchdogNudge) {
		return "", false
	}

	var sent bool
	sess, sent = o.sendPromptWithRetry(ctx, threadID, agentID, drv, wsPath, syncKey, activeAcct, permOverride, sess, &curRelease, finalPrompt, attachments)
	if !sent {
		return "", false
	}
	onSideEffect := func() {
		if !meta.SkipRunRecord {
			o.markTurnSideEffect(threadID, runScope)
		}
	}
	res := o.collectTurnEvents(ctx, threadID, wsID, wsPath, agentID, prep.engineID, sess, liveSnap, turnStartedAt, turnCitations, onSideEffect)
	if res.canceledByCtx && permOverride == "" {
		o.evictSession(threadID, agentID)
	}
	o.applyTurnQuotaBreakerFallback(threadID, agentID, prep.engineID, activeAcct.ID, &res)
	evoOut, evoCode := classifyEvolutionTurnOutcome(res, "")
	o.recordEvolutionTurnTelemetry(runScope, prep.engineID, evoOut, evoCode, time.Since(turnStartedAt).Milliseconds())
	madeProgress := o.finalizeTurnResult(ctx, threadID, wsPath, agentID, prep.engineID, syncKey, sess, turnState, res)
	return res.reply, madeProgress
}
