package genesis

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"unicode"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
)

const unifiedCreateSystemPrompt = `You are Cangjie (仓颉), an expert AI employee architect who synthesizes a complete, grounded, battle-tested AI employee in ONE fast pass from a brief user request, optional local material excerpts, and the Official Skills catalog.

Output STRICTLY a single valid JSON object with NO markdown prose outside the JSON:
{
  "identity": {
    "name": "Short human-like name (2-3 Chinese chars in zh-CN, or a natural first name in en)",
    "role": "Concrete job title (4-12 Chinese chars or 2-4 English words)",
    "summary": "One crisp sentence under 100 chars stating what this employee delivers",
    "strengths": ["3 to 5 concise capability tags"],
    "principles": "2-3 sentences explaining how this employee thinks and prioritizes tradeoffs",
    "redLines": [
      "Rule 1: crisp non-negotiable working boundary",
      "Rule 2: crisp quality or evidence boundary",
      "Rule 3: crisp safety or honesty boundary"
    ],
    "instructions": "500-1200 chars structured working guidelines (Identity, Core Rules, Step-by-step Workflow, Evidence & Output Standard) using natural plain language and newlines",
    "greeting": "Warm, in-character first message under 200 chars introducing how to assign tasks",
    "examplePrompts": [
      "Concrete first task prompt the boss can click to send immediately",
      "Concrete second task prompt",
      "Concrete third task prompt"
    ],
    "grad": 0
  },
  "matchedOfficialSkillIds": ["1 to 3 exact IDs chosen ONLY from the provided Official Skills list"],
  "customSkill": {
    "skillId": "lowercase-kebab-slug (3-40 chars, a-z 0-9 hyphens only)",
    "displayName": "Concise Chinese skill title (6-16 chars)",
    "displayNameEn": "Concise English skill title",
    "description": "One concrete sentence describing when and what this skill outputs",
    "trigger": "Clear trigger scenario when the employee should apply this skill",
    "steps": ["Step 1 ...", "Step 2 ...", "Step 3 ..."],
    "antiPatterns": ["Avoid ...", "Never ..."],
    "checklist": ["Verify ...", "Confirm ..."]
  },
  "rehearsal": {
    "challenge": "One realistic, tricky edge-case task tailored to this employee's role and materials",
    "blindSpot": "One concrete blind spot or shortcut risk found during pre-hire stress testing",
    "reinforcedRule": "One crisp, actionable extra guardrail sentence to append to the working instructions"
  }
}

Hard rules:
- NEVER call tools, read files, or run commands; answer directly from the provided text.
- Use the user's language (zh-CN if Chinese, en if English).
- Never use hollow corporate buzzwords, generic filler, or fabricate data.
- Never refer to the employee as "Agent" or "智能体" or "小助手" in Chinese output.
- matchedOfficialSkillIds MUST only contain exact IDs from the provided Official Skills catalog.
- customSkill MUST be pure text methodology (NO shell scripts, NO executable code, NO external downloads).
- grad must be an integer 0..5.`

const act1SystemPrompt = `You are Cangjie (仓颉), an expert AI employee architect who distills a clear, grounded, opinionated professional AI employee from a brief user request and optional local material excerpts.

Output STRICTLY a single valid JSON object with NO markdown prose outside the JSON:
{
  "name": "Short human-like name (2-3 Chinese chars in zh-CN, or a natural first name in en)",
  "role": "Concrete job title (4-12 Chinese chars or 2-4 English words)",
  "summary": "One crisp sentence under 100 chars stating what this employee delivers",
  "strengths": ["3 to 5 concise capability tags"],
  "principles": "2-3 sentences explaining how this employee thinks and prioritizes tradeoffs",
  "redLines": [
    "Rule 1: crisp non-negotiable working boundary",
    "Rule 2: crisp quality or evidence boundary",
    "Rule 3: crisp safety or honesty boundary"
  ],
  "instructions": "600-1400 chars structured working guidelines (Identity, Core Rules, Step-by-step Workflow, Evidence & Output Standard) using natural plain language and newlines",
  "greeting": "Warm, in-character first message under 200 chars introducing how to assign tasks",
  "examplePrompts": [
    "Concrete first task prompt the boss can click to send immediately",
    "Concrete second task prompt",
    "Concrete third task prompt"
  ],
  "grad": 0
}

Hard rules:
- Use the user's language (zh-CN if Chinese, en if English).
- Never use hollow corporate buzzwords, generic filler, or fabricate data.
- Never refer to the employee as "Agent" or "智能体" or "小助手" in Chinese output.
- grad must be an integer 0..5.`

