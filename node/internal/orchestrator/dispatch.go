package orchestrator

import (
	"context"
	"fmt"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func stripCodeForMention(raw string) string {
	if raw == "" || (!strings.ContainsRune(raw, '`') && !strings.ContainsRune(raw, '~')) {
		return raw
	}
	lines := strings.Split(raw, "\n")
	var fenceChar byte
	fenceLen := 0
	for i, line := range lines {
		trimmed := strings.TrimLeft(line, " \t")
		if fenceLen > 0 {
			if n := countLeadingChar(trimmed, fenceChar); n >= fenceLen && strings.TrimSpace(trimmed[n:]) == "" {
				fenceLen = 0
			}
			lines[i] = strings.Repeat(" ", len(line))
			continue
		}
		for _, ch := range [2]byte{'`', '~'} {
			if n := countLeadingChar(trimmed, ch); n >= 3 {
				fenceChar, fenceLen = ch, n
				lines[i] = strings.Repeat(" ", len(line))
				break
			}
		}
	}
	return stripInlineCodeSpans(strings.Join(lines, "\n"))
}

func isEmailLocalByte(b byte) bool {
	return isMentionWordByte(b) || b == '.' || b == '%' || b == '+' || b == '-'
}

func isBroadcastAllTrailingWordByte(b byte) bool {
	return isMentionWordByte(b) || b == '.' || b == '-'
}

// hasBroadcastAllMention reports whether a user message explicitly invokes a group-wide
// broadcast (@全体成员, @所有人, or word-bounded @All) outside fenced/inline code.
func hasBroadcastAllMention(text string) bool {
	cleaned := stripCodeForMention(text)
	if !strings.ContainsRune(cleaned, '@') {
		return false
	}
	for i := 0; i < len(cleaned); i++ {
		if cleaned[i] != '@' {
			continue
		}
		if i > 0 && isEmailLocalByte(cleaned[i-1]) {
			continue
		}
		rest := cleaned[i+1:]
		if strings.HasPrefix(rest, "全体成员") || strings.HasPrefix(rest, "所有人") {
			return true
		}
		if len(rest) >= 3 && strings.EqualFold(rest[:3], "all") {
			if len(rest) == 3 || !isBroadcastAllTrailingWordByte(rest[3]) {
				return true
			}
		}
	}
	return false
}

type mentionCandidate struct {
	id    string
	name  string
	order int
}

func collectMentionCandidates(members []string, agents map[string]*AgentRecord) []mentionCandidate {
	seen := make(map[string]struct{}, len(members))
	cands := make([]mentionCandidate, 0, len(members))
	for idx, mid := range members {
		if _, dup := seen[mid]; dup {
			continue
		}
		a := agents[mid]
		if a == nil {
			continue
		}
		name := strings.TrimSpace(a.Name)
		if name == "" {
			continue
		}
		seen[mid] = struct{}{}
		cands = append(cands, mentionCandidate{id: mid, name: name, order: idx})
	}
	sort.Slice(cands, func(i, j int) bool {
		if len(cands[i].name) != len(cands[j].name) {
			return len(cands[i].name) > len(cands[j].name)
		}
		return cands[i].order < cands[j].order
	})
	return cands
}

func markSpanIfFree(consumed []bool, start, end int) bool {
	for k := start; k < end && k < len(consumed); k++ {
		if consumed[k] {
			return false
		}
	}
	for k := start; k < end && k < len(consumed); k++ {
		consumed[k] = true
	}
	return true
}

func consumeMemberMentions(cleaned, name string, consumed []bool) bool {
	needle := "@" + name
	endsWithASCIIWord := isMentionWordByte(name[len(name)-1])
	found := false
	for offset := 0; offset < len(cleaned); {
		rel := strings.Index(cleaned[offset:], needle)
		if rel < 0 {
			break
		}
		idx := offset + rel
		offset = idx + 1
		end := idx + len(needle)
		if idx > 0 && isEmailLocalByte(cleaned[idx-1]) {
			continue
		}
		if endsWithASCIIWord && end < len(cleaned) && isMentionWordByte(cleaned[end]) {
			continue
		}
		if markSpanIfFree(consumed, idx, end) {
			found = true
		}
	}
	return found
}

func matchUserMentionedMembers(text string, members []string, agents map[string]*AgentRecord) []string {
	cleaned := stripCodeForMention(text)
	if !strings.ContainsRune(cleaned, '@') {
		return nil
	}
	cands := collectMentionCandidates(members, agents)
	consumed := make([]bool, len(cleaned))
	matched := make(map[string]bool, len(cands))
	for _, c := range cands {
		if consumeMemberMentions(cleaned, c.name, consumed) {
			matched[c.id] = true
		}
	}
	if len(matched) == 0 {
		return nil
	}
	seenOut := make(map[string]struct{}, len(matched))
	out := make([]string, 0, len(matched))
	for _, mid := range members {
		if !matched[mid] {
			continue
		}
		if _, dup := seenOut[mid]; dup {
			continue
		}
		seenOut[mid] = struct{}{}
		out = append(out, mid)
	}
	return out
}

// ResolveRecipients determines which agents should answer a message in a thread.
func (o *Orchestrator) ResolveRecipients(threadID, text string) []string {
	o.mu.Lock()
	defer o.mu.Unlock()
	t, ok := o.threads[threadID]
	if !ok || t == nil {
		return nil
	}
	if t.Type == "dm" {
		if t.AgentID != "" {
			return []string{t.AgentID}
		}
		return nil
	}
	if hasBroadcastAllMention(text) {
		all := make([]string, 0, len(t.Members))
		seen := make(map[string]struct{}, len(t.Members))
		for _, mid := range t.Members {
			if _, dup := seen[mid]; dup {
				continue
			}
			if a, exists := o.agents[mid]; !exists || a == nil {
				continue
			}
			seen[mid] = struct{}{}
			all = append(all, mid)
		}
		if len(all) > 0 {
			return all
		}
	}
	mentioned := matchUserMentionedMembers(text, t.Members, o.agents)
	if len(mentioned) > 0 {
		return mentioned
	}
	if t.LeadAgentID != "" {
		return []string{t.LeadAgentID}
	}
	if len(t.Members) > 0 {
		return []string{t.Members[0]}
	}
	return nil
}

func (o *Orchestrator) HandleUserMessage(ctx context.Context, threadID, text string) {
	o.HandleUserMessageWithOptions(ctx, threadID, text, SendOptions{})
}

func (o *Orchestrator) getThreadTurnMutex(threadID string) *sync.Mutex {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.threadTurnMu == nil {
		o.threadTurnMu = map[string]*sync.Mutex{}
	}
	m, ok := o.threadTurnMu[threadID]
	if !ok {
		m = &sync.Mutex{}
		o.threadTurnMu[threadID] = m
	}
	return m
}

func (o *Orchestrator) HandleUserMessageWithOptions(ctx context.Context, threadID, text string, opts SendOptions) {
	o.clearUserStoppedLatch(threadID)
	o.markStartupRecoveryHandled(threadID)
	o.cancelBrokenChainTimer(threadID)
	// Serialize turns strictly per thread (FIFO) so concurrent user follow-ups never
	// race on the same EngineSession event channel, never fuse two turns into one bubble,
	// and always persist [User1 -> Agent1 -> User2 -> Agent2] in exact order.
	thMu := o.getThreadTurnMutex(threadID)
	thMu.Lock()
	defer thMu.Unlock()

	o.mu.Lock()
	clearedCP := o.clearRelayCheckpointLocked(o.threads[threadID])
	o.mu.Unlock()
	if clearedCP {
		o.broadcastRelayCheckpointUpdated(threadID, nil)
	}

	savedAtts, promptAtts := o.persistIncomingAttachments(opts.Attachments)
	displayText := strings.TrimSpace(text)
	if displayText == "" && len(savedAtts) > 0 {
		displayText = "请查看我发送的截图/附件并处理。"
	}
	o.appendMessage(threadID, MessageRecord{
		From:         "user",
		Text:         displayText,
		Attachments:  savedAtts,
		SenderUserID: opts.SenderUserID,
		SenderName:   opts.SenderName,
		SenderRole:   opts.SenderRole,
		TS:           time.Now().UnixMilli(),
	})
	promptText := displayText
	if opts.MemberOrigin || strings.EqualFold(opts.SenderRole, protocol.ActorRoleMember) {
		promptText = protocol.FormatMemberPromptText(opts.SenderName, displayText)
	}
	recipients := o.ResolveRecipients(threadID, displayText)
	turnCtx, cancel := context.WithCancel(ctx)
	cancelGen := o.setTurnCancel(threadID, cancel)
	defer func() {
		cancel()
		o.clearTurnCancelIfMatch(threadID, cancelGen)
	}()
	o.dispatchChainWithMeta(turnCtx, threadID, promptText, recipients, 0, promptAtts, opts.CitedSessionIDs, a2aTurnMeta{TriggerMode: "user", VoiceOrigin: opts.VoiceOrigin || hasVoiceSafetyPrefix(displayText), MemberOrigin: opts.MemberOrigin || strings.EqualFold(opts.SenderRole, protocol.ActorRoleMember)})
}

type relayStep struct {
	prompt          string
	agentID         string
	hop             int
	chainMinPerm    protocol.PermissionMode
	attachments     []driver.PromptAttachment
	citedSessionIDs []string
}

func hasCompletionMarker(replyText string) bool {
	cleaned := fencedCodeBlockRe.ReplaceAllString(replyText, " ")
	cleaned = strings.ReplaceAll(cleaned, "`"+groupCompleteMarker+"`", " ")
	return strings.Contains(cleaned, groupCompleteMarker)
}

func (o *Orchestrator) dispatchChain(ctx context.Context, threadID, prompt string, agentIDs []string, hop int, attachments []driver.PromptAttachment, citedSessionIDs []string) {
	o.dispatchChainWithMeta(ctx, threadID, prompt, agentIDs, hop, attachments, citedSessionIDs, a2aTurnMeta{TriggerMode: "user"})
}

func (o *Orchestrator) dispatchChainWithMeta(ctx context.Context, threadID, prompt string, agentIDs []string, hop int, attachments []driver.PromptAttachment, citedSessionIDs []string, meta a2aTurnMeta) {
	queue := o.prepareDispatchQueue(threadID, prompt, agentIDs, hop, attachments, citedSessionIDs, meta)
	o.dispatchChainWithCheckpoint(ctx, threadID, queue, 0, -1, nil, meta)
}

func threadSyncKey(threadType, agentID string, engineID protocol.EngineID, accountID ...string) string {
	acctSuffix := ""
	if len(accountID) > 0 && accountID[0] != "" && accountID[0] != DefaultAccountID {
		acctSuffix = ":" + accountID[0]
	}
	if threadType == "group" {
		return agentID + ":" + string(engineID) + acctSuffix
	}
	return string(engineID) + acctSuffix
}

func (o *Orchestrator) runAgentTurn(ctx context.Context, threadID, agentID, prompt string, attachments []driver.PromptAttachment, citedSessionIDs []string) string {
	return o.runAgentTurnWithMeta(ctx, threadID, agentID, prompt, attachments, citedSessionIDs, a2aTurnMeta{TriggerMode: "user"})
}

func (o *Orchestrator) ensureTurnWorkspace(threadID, agentID, wsPath, wsID string) (string, string) {
	validWS, fellBack := o.ensureValidWorkspacePath(wsPath)
	if !fellBack && strings.TrimSpace(wsPath) != "" {
		return wsPath, wsID
	}
	oldWS := strings.TrimSpace(wsPath)
	wsPath = validWS
	wsID = o.lookupWorkspaceID(wsPath)
	o.mu.Lock()
	if th, exists := o.threads[threadID]; exists && th != nil {
		th.WorkspacePath = wsPath
		th.WorkspaceID = wsID
		o.persistThreadLocked(th)
	}
	if ag, exists := o.agents[agentID]; exists && ag != nil && (strings.TrimSpace(ag.WorkspacePath) == "" || !isExistingDir(ag.WorkspacePath)) {
		ag.WorkspacePath = wsPath
		o.persistAgentLocked(ag)
	}
	o.mu.Unlock()
	if fellBack && oldWS != "" {
		notice := fmt.Sprintf("原工作目录不存在（%s），已自动切换至默认工作区继续执行。", oldWS)
		o.appendMessage(threadID, MessageRecord{From: "system", Text: notice, TS: time.Now().UnixMilli()})
		o.sendEnv("agent.event", threadID, "", map[string]any{"kind": "system.notice", "message": notice})
	}
	return wsPath, wsID
}

func (o *Orchestrator) selectTurnAccount(threadID string, engineID protocol.EngineID, curDefaultQuota *protocol.EngineQuota) AccountProfile {
	activeAcct := defaultProfileFor(engineID)
	if o.accounts == nil || !protocol.IsBuiltinEngineID(engineID) {
		return activeAcct
	}
	if fromAcct, rotatedTo := o.accounts.pickAutoRotateCandidate(engineID, curDefaultQuota); rotatedTo != nil {
		o.evictSessionsForEngine(engineID)
		notice := fmt.Sprintf("🔁 %s「%s」额度已满，已自动轮换至同引擎「%s」继续执行（上下文已无缝衔接）。", engineDisplayCN(string(engineID)), fromAcct.Name, rotatedTo.Name)
		o.appendMessage(threadID, MessageRecord{From: "system", Text: notice, TS: time.Now().UnixMilli()})
		o.sendEnv("agent.event", threadID, "", map[string]any{"kind": "system.notice", "message": notice})
		o.broadcastAccountsState()
		return *rotatedTo
	}
	return o.accounts.activeProfile(engineID)
}

func (o *Orchestrator) acquireWorkspaceWriteLease(ctx context.Context, threadID, agentID, wsPath string) (func(), bool) {
	waitedForLease := false
	leaseCallID := ""
	dirBase := filepath.Base(filepath.Clean(wsPath))
	for {
		if err := o.leases.Acquire(wsPath, agentID); err == nil {
			break
		}
		if !waitedForLease {
			waitedForLease = true
			leaseCallID = fmt.Sprintf("lease_%d", time.Now().UnixNano())
			holder := o.leaseHolderLabel(wsPath)
			summary := fmt.Sprintf("等待「%s」释放目录 %s 的写入租约，避免并发改花文件…", holder, dirBase)
			if holder == "" {
				summary = fmt.Sprintf("等待目录 %s 的写入租约释放，避免并发改花文件…", dirBase)
			}
			o.sendEnv("agent.event", threadID, agentID, map[string]any{
				"kind": "tool.started", "callId": leaseCallID, "name": "workspace.lease", "summary": summary,
			})
		}
		select {
		case <-ctx.Done():
			if waitedForLease {
				o.sendEnv("agent.event", threadID, agentID, map[string]any{
					"kind": "tool.completed", "callId": leaseCallID, "name": "workspace.lease",
					"summary": fmt.Sprintf("已取消等待目录 %s 的写入租约", dirBase), "ok": false,
				})
			}
			return nil, false
		case <-time.After(300 * time.Millisecond):
		}
	}
	if waitedForLease {
		o.sendEnv("agent.event", threadID, agentID, map[string]any{
			"kind": "tool.completed", "callId": leaseCallID, "name": "workspace.lease",
			"summary": fmt.Sprintf("已获取目录 %s 的写入租约", dirBase), "ok": true,
		})
	}
	return func() { o.leases.Release(wsPath, agentID) }, true
}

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

func (o *Orchestrator) runAgentTurnWithMeta(ctx context.Context, threadID, agentID, prompt string, attachments []driver.PromptAttachment, citedSessionIDs []string, meta a2aTurnMeta) string {
	reply, _ := o.runAgentTurnWithProgress(ctx, threadID, agentID, prompt, attachments, citedSessionIDs, meta)
	return reply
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
		if st, tripped := o.tripEngineQuotaBreaker(threadID, agentID, prep.engineID, activeAcct.ID, err.Error()); tripped {
			o.emitQuotaBlockedNotice(threadID, agentID, prep.engineID, st)
			return "", false
		}
		o.recordWorkflowTurnError(threadID, err.Error())
		o.sendEnv("agent.event", threadID, agentID, map[string]any{"kind": "error", "code": "session_open_failed", "message": err.Error()})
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
	if !meta.SkipRunRecord {
		if !o.onTurnStartRuntime(ctx, threadID, runScope, agentID, turnState.TurnID, meta.IsWatchdogNudge) {
			return "", false
		}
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
	if res.lastErrorMsg != "" {
		if st, tripped := o.tripEngineQuotaBreaker(threadID, agentID, prep.engineID, activeAcct.ID, res.lastErrorMsg); tripped {
			if strings.TrimSpace(res.reply) == "" {
				res.reply = formatQuotaCooldownNotice(st, o.getQuotaBreaker().now())
			}
		}
	} else if matched, _ := DetectQuotaErrorFromReply(res.reply, res.failedTurn, res.sawToolProgress); matched {
		if st, tripped := o.tripEngineQuotaBreaker(threadID, agentID, prep.engineID, activeAcct.ID, res.reply); tripped {
			if strings.TrimSpace(res.reply) == "" {
				res.reply = formatQuotaCooldownNotice(st, o.getQuotaBreaker().now())
			}
		}
	}
	madeProgress := o.finalizeTurnResult(ctx, threadID, wsPath, agentID, prep.engineID, syncKey, sess, turnState, res)
	return res.reply, madeProgress
}
