package orchestrator

import (
	"context"
	"fmt"
	"os"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/diagnostics"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	maxRelaySummaryItems        = 5
	maxRelayExcerptRunes        = 120
	maxMergedRelayPromptRunes   = 24000
	defaultSessionIdleTTL       = 30 * time.Minute
	minSessionSweepInterval     = 50 * time.Millisecond
	maxSessionSweepInterval     = 1 * time.Minute
)

var (
	mdHeadingPrefixRe   = regexp.MustCompile(`^#{1,6}\s+`)
	mdListPrefixRe      = regexp.MustCompile(`^([-*+]|\d+[.)])\s+`)
	mdTableSepLineRe    = regexp.MustCompile(`^\s*\|?[\s:-]+\|[\s|:-]*$`)
	mdHorizontalRuleRe  = regexp.MustCompile(`^\s*([-*_]\s*){3,}$`)
)

// stripFencedAndQuotedMarkdown masks fenced code blocks (``` and ~~~) and Markdown blockquotes
// (> ...) with equal-length ASCII spaces while preserving newlines and byte offsets.
func stripFencedAndQuotedMarkdown(raw string) string {
	if raw == "" {
		return ""
	}
	lines := strings.Split(raw, "\n")
	inFence := false
	var fenceChar byte
	fenceLen := 0

	for i, line := range lines {
		trimmed := strings.TrimLeft(line, " \t")
		if inFence {
			if n := countLeadingChar(trimmed, fenceChar); n >= fenceLen && strings.TrimSpace(trimmed[n:]) == "" {
				inFence = false
			}
			lines[i] = strings.Repeat(" ", len(line))
			continue
		}
		if n := countLeadingChar(trimmed, '`'); n >= 3 {
			inFence = true
			fenceChar = '`'
			fenceLen = n
			lines[i] = strings.Repeat(" ", len(line))
			continue
		}
		if n := countLeadingChar(trimmed, '~'); n >= 3 {
			inFence = true
			fenceChar = '~'
			fenceLen = n
			lines[i] = strings.Repeat(" ", len(line))
			continue
		}
		if strings.HasPrefix(trimmed, ">") {
			lines[i] = strings.Repeat(" ", len(line))
			continue
		}
	}

	return strings.Join(lines, "\n")
}

// stripNonMentionMarkdown masks fenced code blocks (``` and ~~~), Markdown blockquotes (> ...),
// and inline backtick code spans (`...` / ``...``) with equal-length ASCII spaces so mention
// scanning never misfires on quoted examples, JSON snippets, or inline code.
func stripNonMentionMarkdown(raw string) string {
	if raw == "" {
		return ""
	}
	return stripInlineCodeSpans(stripFencedAndQuotedMarkdown(raw))
}

func isBroadcastMentionAlias(name string) bool {
	switch strings.ToLower(strings.TrimSpace(name)) {
	case "全体成员", "所有人", "all", "everyone", "here":
		return true
	default:
		return false
	}
}

func findClosingBacktickRun(b []byte, start, tickCount int) (int, int) {
	n := len(b)
	for j := start; j < n; {
		if b[j] != '`' {
			j++
			continue
		}
		runStart := j
		for j < n && b[j] == '`' {
			j++
		}
		if j-runStart == tickCount {
			return runStart, j
		}
	}
	return -1, -1
}

func canUnwrapExactBacktickMention(b []byte, tickStart, contentStart, closeStart, closeEnd int, exactNames map[string]struct{}) bool {
	if closeStart <= contentStart+1 || b[contentStart] != '@' {
		return false
	}
	if tickStart > 0 && isMentionWordByte(b[tickStart-1]) {
		return false
	}
	if closeEnd < len(b) && isMentionWordByte(b[closeEnd]) {
		return false
	}
	inner := string(b[contentStart+1 : closeStart])
	if strings.ContainsAny(inner, "\r\n") || isBroadcastMentionAlias(inner) {
		return false
	}
	_, ok := exactNames[inner]
	return ok
}

// unwrapExactBacktickMentions unwraps standalone single-backtick tokens (`@ExactName`) that
// exactly match a known group member name (excluding broadcast aliases), replacing only the
// surrounding backticks with ASCII spaces so subsequent inline-code stripping preserves them
// while still masking multi-token code snippets, double-backticks, and unknown tokens.
func unwrapExactBacktickMentions(s string, exactNames map[string]struct{}) string {
	if len(exactNames) == 0 || !strings.ContainsRune(s, '`') {
		return s
	}
	b := []byte(s)
	n := len(b)
	for i := 0; i < n; {
		if b[i] != '`' {
			i++
			continue
		}
		tickStart := i
		for i < n && b[i] == '`' {
			i++
		}
		tickCount := i - tickStart
		closeStart, closeEnd := findClosingBacktickRun(b, i, tickCount)
		if closeStart < 0 {
			continue
		}
		if tickCount == 1 && canUnwrapExactBacktickMention(b, tickStart, i, closeStart, closeEnd, exactNames) {
			b[tickStart] = ' '
			b[closeStart] = ' '
		}
		i = closeEnd
	}
	return string(b)
}

func countLeadingChar(s string, ch byte) int {
	n := 0
	for n < len(s) && s[n] == ch {
		n++
	}
	return n
}

