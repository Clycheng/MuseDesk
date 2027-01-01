package genesis

import (
	"fmt"
	"strings"
	"unicode"
)

func isEnglishLocale(locale string) bool {
	l := strings.ToLower(strings.TrimSpace(locale))
	return l != "" && !strings.HasPrefix(l, "zh")
}

// defaultSecondaryIdentityFields supplies minimal localized defaults ONLY for optional secondary
// fields (strengths/redLines/greeting/examplePrompts) when a real LLM returned a valid core identity
// (name + role + summary + instructions) but omitted secondary arrays. It NEVER fabricates a full
// employee or copies the raw user prompt into summary.
func defaultSecondaryIdentityFields(name, role, locale string) (strengths, redLines []string, greeting string, examples []string) {
	if isEnglishLocale(locale) {
		return []string{role},
			[]string{
				"Lead with concrete conclusions backed by verifiable facts.",
				"Flag missing assumptions and risks explicitly instead of guessing.",
			},
			fmt.Sprintf("Hi! I'm %s (%s). Share your first task or reference materials and I'll get started right away.", name, role),
			[]string{
				fmt.Sprintf("Review my current %s task and list the highest-priority issues first.", role),
				"Audit the material I share below and give concrete, actionable revisions.",
			}
	}
	return []string{role},
		[]string{
			"先给明确结论与可核验证据，拒绝空话敷衍。",
			"遇到信息缺口或高风险项先明确标注，不擅自拍板。",
		},
		fmt.Sprintf("你好，我是%s，负责%s。直接把任务或相关资料发我，我按专业标准给你交付。", name, role),
		[]string{
			fmt.Sprintf("按%s的专业标准，帮我检查手头这份任务的核心问题。", role),
			"审阅我发给你的材料，按优先级列出必改项和具体修改建议。",
		}
}

func truncateRunesClean(s string, maxRunes int) string {
	trimmed := strings.TrimSpace(s)
	runes := []rune(trimmed)
	if len(runes) <= maxRunes {
		return trimmed
	}
	return strings.TrimSpace(string(runes[:maxRunes]))
}

func isASCIIDigits(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func stripTrailingNumericSuffix(s string) string {
	cur := strings.TrimSpace(s)
	for {
		idx := strings.LastIndexAny(cur, " \t")
		if idx <= 0 {
			return cur
		}
		tail := strings.TrimSpace(cur[idx+1:])
		if !isASCIIDigits(tail) {
			return cur
		}
		prefix := strings.TrimSpace(cur[:idx])
		if prefix == "" {
			return cur
		}
		cur = prefix
	}
}

// ResolveUniqueName deduplicates desiredName against existingNames (case-insensitive).
// If desiredName is unused it is returned verbatim; otherwise trailing numeric duplicate
// suffixes (e.g. "周衡 4", "周衡 3 2") are stripped before picking the next unused "<base> <n>".
func ResolveUniqueName(desiredName string, existingNames []string) string {
	base := strings.TrimSpace(desiredName)
	if base == "" {
		base = "林澄"
	}
	taken := make(map[string]bool, len(existingNames))
	for _, n := range existingNames {
		if k := strings.ToLower(strings.TrimSpace(n)); k != "" {
			taken[k] = true
		}
	}
	if !taken[strings.ToLower(base)] {
		return base
	}
	root := stripTrailingNumericSuffix(base)
	for i := 2; i <= 999; i++ {
		cand := fmt.Sprintf("%s %d", root, i)
		if !taken[strings.ToLower(cand)] {
			return cand
		}
	}
	return root + " 1000"
}

// DefaultSpecializedName creates `<baseName> · 业务特训` (or ` · Custom`) deduplicated against existingNames.
func DefaultSpecializedName(baseName, locale string, existingNames []string) string {
	clean := strings.TrimSpace(baseName)
	suffix := " · 业务特训"
	if isEnglishLocale(locale) {
		suffix = " · Custom"
	}
	if clean == "" {
		if isEnglishLocale(locale) {
			clean = "Specialist"
		} else {
			clean = "特训员工"
		}
	}
	return ResolveUniqueName(clean+suffix, existingNames)
}

func sanitizeNonEmptySlice(in []string, maxItems int) []string {
	var out []string
	seen := make(map[string]bool)
	for _, raw := range in {
		t := strings.TrimSpace(raw)
		if t == "" {
			continue
		}
		// Keep text clean of control characters.
		t = strings.Map(func(r rune) rune {
			if unicode.IsControl(r) && r != '\n' && r != '\t' {
				return -1
			}
			return r
		}, t)
		if t == "" || seen[strings.ToLower(t)] {
			continue
		}
		seen[strings.ToLower(t)] = true
		out = append(out, t)
		if maxItems > 0 && len(out) >= maxItems {
			break
		}
	}
	return out
}
