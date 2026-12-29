package channel

import (
	"math"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	defaultSpokenMaxSentences = 3
	defaultSpokenMaxRunes     = 140
)

var (
	spokenImageRe       = regexp.MustCompile(`!\[[^\]]*\]\([^)]*\)`)
	spokenLinkRe        = regexp.MustCompile(`\[([^\]]+)\]\([^)]*\)`)
	spokenURLRe         = regexp.MustCompile(`(?i)\b(?:https?|file)://[^\s)\]>]+`)
	spokenHTMLCommentRe = regexp.MustCompile(`<!--[\s\S]*?-->`)
	spokenHTMLTagRe     = regexp.MustCompile(`<[^>]+>`)
	spokenAbsPathRe     = regexp.MustCompile(`(^|[\s(（\[【])/(?:[\w.@+-]+/)+[\w.@+-]+(?::\d+(?::\d+)?)?`)
	spokenRelPathRe     = regexp.MustCompile(`(^|[\s(（\[【])(?:[\w.@-]+/)+[\w.@-]+\.[A-Za-z0-9]{1,8}(?::\d+(?::\d+)?)?`)
	spokenWinPathRe     = regexp.MustCompile(`(^|[\s(（\[【])[A-Za-z]:\\[^\s)）\]】]+`)
	spokenHeadingRe     = regexp.MustCompile(`^\s*#{1,6}\s+`)
	spokenQuoteRe       = regexp.MustCompile(`^\s*(?:>\s*)+`)
	spokenBulletRe      = regexp.MustCompile(`^\s*(?:[-*+•]\s+|\d+[.)]\s+)`)
	spokenItalicRe      = regexp.MustCompile(`\*([^*\n]+)\*`)
	spokenSpacesRe      = regexp.MustCompile(`\s+`)
	spokenStackLineRe   = regexp.MustCompile(`(?i)^(?:\s*goroutine\s+\d+|\s*panic:|\s*traceback\s*\(most recent call last\):|\s*at\s+[\w.$<>]+\s*\(|\s*file\s+"[^"]+",\s*line\s+\d+|\s*created by\s+\S+|\s*0x[0-9a-f]+\b|\s*[\w./-]+\.(?:go|ts|tsx|js|jsx|py|rs|java|cpp|c|h):\d+(?::\d+)?(?:\s|$))`)
)

// ExtractSpokenSummary converts Markdown reply text into a concise, natural spoken summary
// capped at maxSentences (default 3) and maxRunes (default 140).
func ExtractSpokenSummary(markdown string, maxSentences, maxRunes int) string {
	if maxSentences <= 0 {
		maxSentences = defaultSpokenMaxSentences
	}
	if maxRunes <= 0 {
		maxRunes = defaultSpokenMaxRunes
	}
	lines := collectSpokenLines(markdown)
	if len(lines) == 0 {
		return ""
	}
	sentences := splitSpokenSentences(lines, maxSentences)
	if len(sentences) == 0 {
		return ""
	}
	return truncateSpokenRunes(joinSpokenSentences(sentences), maxRunes)
}

func collectSpokenLines(markdown string) []string {
	normalized := strings.ReplaceAll(markdown, "\r\n", "\n")
	rawLines := strings.Split(normalized, "\n")
	var out []string
	fenceChar, fenceLen := "", 0
	for _, line := range rawLines {
		trimmed := strings.TrimSpace(line)
		if fenceChar != "" {
			if len(trimmed) >= fenceLen && strings.Trim(trimmed, fenceChar) == "" {
				fenceChar, fenceLen = "", 0
			}
			continue
		}
		if fm := fenceOpenRe.FindStringSubmatch(line); len(fm) > 1 {
			fenceChar, fenceLen = fm[1][:1], len(fm[1])
			continue
		}
		if idx := strings.Index(line, DetailsMarker); idx >= 0 {
			if cleaned := cleanSpokenLine(line[:idx]); cleaned != "" {
				out = append(out, cleaned)
			}
			break
		}
		if trimmed == "" || hrLineRe.MatchString(line) || tableSepRe.MatchString(line) || tableRowRe.MatchString(line) || spokenStackLineRe.MatchString(line) {
			continue
		}
		if cleaned := cleanSpokenLine(line); cleaned != "" {
			out = append(out, cleaned)
		}
	}
	return out
}

