package orchestrator

import (
	"fmt"
	"regexp"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/diagnostics"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

var (
	mdHeadingPrefixRe  = regexp.MustCompile(`^#{1,6}\s+`)
	mdListPrefixRe     = regexp.MustCompile(`^([-*+]|\d+[.)])\s+`)
	mdTableSepLineRe   = regexp.MustCompile(`^\s*\|?[\s:-]+\|[\s|:-]*$`)
	mdHorizontalRuleRe = regexp.MustCompile(`^\s*([-*_]\s*){3,}$`)
)

func stripFencedAndQuotedMarkdown(raw string) string {
	if raw == "" {
		return ""
	}
	lines := strings.Split(raw, "\n")
	inFence, fenceLen := false, 0
	var fenceChar byte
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
			inFence, fenceChar, fenceLen = true, '`', n
			lines[i] = strings.Repeat(" ", len(line))
		} else if n := countLeadingChar(trimmed, '~'); n >= 3 {
			inFence, fenceChar, fenceLen = true, '~', n
			lines[i] = strings.Repeat(" ", len(line))
		} else if strings.HasPrefix(trimmed, ">") {
			lines[i] = strings.Repeat(" ", len(line))
		}
	}
	return strings.Join(lines, "\n")
}

func stripNonMentionMarkdown(raw string) string {
	return stripInlineCodeSpans(stripFencedAndQuotedMarkdown(raw))
}

func isBroadcastMentionAlias(name string) bool {
	s := strings.ToLower(strings.TrimSpace(name))
	return s == "全体成员" || s == "所有人" || s == "all" || s == "everyone" || s == "here"
}