func stripInlineCodeSpans(s string) string {
	if !strings.ContainsRune(s, '`') {
		return s
	}
	b := []byte(s)
	n := len(b)
	for i := 0; i < n; {
		if b[i] != '`' {
			i++
			continue
		}
		tickStart := i
		for i < n && b[i] == '`' {
			i++
		}
		tickCount := i - tickStart
		// Search for matching closing sequence of exact tickCount backticks.
		closePos := -1
		for j := i; j < n; {
			if b[j] != '`' {
				j++
				continue
			}
			runStart := j
			for j < n && b[j] == '`' {
				j++
			}
			if j-runStart == tickCount {
				closePos = j
				break
			}
		}
		if closePos > tickStart {
			for k := tickStart; k < closePos; k++ {
				if b[k] != '\n' {
					b[k] = ' '
				}
			}
			i = closePos
		}
	}
	return string(b)
}

func isMentionWordByte(b byte) bool {
	return (b >= 'a' && b <= 'z') ||
		(b >= 'A' && b <= 'Z') ||
		(b >= '0' && b <= '9') ||
		b == '_'
}

// extractMentionedGroupMembers finds @Member mentions in a group reply after stripping
// fenced code blocks, Markdown quote lines, and inline code spans (while preserving standalone
// single-backtick `@ExactMember` handoffs that match a known group member name).
// Candidates are matched longest-name-first with byte-span consumption (preventing short
// prefix names from misfiring on longer names) and left-boundary checking (blocking emails).
func extractMentionedGroupMembers(replyText, senderID string, members []string, agents map[string]*AgentRecord) []string {
	type candidate struct {
		id   string
		name string
	}
	seenCand := make(map[string]struct{}, len(members))
	exactNames := make(map[string]struct{}, len(members))
	cands := make([]candidate, 0, len(members))
	for _, mid := range members {
		if mid == senderID {
			continue
		}
		if _, dup := seenCand[mid]; dup {
			continue
		}
		a, ok := agents[mid]
		if !ok || a == nil {
			continue
		}
		name := strings.TrimSpace(a.Name)
		if name == "" {
			continue
		}
		seenCand[mid] = struct{}{}
		cands = append(cands, candidate{id: mid, name: name})
		if !isBroadcastMentionAlias(name) {
			exactNames[name] = struct{}{}
		}
	}

	noFenceOrQuote := stripFencedAndQuotedMarkdown(replyText)
	unwrapped := unwrapExactBacktickMentions(noFenceOrQuote, exactNames)
	cleaned := stripInlineCodeSpans(unwrapped)
	if !strings.ContainsRune(cleaned, '@') {
		return nil
	}
	sort.Slice(cands, func(i, j int) bool {
		if len(cands[i].name) != len(cands[j].name) {
			return len(cands[i].name) > len(cands[j].name)
		}
		return cands[i].id < cands[j].id
	})

	consumed := make([]bool, len(cleaned))
	type matched struct {
		id  string
		pos int
	}
	var hits []matched

	for _, c := range cands {
		needle := "@" + c.name
		needleLen := len(needle)
		firstPos := -1
		offset := 0
		for offset < len(cleaned) {
			rel := strings.Index(cleaned[offset:], needle)
			if rel < 0 {
				break
			}
			idx := offset + rel
			offset = idx + 1
			if idx > 0 && isMentionWordByte(cleaned[idx-1]) {
				continue
			}
			overlapped := false
			for k := idx; k < idx+needleLen && k < len(consumed); k++ {
				if consumed[k] {
					overlapped = true
					break
				}
			}
			if overlapped {
				continue
			}
			for k := idx; k < idx+needleLen && k < len(consumed); k++ {
				consumed[k] = true
			}
			if firstPos < 0 {
				firstPos = idx
			}
		}
		if firstPos >= 0 {
			hits = append(hits, matched{id: c.id, pos: firstPos})
		}
	}

	sort.SliceStable(hits, func(i, j int) bool {
		return hits[i].pos < hits[j].pos
	})
	out := make([]string, len(hits))
	for i, h := range hits {
		out[i] = h.id
	}
	return out
}

// enqueueOrMergeRelayStep appends a handoff for targetAgentID, or merges into the existing
// queued entry for the same targetAgentID in-wave so duplicate pings coalesce into ONE turn.
func enqueueOrMergeRelayStep(queue []relayStep, targetAgentID, senderName, replyText string, hop int) []relayStep {
	return enqueueOrMergeRelayStepWithPerm(queue, targetAgentID, senderName, replyText, hop, "")
}