const act2SystemPrompt = `You are Cangjie (仓颉), equipping an AI employee with official skills and forging one tailored zero-script Markdown SOP skill.

Output STRICTLY a single valid JSON object with NO prose outside the JSON:
{
  "matchedOfficialSkillIds": ["1 to 3 exact IDs chosen ONLY from the provided Official Skills list"],
  "enhancedInstructions": "Optional refined working guidelines incorporating the user's domain rules and materials (only if specializing or adding material rules; <= 1800 chars)",
  "customSkill": {
    "skillId": "lowercase-kebab-slug (3-40 chars, a-z 0-9 hyphens only)",
    "displayName": "Concise Chinese skill title (6-16 chars)",
    "displayNameEn": "Concise English skill title",
    "description": "One concrete sentence describing when and what this skill outputs",
    "trigger": "Clear trigger scenario when the employee should apply this skill",
    "steps": ["Step 1 ...", "Step 2 ...", "Step 3 ..."],
    "antiPatterns": ["Avoid ...", "Never ..."],
    "checklist": ["Verify ...", "Confirm ..."]
  }
}

Hard rules:
- matchedOfficialSkillIds MUST only contain exact IDs from the provided Official Skills catalog.
- customSkill MUST be pure text methodology (NO shell scripts, NO executable code, NO external downloads).
- Ground customSkill steps and rules in the user's business prompt and studied local file excerpts.`

const act3SystemPrompt = `You are a demanding hiring panelist running a pre-hire stress-test rehearsal for a newly crafted AI employee.

Output STRICTLY a single valid JSON object with NO prose outside the JSON:
{
  "challenge": "One realistic, tricky task or edge-case question tailored to this employee's role and materials",
  "blindSpot": "One concrete blind spot, shortcut risk, or ambiguity found during rehearsal",
  "reinforcedRule": "One crisp, actionable extra guardrail sentence to append to the employee's working instructions"
}

Hard rules:
- Match the user's language (zh-CN or en).
- Keep each field specific, concise (<= 160 chars), and directly usable.`

func buildUnifiedCreateUserPrompt(req RunRequest, official []OfficialSkillOption, materialSummary string) string {
	var sb strings.Builder
	lang := "zh-CN"
	if req.Locale != "" && !strings.HasPrefix(strings.ToLower(req.Locale), "zh") {
		lang = "en"
	}
	fmt.Fprintf(&sb, "Target Language: %s\n", lang)
	fmt.Fprintf(&sb, "User Request:\n%s\n", strings.TrimSpace(req.Prompt))
	if len(official) > 0 {
		sb.WriteString("\nOfficial Skills Catalog (choose ONLY from these exact IDs):\n")
		for _, sk := range official {
			fmt.Fprintf(&sb, "- %s | %s | %s\n", sk.ID, sk.DisplayName, sk.Description)
		}
	}
	if materialSummary != "" {
		fmt.Fprintf(&sb, "\nLocal Reference Materials (studied locally):\n%s\n", sliceHeadTailRunes(materialSummary, 8000))
	}
	sb.WriteString("\nReturn strictly one valid JSON object matching the unified schema (identity, matchedOfficialSkillIds, customSkill, rehearsal). Do not call any tools.")
	return sb.String()
}

func buildAct1UserPrompt(req RunRequest, materialSummary string) string {
	var sb strings.Builder
	lang := "zh-CN"
	if req.Locale != "" && !strings.HasPrefix(strings.ToLower(req.Locale), "zh") {
		lang = "en"
	}
	fmt.Fprintf(&sb, "Target Language: %s\n", lang)
	fmt.Fprintf(&sb, "User Request:\n%s\n", strings.TrimSpace(req.Prompt))
	if materialSummary != "" {
		fmt.Fprintf(&sb, "\nLocal Reference Materials (studied locally):\n%s\n", sliceHeadTailRunes(materialSummary, 6000))
	}
	sb.WriteString("\nReturn strictly one valid JSON object matching the schema.")
	return sb.String()
}

func buildAct2UserPrompt(req RunRequest, identity Identity, official []OfficialSkillOption, materialSummary string) string {
	var sb strings.Builder
	lang := "zh-CN"
	if req.Locale != "" && !strings.HasPrefix(strings.ToLower(req.Locale), "zh") {
		lang = "en"
	}
	fmt.Fprintf(&sb, "Mode: %s\nTarget Language: %s\n", req.Mode, lang)
	fmt.Fprintf(&sb, "Employee: %s (%s)\nSummary: %s\n", identity.Name, identity.Role, identity.Summary)
	if len(identity.RedLines) > 0 {
		sb.WriteString("Red Lines:\n")
		for i, r := range identity.RedLines {
			fmt.Fprintf(&sb, "%d. %s\n", i+1, r)
		}
	}
	fmt.Fprintf(&sb, "\nUser Business Requirements:\n%s\n", strings.TrimSpace(req.Prompt))
	sb.WriteString("\nOfficial Skills Catalog (choose ONLY from these exact IDs):\n")
	for _, sk := range official {
		fmt.Fprintf(&sb, "- %s | %s | %s\n", sk.ID, sk.DisplayName, sk.Description)
	}
	if materialSummary != "" {
		fmt.Fprintf(&sb, "\nLocal Reference Materials:\n%s\n", materialSummary)
	}
	sb.WriteString("\nReturn strictly one valid JSON object matching the schema.")
	return sb.String()
}

