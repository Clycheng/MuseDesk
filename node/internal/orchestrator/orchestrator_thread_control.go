package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

// ClearThread resets a thread's message history and native engine bindings to start a fresh topic.
func (o *Orchestrator) ClearThread(ctx context.Context, threadID string) error {
	if strings.TrimSpace(threadID) == "" {
		return nil
	}
	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok {
		o.mu.Unlock()
		return fmt.Errorf("thread %s not found", threadID)
	}
	if cancel, ok := o.turnCancels[threadID]; ok {
		cancel()
		delete(o.turnCancels, threadID)
	}
	o.cancelThreadAutonomousLocked(threadID)
	o.clearThreadQueueWithWS(threadID, th.WorkspaceID)
	var evictedSessions []driver.EngineSession
	for k, as := range o.sessions {
		if strings.HasPrefix(k, threadID+":") {
			if as != nil && as.sess != nil {
				evictedSessions = append(evictedSessions, as.sess)
			}
			delete(o.sessions, k)
		}
	}
	for k := range o.needsRescue {
		if strings.HasPrefix(k, threadID+":") {
			delete(o.needsRescue, k)
		}
	}
	for k := range o.agentHealth {
		if strings.HasPrefix(k, threadID+":") {
			delete(o.agentHealth, k)
		}
	}
	delete(o.threadHealth, threadID)
	sysMsg := MessageRecord{From: "system", Text: "对话记录已清空，开启全新话题。", TS: time.Now().UnixMilli()}
	th.Messages = []MessageRecord{sysMsg}
	th.NativeRefs = map[string]string{}
	th.SyncedCounts = map[string]int{}
	clearedCheckpoint := th.RelayCheckpoint != nil
	th.RelayCheckpoint = nil
	if th.Workflow != nil {
		o.workflowRunGen[threadID]++
		delete(o.workflowTurnUpdates, threadID)
		resetWorkflowToIdle(th.Workflow)
	}
	_ = o.store.ClearThreadMessages(threadID)
	_ = o.store.ClearThreadMemory(threadID, true)
	_ = o.store.DeleteThreadRun(threadID)
	th.RunStatus = storage.RunStatusIdle
	th.RunPausedReason = ""
	th.RunHasSideEffect = false
	if cfg, err := o.store.GetThreadMemoryConfig(threadID); err == nil {
		cfg.LastHandoffMsgCount = 1
		cfg.LastHeartbeatMsgCount = 0
		_ = o.store.SaveThreadMemoryConfig(cfg)
	}
	o.persistThreadLocked(th)
	if id, err := o.store.AppendMessageWithID(storage.MessageRow{ThreadID: th.ID, From: sysMsg.From, Text: sysMsg.Text, TS: sysMsg.TS}); err == nil && id > 0 {
		th.Messages[0].ID = id
	}
	o.mu.Unlock()
	for _, sess := range evictedSessions {
		_ = sess.Close()
	}
	if clearedCheckpoint {
		o.broadcastRelayCheckpointUpdated(threadID, nil)
	}
	defAgent, defEngine, _, _ := o.resolveDefaultThreadAgent(threadID)
	o.recordContextUsage(threadID, defAgent, defEngine, 0, defaultContextWindowTokens, true)
	o.broadcastMemoryState(threadID)
	o.sendEnv("thread.cleared", threadID, "", map[string]any{"threadId": threadID})
	o.handleSync(ctx)
	return nil
}

func (o *Orchestrator) collectInterruptTargetsLocked(threadID string) (
	toInterrupt []driver.EngineSession,
	interruptedSessions map[driver.EngineSession]struct{},
	otherActiveSessions map[driver.EngineSession]struct{},
	affectedAgents []string,
	affectedSet map[string]struct{},
) {
	interruptedSessions = map[driver.EngineSession]struct{}{}
	otherActiveSessions = map[driver.EngineSession]struct{}{}
	affectedSet = map[string]struct{}{}
	for k, as := range o.sessions {
		if strings.HasPrefix(k, threadID+":") {
			toInterrupt = append(toInterrupt, as.sess)
			interruptedSessions[as.sess] = struct{}{}
			aid := strings.TrimPrefix(k, threadID+":")
			affectedAgents = append(affectedAgents, aid)
			affectedSet[aid] = struct{}{}
		} else if as != nil && as.sess != nil {
			otherActiveSessions[as.sess] = struct{}{}
		}
	}
	if len(affectedAgents) == 0 {
		if th, ok := o.threads[threadID]; ok {
			if th.AgentID != "" {
				affectedAgents = append(affectedAgents, th.AgentID)
				affectedSet[th.AgentID] = struct{}{}
			}
			for _, m := range th.Members {
				if a, ok := o.agents[m]; ok && a.Status != "idle" {
					affectedAgents = append(affectedAgents, m)
					affectedSet[m] = struct{}{}
				}
			}
		}
	}
	return toInterrupt, interruptedSessions, otherActiveSessions, affectedAgents, affectedSet
}