func enqueueOrMergeRelayStepWithPerm(queue []relayStep, targetAgentID, senderName, replyText string, hop int, chainMinPerm protocol.PermissionMode) []relayStep {
	cleanSender := strings.TrimSpace(senderName)
	if cleanSender == "" {
		cleanSender = "同事"
	}
	segment := fmt.Sprintf("来自 %s 的回复并 @ 了你：\n%s", cleanSender, replyText)
	for i := range queue {
		if queue[i].agentID == targetAgentID {
			if chainMinPerm != "" {
				queue[i].chainMinPerm = minPerm(queue[i].chainMinPerm, chainMinPerm)
			}
			if hop > queue[i].hop {
				queue[i].hop = hop
			}
			if !strings.Contains(queue[i].prompt, segment) {
				curRunes := utf8.RuneCountInString(queue[i].prompt)
				if curRunes < maxMergedRelayPromptRunes {
					combined := queue[i].prompt + "\n\n---\n" + segment
					if utf8.RuneCountInString(combined) > maxMergedRelayPromptRunes {
						combined = diagnostics.TruncateRunes(combined, maxMergedRelayPromptRunes)
					}
					queue[i].prompt = combined
				}
			}
			return queue
		}
	}
	return append(queue, relayStep{
		agentID:      targetAgentID,
		prompt:       fmt.Sprintf("上一位同事（%s）回复并 @ 了你：\n%s", cleanSender, replyText),
		hop:          hop,
		chainMinPerm: chainMinPerm,
	})
}

// buildRelayExcerpt produces a zero-LLM single-line summary excerpt (<= maxRunes) from a reply.
// It preserves filenames/commands inside inline backticks and skips pure section headers.
func buildRelayExcerpt(text string, maxRunes int) string {
	if maxRunes <= 0 {
		maxRunes = maxRelayExcerptRunes
	}
	cleaned := cleanRelayExcerptText(text)
	lines := strings.Split(cleaned, "\n")
	var firstHeaderFallback string
	for _, rawLine := range lines {
		trimmed := strings.TrimSpace(rawLine)
		if trimmed == "" || mdHorizontalRuleRe.MatchString(trimmed) || mdTableSepLineRe.MatchString(trimmed) {
			continue
		}
		norm := normalizeExcerptLine(trimmed)
		if norm == "" {
			continue
		}
		if isPureSectionHeaderLine(trimmed) {
			if firstHeaderFallback == "" {
				firstHeaderFallback = norm
			}
			continue
		}
		return diagnostics.TruncateRunes(norm, maxRunes)
	}
	if firstHeaderFallback != "" {
		return diagnostics.TruncateRunes(firstHeaderFallback, maxRunes)
	}
	fallback := normalizeExcerptLine(strings.ReplaceAll(text, "`", ""))
	return diagnostics.TruncateRunes(fallback, maxRunes)
}

func (o *Orchestrator) effectiveGroupRelayLimit(threadID string) int {
	if raw := strings.TrimSpace(os.Getenv("MUSEDESK_MAX_GROUP_RELAY_HOPS")); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n >= 0 {
			return n
		}
	}
	runRow, hasRun := o.getOrInitThreadRunRow(threadID)
	if hasRun && runRow.RunMode == storage.RunModeExecution {
		// Execution groups disable mid-run checkpoint pauses (governed by StallNoProgressTurns,
		// QuotaCircuitBreaker, and the 60-turn safety valve).
		return 0
	}
	o.mu.Lock()
	th := o.threads[threadID]
	var maxTurns int
	if th != nil {
		maxTurns = th.RelayMaxTurns
	}
	o.mu.Unlock()
	switch maxTurns {
	case protocol.UnlimitedGroupRelayTurns:
		return 0
	case protocol.ExtendedDiscussGroupRelayTurns:
		return protocol.ExtendedDiscussGroupRelayTurns
	default:
		// Legacy 8-turn groups seamlessly upgrade to 15 turns per US-03N1b so existing
		// discussion groups are never interrupted at 8 turns and stay aligned with UI selection.
		return DiscussionDefaultRelayTurns
	}
}

func (o *Orchestrator) clearRelayCheckpointLocked(th *ThreadRecord) bool {
	if th == nil || th.RelayCheckpoint == nil {
		return false
	}
	th.RelayCheckpoint = nil
	o.persistThreadLocked(th)
	return true
}

func (o *Orchestrator) broadcastRelayCheckpointUpdated(threadID string, cp *protocol.RelayCheckpoint) {
	var pub any
	if cp != nil {
		pub = cp.PublicView()
	} else {
		pub = nil
	}
	o.sendEnv("relay.checkpoint.updated", threadID, "", map[string]any{
		"threadId":   threadID,
		"checkpoint": pub,
	})
}