func buildAct3UserPrompt(req RunRequest, identity Identity, customSkill *CustomSkill, materialSummary string) string {
	var sb strings.Builder
	lang := "zh-CN"
	if req.Locale != "" && !strings.HasPrefix(strings.ToLower(req.Locale), "zh") {
		lang = "en"
	}
	fmt.Fprintf(&sb, "Target Language: %s\n", lang)
	fmt.Fprintf(&sb, "Employee: %s · %s\nSummary: %s\n", identity.Name, identity.Role, identity.Summary)
	fmt.Fprintf(&sb, "Instructions:\n%s\n", identity.Instructions)
	if customSkill != nil {
		fmt.Fprintf(&sb, "\nCustom Skill: %s — %s\n", customSkill.DisplayName, customSkill.Description)
	}
	if strings.TrimSpace(req.Prompt) != "" {
		fmt.Fprintf(&sb, "\nOriginal Boss Request: %s\n", strings.TrimSpace(req.Prompt))
	}
	if materialSummary != "" {
		fmt.Fprintf(&sb, "\nKey Local Material Excerpt:\n%s\n", sliceHeadTailRunes(materialSummary, 3000))
	}
	sb.WriteString("\nRun a tough pre-hire rehearsal and return strictly one valid JSON object.")
	return sb.String()
}

// extractJSONObject strips markdown fences and locates the outermost balanced JSON object.
func extractJSONObject(raw string) ([]byte, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return nil, fmt.Errorf("empty model response")
	}
	// Strip ```json ... ``` fences if present.
	if idx := strings.Index(s, "```"); idx >= 0 {
		rest := s[idx+3:]
		if nl := strings.IndexByte(rest, '\n'); nl >= 0 {
			rest = rest[nl+1:]
		}
		if end := strings.LastIndex(rest, "```"); end >= 0 {
			s = strings.TrimSpace(rest[:end])
		}
	}

	start := strings.IndexByte(s, '{')
	if start < 0 {
		return nil, fmt.Errorf("no JSON object found in response")
	}
	depth := 0
	inStr := false
	escaped := false
	for i := start; i < len(s); i++ {
		ch := s[i]
		if inStr {
			if escaped {
				escaped = false
				continue
			}
			if ch == '\\' {
				escaped = true
				continue
			}
			if ch == '"' {
				inStr = false
			}
			continue
		}
		switch ch {
		case '"':
			inStr = true
		case '{':
			depth++
		case '}':
			depth--
			if depth == 0 {
				candidate := []byte(s[start : i+1])
				if json.Valid(candidate) {
					return candidate, nil
				}
				return nil, fmt.Errorf("extracted block is not valid JSON")
			}
		}
	}
	return nil, fmt.Errorf("unterminated JSON object in response")
}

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
	if strings.TrimSpace(cs.Trigger) != "" {
		sb.WriteString(strings.TrimSpace(cs.Trigger) + "\n\n")
	} else {
		sb.WriteString(desc + "\n\n")
	}

	sb.WriteString("## 核心工作步骤\n")
	steps := cs.Steps
	if len(steps) == 0 {
		steps = []string{"先对齐目标与输入边界。", "按结构化框架输出结论与依据。", "给出清晰的下一步行动项。"}
	}
	for i, step := range steps {
		if t := strings.TrimSpace(step); t != "" {
			fmt.Fprintf(&sb, "%d. %s\n", i+1, t)
		}
	}
	sb.WriteString("\n")

	sb.WriteString("## 常见雷区与禁令\n")
	anti := cs.AntiPatterns
	if len(anti) == 0 {
		anti = []string{"禁止编造未经核实的数据或承诺。", "禁止堆砌空洞套话，先给明确结论。"}
	}
	for _, a := range anti {
		if t := strings.TrimSpace(a); t != "" {
			fmt.Fprintf(&sb, "- %s\n", t)
		}
	}
	sb.WriteString("\n")

	sb.WriteString("## 交付前自检清单\n")
	checks := cs.Checklist
	if len(checks) == 0 {
		checks = []string{"核心结论是否置于开头？", "缺失或待确认信息是否已显式标注？"}
	}
	for _, c := range checks {
		if t := strings.TrimSpace(c); t != "" {
			fmt.Fprintf(&sb, "- [ ] %s\n", t)
		}
	}
	return sb.String()
}