func (o *Orchestrator) clearPendingPermsForInterruptLocked(
	threadID string,
	interruptedSessions map[driver.EngineSession]struct{},
	otherActiveSessions map[driver.EngineSession]struct{},
	affectedSet map[string]struct{},
	affectedAgents []string,
) ([]*pendingRelayApproval, []*pendingAdminApproval, []string) {
	for reqID, sess := range o.permIndex {
		_, matchSess := interruptedSessions[sess]
		_, matchAgent := affectedSet[o.permAgentIndex[reqID]]
		_, inOtherThread := otherActiveSessions[sess]
		if matchSess || (matchAgent && !inOtherThread) {
			delete(o.permIndex, reqID)
			delete(o.permAgentIndex, reqID)
		}
	}
	for reqID, aid := range o.permAgentIndex {
		if _, exists := o.permIndex[reqID]; exists {
			continue
		}
		if _, matchAgent := affectedSet[aid]; matchAgent {
			delete(o.permAgentIndex, reqID)
		}
	}
	var canceledRelays []*pendingRelayApproval
	for reqID, pending := range o.relayPendingPerms {
		if pending.CallerThreadID == threadID {
			canceledRelays = append(canceledRelays, pending)
			delete(o.relayPendingPerms, reqID)
			if _, seen := affectedSet[pending.CallerAgentID]; !seen && pending.CallerAgentID != "" {
				affectedSet[pending.CallerAgentID] = struct{}{}
				affectedAgents = append(affectedAgents, pending.CallerAgentID)
			}
		}
	}
	canceledAdminPerms := o.cancelAdminPendingPermsForThreadLocked(threadID)
	for _, pending := range canceledAdminPerms {
		if _, seen := affectedSet[pending.CallerAgentID]; !seen && pending.CallerAgentID != "" {
			affectedSet[pending.CallerAgentID] = struct{}{}
			affectedAgents = append(affectedAgents, pending.CallerAgentID)
		}
	}
	return canceledRelays, canceledAdminPerms, affectedAgents
}

func (o *Orchestrator) recomputeInterruptedAgentStatusLocked(threadID string, affectedSet map[string]struct{}) {
	// Cross-thread safe status update: only mark an affected agent "idle" if it has NO active
	// turns or pending permissions in any OTHER thread.
	for aid := range affectedSet {
		a, ok := o.agents[aid]
		if !ok || a == nil {
			continue
		}
		inThisThread := 0
		if a.activeByThread != nil {
			inThisThread = a.activeByThread[threadID]
		}
		otherActive := a.activeTurnCount - inThisThread
		otherPerm := o.hasPendingPermForAgentLocked(aid, threadID)
		if otherPerm {
			a.Status = "waiting"
		} else if otherActive > 0 {
			a.Status = "working"
		} else {
			a.Status = "idle"
		}
	}
}

// InterruptThread interrupts any running engine turn(s) and cancels pending group relay hops for threadID.
func (o *Orchestrator) InterruptThread(ctx context.Context, threadID string) {
	if strings.TrimSpace(threadID) == "" {
		return
	}
	o.cancelBrokenChainTimer(threadID)
	o.mu.Lock()
	clearedCheckpoint := o.clearRelayCheckpointLocked(o.threads[threadID])
	if cancel, ok := o.turnCancels[threadID]; ok {
		cancel()
		delete(o.turnCancels, threadID)
	}
	toInterrupt, interruptedSessions, otherActiveSessions, affectedAgents, affectedSet := o.collectInterruptTargetsLocked(threadID)
	canceledRelays, canceledAdminPerms, affectedAgents := o.clearPendingPermsForInterruptLocked(
		threadID, interruptedSessions, otherActiveSessions, affectedSet, affectedAgents,
	)
	o.recomputeInterruptedAgentStatusLocked(threadID, affectedSet)
	o.mu.Unlock()

	if clearedCheckpoint {
		o.broadcastRelayCheckpointUpdated(threadID, nil)
	}

	for _, pending := range canceledRelays {
		select {
		case pending.Ch <- relayApprovalDecision{Allow: false, Interrupted: true}:
		default:
		}
	}
	for _, pending := range canceledAdminPerms {
		select {
		case pending.Ch <- adminApprovalDecision{Allow: false, Interrupted: true, Reason: "interrupted"}:
		default:
		}
	}

	ic, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	for _, sess := range toInterrupt {
		_ = sess.Interrupt(ic)
	}
	for _, aid := range affectedAgents {
		o.sendEnv("agent.event", threadID, aid, map[string]any{
			"kind":   "turn.completed",
			"status": "interrupted",
		})
	}
}

