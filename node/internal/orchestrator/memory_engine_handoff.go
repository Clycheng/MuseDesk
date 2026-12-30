package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) hasActiveTurn(threadID, agentID string) bool {
	o.mu.Lock()
	if o.turnCancels != nil && o.turnCancels[threadID] != nil {
		o.mu.Unlock()
		return true
	}
	if o.liveTurns != nil {
		if o.liveTurns[threadID] != nil {
			o.mu.Unlock()
			return true
		}
		if agentID != "" {
			for _, snap := range o.liveTurns {
				if snap != nil && snap.AgentID == agentID {
					o.mu.Unlock()
					return true
				}
			}
		}
	}
	o.mu.Unlock()

	o.queueMu.Lock()
	if o.queues != nil {
		if q := o.queues[threadID]; q != nil && q.running {
			o.queueMu.Unlock()
			return true
		}
	}
	o.queueMu.Unlock()
	return false
}

// PerformContextHandoff (Defense 2) performs a lossless proactive context rotation from
// an external trigger (e.g. manual button / WS RPC). It rejects rotation while an active
// turn is still running so live tool calls are never killed mid-flight, and serializes on
// threadTurnMu so NativeRefs cannot race with a finishing turn.
func (o *Orchestrator) PerformContextHandoff(ctx context.Context, threadID, agentID, reason string) error {
	threadID = strings.TrimSpace(threadID)
	agentID = strings.TrimSpace(agentID)
	if threadID == "" {
		return fmt.Errorf("threadId is required")
	}
	if o.hasActiveTurn(threadID, agentID) {
		return fmt.Errorf("%s", errHandoffActiveTurn)
	}

	turnMu := o.getThreadTurnMutex(threadID)
	turnMu.Lock()
	defer turnMu.Unlock()

	if o.hasActiveTurn(threadID, agentID) {
		return fmt.Errorf("%s", errHandoffActiveTurn)
	}

	return o.performContextHandoffLocked(ctx, threadID, agentID, reason)
}

func (o *Orchestrator) evictSessionKeyLocked(sessKey string, prevNativeID *string) {
	if curSess, ok := o.sessions[sessKey]; ok {
		if *prevNativeID == "" {
			*prevNativeID = curSess.sess.NativeID()
		}
		_ = curSess.sess.Close()
		delete(o.sessions, sessKey)
	}
	delete(o.needsRescue, sessKey)
	delete(o.agentHealth, sessKey)
}

func (o *Orchestrator) evictAllGroupSessionsLocked(curTh *ThreadRecord, threadID, agentID, syncKey string) string {
	prevNativeID := curTh.NativeRefs[syncKey]
	for k, v := range curTh.NativeRefs {
		if prevNativeID == "" && v != "" {
			prevNativeID = v
		}
		delete(curTh.NativeRefs, k)
	}
	for k := range curTh.SyncedCounts {
		delete(curTh.SyncedCounts, k)
	}
	memberSet := map[string]bool{}
	for _, mid := range curTh.Members {
		if mid != "" {
			memberSet[mid] = true
		}
	}
	if curTh.LeadAgentID != "" {
		memberSet[curTh.LeadAgentID] = true
	}
	if agentID != "" {
		memberSet[agentID] = true
	}
	for mid := range memberSet {
		o.evictSessionKeyLocked(threadID+":"+mid, &prevNativeID)
	}
	prefix := threadID + ":"
	for k := range o.sessions {
		if strings.HasPrefix(k, prefix) {
			o.evictSessionKeyLocked(k, &prevNativeID)
		}
	}
	for k := range o.needsRescue {
		if strings.HasPrefix(k, prefix) {
			delete(o.needsRescue, k)
		}
	}
	for k := range o.agentHealth {
		if strings.HasPrefix(k, prefix) {
			delete(o.agentHealth, k)
		}
	}
	delete(o.threadHealth, threadID)
	return prevNativeID
}

