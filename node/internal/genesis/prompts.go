package genesis

import (
	"fmt"
	"strings"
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

func resolvePromptLang(locale string) string {
	if locale != "" && !strings.HasPrefix(strings.ToLower(locale), "zh") {
		return "en"
	}
	return "zh-CN"
}

func buildUnifiedCreateUserPrompt(req RunRequest, official []OfficialSkillOption, materialSummary string) string {
	var sb strings.Builder
	fmt.Fprintf(&sb, "Target Language: %s\n", resolvePromptLang(req.Locale))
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
	fmt.Fprintf(&sb, "Target Language: %s\n", resolvePromptLang(req.Locale))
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
	fmt.Fprintf(&sb, "Mode: %s\nTarget Language: %s\n", req.Mode, resolvePromptLang(req.Locale))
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
	fmt.Fprintf(&sb, "Target Language: %s\n", resolvePromptLang(req.Locale))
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
