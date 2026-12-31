package orchestrator

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

type a2aSendPrepared struct {
	turn             *activeTurnState
	turnHop          int
	corrID           string
	callerScope      string
	callerAgentName  string
	callerWS         string
	targetType       string
	targetName       string
	targetWS         string
	nextVisited      []string
	turnVoiceOrigin  bool
	turnMemberOrigin bool
	policyDec        a2aHandoffPolicyDecision
	targetRecipients []string
	mentionNames     []string
}

func validateA2ASendRequest(req A2ASendRequest) (a2aSendInput, *A2ASendResult) {
	in := a2aSendInput{
		callerThreadID: strings.TrimSpace(req.CallerThreadID),
		callerAgentID:  strings.TrimSpace(req.CallerAgentID),
		targetThreadID: strings.TrimSpace(req.TargetThreadID),
		content:        strings.TrimSpace(req.Content),
	}
	modeRaw := strings.ToLower(strings.TrimSpace(req.Mode))
	if modeRaw == "" {
		modeRaw = string(protocol.RelayModeNotify)
	}
	if modeRaw != string(protocol.RelayModeNotify) && modeRaw != string(protocol.RelayModeHandoff) {
		return in, &A2ASendResult{OK: false, Status: "error", Message: fmt.Sprintf("invalid mode %q: expected 'notify' or 'handoff'", req.Mode)}
	}
	in.mode = protocol.RelayMode(modeRaw)
	if in.content == "" {
		return in, &A2ASendResult{OK: false, Status: "error", Message: "content is required and cannot be empty"}
	}
	if utf8.RuneCountInString(in.content) > A2AMaxContentRunes {
		return in, &A2ASendResult{OK: false, Status: "error", Message: fmt.Sprintf("content exceeds maximum length of %d characters", A2AMaxContentRunes)}
	}
	if in.targetThreadID == "" {
		return in, &A2ASendResult{OK: false, Status: "error", Message: "targetThreadId is required"}
	}
	if in.targetThreadID == in.callerThreadID {
		return in, &A2ASendResult{OK: false, Status: "error", Message: "cannot send cross-thread message to the current thread itself"}
	}
	in.key = sessionKey(in.callerThreadID, in.callerAgentID)
	return in, nil
}