func (o *Orchestrator) evictSingleAgentSessionLocked(curTh *ThreadRecord, threadID, agentID string, engine protocol.EngineID, activeAcctID, syncKey string) string {
	isDefaultDM := curTh.Type == "dm" && (activeAcctID == "" || activeAcctID == DefaultAccountID)
	prevNativeID := curTh.NativeRefs[syncKey]
	if prevNativeID == "" && curTh.Type == "dm" {
		prevNativeID = curTh.NativeRefs[string(engine)]
	}
	delete(curTh.NativeRefs, syncKey)
	delete(curTh.SyncedCounts, syncKey)
	if isDefaultDM {
		delete(curTh.NativeRefs, string(engine))
		delete(curTh.SyncedCounts, string(engine))
	}
	if curTh.Type == "group" && agentID != "" {
		for k, v := range curTh.NativeRefs {
			if k == agentID || strings.HasPrefix(k, agentID+":") {
				if prevNativeID == "" {
					prevNativeID = v
				}
				delete(curTh.NativeRefs, k)
			}
		}
		for k := range curTh.SyncedCounts {
			if k == agentID || strings.HasPrefix(k, agentID+":") {
				delete(curTh.SyncedCounts, k)
			}
		}
	}
	o.evictSessionKeyLocked(threadID+":"+agentID, &prevNativeID)
	return prevNativeID
}

// Evict live session(s) and clear NativeRefs + SyncedCounts so the next turn starts a brand-new native session.
func (o *Orchestrator) evictHandoffSessions(threadID, agentID string, engine protocol.EngineID, activeAcctID, syncKey string, rotateAllGroupMembers bool) string {
	var prevNativeID string
	o.mu.Lock()
	if curTh, exists := o.threads[threadID]; exists && curTh != nil {
		if rotateAllGroupMembers {
			prevNativeID = o.evictAllGroupSessionsLocked(curTh, threadID, agentID, syncKey)
		} else {
			prevNativeID = o.evictSingleAgentSessionLocked(curTh, threadID, agentID, engine, activeAcctID, syncKey)
		}
		o.persistThreadLocked(curTh)
	}
	o.mu.Unlock()
	return prevNativeID
}

