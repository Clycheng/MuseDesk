package harvester

import (
	"bufio"
	"io"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode/utf8"
)

func streamJSONL(r io.Reader, fn func(line []byte)) error {
	br := bufio.NewReaderSize(r, 64*1024)
	for {
		line, err := br.ReadBytes('\n')
		if len(line) > 0 && len(line) <= maxLineBytes {
			trimmed := strings.TrimSpace(string(line))
			if len(trimmed) > 1 && trimmed[0] == '{' {
				fn([]byte(trimmed))
			}
		}
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
	}
}

func parseISOTime(s string) int64 {
	s = strings.TrimSpace(s)
	if s == "" {
		return 0
	}
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339} {
		if t, err := time.Parse(layout, s); err == nil {
			return t.UnixMilli()
		}
	}
	return 0
}

var (
	reUserReq   = regexp.MustCompile(`(?s)<USER_REQUEST>\s*(.*?)\s*</USER_REQUEST>`)
	reAddMeta   = regexp.MustCompile(`(?s)<ADDITIONAL_METADATA>.*?</ADDITIONAL_METADATA>`)
	reEnvCtx    = regexp.MustCompile(`(?s)<environment_context>.*?</environment_context>`)
	reCmdNotice = regexp.MustCompile(`(?s)<local-command-caveat>.*?</local-command-caveat>`)
)

func cleanAntigravityUserText(s string) string {
	if m := reUserReq.FindStringSubmatch(s); len(m) == 2 {
		s = m[1]
	}
	s = reAddMeta.ReplaceAllString(s, "")
	return strings.TrimSpace(s)
}

func cleanCodexText(s string) string {
	s = reEnvCtx.ReplaceAllString(s, "")
	s = strings.TrimSpace(s)
	if strings.HasPrefix(s, "# AGENTS.md instructions") || strings.HasPrefix(s, "<INSTRUCTIONS>") {
		return ""
	}
	return s
}

func cleanBoilerplate(s string) string {
	s = reCmdNotice.ReplaceAllString(s, "")
	s = strings.TrimSpace(s)
	if strings.HasPrefix(s, "<command-name>") || strings.HasPrefix(s, "<local-command-stdout>") {
		return ""
	}
	return s
}

func extractMarkdownTitle(content, fallback string) string {
	for _, line := range strings.Split(content, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "# ") {
			t := strings.TrimSpace(strings.TrimPrefix(line, "# "))
			if t != "" {
				return truncateRunes(t, 80)
			}
		}
	}
	return fallback
}

func extractDocSummary(content string) string {
	var parts []string
	for _, line := range strings.Split(content, "\n") {
		l := strings.TrimSpace(line)
		if l == "" || strings.HasPrefix(l, "#") || strings.HasPrefix(l, "```") || strings.HasPrefix(l, "---") {
			continue
		}
		l = strings.TrimPrefix(l, "> ")
		l = strings.TrimPrefix(l, "- ")
		parts = append(parts, l)
		if len(parts) >= 3 {
			break
		}
	}
	return truncateRunes(strings.Join(parts, " "), 180)
}

func sanitizeFilename(name string) string {
	var b strings.Builder
	for _, r := range name {
		switch {
		case (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' || r >= 0x4e00:
			b.WriteRune(r)
		case r == ' ' || r == '/' || r == '\\' || r == '.':
			b.WriteRune('-')
		}
	}
	s := strings.Trim(b.String(), "-")
	return truncateRunes(s, 48)
}

func firstLine(s string) string {
	for _, line := range strings.Split(s, "\n") {
		if t := strings.TrimSpace(line); t != "" {
			return t
		}
	}
	return ""
}

func collapseSpace(s string) string {
	return strings.Join(strings.Fields(s), " ")
}

func truncateRunes(s string, max int) string {
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	runes := []rune(s)
	return string(runes[:max]) + "…"
}

func fallbackTitle(t, fb string) string {
	if strings.TrimSpace(t) != "" {
		return strings.TrimSpace(t)
	}
	return fb
}

func shortID(id string) string {
	if len(id) <= 8 {
		return id
	}
	return id[:8]
}

// SortMessagesByTS ensures stable chronological order if needed.
func SortMessagesByTS(msgs []NormalizedMessage) {
	sort.SliceStable(msgs, func(i, j int) bool {
		if msgs[i].TS == 0 || msgs[j].TS == 0 {
			return false
		}
		return msgs[i].TS < msgs[j].TS
	})
}
