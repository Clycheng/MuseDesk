package channel

import (
	"fmt"
	"net/url"
	"regexp"
	"strings"
	"sync/atomic"
	"unicode/utf8"
)

const (
	DetailsMarker, defaultWebURL     = "<!--MUSEDESK_DETAILS-->", "https://musedesk.cc"
	maxCachedDetails, moreChunkRunes = 200, 3200
)

// MessageDetailsSplit holds the summary/details split and hidden risk scan result.
type MessageDetailsSplit struct {
	Summary, Details string
	HasDetails       bool
	DetailRuneCount  int
	HiddenRiskHits   []string
}

type detailsCacheEntry struct {
	details string
	seq     uint64
}

var (
	detailsCacheSeq atomic.Uint64
	fenceOpenRe     = regexp.MustCompile("^\\s*(`{3,}|~{3,})")
	fenceAnyLineRe  = regexp.MustCompile("(?m)^\\s*(?:`{3,}|~{3,})")
	hrLineRe        = regexp.MustCompile(`^\s*(?:---+|\*\*\*+|___+)\s*$`)
	headingLineRe   = regexp.MustCompile(`^\s*#{2,4}\s+\S`)
	tableRowRe      = regexp.MustCompile(`^\s*\|.*\|\s*$`)
	tableSepRe      = regexp.MustCompile(`(?m)^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$`)
	inlineCodeRe    = regexp.MustCompile("`[^`\\n]+`")
	benignPhraseRe  = regexp.MustCompile(`(?i)(?:\b0|零|无|没有|未发现|不存在)\s*(?:个|项|条|处)?\s*(?:errors?|warnings?|failures?|blockers?|告警|阻断|打回|风险|报错|失败|亏损|反对|P0|P1)|\b(?:no|zero|0)\s+(?:errors?|warnings?|failures?|blockers?|risks?)\b|(?:不|未|勿|严禁|禁止|免于)\s*(?:阻断|打回|失败|报错|删除|亏损)`)
	riskLabels      = []string{"BLOCKED", "P0", "P1", "FAIL", "阻断", "打回", "反对", "风险", "亏损", "报错", "失败", "删除"}
	enRiskRes       = map[string]*regexp.Regexp{"BLOCKED": regexp.MustCompile(`(?i)\bBLOCKED\b`), "P0": regexp.MustCompile(`(?i)\bP0\b`), "P1": regexp.MustCompile(`(?i)\bP1\b`), "FAIL": regexp.MustCompile(`(?i)\bFAIL(?:ED)?\b`)}
	webSchemeMap    = map[string]string{"http": "http", "https": "https", "ws": "http", "wss": "https"}
)

func scanOutsideFences(lines []string) (outside []string, markerIdx int) {
	markerIdx, fenceChar, fenceLen := -1, "", 0
	for i, line := range lines {
		if fenceChar == "" {
			if m := fenceOpenRe.FindStringSubmatch(line); len(m) > 1 {
				fenceChar, fenceLen = m[1][:1], len(m[1])
				continue
			}
			if markerIdx < 0 && strings.TrimSpace(line) == DetailsMarker {
				markerIdx = i
			}
			outside = append(outside, line)
		} else if t := strings.TrimSpace(line); len(t) >= fenceLen && strings.Trim(t, fenceChar) == "" {
			fenceChar, fenceLen = "", 0
		}
	}
	return outside, markerIdx
}

func scanHiddenDetailRisks(summary, details string) []string {
	clean := func(s string) string {
		out, _ := scanOutsideFences(strings.Split(strings.ReplaceAll(s, "\r\n", "\n"), "\n"))
		return benignPhraseRe.ReplaceAllString(inlineCodeRe.ReplaceAllString(strings.Join(out, "\n"), " "), " ")
	}
	cleanSum, cleanDet := clean(summary), clean(details)
	var hits []string
	for _, label := range riskLabels {
		re := enRiskRes[label]
		hasDet := (re != nil && re.MatchString(cleanDet)) || (re == nil && strings.Contains(cleanDet, label))
		hasSum := (re != nil && re.MatchString(cleanSum)) || (re == nil && strings.Contains(cleanSum, label))
		if hasDet && !hasSum {
			if hits = append(hits, label); len(hits) >= 3 {
				break
			}
		}
	}
	return hits
}

func linesEndInFence(lines []string) bool {
	fenceChar, fenceLen := "", 0
	for _, line := range lines {
		if fenceChar == "" {
			if m := fenceOpenRe.FindStringSubmatch(line); len(m) > 1 {
				fenceChar, fenceLen = m[1][:1], len(m[1])
			}
		} else if t := strings.TrimSpace(line); len(t) >= fenceLen && strings.Trim(t, fenceChar) == "" {
			fenceChar, fenceLen = "", 0
		}
	}
	return fenceChar != ""
}

type autoSplitMarkers struct {
	hrSplit       int
	headingSplit  int
	paraSplit     int
	fallbackSplit int
}