// performContextHandoffLocked executes lossless context rotation assuming the caller
// already holds threadTurnMu (used by PerformContextHandoff and maybeAutoHandoffAtSafePoint).
func (o *Orchestrator) performContextHandoffLocked(ctx context.Context, threadID, agentID, reason string) error {
	_ = ctx
	threadID = strings.TrimSpace(threadID)
	if threadID == "" {
		return fmt.Errorf("threadId is required")
	}
	if strings.TrimSpace(reason) == "" {
		reason = "manual"
	}

	requestedAgentID := strings.TrimSpace(agentID)
	defAgent, defEngine, wsPath, _ := o.resolveDefaultThreadAgent(threadID)
	if agentID == "" {
		agentID = defAgent
	}

	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok || th == nil {
		o.mu.Unlock()
		return fmt.Errorf("thread %s not found", threadID)
	}
	threadType := th.Type
	rotateAllGroupMembers := threadType == "group" && requestedAgentID == ""
	engine := defEngine
	if a, exists := o.agents[agentID]; exists && a != nil && a.Engine != "" {
		engine = a.Engine
	}
	if engine == "" {
		engine = protocol.EngineClaude
	}
	o.mu.Unlock()

	if wsPath != "" && !storage.IsPseudoWorkspace("", wsPath) {
		o.refreshMemoryStaleness(threadID, wsPath)
	}

	curHealth := o.buildThreadHealth(threadID)
	if !rotateAllGroupMembers && requestedAgentID != "" {
		if ah, ok := o.getAgentHealth(threadID, requestedAgentID); ok {
			curHealth = ah
		}
	}
	beforePercent := curHealth.UsedPercent
	window := curHealth.ContextWindow
	if window <= 0 {
		window = defaultContextWindowTokens
	}

	totalItems, _, counts, items := o.countMemoryStats(threadID)
	fromEpoch := o.currentEpochNum(threadID)
	toEpoch := fromEpoch + 1
	summaryText := summarizeCarriedMemory(items)

	activeAcct := defaultProfileFor(engine)
	if o.accounts != nil {
		activeAcct = o.accounts.activeProfile(engine)
	}
	syncKey := threadSyncKey(threadType, agentID, engine, activeAcct.ID)
	prevNativeID := o.evictHandoffSessions(threadID, agentID, engine, activeAcct.ID, syncKey, rotateAllGroupMembers)

	// Estimate post-handoff baseline occupancy from the Golden Handoff Bootstrap payload.
	bootstrap := o.BuildAntiAmnesiaContext(threadID, agentID)
	rawAfterPct := (float64(len(bootstrap)) / 4.0) / float64(window) * 100.0
	afterPercent := round1(clampFloat(rawAfterPct, 5, 15))
	afterTokens := int(float64(window) * afterPercent / 100.0)

	if o.store != nil {
		_, _ = o.store.AppendSessionEpoch(storage.SessionEpoch{
			ThreadID:        threadID,
			AgentID:         agentID,
			Engine:          string(engine),
			EpochNum:        toEpoch,
			NativeSessionID: prevNativeID,
			Reason:          reason,
			ContextPercent:  beforePercent,
			CarriedCount:    totalItems,
			SummaryText:     summaryText,
		})
	}

	// Emit structured HandoffDividerCard message into the thread timeline.
	cardPayload := map[string]any{
		"fromEpoch":     fromEpoch,
		"toEpoch":       toEpoch,
		"beforePercent": math.Round(beforePercent),
		"afterPercent":  math.Round(afterPercent),
		"engine":        string(engine),
		"reason":        reason,
		"carriedCount":  totalItems,
		"counts": map[string]int{
			"constraint":  counts["constraint"],
			"decision":    counts["decision"],
			"dead_end":    counts["dead_end"],
			"working_set": counts["working_set"],
			"fact":        counts["fact"],
			"cursor":      counts["cursor"],
		},
		"summaryText": summaryText,
	}
	cardJSON, _ := json.Marshal(cardPayload)
	dividerText := handoffMarkerPrefix + string(cardJSON)

	o.appendMessage(threadID, MessageRecord{
		From:   "system",
		Engine: engine,
		Text:   dividerText,
		TS:     time.Now().UnixMilli(),
	})
	o.sendEnv("agent.event", threadID, agentID, map[string]any{
		"kind":    "system.notice",
		"message": dividerText,
	})

	// Record post-handoff message watermark so subsequent estimation & auto-handoff hysteresis start cleanly.
	if o.store != nil {
		cfg, _ := o.store.GetThreadMemoryConfig(threadID)
		cfg.LastHandoffMsgCount = o.threadMessageCount(threadID)
		cfg.LastHandoffAt = time.Now().UnixMilli()
		_ = o.store.SaveThreadMemoryConfig(cfg)
	}

	o.recordContextUsage(threadID, agentID, engine, afterTokens, window, true)
	o.broadcastMemoryState(threadID)
	return nil
}

// handleNativeCompaction (Defense 3) reacts to an engine's native context compaction event:
// arms the next-turn emergency memory rescue injection, increments CompactionRescues,
// and posts a structured [[MUSEDESK_RESCUE]] divider card into the thread.
func (o *Orchestrator) handleNativeCompaction(threadID, agentID string, engine protocol.EngineID) {
	if threadID == "" {
		return
	}
	key := threadID + ":" + agentID
	o.mu.Lock()
	if o.needsRescue == nil {
		o.needsRescue = map[string]bool{}
	}
	o.needsRescue[key] = true
	o.mu.Unlock()

	if o.store != nil {
		cfg, _ := o.store.GetThreadMemoryConfig(threadID)
		cfg.CompactionRescues++
		_ = o.store.SaveThreadMemoryConfig(cfg)
	}

	totalItems, _, counts, items := o.countMemoryStats(threadID)
	epochNum := o.currentEpochNum(threadID)
	summaryText := summarizeCarriedMemory(items)

	payload := map[string]any{
		"toEpoch":      epochNum,
		"engine":       string(engine),
		"reason":       "native_compaction_rescue",
		"carriedCount": totalItems,
		"counts": map[string]int{
			"constraint":  counts["constraint"],
			"decision":    counts["decision"],
			"dead_end":    counts["dead_end"],
			"working_set": counts["working_set"],
			"fact":        counts["fact"],
			"cursor":      counts["cursor"],
		},
		"summaryText": summaryText,
	}
	raw, _ := json.Marshal(payload)
	rescueText := rescueMarkerPrefix + string(raw)

	o.appendMessage(threadID, MessageRecord{
		From:   "system",
		Engine: engine,
		Text:   rescueText,
		TS:     time.Now().UnixMilli(),
	})
	o.sendEnv("agent.event", threadID, agentID, map[string]any{
		"kind":    "system.notice",
		"message": rescueText,
	})
	o.broadcastMemoryState(threadID)
}

