package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/workspace"
)

type turnStepRecord struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Summary string `json:"summary"`
	Status  string `json:"status"`
	TS      int64  `json:"ts"`
}

type turnStreamResult struct {
	reply             string
	lastErrorMsg      string
	failedTurn        bool
	completedEmitted  bool
	compactedThisTurn bool
	sawRealUsage      bool
	canceledByCtx     bool
	hasSideEffect     bool
	sawToolProgress   bool
	turnAttachments   []protocol.Attachment
	turnCitations     []protocol.MemoryCitation
	turnSteps         []turnStepRecord
}

func (o *Orchestrator) discoverTurnImages(threadID, wsPath, replyText string, engineID protocol.EngineID, sess driver.EngineSession, turnStartedAt time.Time) []protocol.Attachment {
	var discovered []protocol.Attachment
	for _, p := range o.extractSafeTurnImagePaths(threadID, wsPath, replyText) {
		discovered = append(discovered, protocol.Attachment{Path: p, Name: filepath.Base(p), MimeType: imageMimeFromExt(p)})
	}
	if engineID == protocol.EngineCodex && strings.TrimSpace(o.tenantRoot) == "" {
		for _, p := range discoverRecentCodexImages(sess.NativeID(), turnStartedAt) {
			discovered = append(discovered, protocol.Attachment{Path: p, Name: filepath.Base(p), MimeType: imageMimeFromExt(p)})
		}
	}
	return discovered
}

func appendTurnStep(steps *[]turnStepRecord, stepIndex map[string]int, callID, name, summary, status string) {
	summary = strings.TrimSpace(summary)
	if summary == "" {
		summary = strings.TrimSpace(name)
	}
	if summary == "" {
		return
	}
	if len(summary) > 360 {
		summary = summary[:360] + "…"
	}
	key := callID
	if key == "" {
		key = fmt.Sprintf("step_%d", len(*steps))
	}
	if idx, ok := stepIndex[key]; ok {
		(*steps)[idx].Summary = summary
		(*steps)[idx].Status = status
		return
	}
	stepIndex[key] = len(*steps)
	*steps = append(*steps, turnStepRecord{ID: key, Name: name, Summary: summary, Status: status, TS: time.Now().UnixMilli()})
}

func (o *Orchestrator) registerTurnOutgoingAttachments(
	threadID, agentID string,
	rawAtts []protocol.Attachment,
	seenImgSources map[string]bool,
	turnAttachments *[]protocol.Attachment,
) {
	var liveBatch []protocol.Attachment
	for _, a := range rawAtts {
		key := a.Path
		if key == "" {
			key = a.PreviewURL
		}
		if key != "" && seenImgSources[key] {
			continue
		}
		meta, preview := o.persistOutgoingImageAttachment(a.Path, a.Name, a.MimeType, a.PreviewURL, len(*turnAttachments))
		if meta == nil {
			continue
		}
		if key != "" {
			seenImgSources[key] = true
		}
		*turnAttachments = append(*turnAttachments, *meta)
		liveItem := *meta
		if preview != "" {
			liveItem.PreviewURL = preview
		}
		liveBatch = append(liveBatch, liveItem)
	}
	if len(liveBatch) > 0 {
		o.sendEnv("agent.event", threadID, agentID, map[string]any{"kind": "attachment.added", "attachments": liveBatch})
	}
}