func (o *Orchestrator) dispatchChainWithCheckpoint(
	ctx context.Context,
	threadID string,
	initialQueue []relayStep,
	initialExecutedTurns int,
	roundLimit int,
	seedSummary []protocol.RelaySummaryItem,
	meta a2aTurnMeta,
) {
	queue := make([]relayStep, len(initialQueue))
	copy(queue, initialQueue)

	o.mu.Lock()
	th := o.threads[threadID]
	isFreeGroup := th != nil && th.Type == "group" && th.Workflow == nil
	o.mu.Unlock()

	runRow, hasRun := o.getOrInitThreadRunRow(threadID)
	isExecutionMode := hasRun && runRow.RunMode == storage.RunModeExecution
	if roundLimit < 0 {
		roundLimit = o.effectiveGroupRelayLimit(threadID)
	}
	executedTurns := initialExecutedTurns
	var lastSpeakerID, lastSpeakerName, lastReplyText string
	var lastTurnEnd string
	var lastCompleted bool
	var anyProgress bool

	// Rolling summary ordered by most recent speakers (up to 5 items).
	summaryList := make([]protocol.RelaySummaryItem, 0, maxRelaySummaryItems)
	for _, s := range seedSummary {
		if strings.TrimSpace(s.AgentID) != "" && strings.TrimSpace(s.Excerpt) != "" {
			summaryList = append(summaryList, s)
		}
	}
	if len(summaryList) > maxRelaySummaryItems {
		summaryList = summaryList[len(summaryList)-maxRelaySummaryItems:]
	}
	recordSummary := func(agentID, agentName, replyText string) {
		excerpt := buildRelayExcerpt(replyText, maxRelayExcerptRunes)
		if excerpt == "" {
			return
		}
		if strings.TrimSpace(agentName) == "" {
			agentName = agentID
		}
		filtered := make([]protocol.RelaySummaryItem, 0, maxRelaySummaryItems)
		for _, item := range summaryList {
			if item.AgentID != agentID {
				filtered = append(filtered, item)
			}
		}
		filtered = append(filtered, protocol.RelaySummaryItem{
			AgentID:   agentID,
			AgentName: agentName,
			Excerpt:   excerpt,
		})
		if len(filtered) > maxRelaySummaryItems {
			filtered = filtered[len(filtered)-maxRelaySummaryItems:]
		}
		summaryList = filtered
	}

	for len(queue) > 0 {
		if ctx.Err() != nil {
			return
		}
		if isFreeGroup && (isExecutionMode || roundLimit == 0) && executedTurns >= ExecutionSafetyValveTurns {
			reason := fmt.Sprintf("单任务连续执行已达 %d 轮安全阀上限，已自动暂停防暗循环。", ExecutionSafetyValveTurns)
			o.finalizeThreadRunIfNotShutdown(ctx, threadID, storage.RunStatusStalled, reason)
			o.sendEnv(protocol.EnvelopeTypeAgentEvent, threadID, "", map[string]any{
				"kind": protocol.EventKindError, "code": protocol.CodeRuntimeSafetyValve, "message": reason,
			})
			return
		}
		if isFreeGroup && !isExecutionMode && roundLimit > 0 && executedTurns >= roundLimit {
			o.pauseFreeGroupAtCheckpoint(threadID, queue, roundLimit, executedTurns, summaryList)
			return
		}

		step := queue[0]
		queue = queue[1:]

		if st, cooling := o.checkAgentQuotaCooldown(step.agentID); cooling {
			o.emitQuotaBlockedNotice(threadID, step.agentID, st.Engine, st)
			if isFreeGroup {
				o.finalizeThreadRunIfNotShutdown(ctx, threadID, storage.RunStatusStalled, formatQuotaCooldownNotice(st, o.getQuotaBreaker().now()))
			}
			return
		}

		stepMeta := meta
		stepMeta.GroupRelayHop = step.hop
		if step.chainMinPerm != "" {
			stepMeta.ChainMinPerm = minPerm(stepMeta.ChainMinPerm, step.chainMinPerm)
		}
		replyText, madeProgress := o.runAgentTurnWithProgress(ctx, threadID, step.agentID, step.prompt, step.attachments, step.citedSessionIDs, stepMeta)
		if replyText == "" || ctx.Err() != nil {
			continue
		}
		executedTurns++
		postPerm := o.effectiveStepChainMinPerm(stepMeta, step.agentID)

		o.mu.Lock()
		senderName := step.agentID
		if a, ok := o.agents[step.agentID]; ok && a != nil && strings.TrimSpace(a.Name) != "" {
			senderName = strings.TrimSpace(a.Name)
		}
		curTh := o.threads[threadID]
		var next []string
		if curTh != nil && curTh.Type == "group" {
			next = extractMentionedGroupMembers(replyText, step.agentID, curTh.Members, o.agents)
		}
		o.mu.Unlock()

		recordSummary(step.agentID, senderName, replyText)
		lastSpeakerID = step.agentID
		lastSpeakerName = senderName
		lastReplyText = replyText
		lastTurnEnd = parseTurnEndSignal(replyText)
		lastCompleted = hasCompletionMarker(replyText)

		if lastCompleted || lastTurnEnd == "done" {
			o.finalizeThreadRunIfNotShutdown(ctx, threadID, storage.RunStatusCompleted, "")
			return
		}
		if lastTurnEnd == "await_user" {
			o.finalizeThreadRunIfNotShutdown(ctx, threadID, storage.RunStatusAwaitingApproval, "等待用户确认或补充指示")
			return
		}
		if madeProgress {
			anyProgress = true
		}
		if isFreeGroup && isExecutionMode {
			if madeProgress {
				_ = o.recordThreadRunProgress(threadID, true)
			} else if (!meta.IsWatchdogNudge || executedTurns != 1) && o.recordThreadRunProgress(threadID, false) >= StallNoProgressTurns {
				reason := fmt.Sprintf("连续 %d 轮无实质推进（无文件改动/工具交付/阶段跃迁），已自动暂停等待介入。", StallNoProgressTurns)
				o.finalizeThreadRunIfNotShutdown(ctx, threadID, storage.RunStatusStalled, reason)
				o.sendEnv(protocol.EnvelopeTypeAgentEvent, threadID, "", map[string]any{
					"kind": protocol.EventKindError, "code": protocol.CodeRuntimeStalled, "message": reason,
				})
				return
			}
		}
		if len(next) > 0 {
			for _, mid := range next {
				queue = enqueueOrMergeRelayStepWithPerm(queue, mid, senderName, replyText, step.hop+1, postPerm)
			}
		}
	}

	if ctx.Err() != nil {
		return
	}
	if meta.IsWatchdogNudge && !anyProgress && lastTurnEnd == "" && !lastCompleted {
		o.clearActiveTurnPreserveRunning(threadID)
		return
	}
	o.finalizeOrThrowbackChain(ctx, threadID, isFreeGroup, lastSpeakerID, lastSpeakerName, lastReplyText, executedTurns, roundLimit, summaryList, meta)
}