func cleanSpokenLine(line string) string {
	s := spokenHTMLCommentRe.ReplaceAllString(line, " ")
	s = spokenImageRe.ReplaceAllString(s, " ")
	s = spokenLinkRe.ReplaceAllString(s, "$1")
	s = spokenURLRe.ReplaceAllString(s, " ")
	s = spokenHTMLTagRe.ReplaceAllString(s, " ")
	s = strings.ReplaceAll(s, "`", "")
	s = spokenAbsPathRe.ReplaceAllString(s, "$1")
	s = spokenRelPathRe.ReplaceAllString(s, "$1")
	s = spokenWinPathRe.ReplaceAllString(s, "$1")
	s = spokenHeadingRe.ReplaceAllString(s, "")
	s = spokenQuoteRe.ReplaceAllString(s, "")
	s = spokenBulletRe.ReplaceAllString(s, "")
	s = strings.ReplaceAll(s, "**", "")
	s = strings.ReplaceAll(s, "__", "")
	s = strings.ReplaceAll(s, "~~", "")
	s = spokenItalicRe.ReplaceAllString(s, "$1")
	s = strings.TrimSpace(spokenSpacesRe.ReplaceAllString(s, " "))
	if !hasSpokenContent(s) {
		return ""
	}
	return s
}

func hasSpokenContent(s string) bool {
	for _, r := range s {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return true
		}
	}
	return false
}

func splitSpokenSentences(lines []string, maxSentences int) []string {
	var out []string
	for _, line := range lines {
		runes := []rune(line)
		start := 0
		for i, r := range runes {
			if isSentenceTerminator(runes, i, r) {
				if seg := strings.TrimSpace(string(runes[start : i+1])); hasSpokenContent(seg) {
					out = append(out, seg)
					if len(out) >= maxSentences {
						return out
					}
				}
				start = i + 1
			}
		}
		if start < len(runes) {
			if seg := strings.TrimSpace(string(runes[start:])); hasSpokenContent(seg) {
				out = append(out, seg)
				if len(out) >= maxSentences {
					return out
				}
			}
		}
	}
	return out
}

func isSentenceTerminator(runes []rune, idx int, r rune) bool {
	switch r {
	case '。', '！', '？', '；', '!', '?', ';':
		return true
	case '.':
		return idx == len(runes)-1 || unicode.IsSpace(runes[idx+1])
	default:
		return false
	}
}

func joinSpokenSentences(sentences []string) string {
	var sb strings.Builder
	for i, s := range sentences {
		if i > 0 {
			prev := sentences[i-1]
			lastRune, _ := utf8.DecodeLastRuneInString(prev)
			if !strings.ContainsRune("。！？；.!?;", lastRune) {
				if containsCJK(prev) || containsCJK(s) {
					sb.WriteString("。")
				} else {
					sb.WriteString(". ")
				}
			} else if !containsCJK(s) && lastRune <= 127 {
				sb.WriteByte(' ')
			}
		}
		sb.WriteString(s)
	}
	return strings.TrimSpace(spokenSpacesRe.ReplaceAllString(sb.String(), " "))
}

func containsCJK(s string) bool {
	for _, r := range s {
		if unicode.Is(unicode.Han, r) {
			return true
		}
	}
	return false
}

func truncateSpokenRunes(s string, maxRunes int) string {
	runes := []rune(s)
	if len(runes) <= maxRunes {
		return s
	}
	cut := strings.TrimSpace(string(runes[:maxRunes]))
	return strings.TrimRight(cut, "，,、：:；; ")
}

func estimateSpokenDurationSec(text string) int {
	n := utf8.RuneCountInString(strings.TrimSpace(text))
	sec := int(math.Ceil(float64(n) / 5.5))
	if sec < 2 {
		return 2
	}
	if sec > 30 {
		return 30
	}
	return sec
}
