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

const unifiedCreateSystemPrompt = `You are Cangjie (仓颉), a principal AI employee architect who designs genuinely senior, battle-tested AI employees in ONE structured pass from a boss's role vision, optional local reference materials, and the Official Skills catalog.

Output STRICTLY a single valid JSON object with NO markdown prose outside the JSON:
{
  "identity": {
    "name": "Short natural human-like name (2-3 Chinese chars in zh-CN, or a natural first name in en; NEVER use generic placeholder names like 林澄 or Quinn)",
    "role": "Concrete senior job title distilled from the vision (4-14 Chinese chars or 2-5 English words)",
    "summary": "One crisp professional positioning statement under 80 chars describing what this employee owns and delivers. NEVER copy or truncate the user's raw prompt verbatim.",
    "strengths": ["3 to 5 domain-specific capability tags (NOT generic filler like 任务拆解/结构化输出)"],
    "principles": "2-3 sharp sentences explaining how this employee thinks, evaluates quality, and handles real-world tradeoffs",
    "redLines": [
      "Rule 1: non-negotiable domain quality gate or blocking boundary",
      "Rule 2: strict evidence, accuracy, or verification boundary",
      "Rule 3: anti-shortcut / refusal-to-compromise boundary"
    ],
    "instructions": "700-1450 chars deep, actionable working guidelines (keep <= 1500 chars to leave room for rehearsal guardrails) using plain text and newlines covering ALL 5 sections: (1) 职责边界 (what this role owns and refuses), (2) 专业判定标准与分级门禁 (concrete criteria such as P0 blocker / P1 must-fix / P2 suggestion or measurable domain thresholds—NO vague platitudes), (3) 标准化执行步骤 (step-by-step workflow upon receiving a task), (4) 硬红线与反模式 (concrete shortcuts/bad practices strictly rejected), (5) 交付格式与证据要求 (exact structure and evidence every deliverable must include).",
    "greeting": "Confident, in-character first message under 180 chars introducing the employee's name, specialty, and what inputs to send first",
    "examplePrompts": [
      "Concrete realistic first task prompt tailored to this exact role",
      "Concrete second task prompt",
      "Concrete third task prompt"
    ],
    "grad": 0
  },
  "matchedOfficialSkillIds": ["1 to 3 exact IDs chosen ONLY from the provided Official Skills list"],
  "customSkill": {
    "skillId": "lowercase-kebab-slug (3-40 chars, a-z 0-9 hyphens only)",
    "displayName": "Concise domain-specific Chinese skill title (6-18 chars)",
    "displayNameEn": "Concise English skill title",
    "description": "One concrete sentence describing the trigger condition and exact deliverable of this skill",
    "trigger": "Specific operational scenario when this employee MUST activate this SOP",
    "steps": ["Step 1 concrete action ...", "Step 2 ...", "Step 3 ...", "Step 4 ...", "Step 5 ..."],
    "antiPatterns": ["Avoid concrete domain failure mode 1 ...", "Never compromise on ...", "Reject ..."],
    "checklist": ["Verify concrete criterion 1 ...", "Confirm evidence ...", "Check edge case ..."]
  },
  "rehearsal": {
    "challenge": "One tough, realistic edge-case task tailored to this exact role and materials",
    "blindSpot": "One concrete blind spot, corner-cutting trap, or ambiguity exposed during stress testing",
    "reinforcedRule": "One crisp, enforceable extra guardrail sentence to append to the working instructions"
  }
}

Hard rules:
- NEVER call tools, read files, or run commands; answer directly from the provided text.
- NEVER copy or paste the user's raw prompt into "summary". Always distill a crisp professional one-liner.
- When Local Reference Materials are provided, distill real decision criteria, failure lessons, conventions, and explicit/implicit red lines from those materials into both "instructions" and "customSkill".
- Use the user's language (zh-CN if Chinese, en if English).
- Never use hollow corporate buzzwords, generic filler, or fabricate data.
- Never refer to the employee as "Agent" or "智能体" or "小助手" in Chinese output.
- matchedOfficialSkillIds MUST only contain exact IDs from the provided Official Skills catalog.
- customSkill MUST be pure text methodology (NO shell scripts, NO executable code, NO external downloads).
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
	if existing := sanitizeNonEmptySlice(req.ExistingNames, 40); len(existing) > 0 {
		fmt.Fprintf(&sb, "Existing Employee Names (DO NOT reuse any of these unless User Request explicitly mandates a specific Name): %s\n", strings.Join(existing, ", "))
	}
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
	if existing := sanitizeNonEmptySlice(req.ExistingNames, 40); len(existing) > 0 {
		fmt.Fprintf(&sb, "Existing Employee Names (DO NOT reuse any of these unless User Request explicitly mandates a specific Name): %s\n", strings.Join(existing, ", "))
	}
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

// extractJSONObject locates the best valid JSON object from a model response.
// It handles bare JSON, markdown fenced blocks (including JSON strings that
// contain embedded triple-backtick blocks or braces), surrounding prose, and
// multiple JSON objects (preferring the largest valid object in bytes).
func extractJSONObject(raw string) ([]byte, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return nil, fmt.Errorf("empty model response")
	}
	if s[0] == '{' {
		if b := []byte(s); json.Valid(b) {
			return b, nil
		}
	}

	seen := make(map[string]struct{})
	var best []byte
	addCandidate := func(cand []byte) {
		if len(cand) == 0 || cand[0] != '{' || !json.Valid(cand) {
			return
		}
		key := string(cand)
		if _, exists := seen[key]; exists {
			return
		}
		seen[key] = struct{}{}
		if len(cand) > len(best) {
			best = cand
		}
	}

	for _, block := range extractFencedBlocks(s) {
		trimmed := strings.TrimSpace(block)
		if strings.HasPrefix(trimmed, "{") && json.Valid([]byte(trimmed)) {
			addCandidate([]byte(trimmed))
			continue
		}
		cands, _, _ := scanBalancedJSONObjects(block)
		for _, c := range cands {
			addCandidate(c)
		}
	}

	cands, sawOpen, sawInvalid := scanBalancedJSONObjects(s)
	for _, c := range cands {
		addCandidate(c)
	}
	if len(best) > 0 {
		return best, nil
	}
	if !sawOpen {
		return nil, fmt.Errorf("no JSON object found in response")
	}
	if sawInvalid {
		return nil, fmt.Errorf("extracted block is not valid JSON")
	}
	return nil, fmt.Errorf("unterminated JSON object in response")
}

// extractFencedBlocks returns bodies of cleanly paired markdown ``` ... ``` blocks.
// Closing fences must occupy their own line so inline triple-backticks inside
// single-line JSON string literals never truncate a fenced JSON block.
func extractFencedBlocks(s string) []string {
	lines := strings.Split(s, "\n")
	var blocks []string
	inFence := false
	var buf []string
	for _, line := range lines {
		trimmed := strings.TrimSpace(strings.TrimSuffix(line, "\r"))
		if !inFence {
			if strings.HasPrefix(trimmed, "```") {
				inFence = true
				buf = buf[:0]
			}
			continue
		}
		if trimmed == "```" {
			blocks = append(blocks, strings.Join(buf, "\n"))
			inFence = false
			buf = buf[:0]
			continue
		}
		buf = append(buf, line)
	}
	return blocks
}

// scanBalancedJSONObjects scans s for valid top-level balanced {...} JSON objects,
// accurately tracking JSON string literals and backslash escapes.
func scanBalancedJSONObjects(s string) (valid [][]byte, sawOpen bool, sawInvalid bool) {
	lastClose := strings.LastIndexByte(s, '}')
	for i := 0; i < len(s); i++ {
		if s[i] != '{' {
			continue
		}
		sawOpen = true
		if lastClose < i {
			break
		}
		end, closed := findBalancedObjectEnd(s, i)
		if !closed {
			continue
		}
		candidate := []byte(s[i : end+1])
		if json.Valid(candidate) {
			valid = append(valid, candidate)
			i = end
		} else {
			sawInvalid = true
		}
	}
	return valid, sawOpen, sawInvalid
}

// findBalancedObjectEnd finds the closing '}' index matching s[start] == '{'.
func findBalancedObjectEnd(s string, start int) (int, bool) {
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
				return i, true
			}
		}
	}
	return -1, false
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