// ExecuteA2ASend enforces all 4 server-side A2A guardrails, persists both receipt and relayed
// target message, and asynchronously wakes the target thread without risking deadlocks.
func (o *Orchestrator) ExecuteA2ASend(ctx context.Context, req A2ASendRequest) A2ASendResult {
	in, errRes := validateA2ASendRequest(req)
	if errRes != nil {
		return *errRes
	}
	// Step 1-4 & 6: Lock once to inspect active turn, enforce guardrails 1 & 4, and resolve target.
	o.mu.Lock()
	prep, prepErr := o.prepareA2ASendLocked(in, req.MentionAgentIDs)
	o.mu.Unlock()
	if prepErr != nil {
		return *prepErr
	}
	// Gate 3C (US-03F8): Fail fast before spawning ACP or persisting ghost messages when latched in user_stopped.
	if o.isTargetThreadUserStopped(in.targetThreadID) {
		o.refundA2ASendSlot(in.key, prep.turn)
		msg := fmt.Sprintf("blocked: target thread %q is paused by user stop (user_stopped); ask the Owner to send any message inside that thread to resume before relaying", prep.targetName)
		return *a2aBlockedResult(in, "blocked_user_stopped", prep.targetName, prep.turnHop, prep.corrID, msg)
	}
	// Step 5: Sensitive artifact path guard (before any approval prompt!).
	cleanArtifacts, artErr := expandAndValidateA2AArtifacts(prep.callerWS, req.ArtifactPaths)
	if artErr != nil {
		o.refundA2ASendSlot(in.key, prep.turn)
		return A2ASendResult{OK: false, Status: "error", TargetThreadID: in.targetThreadID, TargetName: prep.targetName, Mode: string(in.mode), Message: artErr.Error()}
	}
	// Step 7: Guardrail 3 — 2-layer org permission watermark + anti-escalation policy.
	shouldTrust := false
	if prep.policyDec.NeedApproval {
		var rejRes *A2ASendResult
		shouldTrust, rejRes = o.awaitA2ARelayApproval(ctx, in, prep, len(cleanArtifacts))
		if rejRes != nil {
			o.refundA2ASendSlot(in.key, prep.turn)
			return *rejRes
		}
	}
	o.markTurnSideEffect(in.callerThreadID, prep.callerScope)
	// Step 8: Guardrail 2 — atomically re-verify target thread & recipients under lock, persist & broadcast.
	o.mu.Lock()
	outcome, commitErr := o.commitA2ADeliveryLocked(in, prep, req.MentionAgentIDs, cleanArtifacts, shouldTrust)
	o.mu.Unlock()
	if commitErr != nil {
		o.refundA2ASendSlot(in.key, prep.turn)
		return *commitErr
	}
	o.broadcastA2ADeliveryEvents(in, outcome)
	// Step 9: Asynchronously wake target thread (zero deadlock, tracked for graceful Close).
	o.dispatchA2ARelayedTurnAsync(in, prep, outcome, cleanArtifacts)
	nextHop := prep.turnHop + 1
	return A2ASendResult{
		OK: true, Status: "delivered", TargetThreadID: in.targetThreadID, TargetName: outcome.targetName,
		Mode: string(in.mode), HopCount: nextHop, CorrelationID: prep.corrID, MessageID: outcome.msgID,
		Message: fmt.Sprintf("delivered %s to %s (hop %d/%d)", in.mode, outcome.targetName, nextHop, A2AMaxHops),
	}
}

func checkA2ATurnHopGuardsLocked(in a2aSendInput, turn *activeTurnState) (int, *A2ASendResult) {
	// Guardrail 1A: notify terminal lock
	if turn.TriggerMode == string(protocol.RelayModeNotify) {
		return 0, a2aBlockedResult(in, "blocked_notify_terminal", "", turn.HopCount, turn.CorrelationID,
			"blocked: this turn was triggered by a sync notice (notify) and cannot auto-propagate further messages")
	}
	// Guardrail 1B: hop limit hard fuse (system-triggered turns enforce effective hop >= 1)
	effectiveHop := turn.HopCount
	if turn.TriggerMode == TriggerModeSystem && effectiveHop < 1 {
		effectiveHop = 1
	}
	if effectiveHop >= A2AMaxHops {
		return 0, a2aBlockedResult(in, "blocked_hop_limit", "", effectiveHop, turn.CorrelationID,
			fmt.Sprintf("blocked: cross-thread hop limit reached (%d/%d); wait for the user to continue", effectiveHop, A2AMaxHops))
	}
	return effectiveHop, nil
}

func (o *Orchestrator) checkA2AScopeAndCycleGuardsLocked(in a2aSendInput, turn *activeTurnState, targetThread *ThreadRecord) (string, *A2ASendResult) {
	// Gate 3A (US-03L2): Hard workspace boundary enforcement (Fail-Closed).
	callerScope, okScope := o.resolveCallerWorkspaceScopeLocked(in.callerThreadID, in.callerAgentID)
	targetScope := o.resolveThreadWorkspaceScopeLocked(targetThread)
	if !okScope || callerScope == "" || callerScope != targetScope {
		return "", a2aBlockedResult(in, "blocked_cross_workspace", "", turn.HopCount, turn.CorrelationID,
			"blocked: cross-workspace A2A relay is prohibited by workspace isolation policy")
	}
	if turn.MemberOrigin && targetThread.Type != "group" {
		return "", a2aBlockedResult(in, "blocked_member_origin", "", turn.HopCount, turn.CorrelationID,
			"blocked: collaborator-originated turns cannot relay into private DM threads")
	}
	// Gate 3B (US-03L2): Cycle detection via visitedThreads (blocks A -> B -> A loops).
	if containsString(turn.VisitedThreads, in.targetThreadID) {
		return "", a2aBlockedResult(in, "blocked_cycle", "", turn.HopCount, turn.CorrelationID,
			"blocked: cross-thread relay cycle detected (target thread already visited in this correlation chain)")
	}
	return callerScope, nil
}