func findClosingBacktickRun(b []byte, start, tickCount int) (int, int) {
	for j := start; j < len(b); {
		if b[j] != '`' {
			j++
			continue
		}
		runStart := j
		for j < len(b) && b[j] == '`' {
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
	if (tickStart > 0 && isMentionWordByte(b[tickStart-1])) || (closeEnd < len(b) && isMentionWordByte(b[closeEnd])) {
		return false
	}
	inner := string(b[contentStart+1 : closeStart])
	if strings.ContainsAny(inner, "\r\n") || isBroadcastMentionAlias(inner) {
		return false
	}
	_, ok := exactNames[inner]
	return ok
}

func unwrapExactBacktickMentions(s string, exactNames map[string]struct{}) string {
	if len(exactNames) == 0 || !strings.ContainsRune(s, '`') {
		return s
	}
	b := []byte(s)
	for i := 0; i < len(b); {
		if b[i] != '`' {
			i++
			continue
		}
		tickStart := i
		for i < len(b) && b[i] == '`' {
			i++
		}
		closeStart, closeEnd := findClosingBacktickRun(b, i, i-tickStart)
		if closeStart < 0 {
			continue
		}
		if i-tickStart == 1 && canUnwrapExactBacktickMention(b, tickStart, i, closeStart, closeEnd, exactNames) {
			b[tickStart], b[closeStart] = ' ', ' '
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
	for i := 0; i < len(b); {
		if b[i] != '`' {
			i++
			continue
		}
		tickStart := i
		for i < len(b) && b[i] == '`' {
			i++
		}
		if _, closeEnd := findClosingBacktickRun(b, i, i-tickStart); closeEnd > tickStart {
			for k := tickStart; k < closeEnd; k++ {
				if b[k] != '\n' {
					b[k] = ' '
				}
			}
			i = closeEnd
		}
	}
	return string(b)
}

func isMentionWordByte(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9') || b == '_'
}

func filterRelayMentionCandidates(senderID string, members []string, agents map[string]*AgentRecord) ([]mentionCandidate, map[string]struct{}) {
	all := collectMentionCandidates(members, agents)
	cands := make([]mentionCandidate, 0, len(all))
	exactNames := make(map[string]struct{}, len(all))
	for _, c := range all {
		if c.id == senderID {
			continue
		}
		cands = append(cands, c)
		if !isBroadcastMentionAlias(c.name) {
			exactNames[c.name] = struct{}{}
		}
	}
	sort.Slice(cands, func(i, j int) bool {
		if len(cands[i].name) != len(cands[j].name) {
			return len(cands[i].name) > len(cands[j].name)
		}
		return cands[i].id < cands[j].id
	})
	return cands, exactNames
}

func findMentionMatches(cleaned string, cands []mentionCandidate) []string {
	consumed := make([]bool, len(cleaned))
	type matched struct {
		id  string
		pos int
	}
	var hits []matched
	for _, c := range cands {
		needle, firstPos := "@"+c.name, -1
		for offset := 0; offset < len(cleaned); {
			rel := strings.Index(cleaned[offset:], needle)
			if rel < 0 {
				break
			}
			idx := offset + rel
			offset = idx + 1
			if (idx > 0 && isMentionWordByte(cleaned[idx-1])) || !markSpanIfFree(consumed, idx, idx+len(needle)) {
				continue
			}
			if firstPos < 0 {
				firstPos = idx
			}
		}
		if firstPos >= 0 {
			hits = append(hits, matched{id: c.id, pos: firstPos})
		}
	}
	sort.SliceStable(hits, func(i, j int) bool { return hits[i].pos < hits[j].pos })
	out := make([]string, len(hits))
	for i, h := range hits {
		out[i] = h.id
	}
	return out
}

func extractMentionedGroupMembers(replyText, senderID string, members []string, agents map[string]*AgentRecord) []string {
	cands, exactNames := filterRelayMentionCandidates(senderID, members, agents)
	cleaned := stripInlineCodeSpans(unwrapExactBacktickMentions(stripFencedAndQuotedMarkdown(replyText), exactNames))
	if !strings.ContainsRune(cleaned, '@') {
		return nil
	}
	return findMentionMatches(cleaned, cands)
}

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
		if queue[i].agentID != targetAgentID {
			continue
		}
		if chainMinPerm != "" {
			queue[i].chainMinPerm = minPerm(queue[i].chainMinPerm, chainMinPerm)
		}
		if hop > queue[i].hop {
			queue[i].hop = hop
		}
		if !strings.Contains(queue[i].prompt, segment) && utf8.RuneCountInString(queue[i].prompt) < maxMergedRelayPromptRunes {
			combined := queue[i].prompt + "\n\n---\n" + segment
			if utf8.RuneCountInString(combined) > maxMergedRelayPromptRunes {
				combined = diagnostics.TruncateRunes(combined, maxMergedRelayPromptRunes)
			}
			queue[i].prompt = combined
		}
		return queue
	}
	return append(queue, relayStep{
		agentID: targetAgentID, prompt: fmt.Sprintf("上一位同事（%s）回复并 @ 了你：\n%s", cleanSender, replyText),
		hop: hop, chainMinPerm: chainMinPerm,
	})
}

func seedRelaySummary(seed []protocol.RelaySummaryItem) []protocol.RelaySummaryItem {
	out := make([]protocol.RelaySummaryItem, 0, maxRelaySummaryItems)
	for _, s := range seed {
		if strings.TrimSpace(s.AgentID) != "" && strings.TrimSpace(s.Excerpt) != "" {
			out = append(out, s)
		}
	}
	if len(out) > maxRelaySummaryItems {
		return out[len(out)-maxRelaySummaryItems:]
	}
	return out
}

func recordRelaySummaryItem(summaryList []protocol.RelaySummaryItem, agentID, agentName, replyText string) []protocol.RelaySummaryItem {
	excerpt := buildRelayExcerpt(replyText, maxRelayExcerptRunes)
	if excerpt == "" {
		return summaryList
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
	filtered = append(filtered, protocol.RelaySummaryItem{AgentID: agentID, AgentName: agentName, Excerpt: excerpt})
	if len(filtered) > maxRelaySummaryItems {
		return filtered[len(filtered)-maxRelaySummaryItems:]
	}
	return filtered
}

func buildRelayExcerpt(text string, maxRunes int) string {
	if maxRunes <= 0 {
		maxRunes = maxRelayExcerptRunes
	}
	var firstHeaderFallback string
	for _, rawLine := range strings.Split(cleanRelayExcerptText(text), "\n") {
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
	return diagnostics.TruncateRunes(normalizeExcerptLine(strings.ReplaceAll(text, "`", "")), maxRunes)
}