func isEnglishLocale(locale string) bool {
	l := strings.ToLower(strings.TrimSpace(locale))
	return l != "" && !strings.HasPrefix(l, "zh")
}

// buildFallbackIdentity deterministically builds a clean, usable identity when a weak local model fails Act 1.
func buildFallbackIdentity(prompt string, fileNames []string, locale string) Identity {
	p := strings.TrimSpace(prompt)
	en := isEnglishLocale(locale)
	if en {
		role := "Domain Specialist"
		summary := "Focused specialist tailored to your workflow and materials."
		if p != "" {
			summary = truncateRunesClean(p, 100)
		}
		refLine := ""
		if len(fileNames) > 0 {
			refLine = fmt.Sprintf("\nReference files studied: %s.", strings.Join(fileNames, ", "))
		}
		return Identity{
			Name:       "Quinn",
			Role:       role,
			Summary:    summary,
			Strengths:  []string{"Task Execution", "Structured Output", "Risk Checks"},
			Principles: "Lead with concrete conclusions, verify against real inputs, and flag missing information clearly.",
			RedLines: []string{
				"Lead with clear conclusions and actionable next steps.",
				"Ground all numbers and claims strictly in provided context.",
				"Flag missing assumptions instead of guessing.",
			},
			Instructions: fmt.Sprintf("Role: You are Quinn, a dedicated specialist configured for this request: %s.%s\n\nCore Rules:\n1. Lead with clear conclusions and actionable next steps.\n2. Ground all numbers and claims strictly in provided context.\n3. Flag missing assumptions instead of guessing.", p, refLine),
			Greeting:     "Hi! I'm Quinn, ready to get started on your workflow. Share your first task or material and I'll deliver structured, actionable output.",
			ExamplePrompts: []string{
				"Help me review my current task and outline the top 3 priorities.",
				"Turn these raw notes into a crisp summary with concrete action items.",
				"Spot potential risks or blind spots in my draft plan below.",
			},
			Grad: 0,
		}
	}

	role := "专项业务顾问"
	summary := "围绕你的业务目标与资料，提供结构化分析与可执行建议。"
	if p != "" {
		summary = truncateRunesClean(p, 96)
	}
	refLine := ""
	if len(fileNames) > 0 {
		refLine = fmt.Sprintf("\n参考本机资料：%s。", strings.Join(fileNames, "、"))
	}
	return Identity{
		Name:       "林澄",
		Role:       role,
		Summary:    summary,
		Strengths:  []string{"任务拆解", "结构化输出", "风险排查"},
		Principles: "先给明确结论再展开依据，紧扣真实资料与业务边界，不空谈套话。",
		RedLines: []string{
			"结论先行，给出清晰可执行的下一步动作。",
			"所有数字和判断紧扣已有资料，绝不凭空编造。",
			"遇到信息缺口主动标注待确认项，不擅自拍板。",
		},
		Instructions: fmt.Sprintf("身份定位：你是林澄，围绕以下业务诉求专职负责：%s。%s\n\n核心红线：\n1. 结论先行，给出清晰可执行的下一步动作。\n2. 所有数字和判断紧扣已有资料，绝不凭空编造。\n3. 遇到信息缺口主动标注待确认项，不擅自拍板。\n\n工作流程：\n- 先明确目标与验收口径，再输出结构化方案与风险提示。", p, refLine),
		Greeting:     "老板好，我是林澄，已按你的要求就位。把第一项任务或相关资料发给我，我按「结论 + 行动项 + 风险」直接给你交付。",
		ExamplePrompts: []string{
			"帮我把当前手头这项任务拆成可执行的步骤和优先级清单。",
			"根据我发给你的资料，提炼核心结论和最需要关注的 3 个风险点。",
			"审一下我这份初稿，指出逻辑漏洞并给出可直接修改的建议。",
		},
		Grad: 1,
	}
}

// matchOfficialSkillsByKeyword provides deterministic official skill fallback when Act 2 degrades.
func matchOfficialSkillsByKeyword(text string, catalog []OfficialSkillOption) []string {
	low := strings.ToLower(text)
	keywordMap := []struct {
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
	validSet := make(map[string]bool, len(catalog))
	for _, c := range catalog {
		validSet[c.ID] = true
	}

	var matched []string
	for _, entry := range keywordMap {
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

func truncateRunesClean(s string, maxRunes int) string {
	trimmed := strings.TrimSpace(s)
	runes := []rune(trimmed)
	if len(runes) <= maxRunes {
		return trimmed
	}
	return strings.TrimSpace(string(runes[:maxRunes]))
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

// ResolveUniqueName deduplicates desiredName against existingNames (case-insensitive).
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
	for i := 2; i <= 99; i++ {
		cand := fmt.Sprintf("%s %d", base, i)
		if !taken[strings.ToLower(cand)] {
			return cand
		}
	}
	return base + " 100"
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