func (o *Orchestrator) clearCompactionRescue(threadID, agentID string) {
	o.mu.Lock()
	if o.needsRescue != nil {
		delete(o.needsRescue, threadID+":"+agentID)
	}
	o.mu.Unlock()
}

// consumeCompactionRescuePrefix checks whether native compaction occurred on the previous turn
// and returns a high-priority `<post_compaction_memory_rescue>` prefix containing all locked/explicit
// constraints and the structured 6-slot working memory ledger.
func (o *Orchestrator) consumeCompactionRescuePrefix(threadID, agentID string) string {
	key := threadID + ":" + agentID
	o.mu.Lock()
	armed := o.needsRescue != nil && o.needsRescue[key]
	if armed {
		delete(o.needsRescue, key)
	}
	o.mu.Unlock()
	if !armed {
		return ""
	}

	_, _, wsPath, _ := o.resolveDefaultThreadAgent(threadID)
	if wsPath != "" && !storage.IsPseudoWorkspace("", wsPath) {
		o.refreshMemoryStaleness(threadID, wsPath)
	}
	var items []storage.MemoryItem
	if o.store != nil {
		items = o.listThreadMemoryItems(threadID, true)
	}

	var sb strings.Builder
	sb.WriteString("<post_compaction_memory_rescue>\n")
	sb.WriteString("Native context compaction was just detected. Re-anchor immediately on these verified working-memory items (NEVER VIOLATE constraints):\n")

	slotOrder := []struct {
		key   string
		label string
	}{
		{"constraint", "Hard Constraints"},
		{"decision", "Decisions"},
		{"dead_end", "Dead Ends"},
		{"working_set", "Working Set"},
		{"fact", "Verified Facts"},
		{"cursor", "Progress Cursor"},
	}
	grouped := map[string][]storage.MemoryItem{}
	for _, it := range items {
		grouped[it.Slot] = append(grouped[it.Slot], it)
	}
	for _, s := range slotOrder {
		list := grouped[s.key]
		if len(list) == 0 {
			continue
		}
		sort.SliceStable(list, func(i, j int) bool {
			if list[i].Locked != list[j].Locked {
				return list[i].Locked
			}
			return list[i].UpdatedAt > list[j].UpdatedAt
		})
		fmt.Fprintf(&sb, "## %s\n", s.label)
		for _, it := range list {
			var tags []string
			if it.Locked {
				tags = append(tags, "[LOCKED]")
			}
			if it.RefSeq > 0 {
				tags = append(tags, fmt.Sprintf("[ref: seq %d]", it.RefSeq))
			}
			if it.Stale {
				tags = append(tags, "[文件已变更，请核实]")
			}
			suffix := ""
			if len(tags) > 0 {
				suffix = " " + strings.Join(tags, " ")
			}
			fmt.Fprintf(&sb, "- %s%s\n", it.Content, suffix)
		}
	}
	fmt.Fprintf(&sb, "Use `musedesk_read_turn(threadId=%q, seq=N)` or `musedesk_get_working_memory(threadId=%q)` if any earlier detail was compacted away.\n", threadID, threadID)
	sb.WriteString("</post_compaction_memory_rescue>")
	return sb.String()
}

// --- WebSocket RPC handlers for Working Memory ---