func shouldAutoCollapse(lines []string, normalized string) bool {
	totalRunes := utf8.RuneCountInString(strings.TrimSpace(normalized))
	nonEmptyTotal := 0
	hasSectionBreak := false
	for _, l := range lines {
		if strings.TrimSpace(l) != "" {
			nonEmptyTotal++
		}
		if hrLineRe.MatchString(l) || headingLineRe.MatchString(l) {
			hasSectionBreak = true
		}
	}
	hasRich := tableSepRe.MatchString(normalized) || fenceAnyLineRe.MatchString(normalized)
	return totalRunes >= 220 ||
		(nonEmptyTotal >= 6 && totalRunes >= 140) ||
		(hasRich && totalRunes >= 160) ||
		(hasSectionBreak && totalRunes >= 120)
}

func (m *autoSplitMarkers) recordLine(i int, line, trimmed string, nonEmptySeen, summaryRunes int) {
	if nonEmptySeen < 1 || summaryRunes > 260 {
		return
	}
	if m.hrSplit < 0 && nonEmptySeen <= 6 && hrLineRe.MatchString(line) {
		m.hrSplit = i
	} else if m.headingSplit < 0 && nonEmptySeen <= 6 && headingLineRe.MatchString(line) {
		m.headingSplit = i
	} else if m.paraSplit < 0 && nonEmptySeen <= 5 && trimmed == "" {
		m.paraSplit = i
	}
}

func scanAutoCollapseMarkers(lines []string) autoSplitMarkers {
	m := autoSplitMarkers{hrSplit: -1, headingSplit: -1, paraSplit: -1, fallbackSplit: -1}
	nonEmptySeen, summaryRunes := 0, 0
	fenceChar, fenceLen := "", 0
	for i, line := range lines {
		trimmed := strings.TrimSpace(line)
		if fenceChar != "" {
			if len(trimmed) >= fenceLen && strings.Trim(trimmed, fenceChar) == "" {
				fenceChar, fenceLen = "", 0
			}
			continue
		}
		if fm := fenceOpenRe.FindStringSubmatch(line); len(fm) > 1 {
			if nonEmptySeen >= 1 && m.fallbackSplit < 0 {
				m.fallbackSplit = i
			}
			fenceChar, fenceLen = fm[1][:1], len(fm[1])
			continue
		}
		m.recordLine(i, line, trimmed, nonEmptySeen, summaryRunes)
		if trimmed == "" {
			continue
		}
		if nonEmptySeen >= 1 && m.fallbackSplit < 0 && tableRowRe.MatchString(line) {
			m.fallbackSplit = i
		}
		nonEmptySeen++
		summaryRunes += utf8.RuneCountInString(trimmed)
		if m.fallbackSplit < 0 && (nonEmptySeen >= 3 || summaryRunes >= 140) {
			m.fallbackSplit = i + 1
		}
	}
	return m
}

func findAutoCollapseSplit(lines []string, normalized string) (string, string, bool) {
	if !shouldAutoCollapse(lines, normalized) {
		return "", "", false
	}
	mk := scanAutoCollapseMarkers(lines)
	type splitPair struct{ sumEnd, detStart int }
	cands := []splitPair{
		{mk.hrSplit, mk.hrSplit + 1},
		{mk.headingSplit, mk.headingSplit},
		{mk.paraSplit, mk.paraSplit + 1},
		{mk.fallbackSplit, mk.fallbackSplit},
	}
	for _, c := range cands {
		if c.sumEnd <= 0 || c.detStart >= len(lines) || linesEndInFence(lines[:c.sumEnd]) {
			continue
		}
		sum := strings.TrimSpace(strings.Join(lines[:c.sumEnd], "\n"))
		det := strings.TrimSpace(strings.Join(lines[c.detStart:], "\n"))
		if utf8.RuneCountInString(sum) >= 8 && utf8.RuneCountInString(det) >= 80 {
			return sum, det, true
		}
	}
	return "", "", false
}

// SplitMessageDetails splits a message on the first DetailsMarker outside fenced code blocks,
// falling back to a fence-safe structural split for long unmarked messages.
func SplitMessageDetails(raw string) MessageDetailsSplit {
	normalized := strings.ReplaceAll(raw, "\r\n", "\n")
	lines := strings.Split(normalized, "\n")
	_, idx := scanOutsideFences(lines)
	if idx < 0 {
		if sum, det, ok := findAutoCollapseSplit(lines, normalized); ok {
			detRunes := utf8.RuneCountInString(det)
			return MessageDetailsSplit{
				Summary:         sum,
				Details:         det,
				HasDetails:      true,
				DetailRuneCount: detRunes,
				HiddenRiskHits:  scanHiddenDetailRisks(sum, det),
			}
		}
		return MessageDetailsSplit{Summary: strings.TrimSpace(normalized)}
	}
	summary, details := strings.TrimSpace(strings.Join(lines[:idx], "\n")), strings.TrimSpace(strings.Join(lines[idx+1:], "\n"))
	detRunes := utf8.RuneCountInString(details)
	if summary == "" || detRunes == 0 || (utf8.RuneCountInString(summary)+detRunes <= 180 && detRunes <= 60) {
		return MessageDetailsSplit{Summary: strings.TrimSpace(summary + "\n\n" + details)}
	}
	return MessageDetailsSplit{Summary: summary, Details: details, HasDetails: true, DetailRuneCount: detRunes, HiddenRiskHits: scanHiddenDetailRisks(summary, details)}
}