func (o *Orchestrator) pauseFreeGroupAtCheckpoint(threadID string, queue []relayStep, roundLimit, executedTurns int, summaryList []protocol.RelaySummaryItem) {
	pendingSteps := make([]protocol.RelayPendingStep, 0, len(queue))
	pendingNames := make([]string, 0, len(queue))
	seenPendingName := map[string]bool{}
	o.mu.Lock()
	for _, st := range queue {
		pendingSteps = append(pendingSteps, protocol.RelayPendingStep{AgentID: st.agentID, Prompt: st.prompt, Hop: st.hop, ChainMinPerm: st.chainMinPerm})
		name := st.agentID
		if a, ok := o.agents[st.agentID]; ok && a != nil && strings.TrimSpace(a.Name) != "" {
			name = strings.TrimSpace(a.Name)
		}
		if !seenPendingName[name] {
			seenPendingName[name] = true
			pendingNames = append(pendingNames, name)
		}
	}
	cp := &protocol.RelayCheckpoint{
		Status:            protocol.RelayCheckpointPaused,
		RoundLimit:        roundLimit,
		ExecutedTurns:     executedTurns,
		NextContinueBonus: protocol.DefaultRelayContinueBonus,
		PendingQueue:      pendingSteps,
		PendingAgentNames: pendingNames,
		SummaryItems:      append([]protocol.RelaySummaryItem(nil), summaryList...),
		PausedAt:          time.Now().UnixMilli(),
	}
	if curTh, ok := o.threads[threadID]; ok && curTh != nil {
		curTh.RelayCheckpoint = cp
		o.persistThreadLocked(curTh)
	}
	o.mu.Unlock()

	o.broadcastRelayCheckpointUpdated(threadID, cp)
	o.finalizeThreadRunIfNotShutdown(context.Background(), threadID, storage.RunStatusAwaitingApproval, fmt.Sprintf("讨论已执行 %d 轮并暂停等待确认", executedTurns))
	o.sendEnv(protocol.EnvelopeTypeAgentEvent, threadID, "", map[string]any{
		"kind":    protocol.EventKindError,
		"code":    protocol.CodeRelayLimitReached,
		"message": fmt.Sprintf("群聊自动接力已执行 %d 轮并暂停，等待你确认是否继续。", executedTurns),
	})
}

func (o *Orchestrator) finalizeOrThrowbackChain(
	ctx context.Context,
	threadID string,
	isFreeGroup bool,
	lastSpeakerID, lastSpeakerName, lastReplyText string,
	executedTurns, roundLimit int,
	summaryList []protocol.RelaySummaryItem,
	meta a2aTurnMeta,
) {
	if isFreeGroup && lastSpeakerID != "" {
		o.mu.Lock()
		th := o.threads[threadID]
		leadID := ""
		if th != nil && th.LeadAgentID != "" && o.agents[th.LeadAgentID] != nil {
			leadID = th.LeadAgentID
		}
		o.mu.Unlock()
		if leadID != "" && lastSpeakerID != leadID && meta.BrokenChainNudges < MaxBrokenChainNudges {
			o.scheduleBrokenChainThrowback(threadID, leadID, lastSpeakerName, lastReplyText, executedTurns, roundLimit, summaryList, meta.BrokenChainNudges)
			return
		}
	}
	o.finalizeThreadRunIfNotShutdown(ctx, threadID, storage.RunStatusIdle, "")
	if isFreeGroup && executedTurns >= 2 && strings.TrimSpace(lastReplyText) != "" && ctx.Err() == nil && !o.isTargetThreadUserStopped(threadID) {
		o.sendEnv(protocol.EnvelopeTypeAgentEvent, threadID, lastSpeakerID, map[string]any{
			"kind":          protocol.EventKindGroupConcluded,
			"code":          protocol.CodeGroupConcluded,
			"summary":       lastReplyText,
			"executedTurns": executedTurns,
		})
	}
}