func (o *Orchestrator) collectTurnEvents(
	ctx context.Context,
	threadID, wsID, wsPath, agentID string,
	engineID protocol.EngineID,
	sess driver.EngineSession,
	liveSnap *liveTurnSnapshot,
	turnStartedAt time.Time,
	initialCitations []protocol.MemoryCitation,
	onSideEffect func(),
) turnStreamResult {
	var reply strings.Builder
	res := turnStreamResult{turnCitations: append([]protocol.MemoryCitation(nil), initialCitations...)}
	seenCitKey := map[string]bool{}
	for _, c := range res.turnCitations {
		seenCitKey[c.Kind+":"+c.ID] = true
	}
	seenImgSources := map[string]bool{}
	stepIndex := map[string]int{}
	recordStep := func(callID, name, summary, status string) {
		appendTurnStep(&res.turnSteps, stepIndex, callID, name, summary, status)
	}

	evCh := sess.Events()
	activeTurnID := ""
eventLoop:
	for {
		var ev protocol.AgentEvent
		var ok bool
		select {
		case <-ctx.Done():
			res.canceledByCtx = true
			break eventLoop
		case ev, ok = <-evCh:
			if !ok {
				break eventLoop
			}
		}
		if ev.Kind == "turn.started" && ev.TurnID != "" {
			activeTurnID = ev.TurnID
		}
		if ev.Kind == "turn.completed" && activeTurnID != "" && ev.TurnID != "" && ev.TurnID != activeTurnID {
			continue
		}
		if ev.Kind == "attachment.added" && len(ev.Attachments) > 0 {
			o.registerTurnOutgoingAttachments(threadID, agentID, ev.Attachments, seenImgSources, &res.turnAttachments)
			continue
		}
		o.handleTurnEventMeta(threadID, wsID, wsPath, agentID, engineID, sess, ev, liveSnap, &reply, &res, seenCitKey, recordStep, onSideEffect)
		if ev.Kind == "turn.completed" {
			if discovered := o.discoverTurnImages(threadID, wsPath, reply.String(), engineID, sess, turnStartedAt); len(discovered) > 0 {
				o.registerTurnOutgoingAttachments(threadID, agentID, discovered, seenImgSources, &res.turnAttachments)
			}
		}
		bodyBytes, _ := json.Marshal(ev)
		var bodyMap map[string]any
		_ = json.Unmarshal(bodyBytes, &bodyMap)
		if ev.Kind == "turn.completed" {
			failed := strings.EqualFold(ev.Status, "failed")
			interrupted := strings.EqualFold(ev.Status, "interrupted")
			termKind, needsUser := ClassifyTurnTerminal(reply.String(), o.HasPendingApproval(threadID), failed, interrupted)
			bodyMap["terminalKind"] = termKind
			bodyMap["needsUserAction"] = needsUser
		}
		o.sendEnv("agent.event", threadID, agentID, bodyMap)
		if ev.Kind == "turn.completed" {
			if strings.EqualFold(ev.Status, "failed") {
				res.failedTurn = true
			}
			res.completedEmitted = true
			break
		}
	}
	if !res.completedEmitted {
		if discovered := o.discoverTurnImages(threadID, wsPath, reply.String(), engineID, sess, turnStartedAt); len(discovered) > 0 {
			o.registerTurnOutgoingAttachments(threadID, agentID, discovered, seenImgSources, &res.turnAttachments)
		}
		endStatus := "completed"
		if res.canceledByCtx {
			endStatus = "interrupted"
		}
		termKind, needsUser := ClassifyTurnTerminal(reply.String(), o.HasPendingApproval(threadID), false, res.canceledByCtx)
		o.sendEnv("agent.event", threadID, agentID, map[string]any{
			"kind":            "turn.completed",
			"status":          endStatus,
			"terminalKind":    termKind,
			"needsUserAction": needsUser,
		})
	}
	res.reply = strings.TrimSpace(reply.String())
	return res
}

func (o *Orchestrator) handleTurnEventMeta(
	threadID, wsID, wsPath, agentID string,
	engineID protocol.EngineID,
	sess driver.EngineSession,
	ev protocol.AgentEvent,
	liveSnap *liveTurnSnapshot,
	reply *strings.Builder,
	res *turnStreamResult,
	seenCitKey map[string]bool,
	recordStep func(callID, name, summary, status string),
	onSideEffect func(),
) {
	if (ev.Kind == "usage.updated" || ev.ContextTokens > 0) && ev.ContextTokens > 0 {
		res.sawRealUsage = true
		evEng := ev.Engine
		if evEng == "" {
			evEng = engineID
		}
		o.recordContextUsage(threadID, agentID, evEng, ev.ContextTokens, ev.ContextWindow, false)
	}
	if ev.Kind == "context.compacted" || ev.Compacted {
		res.compactedThisTurn = true
		evEng := ev.Engine
		if evEng == "" {
			evEng = engineID
		}
		o.handleNativeCompaction(threadID, agentID, evEng)
	}
	if ev.Kind == "permission.requested" {
		o.mu.Lock()
		o.permIndex[ev.RequestID] = sess
		if o.permAgentIndex == nil {
			o.permAgentIndex = map[string]string{}
		}
		o.permAgentIndex[ev.RequestID] = agentID
		if a, ok := o.agents[agentID]; ok {
			a.Status = "waiting"
		}
		o.mu.Unlock()
	}
	if ev.Kind == "error" && strings.TrimSpace(ev.Message) != "" {
		res.lastErrorMsg = strings.TrimSpace(ev.Message)
		o.recordWorkflowTurnError(threadID, res.lastErrorMsg)
	}
	if ev.Kind == "system.notice" && strings.TrimSpace(ev.Message) != "" {
		o.appendMessage(threadID, MessageRecord{From: "system", Text: strings.TrimSpace(ev.Message), TS: time.Now().UnixMilli()})
	}
	if ev.Kind == "message.delta" {
		reply.WriteString(ev.Delta)
		o.mu.Lock()
		liveSnap.Text = reply.String()
		o.mu.Unlock()
	}
	if ev.Kind == "tool.started" || ev.Kind == "tool.completed" {
		o.handleTurnToolEvent(threadID, wsID, wsPath, agentID, ev, liveSnap, res, seenCitKey, recordStep, onSideEffect)
	}
}

