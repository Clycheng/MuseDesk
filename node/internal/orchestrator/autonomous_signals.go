package orchestrator

import (
	"context"
	"regexp"
	"strings"
)

var (
	turnEndSignalRe   = regexp.MustCompile(`(?im)^\s*(?:\*{1,2}|__)?TURN_END(?:\*{1,2}|__)?\s*[:：]\s*(?:\*{1,2}|__)?(done|await_user)(?:\*{1,2}|__)?\s*[.。!！]*$`)
	mdLinkRe          = regexp.MustCompile(`!?\[([^\]]+)\]\([^)]+\)`)
	pureBracketHeadRe = regexp.MustCompile(`^(?:【[^】]+】|\[[^\]]+\])\s*$`)
	pureBoldHeadRe    = regexp.MustCompile(`^(?:\*\*[^*]+\*\*|__[^_]+__)\s*[:：]?\s*$`)
	stageMarkerRe     = regexp.MustCompile(`(?i)\b(STAGE_PROGRESS|DELIVERABLE|COMMIT|PR\s*#\d+|git\s+commit)\b`)
)

// spawnBG runs fn inside a bgWG-tracked goroutine iff the orchestrator is not closed.
// Holding o.mu across the o.closed check and o.bgWG.Add(1) prevents Close() races.
func (o *Orchestrator) spawnBG(fn func()) bool {
	o.mu.Lock()
	if o.closed {
		o.mu.Unlock()
		return false
	}
	o.bgWG.Add(1)
	o.mu.Unlock()
	go func() {
		defer o.bgWG.Done()
		fn()
	}()
	return true
}

func (o *Orchestrator) withBaseContext(ctx context.Context) (context.Context, context.CancelFunc) {
	base := o.baseCtx
	if ctx == nil {
		if base != nil {
			return context.WithCancel(base)
		}
		return context.WithCancel(context.Background())
	}
	if base == nil || base == ctx {
		return context.WithCancel(ctx)
	}
	derived, cancel := context.WithCancel(ctx)
	stop := context.AfterFunc(base, cancel)
	return derived, func() {
		stop()
		cancel()
	}
}

// parseTurnEndSignal extracts explicit TURN_END: done | await_user outside fenced/inline code.
func parseTurnEndSignal(replyText string) string {
	cleaned := stripNonMentionMarkdown(replyText)
	m := turnEndSignalRe.FindStringSubmatch(cleaned)
	if len(m) < 2 {
		return ""
	}
	return strings.ToLower(strings.TrimSpace(m[1]))
}

func hasStageTransitionMarker(replyText string) bool {
	if stageMarkerRe.MatchString(replyText) {
		return true
	}
	for _, kw := range []string{"已修改", "已创建", "已写入", "已提交", "已合入", "测试通过", "编译通过", "交付物"} {
		if strings.Contains(replyText, kw) {
			return true
		}
	}
	return false
}

// cleanRelayExcerptText strips fenced code blocks and blockquotes, removes backtick delimiters
// while PRESERVING filenames/commands inside inline code spans, and flattens Markdown links.
func cleanRelayExcerptText(raw string) string {
	if raw == "" {
		return ""
	}
	lines := strings.Split(raw, "\n")
	out := make([]string, 0, len(lines))
	inFence := false
	var fenceChar byte
	fenceLen := 0

	for _, line := range lines {
		trimmed := strings.TrimLeft(line, " \t")
		if inFence {
			if n := countLeadingChar(trimmed, fenceChar); n >= fenceLen && strings.TrimSpace(trimmed[n:]) == "" {
				inFence = false
			}
			continue
		}
		if n := countLeadingChar(trimmed, '`'); n >= 3 {
			inFence = true
			fenceChar = '`'
			fenceLen = n
			continue
		}
		if n := countLeadingChar(trimmed, '~'); n >= 3 {
			inFence = true
			fenceChar = '~'
			fenceLen = n
			continue
		}
		if strings.HasPrefix(trimmed, ">") {
			continue
		}
		clean := mdLinkRe.ReplaceAllString(line, "$1")
		clean = strings.ReplaceAll(clean, "`", "")
		out = append(out, clean)
	}
	return strings.Join(out, "\n")
}

func isPureSectionHeaderLine(rawLine string) bool {
	trimmed := strings.TrimSpace(rawLine)
	if trimmed == "" {
		return true
	}
	if mdHeadingPrefixRe.MatchString(trimmed) {
		return true
	}
	if pureBracketHeadRe.MatchString(trimmed) || pureBoldHeadRe.MatchString(trimmed) {
		return true
	}
	return false
}

func normalizeExcerptLine(rawLine string) string {
	line := strings.TrimSpace(rawLine)
	line = mdHeadingPrefixRe.ReplaceAllString(line, "")
	line = mdListPrefixRe.ReplaceAllString(line, "")
	line = strings.ReplaceAll(line, "**", "")
	line = strings.ReplaceAll(line, "__", "")
	line = strings.TrimSpace(strings.Trim(line, "|"))
	return strings.Join(strings.Fields(line), " ")
}