// HandleRelayCheckpointAction handles user "continue" or "stop" decisions on a paused free-group checkpoint.
// Atomically clears and persists the checkpoint first so duplicate clicks are strictly idempotent.
func (o *Orchestrator) HandleRelayCheckpointAction(ctx context.Context, threadID, action string) {
	threadID = strings.TrimSpace(threadID)
	action = strings.ToLower(strings.TrimSpace(action))
	if threadID == "" || (action != "continue" && action != "stop") {
		return
	}

	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok || th == nil || th.Type != "group" || th.Workflow != nil || th.RelayCheckpoint == nil || th.RelayCheckpoint.Status != protocol.RelayCheckpointPaused {
		o.mu.Unlock()
		return
	}
	cp := protocol.CloneRelayCheckpoint(th.RelayCheckpoint)
	th.RelayCheckpoint = nil
	o.persistThreadLocked(th)

	var validSteps []relayStep
	if action == "continue" && cp != nil {
		memberSet := make(map[string]bool, len(th.Members))
		for _, m := range th.Members {
			memberSet[m] = true
		}
		for _, ps := range cp.PendingQueue {
			if memberSet[ps.AgentID] && o.agents[ps.AgentID] != nil {
				stepHop := ps.Hop
				if stepHop == 0 && ps.ChainMinPerm != "" {
					stepHop = 1
				}
				validSteps = append(validSteps, relayStep{
					agentID:      ps.AgentID,
					prompt:       ps.Prompt,
					hop:          stepHop,
					chainMinPerm: ps.ChainMinPerm,
				})
			}
		}
	}
	o.mu.Unlock()

	o.broadcastRelayCheckpointUpdated(threadID, nil)
	if action == "stop" {
		o.persistUserStopped(threadID, "用户已停止继续讨论")
		return
	}
	o.clearUserStoppedLatch(threadID)
	if len(validSteps) == 0 {
		o.finalizeThreadRunIfNotShutdown(ctx, threadID, storage.RunStatusIdle, "")
		return
	}
	o.startResumedRelayWorker(ctx, threadID, cp, validSteps)
}

func (o *Orchestrator) startResumedRelayWorker(ctx context.Context, threadID string, cp *protocol.RelayCheckpoint, steps []relayStep) {
	o.queueMu.Lock()
	if o.queues == nil {
		o.queues = map[string]*threadQueue{}
	}
	q := o.queues[threadID]
	if q == nil {
		q = &threadQueue{}
		o.queues[threadID] = q
	}
	if q.running {
		o.queueMu.Unlock()
		return
	}
	q.running = true
	o.queueMu.Unlock()

	bonus := protocol.DefaultRelayContinueBonus
	if cp != nil && cp.NextContinueBonus > 0 {
		bonus = cp.NextContinueBonus
	}
	initialExecuted := 0
	var seedSummary []protocol.RelaySummaryItem
	if cp != nil {
		initialExecuted = cp.ExecutedTurns
		seedSummary = cp.SummaryItems
	}
	nextLimit := initialExecuted + bonus
	if raw := strings.TrimSpace(os.Getenv("MUSEDESK_MAX_GROUP_RELAY_HOPS")); raw == "0" {
		nextLimit = 0
	}

	if !o.spawnBG(func() {
		runCtx, cancelBase := o.withBaseContext(ctx)
		defer cancelBase()
		thMu := o.getThreadTurnMutex(threadID)
		thMu.Lock()
		turnCtx, cancel := context.WithCancel(runCtx)
		gen := o.setTurnCancel(threadID, cancel)
		o.dispatchChainWithCheckpoint(turnCtx, threadID, steps, initialExecuted, nextLimit, seedSummary, a2aTurnMeta{TriggerMode: "user"})
		cancel()
		o.clearTurnCancelIfMatch(threadID, gen)
		thMu.Unlock()

		o.drainPendingQueueTail(runCtx, threadID)
	}) {
		o.queueMu.Lock()
		q.running = false
		o.queueMu.Unlock()
	}
}

// SetGroupRelayLimit switches a free group's relay checkpoint threshold between
// 15 (default discussion), 30 (extended), or -1 (unlimited / no per-turn pause).
// Legacy client requests passing 8 are normalized to 15 so no group gets trapped at 8 turns.
func (o *Orchestrator) SetGroupRelayLimit(threadID string, maxTurns int) error {
	threadID = strings.TrimSpace(threadID)
	if threadID == "" {
		return fmt.Errorf("threadId required")
	}
	if maxTurns == protocol.DefaultGroupRelayTurns {
		maxTurns = protocol.DeepDiscussGroupRelayTurns
	}
	if maxTurns != protocol.DeepDiscussGroupRelayTurns &&
		maxTurns != protocol.ExtendedDiscussGroupRelayTurns &&
		maxTurns != protocol.UnlimitedGroupRelayTurns {
		return fmt.Errorf("invalid relay max turns: %d (must be 15, 30, or -1)", maxTurns)
	}
	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok || th == nil || th.Type != "group" || th.Workflow != nil {
		o.mu.Unlock()
		return fmt.Errorf("free group %s not found", threadID)
	}
	th.RelayMaxTurns = maxTurns
	o.persistThreadLocked(th)
	o.mu.Unlock()

	o.MarkSyncDirty()
	o.sendEnv("group.relayLimit.updated", threadID, "", map[string]any{
		"threadId":      threadID,
		"relayMaxTurns": maxTurns,
	})
	return nil
}

// --- Module B Helpers: Per-thread workflow command lock, guarded turnCancels, & Agent status ref-counting ---

func (o *Orchestrator) workflowCmdLock(threadID string) *sync.Mutex {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.workflowCmdMu == nil {
		o.workflowCmdMu = map[string]*sync.Mutex{}
	}
	m, ok := o.workflowCmdMu[threadID]
	if !ok {
		m = &sync.Mutex{}
		o.workflowCmdMu[threadID] = m
	}
	return m
}

