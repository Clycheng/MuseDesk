package genesis

import (
	"fmt"
	"regexp"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
)

var nonSlugRe = regexp.MustCompile(`[^a-z0-9-]+`)
var multiDashRe = regexp.MustCompile(`-+`)

// SlugifySafeSkillID converts an arbitrary string into a safe skillhub slug.
func SlugifySafeSkillID(raw string, fallback string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	s = strings.ReplaceAll(s, "_", "-")
	s = nonSlugRe.ReplaceAllString(s, "-")
	s = multiDashRe.ReplaceAllString(s, "-")
	s = strings.Trim(s, "-")
	if len(s) > 48 {
		s = strings.TrimRight(s[:48], "-")
	}
	if s != "" && skillhub.IsSafeSkillSlug(s) {
		return s
	}
	fb := strings.ToLower(strings.TrimSpace(fallback))
	fb = nonSlugRe.ReplaceAllString(fb, "-")
	fb = strings.Trim(fb, "-")
	if fb != "" && skillhub.IsSafeSkillSlug(fb) {
		return fb
	}
	return "custom-playbook"
}

func writeMarkdownList(sb *strings.Builder, items, fallback []string, prefixFn func(int) string) {
	if len(items) == 0 {
		items = fallback
	}
	for i, item := range items {
		if t := strings.TrimSpace(item); t != "" {
			sb.WriteString(prefixFn(i))
			sb.WriteString(t)
			sb.WriteByte('\n')
		}
	}
}

// BuildCustomSkillMarkdown formats a structured zero-script pure Markdown SKILL.md with YAML frontmatter.
func BuildCustomSkillMarkdown(cs *CustomSkill) string {
	if cs == nil {
		return ""
	}
	slug := SlugifySafeSkillID(cs.SkillID, "custom-playbook")
	cs.SkillID = slug
	displayName := strings.TrimSpace(cs.DisplayName)
	if displayName == "" {
		displayName = slug
	}
	displayNameEn := strings.TrimSpace(cs.DisplayNameEn)
	if displayNameEn == "" {
		displayNameEn = displayName
	}
	desc := strings.TrimSpace(cs.Description)
	if desc == "" {
		desc = "Custom zero-script working procedure forged for this employee."
	}

	var sb strings.Builder
	sb.WriteString("---\n")
	fmt.Fprintf(&sb, "name: %s\n", slug)
	fmt.Fprintf(&sb, "displayName: %q\n", displayName)
	fmt.Fprintf(&sb, "displayNameEn: %q\n", displayNameEn)
	fmt.Fprintf(&sb, "description: %q\n", desc)
	sb.WriteString("category: office\n")
	sb.WriteString("version: 1.0.0\n")
	sb.WriteString("---\n\n")
	fmt.Fprintf(&sb, "# %s\n\n", displayName)

	sb.WriteString("## 适用场景与触发时机\n")
	if trigger := strings.TrimSpace(cs.Trigger); trigger != "" {
		sb.WriteString(trigger + "\n\n")
	} else {
		sb.WriteString(desc + "\n\n")
	}

	sb.WriteString("## 核心工作步骤\n")
	writeMarkdownList(&sb, cs.Steps, []string{"先对齐目标与输入边界。", "按结构化框架输出结论与依据。", "给出清晰的下一步行动项。"}, func(i int) string {
		return fmt.Sprintf("%d. ", i+1)
	})
	sb.WriteString("\n")

	sb.WriteString("## 常见雷区与禁令\n")
	writeMarkdownList(&sb, cs.AntiPatterns, []string{"禁止编造未经核实的数据或承诺。", "禁止堆砌空洞套话，先给明确结论。"}, func(int) string {
		return "- "
	})
	sb.WriteString("\n")

	sb.WriteString("## 交付前自检清单\n")
	writeMarkdownList(&sb, cs.Checklist, []string{"核心结论是否置于开头？", "缺失或待确认信息是否已显式标注？"}, func(int) string {
		return "- [ ] "
	})
	return sb.String()
}