func (o *Orchestrator) AnswerPermission(ctx context.Context, requestID string, allow bool) error {
	return o.AnswerPermissionWithOptions(ctx, requestID, allow, false)
}

func (o *Orchestrator) AnswerPermissionWithOptions(ctx context.Context, requestID string, allow bool, trustTarget bool) error {
	o.mu.Lock()
	if pending, isAdmin := o.adminPendingPerms[requestID]; isAdmin && pending != nil {
		if pending.Answered {
			o.mu.Unlock()
			return nil
		}
		pending.Answered = true
		delete(o.adminPendingPerms, requestID)
		if pending.CallerAgentID != "" {
			o.recomputeAgentStatusLocked(pending.CallerAgentID)
		}
		o.mu.Unlock()
		select {
		case pending.Ch <- adminApprovalDecision{Allow: allow}:
		default:
		}
		return nil
	}
	if pending, isRelay := o.relayPendingPerms[requestID]; isRelay && pending != nil {
		delete(o.relayPendingPerms, requestID)
		if pending.CallerAgentID != "" {
			o.recomputeAgentStatusLocked(pending.CallerAgentID)
		}
		effectiveTrust := trustTarget && !pending.SenderReadonly && !pending.FromSystem
		o.mu.Unlock()
		select {
		case pending.Ch <- relayApprovalDecision{Allow: allow, TrustTarget: effectiveTrust}:
		default:
		}
		return nil
	}
	sess, ok := o.permIndex[requestID]
	aid := o.permAgentIndex[requestID]
	if ok {
		delete(o.permIndex, requestID)
		delete(o.permAgentIndex, requestID)
		if aid != "" {
			o.recomputeAgentStatusLocked(aid)
		}
	}
	o.mu.Unlock()
	if !ok {
		return fmt.Errorf("permission request %s not found", requestID)
	}
	return sess.AnswerPermission(ctx, requestID, allow)
}

func (o *Orchestrator) appendMessage(threadID string, msg MessageRecord) int64 {
	attJSON := "[]"
	if len(msg.Attachments) > 0 {
		if b, err := json.Marshal(msg.Attachments); err == nil {
			attJSON = string(b)
		}
	}
	citJSON := "[]"
	if len(msg.Citations) > 0 {
		if b, err := json.Marshal(msg.Citations); err == nil {
			citJSON = string(b)
		}
	}
	relayMetaJSON := ""
	if msg.RelayMeta != nil {
		if b, err := json.Marshal(msg.RelayMeta); err == nil {
			relayMetaJSON = string(b)
		}
	}
	relayReceiptsJSON := "[]"
	if len(msg.RelayReceipts) > 0 {
		if b, err := json.Marshal(msg.RelayReceipts); err == nil {
			relayReceiptsJSON = string(b)
		}
	}
	adminReceiptsJSON := "[]"
	if len(msg.AdminReceipts) > 0 {
		if b, err := json.Marshal(msg.AdminReceipts); err == nil {
			adminReceiptsJSON = string(b)
		}
	}
	workflowMetaJSON := protocol.MarshalMessageWorkflowMeta(msg.WorkflowMeta)
	var refSeq int
	var wsID, wsPath string
	o.mu.Lock()
	if o.store != nil {
		if id, err := o.store.AppendMessageWithID(storage.MessageRow{
			ThreadID: threadID, From: msg.From, Engine: string(msg.Engine), Text: msg.Text, Steps: msg.Steps,
			AttachmentsJSON: attJSON, CitationsJSON: citJSON,
			RelayMetaJSON: relayMetaJSON, RelayReceiptsJSON: relayReceiptsJSON, AdminReceiptsJSON: adminReceiptsJSON,
			WorkflowMetaJSON: workflowMetaJSON, SenderUserID: msg.SenderUserID, SenderName: msg.SenderName, SenderRole: msg.SenderRole, TS: msg.TS,
		}); err == nil && id > 0 {
			msg.ID = id
		}
	}
	if t, ok := o.threads[threadID]; ok {
		t.Messages = append(t.Messages, msg)
		refSeq = len(t.Messages)
		wsID = t.WorkspaceID
		wsPath = t.WorkspacePath
	}
	o.mu.Unlock()
	o.MarkSyncDirty()
	p := filepath.Join(o.dataDir, "threads", threadID+".jsonl")
	if f, err := os.OpenFile(p, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600); err == nil {
		if b, err := json.Marshal(msg); err == nil {
			_, _ = f.Write(append(b, '\n'))
		}
		_ = f.Close()
	}
	if msg.From == "user" && o.store != nil {
		effWS := o.resolveEffectiveScope(wsID, wsPath)
		if o.extractMemoryFromUserMessage(threadID, effWS, msg.Text, refSeq) > 0 {
			o.broadcastMemoryState(threadID)
		}
	}
	return msg.ID
}