func (o *Orchestrator) setTurnCancel(threadID string, cancel context.CancelFunc) uint64 {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.turnCancels == nil {
		o.turnCancels = map[string]context.CancelFunc{}
	}
	if o.turnCancelGen == nil {
		o.turnCancelGen = map[string]uint64{}
	}
	o.turnCancelGen[threadID]++
	gen := o.turnCancelGen[threadID]
	o.turnCancels[threadID] = cancel
	return gen
}

func (o *Orchestrator) clearTurnCancelIfMatch(threadID string, gen uint64) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.turnCancelGen != nil && o.turnCancelGen[threadID] == gen {
		delete(o.turnCancels, threadID)
	}
}

func (o *Orchestrator) beginAgentTurnLocked(agentID, threadID string) {
	a, ok := o.agents[agentID]
	if !ok || a == nil {
		return
	}
	a.activeTurnCount++
	if a.activeByThread == nil {
		a.activeByThread = map[string]int{}
	}
	a.activeByThread[threadID]++
	o.recomputeAgentStatusLocked(agentID)
}

func (o *Orchestrator) endAgentTurnLocked(agentID, threadID string) {
	a, ok := o.agents[agentID]
	if !ok || a == nil {
		return
	}
	if a.activeTurnCount > 0 {
		a.activeTurnCount--
	}
	if a.activeByThread != nil {
		if c := a.activeByThread[threadID]; c > 1 {
			a.activeByThread[threadID] = c - 1
		} else {
			delete(a.activeByThread, threadID)
		}
	}
	o.recomputeAgentStatusLocked(agentID)
}

func (o *Orchestrator) hasPendingPermForAgentLocked(agentID, excludeThreadID string) bool {
	if agentID == "" {
		return false
	}
	for reqID, aid := range o.permAgentIndex {
		if aid != agentID {
			continue
		}
		if excludeThreadID == "" {
			return true
		}
		sess := o.permIndex[reqID]
		if sess == nil {
			continue
		}
		// Check whether sess belongs to excludeThreadID
		belongsExcluded := false
		if as := o.sessions[excludeThreadID+":"+agentID]; as != nil && as.sess == sess {
			belongsExcluded = true
		}
		if !belongsExcluded {
			return true
		}
	}
	for _, p := range o.relayPendingPerms {
		if p != nil && p.CallerAgentID == agentID && (excludeThreadID == "" || p.CallerThreadID != excludeThreadID) {
			return true
		}
	}
	for _, p := range o.adminPendingPerms {
		if p != nil && p.CallerAgentID == agentID && (excludeThreadID == "" || p.CallerThreadID != excludeThreadID) {
			return true
		}
	}
	return false
}

func (o *Orchestrator) recomputeAgentStatusLocked(agentID string) {
	a, ok := o.agents[agentID]
	if !ok || a == nil {
		return
	}
	if o.hasPendingPermForAgentLocked(agentID, "") {
		a.Status = "waiting"
		return
	}
	if a.activeTurnCount > 0 {
		a.Status = "working"
		return
	}
	a.Status = "idle"
}

// --- Module C Helpers: Idle Session TTL Reaper ---

func effectiveSessionIdleTTL() time.Duration {
	raw := strings.TrimSpace(os.Getenv("MUSEDESK_SESSION_IDLE_TTL"))
	if raw == "" {
		return defaultSessionIdleTTL
	}
	if raw == "0" {
		return 0
	}
	if d, err := time.ParseDuration(raw); err == nil && d >= 0 {
		return d
	}
	return defaultSessionIdleTTL
}

func computeSessionSweepInterval(idleTTL time.Duration) time.Duration {
	if idleTTL <= 0 {
		return maxSessionSweepInterval
	}
	interval := idleTTL / 3
	if interval < minSessionSweepInterval {
		interval = minSessionSweepInterval
	}
	if interval > maxSessionSweepInterval {
		interval = maxSessionSweepInterval
	}
	return interval
}

func (o *Orchestrator) hasPendingPermissionForSessionLocked(as *activeSession) bool {
	if as == nil {
		return false
	}
	for _, sess := range o.permIndex {
		if sess == as.sess {
			return true
		}
	}
	for _, p := range o.relayPendingPerms {
		if p != nil && p.CallerThreadID == as.threadID {
			return true
		}
	}
	for _, p := range o.adminPendingPerms {
		if p != nil && p.CallerThreadID == as.threadID {
			return true
		}
	}
	return false
}

func (o *Orchestrator) sweepIdleSessions(idleTTL time.Duration) int {
	now := time.Now()
	var toClose []driver.EngineSession
	evictedAlive := 0

	o.mu.Lock()
	for k, as := range o.sessions {
		if as == nil || as.sess == nil {
			delete(o.sessions, k)
			continue
		}
		if as.inFlight > 0 {
			continue
		}
		if o.hasPendingPermissionForSessionLocked(as) {
			continue
		}
		alive := as.sess.Alive()
		if !alive || (idleTTL > 0 && now.Sub(as.lastUsedAt) >= idleTTL) {
			delete(o.sessions, k)
			toClose = append(toClose, as.sess)
			if alive {
				evictedAlive++
			}
		}
	}
	o.mu.Unlock()

	if evictedAlive > 0 {
		o.evictedIdleSessions.Add(int64(evictedAlive))
	}
	for _, sess := range toClose {
		_ = sess.Close()
	}
	return len(toClose)
}

