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

// SplitMessageDetails splits a message on the first DetailsMarker outside fenced code blocks.
func SplitMessageDetails(raw string) MessageDetailsSplit {
	lines := strings.Split(strings.ReplaceAll(raw, "\r\n", "\n"), "\n")
	_, idx := scanOutsideFences(lines)
	if idx < 0 {
		return MessageDetailsSplit{Summary: strings.TrimSpace(strings.Join(lines, "\n"))}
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

func (b *Bridge) prepareOutboundText(key, rawText string) string {
	sp := SplitMessageDetails(rawText)
	if !sp.HasDetails {
		return sp.Summary
	}
	b.mu.Lock()
	webURL := normalizeWebURL(b.webURL)
	if b.cachedDetails == nil {
		b.cachedDetails = map[string]detailsCacheEntry{}
	}
	if _, ok := b.cachedDetails[key]; !ok && len(b.cachedDetails) >= maxCachedDetails {
		oldestKey, oldestSeq := "", ^uint64(0)
		for k, v := range b.cachedDetails {
			if v.seq < oldestSeq {
				oldestKey, oldestSeq = k, v.seq
			}
		}
		delete(b.cachedDetails, oldestKey)
	}
	b.cachedDetails[key] = detailsCacheEntry{details: sp.Details, seq: detailsCacheSeq.Add(1)}
	b.mu.Unlock()
	riskLine := ""
	if len(sp.HiddenRiskHits) > 0 {
		riskLine = fmt.Sprintf("\n\n⚠️ 详情含风险提示（%s）", strings.Join(sp.HiddenRiskHits, " · "))
	}
	return fmt.Sprintf("%s%s\n\n📄 展开完整详情（约 %d 字）：回复 /more 或前往 %s", sp.Summary, riskLine, sp.DetailRuneCount, webURL)
}

func (b *Bridge) handleMoreCommand(target OutboundTarget, key string) {
	b.mu.Lock()
	entry := b.cachedDetails[key]
	b.mu.Unlock()
	if entry.details == "" {
		b.sendReply(target, "完整详情", "当前会话暂无可展开的折叠详情。")
		return
	}
	chunks := splitRunes(entry.details, moreChunkRunes)
	for i, chunk := range chunks {
		title := "完整详情"
		if len(chunks) > 1 {
			title = fmt.Sprintf("完整详情 (%d/%d)", i+1, len(chunks))
		}
		b.sendReply(target, title, chunk)
	}
}
