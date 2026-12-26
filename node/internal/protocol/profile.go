package protocol

import (
	"encoding/json"
	"strings"
)

const (
	MaxProfileSummaryRunes       = 120
	MaxProfileStrengths          = 6
	MaxProfileStrengthRunes      = 24
	MaxProfileExamplePrompts     = 4
	MaxProfileExamplePromptRunes = 140
	MaxProfileBoundSkills        = 12
	MaxProfileSkillNameRunes     = 80
)

func runeTruncate(s string, maxRunes int) string {
	if maxRunes <= 0 || s == "" {
		return ""
	}
	runes := []rune(s)
	if len(runes) <= maxRunes {
		return s
	}
	return strings.TrimSpace(string(runes[:maxRunes]))
}

func normalizeStringSlice(in []string, maxItems, maxRunes int, caseInsensitive bool) []string {
	if len(in) == 0 || maxItems <= 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(in))
	out := make([]string, 0, min(len(in), maxItems))
	for _, raw := range in {
		item := runeTruncate(strings.TrimSpace(raw), maxRunes)
		if item == "" {
			continue
		}
		key := item
		if caseInsensitive {
			key = strings.ToLower(item)
		}
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, item)
		if len(out) >= maxItems {
			break
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

// NormalizeAgentProfile sanitizes, deduplicates, and bounds all fields using rune counts.
// Returns nil when all four fields are empty.
func NormalizeAgentProfile(in *AgentProfile) *AgentProfile {
	if in == nil {
		return nil
	}
	out := &AgentProfile{
		Summary:        runeTruncate(strings.TrimSpace(in.Summary), MaxProfileSummaryRunes),
		Strengths:      normalizeStringSlice(in.Strengths, MaxProfileStrengths, MaxProfileStrengthRunes, true),
		ExamplePrompts: normalizeStringSlice(in.ExamplePrompts, MaxProfileExamplePrompts, MaxProfileExamplePromptRunes, false),
		BoundSkills:    normalizeStringSlice(in.BoundSkills, MaxProfileBoundSkills, MaxProfileSkillNameRunes, false),
	}
	if out.Summary == "" && len(out.Strengths) == 0 && len(out.ExamplePrompts) == 0 && len(out.BoundSkills) == 0 {
		return nil
	}
	return out
}

// CloneAgentProfile returns a deep copy of p (or nil if p is nil).
func CloneAgentProfile(p *AgentProfile) *AgentProfile {
	if p == nil {
		return nil
	}
	cp := &AgentProfile{
		Summary: p.Summary,
	}
	if len(p.Strengths) > 0 {
		cp.Strengths = append([]string(nil), p.Strengths...)
	}
	if len(p.ExamplePrompts) > 0 {
		cp.ExamplePrompts = append([]string(nil), p.ExamplePrompts...)
	}
	if len(p.BoundSkills) > 0 {
		cp.BoundSkills = append([]string(nil), p.BoundSkills...)
	}
	return cp
}

// AgentProfilesEqual compares two AgentProfiles after normalization.
func AgentProfilesEqual(a, b *AgentProfile) bool {
	na := NormalizeAgentProfile(a)
	nb := NormalizeAgentProfile(b)
	if na == nil && nb == nil {
		return true
	}
	if na == nil || nb == nil {
		return false
	}
	if na.Summary != nb.Summary {
		return false
	}
	return stringSliceEqual(na.Strengths, nb.Strengths) &&
		stringSliceEqual(na.ExamplePrompts, nb.ExamplePrompts) &&
		stringSliceEqual(na.BoundSkills, nb.BoundSkills)
}

func stringSliceEqual(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func toStringSlice(raw any) []string {
	switch v := raw.(type) {
	case []string:
		return v
	case []any:
		out := make([]string, 0, len(v))
		for _, item := range v {
			if s, ok := item.(string); ok {
				out = append(out, s)
			}
		}
		return out
	default:
		return nil
	}
}

// ParseAgentProfile parses a profile field from a WebSocket envelope body.
// The second return value indicates whether the input was a valid profile payload (including explicit nil/empty clear).
func ParseAgentProfile(raw any) (*AgentProfile, bool) {
	if raw == nil {
		return nil, true
	}
	switch v := raw.(type) {
	case *AgentProfile:
		return NormalizeAgentProfile(v), true
	case AgentProfile:
		return NormalizeAgentProfile(&v), true
	case map[string]any:
		p := &AgentProfile{}
		if s, ok := v["summary"].(string); ok {
			p.Summary = s
		}
		if rawList, ok := v["strengths"]; ok {
			p.Strengths = toStringSlice(rawList)
		}
		if rawList, ok := v["examplePrompts"]; ok {
			p.ExamplePrompts = toStringSlice(rawList)
		}
		if rawList, ok := v["boundSkills"]; ok {
			p.BoundSkills = toStringSlice(rawList)
		}
		return NormalizeAgentProfile(p), true
	default:
		return nil, false
	}
}

// MarshalAgentProfile encodes a normalized AgentProfile to JSON for SQLite storage.
// Empty profiles serialize to "".
func MarshalAgentProfile(p *AgentProfile) string {
	norm := NormalizeAgentProfile(p)
	if norm == nil {
		return ""
	}
	raw, err := json.Marshal(norm)
	if err != nil {
		return ""
	}
	return string(raw)
}

// UnmarshalAgentProfile decodes a persisted JSON profile string safely.
// Empty or malformed JSON returns nil without failing startup.
func UnmarshalAgentProfile(raw string) *AgentProfile {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || trimmed == "{}" || trimmed == "null" {
		return nil
	}
	var p AgentProfile
	if err := json.Unmarshal([]byte(trimmed), &p); err != nil {
		return nil
	}
	return NormalizeAgentProfile(&p)
}