func (o *Orchestrator) runSessionIdleReaper(idleTTL, sweepInterval time.Duration) {
	defer close(o.reaperDone)
	ticker := time.NewTicker(sweepInterval)
	defer ticker.Stop()
	for {
		select {
		case <-o.baseCtx.Done():
			return
		case <-ticker.C:
			o.sweepIdleSessions(idleTTL)
		}
	}
}

// --- Module D Helpers: Live Node Diagnostics Builder & WS Handler ---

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

func (o *Orchestrator) BuildDiagnosticsReport(source string) *diagnostics.Report {
	if strings.TrimSpace(source) == "" {
		source = "node_live"
	}

	o.mu.Lock()
	nodeVer := o.nodeVersion
	if nodeVer == "" {
		nodeVer = "dev"
	}
	uptimeSec := int64(time.Since(o.startedAt).Seconds())
	if uptimeSec < 0 {
		uptimeSec = 0
	}
	serverURL := o.syncServerURL
	agentCount := len(o.agents)
	threadCount := len(o.threads)
	activeSessionCount := len(o.sessions)
	activeWorkflowCount := 0
	pausedCheckpoints := 0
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
	cachedEngines := append([]protocol.EngineStatus(nil), o.lastEngines...)
	engStore := o.engineStore
	dataDir := o.dataDir
	o.mu.Unlock()

	// Build engine diagnostics list without touching raw API keys or env values.
	engineMap := map[string]diagnostics.EngineItem{}
	var engineOrder []string
	upsert := func(item diagnostics.EngineItem) {
		if _, exists := engineMap[item.ID]; !exists {
			engineOrder = append(engineOrder, item.ID)
		}
		engineMap[item.ID] = item
	}

	for _, st := range cachedEngines {
		kind := string(st.Kind)
		if kind == "" {
			kind = string(protocol.EngineKindBuiltinCLI)
		}
		ver := ""
		if st.Version != nil {
			ver = strings.TrimSpace(*st.Version)
		}
		enabled := true
		if st.Enabled != nil {
			enabled = *st.Enabled
		}
		ready := st.Installed && st.LoggedIn && enabled
		upsert(diagnostics.EngineItem{
			ID:          string(st.Engine),
			DisplayName: st.DisplayName,
			Kind:        kind,
			Installed:   st.Installed,
			Ready:       ready,
			Enabled:     enabled,
			Version:     ver,
			Model:       st.Model,
		})
	}

	var extraSecrets []string
	if engStore != nil {
		if ef, err := engStore.Load(); err == nil && ef != nil {
			for _, raw := range ef.Engines {
				if strings.TrimSpace(raw.APIKey) != "" {
					extraSecrets = append(extraSecrets, strings.TrimSpace(raw.APIKey))
				}
				for _, v := range raw.Env {
					if strings.TrimSpace(v) != "" {
						extraSecrets = append(extraSecrets, strings.TrimSpace(v))
					}
				}
				pub := raw.ToPublic()
				existing, exists := engineMap[pub.ID]
				item := existing
				if !exists {
					item = diagnostics.EngineItem{
						ID:          pub.ID,
						DisplayName: pub.DisplayName,
						Kind:        string(pub.Kind),
						Enabled:     pub.Enabled,
						Model:       pub.Model,
					}
				} else {
					item.DisplayName = pub.DisplayName
					item.Kind = string(pub.Kind)
					item.Enabled = pub.Enabled
					if pub.Model != "" {
						item.Model = pub.Model
					}
				}
				if pub.Kind == protocol.EngineKindAPIOpenAI || pub.Kind == protocol.EngineKindAPIAnthropic {
					item.Installed = true
					if pub.HasAPIKey {
						item.APIKeyStatus = "configured"
					} else {
						item.APIKeyStatus = "none"
					}
					item.Ready = pub.Enabled && pub.HasAPIKey && !pub.EnvVarMissing
				} else if pub.Kind == protocol.EngineKindClaudeCompat {
					if pub.HasAPIKey {
						item.APIKeyStatus = "configured"
					} else {
						item.APIKeyStatus = "none"
					}
					if !exists {
						item.Installed = pub.Installed != nil && *pub.Installed
						item.Ready = pub.Enabled && item.Installed && pub.HasAPIKey && !pub.EnvVarMissing
					}
				} else if pub.Kind == protocol.EngineKindPluginCLI {
					item.EnvKeyCount = len(pub.EnvKeys)
					if !exists {
						item.Installed = pub.Installed != nil && *pub.Installed
						item.Ready = pub.Enabled && item.Installed && !pub.EnvVarMissing
					}
				}
				upsert(item)
			}
		}
	}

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
	body := map[string]any{
		"ok":     true,
		"report": rep,
	}
	if strings.TrimSpace(requestID) != "" {
		body["requestId"] = strings.TrimSpace(requestID)
	}
	o.sendEnv("host.diagnostics.result", "", "", body)
}