func (o *Orchestrator) prepareA2ASendLocked(in a2aSendInput, reqMentionIDs []string) (*a2aSendPrepared, *A2ASendResult) {
	turn, hasTurn := o.activeTurns[in.key]
	if !hasTurn || turn == nil {
		return nil, &A2ASendResult{OK: false, Status: "error", Message: "no active turn bound for caller session"}
	}
	effectiveHop, hopErr := checkA2ATurnHopGuardsLocked(in, turn)
	if hopErr != nil {
		return nil, hopErr
	}
	callerAgent, okCaller := o.agents[in.callerAgentID]
	targetThread, okTarget := o.threads[in.targetThreadID]
	if !okCaller || callerAgent == nil {
		return nil, &A2ASendResult{OK: false, Status: "error", Message: "caller agent not found"}
	}
	if !okTarget || targetThread == nil {
		return nil, &A2ASendResult{OK: false, Status: "error", TargetThreadID: in.targetThreadID, Message: "target thread not found"}
	}
	callerScope, scopeErr := o.checkA2AScopeAndCycleGuardsLocked(in, turn, targetThread)
	if scopeErr != nil {
		return nil, scopeErr
	}
	nextVisited := append([]string(nil), turn.VisitedThreads...)
	if !containsString(nextVisited, in.callerThreadID) && in.callerThreadID != "" {
		nextVisited = append(nextVisited, in.callerThreadID)
	}
	policyDec := o.evaluateA2AHandoffPolicyLocked(callerScope, in.callerThreadID, in.callerAgentID, callerAgent, turn, targetThread, in.mode)
	targetName := targetThread.Name
	if targetThread.Type == "dm" && strings.TrimSpace(targetName) == "" {
		if ta, ok := o.agents[targetThread.AgentID]; ok && ta != nil {
			targetName = ta.Name
		}
	}
	targetRecipients, mentionNames, recipErr := o.resolveA2ATargetRecipientsLocked(targetThread, reqMentionIDs, targetName)
	if recipErr != "" {
		return nil, &A2ASendResult{OK: false, Status: "error", TargetThreadID: in.targetThreadID, TargetName: targetName, Message: recipErr}
	}
	// Guardrail 4: per-turn rate limit (<= 3). Pre-reserve slot under lock to eliminate concurrency race.
	if turn.SendCount >= A2AMaxSendsPerTurn {
		return nil, a2aBlockedResult(in, "blocked_rate_limit", targetName, turn.HopCount, turn.CorrelationID,
			fmt.Sprintf("blocked: per-turn cross-thread send limit reached (%d/%d); summarize and wait for the next user turn", A2AMaxSendsPerTurn, A2AMaxSendsPerTurn))
	}
	turn.SendCount++
	corrID := turn.CorrelationID
	if corrID == "" {
		corrID = "corr_" + randomHexToken(8)
		turn.CorrelationID = corrID
	}
	return &a2aSendPrepared{
		turn: turn, turnHop: effectiveHop, corrID: corrID, callerScope: callerScope,
		callerAgentName: callerAgent.Name, callerWS: callerAgent.WorkspacePath,
		targetType: targetThread.Type, targetName: targetName, targetWS: targetThread.WorkspacePath,
		nextVisited: nextVisited, turnVoiceOrigin: turn.VoiceOrigin, turnMemberOrigin: turn.MemberOrigin,
		policyDec: policyDec, targetRecipients: targetRecipients, mentionNames: mentionNames,
	}, nil
}