var officialSkillKeywordMap = []struct {
	id       string
	keywords []string
}{
	{"contract-review", []string{"合同", "条款", "违约", "法务", "contract", "legal", "sla"}},
	{"proposal-audit", []string{"方案", "挑刺", "漏洞", "立项", "audit", "proposal", "red-team"}},
	{"market-research", []string{"竞品", "行业", "调研", "市场", "投放", "增长", "roi", "market", "competitor", "growth"}},
	{"decision-memo", []string{"决策", "备忘", "拍板", "对比", "decision", "memo", "tradeoff"}},
	{"spreadsheet-insights", []string{"表格", "数据", "报表", "excel", "csv", "roi", "营收", "财务", "data", "analytics"}},
	{"meeting-minutes", []string{"会议", "纪要", "录音", "转写", "meeting", "minutes"}},
	{"weekly-report", []string{"周报", "进展", "汇报", "weekly", "status"}},
	{"social-copywriting", []string{"文案", "小红书", "公众号", "口播", "推文", "营销", "copy", "social", "content"}},
	{"plain-tone-polish", []string{"润色", "去 ai", "改写", "自然", "polish", "tone"}},
	{"editorial-critique", []string{"审稿", "主编", "毒舌", "文章", "editorial", "critique"}},
	{"business-email", []string{"邮件", "催款", "客户", "沟通", "合作", "email", "outreach", "client"}},
	{"interview-prep", []string{"面试", "谈判", "演练", "interview", "negotiation"}},
	{"doc-structuring", []string{"整理", "归档", "目录", "长文", "文档", "资料", "document", "organize"}},
	{"prd-spec-writer", []string{"需求", "prd", "规格", "验收", "产品", "spec", "product"}},
	{"code-review-guard", []string{"代码", "开发", "全栈", "研发", "bug", "审查", "code", "engineer", "review"}},
}

// matchOfficialSkillsByKeyword provides deterministic official skill fallback when Act 2 degrades.
func matchOfficialSkillsByKeyword(text string, catalog []OfficialSkillOption) []string {
	low := strings.ToLower(text)
	validSet := make(map[string]bool, len(catalog))
	for _, c := range catalog {
		validSet[c.ID] = true
	}

	var matched []string
	for _, entry := range officialSkillKeywordMap {
		if !validSet[entry.id] {
			continue
		}
		for _, kw := range entry.keywords {
			if strings.Contains(low, kw) {
				matched = append(matched, entry.id)
				break
			}
		}
		if len(matched) >= 2 {
			break
		}
	}
	if len(matched) == 0 && len(catalog) > 0 {
		for _, fallback := range []string{"doc-structuring", "decision-memo"} {
			if validSet[fallback] {
				matched = append(matched, fallback)
				break
			}
		}
	}
	return matched
}

func filterValidOfficialIDs(ids []string, catalog []OfficialSkillOption) []string {
	valid := make(map[string]bool, len(catalog))
	for _, c := range catalog {
		valid[c.ID] = true
	}
	seen := make(map[string]bool)
	var out []string
	for _, id := range ids {
		clean := strings.TrimSpace(id)
		if valid[clean] && !seen[clean] {
			seen[clean] = true
			out = append(out, clean)
			if len(out) >= 3 {
				break
			}
		}
	}
	return out
}

func buildSkillRefsFromIDs(officialIDs []string, baseRefs []protocol.SkillRef) []protocol.SkillRef {
	seen := make(map[string]bool)
	var out []protocol.SkillRef
	for _, ref := range baseRefs {
		id := strings.TrimSpace(ref.ID)
		if id == "" {
			continue
		}
		src := ref.Source
		if src == "" {
			src = "official"
		}
		key := src + ":" + strings.ToLower(id)
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, protocol.SkillRef{ID: id, Source: src, Version: ref.Version})
	}
	for _, id := range officialIDs {
		key := "official:" + strings.ToLower(id)
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, protocol.SkillRef{ID: id, Source: "official", Version: "1.0.0"})
	}
	return out
}