func (o *Orchestrator) handleTurnToolEvent(
	threadID, wsID, wsPath, agentID string,
	ev protocol.AgentEvent,
	liveSnap *liveTurnSnapshot,
	res *turnStreamResult,
	seenCitKey map[string]bool,
	recordStep func(callID, name, summary, status string),
	onSideEffect func(),
) {
	st := "running"
	if ev.Kind == "tool.completed" {
		if ev.OK != nil && !*ev.OK {
			st = "failed"
		} else {
			st = "done"
			res.sawToolProgress = true
		}
		refSeq := o.threadMessageCount(threadID)
		if refSeq < 1 {
			refSeq = 1
		}
		if o.extractMemoryFromToolEvent(threadID, wsID, agentID, wsPath, ev, refSeq) {
			o.broadcastMemoryState(threadID)
		}
	}
	if ev.Kind == "tool.completed" && isSideEffectToolEvent(ev.Name, ev.Summary) {
		o.recordSelfWriteFromToolEvent(wsPath, ev.Name, ev.Summary)
	}
	if ev.Kind == "tool.started" || (ev.Kind == "tool.completed" && (ev.OK == nil || *ev.OK)) {
		o.trackToolFileWrite(threadID, wsID, wsPath, agentID, ev)
	}
	if isSideEffectToolEvent(ev.Name, ev.Summary) && !res.hasSideEffect {
		res.hasSideEffect = true
		if onSideEffect != nil {
			onSideEffect()
		}
	}
	recordStep(ev.CallID, ev.Name, ev.Summary, st)
	if rawSteps, err := json.Marshal(res.turnSteps); err == nil {
		o.mu.Lock()
		liveSnap.Steps = string(rawSteps)
		o.mu.Unlock()
	}
	if cit := detectMCPCitation(ev.Name, ev.Summary); cit != nil {
		k := cit.Kind + ":" + cit.ID
		if !seenCitKey[k] {
			seenCitKey[k] = true
			res.turnCitations = append(res.turnCitations, *cit)
			o.mu.Lock()
			liveSnap.Citations = append([]protocol.MemoryCitation(nil), res.turnCitations...)
			o.mu.Unlock()
			o.sendEnv("agent.event", threadID, agentID, map[string]any{"kind": "memory.retrieved", "citations": res.turnCitations})
		}
	}
}

func isSideEffectToolEvent(name, summary string) bool {
	low := strings.ToLower(strings.TrimSpace(name))
	if low == "" || low == "workspace.lease" {
		return false
	}
	// Strip MCP prefix (e.g., "mcp__musedesk__musedesk_read_session" -> "musedesk_read_session")
	if strings.HasPrefix(low, "mcp__") {
		if parts := strings.SplitN(low, "__", 3); len(parts) == 3 && parts[2] != "" {
			low = parts[2]
		}
	}
	for _, ro := range []string{
		"read", "grep", "glob", "find", "list", "search", "view", "inspect", "cat", "stat",
		"memory_search", "skill_read", "musedesk_search", "musedesk_read", "musedesk_list",
		"musedesk_get", "musedesk_admin_list",
	} {
		if low == ro || strings.HasPrefix(low, ro+"_") || strings.HasPrefix(low, ro+".") || strings.Contains(low, "read_file") || strings.Contains(low, "list_dir") {
			return false
		}
	}
	for _, kw := range []string{
		"write", "edit", "replace", "patch", "create", "delete", "remove", "mkdir", "move", "rename",
		"bash", "shell", "exec", "command", "run_", "terminal",
		"send_message", "apply_plan", "commit", "push", "deploy", "http", "post", "put",
	} {
		if strings.Contains(low, kw) {
			return true
		}
	}
	sumLow := strings.ToLower(strings.TrimSpace(summary))
	for _, kw := range []string{"git commit", "git push", "rm ", "mv ", "write ", "edit "} {
		if strings.Contains(sumLow, kw) {
			return true
		}
	}
	return false
}

