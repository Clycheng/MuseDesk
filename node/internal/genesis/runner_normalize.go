package genesis

import (
	"encoding/json"
	"errors"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

type unifiedCreatePayload struct {
	Identity                *Identity    `json:"identity"`
	MatchedOfficialSkillIDs []string     `json:"matchedOfficialSkillIds"`
	EnhancedInstructions    string       `json:"enhancedInstructions"`
	CustomSkill             *CustomSkill `json:"customSkill"`
	Rehearsal               *Rehearsal   `json:"rehearsal"`
}

func sanitizeLogPreview(raw string, maxRunes int) string {
	cleaned := strings.Map(func(r rune) rune {
		if r == '\r' || r == '\n' || r == '\t' {
			return ' '
		}
		if r < 0x20 || r == 0x7f {
			return -1
		}
		return r
	}, raw)
	cleaned = strings.Join(strings.Fields(cleaned), " ")
	return truncateRunesClean(cleaned, maxRunes)
}

func parseUnifiedCreate(raw string, req RunRequest) (unifiedRunResult, error) {
	js, err := extractJSONObject(raw)
	if err != nil {
		return unifiedRunResult{}, err
	}
	var payload unifiedCreatePayload
	if err := json.Unmarshal(js, &payload); err == nil && payload.Identity != nil {
		id, idErr := normalizeParsedIdentity(*payload.Identity, req)
		if idErr == nil {
			out := unifiedRunResult{identity: id}
			matched := filterValidOfficialIDs(payload.MatchedOfficialSkillIDs, req.OfficialSkills)
			cs := normalizeCustomSkill(payload.CustomSkill)
			if cs != nil || len(matched) > 0 || len(payload.MatchedOfficialSkillIDs) > 0 {
				out.skills = &unifiedSkillsResult{
					matchedIDs:           matched,
					customSkill:          cs,
					enhancedInstructions: strings.TrimSpace(payload.EnhancedInstructions),
				}
			}
			if reh := normalizeRehearsal(payload.Rehearsal); reh != nil {
				out.rehearsal = reh
			}
			return out, nil
		}
	}
	// Fallback: accept flat Act 1 identity JSON (e.g. simpler models or multi-act mocks).
	id, err := parseAct1Identity(raw, req)
	if err != nil {
		return unifiedRunResult{}, err
	}
	return unifiedRunResult{identity: id}, nil
}

func parseAct1Identity(raw string, req RunRequest) (Identity, error) {
	js, err := extractJSONObject(raw)
	if err != nil {
		return Identity{}, err
	}
	var parsed Identity
	if err := json.Unmarshal(js, &parsed); err != nil {
		return Identity{}, err
	}
	return normalizeParsedIdentity(parsed, req)
}

func normalizeParsedIdentity(parsed Identity, req RunRequest) (Identity, error) {
	parsed.Name = strings.TrimSpace(parsed.Name)
	parsed.Role = strings.TrimSpace(parsed.Role)
	parsed.Summary = strings.TrimSpace(parsed.Summary)
	parsed.Instructions = strings.TrimSpace(parsed.Instructions)
	if parsed.Name == "" || parsed.Role == "" || parsed.Summary == "" || parsed.Instructions == "" {
		return Identity{}, errors.New("incomplete identity: name, role, summary, and instructions are required")
	}
	defStrengths, defRedLines, defGreeting, defExamples := defaultSecondaryIdentityFields(parsed.Name, parsed.Role, req.Locale)
	parsed.Summary = truncateRunesClean(parsed.Summary, protocol.MaxProfileSummaryRunes)
	parsed.Strengths = sanitizeNonEmptySlice(parsed.Strengths, protocol.MaxProfileStrengths)
	if len(parsed.Strengths) == 0 {
		parsed.Strengths = defStrengths
	}
	parsed.RedLines = sanitizeNonEmptySlice(parsed.RedLines, 3)
	if len(parsed.RedLines) == 0 {
		parsed.RedLines = defRedLines
	}
	parsed.Instructions = truncateRunesClean(parsed.Instructions, protocol.MaxProfileInstructionsRunes)
	parsed.Greeting = strings.TrimSpace(parsed.Greeting)
	if parsed.Greeting == "" {
		parsed.Greeting = defGreeting
	}
	parsed.Greeting = truncateRunesClean(parsed.Greeting, MaxGreetingRunes)
	parsed.ExamplePrompts = sanitizeNonEmptySlice(parsed.ExamplePrompts, 3)
	if len(parsed.ExamplePrompts) == 0 {
		parsed.ExamplePrompts = defExamples
	}
	parsed.Grad = clampGrad(parsed.Grad)
	return parsed, nil
}

func normalizeCustomSkill(raw *CustomSkill) *CustomSkill {
	if raw == nil || (strings.TrimSpace(raw.DisplayName) == "" && strings.TrimSpace(raw.SkillID) == "") {
		return nil
	}
	c := *raw
	c.SkillID = SlugifySafeSkillID(c.SkillID, "custom-playbook")
	c.DisplayName = truncateRunesClean(c.DisplayName, 40)
	c.DisplayNameEn = truncateRunesClean(c.DisplayNameEn, 60)
	c.Description = truncateRunesClean(c.Description, 160)
	c.Trigger = truncateRunesClean(c.Trigger, 200)
	c.Steps = sanitizeNonEmptySlice(c.Steps, 6)
	c.AntiPatterns = sanitizeNonEmptySlice(c.AntiPatterns, 5)
	c.Checklist = sanitizeNonEmptySlice(c.Checklist, 5)
	c.Markdown = BuildCustomSkillMarkdown(&c)
	return &c
}

func normalizeRehearsal(raw *Rehearsal) *Rehearsal {
	if raw == nil {
		return nil
	}
	reh := *raw
	reh.Challenge = truncateRunesClean(reh.Challenge, 220)
	reh.BlindSpot = truncateRunesClean(reh.BlindSpot, 220)
	reh.ReinforcedRule = truncateRunesClean(reh.ReinforcedRule, 200)
	if reh.Challenge == "" && reh.BlindSpot == "" && reh.ReinforcedRule == "" {
		return nil
	}
	return &reh
}

func clampGrad(g int) int {
	if g < 0 || g > 5 {
		return 0
	}
	return g
}