func (o *Orchestrator) refundA2ASendSlot(key string, turn *activeTurnState) {
	o.mu.Lock()
	if cur, ok := o.activeTurns[key]; ok && cur == turn && cur.SendCount > 0 {
		cur.SendCount--
	}
	o.mu.Unlock()
}

func (o *Orchestrator) awaitA2ARelayApproval(ctx context.Context, in a2aSendInput, prep *a2aSendPrepared, artifactCount int) (bool, *A2ASendResult) {
	reqID := fmt.Sprintf("rperm_%d_%s", time.Now().UnixNano(), randomHexToken(4))
	pending := &pendingRelayApproval{
		RequestID: reqID, CallerThreadID: in.callerThreadID, CallerAgentID: in.callerAgentID,
		TargetThreadID: in.targetThreadID, TargetName: prep.targetName,
		SenderReadonly: prep.policyDec.SenderReadonly || prep.policyDec.IsEscalation,
		FromSystem:     prep.policyDec.FromSystem, Ch: make(chan relayApprovalDecision, 1),
	}
	normCallerWS, normTargetWS := normalizeWorkspaceCompare(prep.callerWS), normalizeWorkspaceCompare(prep.targetWS)
	targetWSName := ""
	if strings.TrimSpace(prep.targetWS) != "" {
		targetWSName = filepath.Base(filepath.Clean(prep.targetWS))
	}
	preview := &protocol.RelayApprovalPreview{
		TargetThreadID: in.targetThreadID, TargetName: prep.targetName, TargetType: prep.targetType,
		CrossWorkspace:      normCallerWS != "" && normTargetWS != "" && normCallerWS != normTargetWS,
		TargetWorkspaceName: targetWSName, Summary: compactRelaySummary(in.content, 160),
		FullContent: truncateRunes(in.content, 2000), ArtifactCount: artifactCount,
		SenderReadonly: prep.policyDec.SenderReadonly, ChainMinPerm: prep.policyDec.ChainMinPerm,
		TargetPerm: prep.policyDec.TargetPerm, IsEscalation: prep.policyDec.IsEscalation,
	}
	o.mu.Lock()
	if o.relayPendingPerms == nil {
		o.relayPendingPerms = map[string]*pendingRelayApproval{}
	}
	o.relayPendingPerms[reqID] = pending
	if ca, ok := o.agents[in.callerAgentID]; ok && ca != nil {
		ca.Status = "waiting"
	}
	o.mu.Unlock()
	o.sendEnv("agent.event", in.callerThreadID, in.callerAgentID, map[string]any{
		"kind": "permission.requested", "requestId": reqID, "action": "relay_handoff",
		"permissionKind": "relay_handoff", "command": fmt.Sprintf("handoff -> %s", prep.targetName),
		"riskLevel": "medium", "relayPreview": preview,
	})
	timer := time.NewTimer(A2AApprovalTimeout)
	var dec relayApprovalDecision
	select {
	case dec = <-pending.Ch:
	case <-ctx.Done():
		dec = relayApprovalDecision{Allow: false, Interrupted: true}
	case <-timer.C:
		dec = relayApprovalDecision{Allow: false, Interrupted: false}
	}
	timer.Stop()
	o.mu.Lock()
	delete(o.relayPendingPerms, reqID)
	o.recomputeAgentStatusLocked(in.callerAgentID)
	o.mu.Unlock()
	if !dec.Allow || dec.Interrupted {
		return false, a2aBlockedResult(in, "rejected_by_user", prep.targetName, prep.turnHop, prep.corrID, "user declined or interrupted the task handoff")
	}
	// Trust target ONLY when explicitly requested AND permitted by watermark policy.
	return dec.TrustTarget && prep.policyDec.CanTrustTarget, nil
}