func marshalTurnSteps(steps []turnStepRecord) string {
	if len(steps) == 0 {
		return ""
	}
	for i := range steps {
		if steps[i].Status == "running" {
			steps[i].Status = "done"
		}
	}
	raw, err := json.Marshal(steps)
	if err != nil {
		return ""
	}
	return string(raw)
}

func (o *Orchestrator) persistTurnSyncWatermark(threadID, syncKey, nid string) {
	o.mu.Lock()
	defer o.mu.Unlock()
	th, ok := o.threads[threadID]
	if !ok {
		return
	}
	if th.NativeRefs == nil {
		th.NativeRefs = map[string]string{}
	}
	if th.SyncedCounts == nil {
		th.SyncedCounts = map[string]int{}
	}
	if nid != "" {
		th.NativeRefs[syncKey] = nid
	}
	th.SyncedCounts[syncKey] = len(th.Messages)
	o.persistThreadLocked(th)
}

func (o *Orchestrator) snapshotTurnReceipts(turnState *activeTurnState) ([]protocol.RelayReceipt, []protocol.AdminReceipt) {
	o.mu.Lock()
	defer o.mu.Unlock()
	var relays []protocol.RelayReceipt
	if len(turnState.Receipts) > 0 {
		relays = append([]protocol.RelayReceipt(nil), turnState.Receipts...)
	}
	var admins []protocol.AdminReceipt
	if len(turnState.AdminReceipts) > 0 {
		admins = append([]protocol.AdminReceipt(nil), turnState.AdminReceipts...)
	}
	return relays, admins
}

func (o *Orchestrator) finalizeTurnResult(
	ctx context.Context,
	threadID, wsPath, agentID string,
	engineID protocol.EngineID,
	syncKey string,
	sess driver.EngineSession,
	turnState *activeTurnState,
	res turnStreamResult,
) bool {
	stepsJSON := marshalTurnSteps(res.turnSteps)
	turnReceipts, turnAdminReceipts := o.snapshotTurnReceipts(turnState)
	if res.reply != "" || len(res.turnAttachments) > 0 || len(turnReceipts) > 0 || len(turnAdminReceipts) > 0 {
		msgTS := time.Now().UnixMilli()
		msgID := o.appendMessage(threadID, MessageRecord{
			From: agentID, Engine: engineID, Text: res.reply, Steps: stepsJSON,
			Attachments: res.turnAttachments, Citations: res.turnCitations,
			RelayReceipts: turnReceipts, AdminReceipts: turnAdminReceipts, TS: msgTS,
		})
		if msgID > 0 {
			o.sendEnv("agent.event", threadID, agentID, map[string]any{
				"kind":      "message.persisted",
				"messageId": msgID,
				"ts":        msgTS,
			})
		}
		o.emitCachedQuotas()
		o.broadcastAccountsState()
	}
	o.persistTurnSyncWatermark(threadID, syncKey, sess.NativeID())

	diffChanged := false
	if diff, err := workspace.InspectDiff(ctx, wsPath); err == nil && diff != nil {
		diffChanged = len(diff.ChangedFiles) > 0
		o.sendEnv("agent.event", threadID, agentID, map[string]any{"kind": "files.changed", "changedFiles": len(diff.ChangedFiles)})
	}
	if !res.sawRealUsage {
		o.estimateContextUsage(threadID, agentID, engineID)
	}
	o.broadcastMemoryState(threadID)
	if !res.compactedThisTurn && ctx.Err() == nil {
		o.maybeAutoHandoffAtSafePoint(ctx, threadID, agentID)
	}
	return res.hasSideEffect || res.sawToolProgress || len(res.turnAttachments) > 0 ||
		len(turnReceipts) > 0 || len(turnAdminReceipts) > 0 || diffChanged || hasStageTransitionMarker(res.reply)
}