func normalizeWebURL(rawURL string) string {
	u := strings.TrimSpace(rawURL)
	if !strings.Contains(u, "://") {
		u = "https://" + u
	}
	p, err := url.Parse(u)
	if err != nil || p == nil || p.Host == "" || webSchemeMap[p.Scheme] == "" {
		return defaultWebURL
	}
	p.Scheme = webSchemeMap[p.Scheme]
	return strings.TrimRight(p.String(), "/")
}

// SetWebURL configures the normalized web console URL shown in IM summary footers.
func (b *Bridge) SetWebURL(rawURL string) {
	b.mu.Lock()
	b.webURL = normalizeWebURL(rawURL)
	b.mu.Unlock()
}

// ExtractDetailsForExpand extracts the collapsed details section from a full assistant
// message so IM users can expand details even after a musedesk-node restart.
func ExtractDetailsForExpand(rawText string) (string, bool) {
	sp := SplitMessageDetails(rawText)
	if !sp.HasDetails || strings.TrimSpace(sp.Details) == "" {
		return "", false
	}
	return sp.Details, true
}

func isExpandDetailsCommand(text string) bool {
	switch strings.TrimSpace(text) {
	case "展开", "详情", "看详情", "查看详情":
		return true
	default:
		return false
	}
}

func (b *Bridge) cacheDetailsForChat(key, threadID, details string) string {
	b.mu.Lock()
	defer b.mu.Unlock()
	webURL := normalizeWebURL(b.webURL)
	if b.cachedDetails == nil {
		b.cachedDetails = map[string]detailsCacheEntry{}
	}
	if b.lastDetailThreadID == nil {
		b.lastDetailThreadID = map[string]string{}
	}
	if _, ok := b.cachedDetails[key]; !ok && len(b.cachedDetails) >= maxCachedDetails {
		oldestKey, oldestSeq := "", ^uint64(0)
		for k, v := range b.cachedDetails {
			if v.seq < oldestSeq {
				oldestKey, oldestSeq = k, v.seq
			}
		}
		delete(b.cachedDetails, oldestKey)
		delete(b.lastDetailThreadID, oldestKey)
	}
	b.cachedDetails[key] = detailsCacheEntry{details: details, seq: detailsCacheSeq.Add(1)}
	if strings.TrimSpace(threadID) != "" {
		b.lastDetailThreadID[key] = strings.TrimSpace(threadID)
	}
	return webURL
}

func (b *Bridge) prepareOutboundText(key, rawText string) string {
	return b.prepareOutboundTextForThread(key, "", rawText)
}

func (b *Bridge) prepareOutboundTextForThread(key, threadID, rawText string) string {
	sp := SplitMessageDetails(rawText)
	if !sp.HasDetails {
		return sp.Summary
	}
	webURL := b.cacheDetailsForChat(key, threadID, sp.Details)
	riskLine := ""
	if len(sp.HiddenRiskHits) > 0 {
		riskLine = fmt.Sprintf("\n\n⚠️ 详情含风险提示（%s）", strings.Join(sp.HiddenRiskHits, " · "))
	}
	return fmt.Sprintf("%s%s\n\n📄 展开完整详情（约 %d 字）：回复 /more 或前往 %s（也可直接回复「展开」）", sp.Summary, riskLine, sp.DetailRuneCount, webURL)
}

func (b *Bridge) handleMoreCommand(target OutboundTarget, key string) {
	b.mu.Lock()
	entry := b.cachedDetails[key]
	detailThreadID := b.lastDetailThreadID[key]
	b.mu.Unlock()

	details := entry.details
	if details == "" {
		threadID := detailThreadID
		if threadID == "" {
			if cur, _ := b.resolveThreadForChat(target.Channel, target.ChatID); cur != nil {
				threadID = cur.ID
			}
		}
		if threadID == "" || b.backend == nil {
			b.sendReply(target, "完整详情", "当前会话暂无可展开的折叠详情。")
			return
		}
		fullText, ok := b.backend.GetLatestAssistantMessage(threadID)
		if !ok || strings.TrimSpace(fullText) == "" {
			b.sendReply(target, "完整详情", "当前会话暂无可展开的折叠详情。")
			return
		}
		extracted, hasDetails := ExtractDetailsForExpand(fullText)
		if !hasDetails {
			b.sendReply(target, "完整详情", "当前最新一条回复没有可展开的折叠详情。")
			return
		}
		details = extracted
		b.cacheDetailsForChat(key, threadID, details)
	}
	chunks := splitRunes(details, moreChunkRunes)
	for i, chunk := range chunks {
		title := "完整详情"
		if len(chunks) > 1 {
			title = fmt.Sprintf("完整详情 (%d/%d)", i+1, len(chunks))
		}
		b.sendReply(target, title, chunk)
	}
}
