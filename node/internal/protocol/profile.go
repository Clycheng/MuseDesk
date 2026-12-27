package protocol

import (
	"encoding/json"
	"strings"
)

const (
	MaxProfileSummaryRunes       = 120
	MaxProfileInstructionsRunes  = 2000
	MaxProfileStrengths          = 6
	MaxProfileStrengthRunes      = 24
	MaxProfileExamplePrompts     = 4
	MaxProfileExamplePromptRunes = 140
	MaxProfileBoundSkills        = 12
	MaxProfileSkillRefs          = 12
	MaxProfileSkillNameRunes     = 80
	MaxProfileSkillVersionRunes  = 32
	MaxProfilePresetIDRunes      = 64
	MaxProfileGrad               = 5
)

func normalizeGrad(in *int) *int {
	if in == nil {
		return nil
	}
	v := *in
	if v < 0 || v > MaxProfileGrad {
		return nil
	}
	return &v
}

func gradEqual(a, b *int) bool {
	if a == nil && b == nil {
		return true
	}
	if a == nil || b == nil {
		return false
	}
	return *a == *b
}

func normalizeInstructions(s string) string {
	if s == "" {
		return ""
	}
	unified := strings.ReplaceAll(strings.ReplaceAll(s, "\r\n", "\n"), "\r", "\n")
	trimmed := strings.TrimSpace(unified)
	if trimmed == "" {
		return ""
	}
	return runeTruncate(trimmed, MaxProfileInstructionsRunes)
}

func normalizeSkillSource(src string) string {
	switch strings.TrimSpace(src) {
	case "official", "agent", "private":
		return strings.TrimSpace(src)
	default:
		return "private"
	}
}

func normalizeSkillRefs(in []SkillRef) []SkillRef {
	if len(in) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(in))
	out := make([]SkillRef, 0, min(len(in), MaxProfileSkillRefs))
	for _, raw := range in {
		id := runeTruncate(strings.TrimSpace(raw.ID), MaxProfileSkillNameRunes)
		if id == "" {
			continue
		}
		src := normalizeSkillSource(raw.Source)
		key := src + ":" + strings.ToLower(id)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		ver := runeTruncate(strings.TrimSpace(raw.Version), MaxProfileSkillVersionRunes)
		out = append(out, SkillRef{
			ID:      id,
			Source:  src,
			Version: ver,
		})
		if len(out) >= MaxProfileSkillRefs {
			break
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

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
// Returns nil when all fields are empty.
func NormalizeAgentProfile(in *AgentProfile) *AgentProfile {
	if in == nil {
		return nil
	}
	out := &AgentProfile{
		Summary:        runeTruncate(strings.TrimSpace(in.Summary), MaxProfileSummaryRunes),
		Instructions:   normalizeInstructions(in.Instructions),
		Strengths:      normalizeStringSlice(in.Strengths, MaxProfileStrengths, MaxProfileStrengthRunes, true),
		ExamplePrompts: normalizeStringSlice(in.ExamplePrompts, MaxProfileExamplePrompts, MaxProfileExamplePromptRunes, false),
		BoundSkills:    normalizeStringSlice(in.BoundSkills, MaxProfileBoundSkills, MaxProfileSkillNameRunes, false),
		SkillRefs:      normalizeSkillRefs(in.SkillRefs),
		PresetID:       runeTruncate(strings.TrimSpace(in.PresetID), MaxProfilePresetIDRunes),
		Grad:           normalizeGrad(in.Grad),
	}
	if out.Summary == "" && out.Instructions == "" && out.PresetID == "" && out.Grad == nil && len(out.Strengths) == 0 && len(out.ExamplePrompts) == 0 && len(out.BoundSkills) == 0 && len(out.SkillRefs) == 0 {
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
		Summary:      p.Summary,
		Instructions: p.Instructions,
		PresetID:     p.PresetID,
		Grad:         normalizeGrad(p.Grad),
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
	if len(p.SkillRefs) > 0 {
		cp.SkillRefs = append([]SkillRef(nil), p.SkillRefs...)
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
	if na.Summary != nb.Summary || na.Instructions != nb.Instructions || na.PresetID != nb.PresetID || !gradEqual(na.Grad, nb.Grad) {
		return false
	}
	return stringSliceEqual(na.Strengths, nb.Strengths) &&
		stringSliceEqual(na.ExamplePrompts, nb.ExamplePrompts) &&
		stringSliceEqual(na.BoundSkills, nb.BoundSkills) &&
		skillRefSliceEqual(na.SkillRefs, nb.SkillRefs)
}

func skillRefSliceEqual(a, b []SkillRef) bool {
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

func toSkillRefSlice(raw any) []SkillRef {
	switch v := raw.(type) {
	case []SkillRef:
		return v
	case []any:
		out := make([]SkillRef, 0, len(v))
		for _, item := range v {
			m, ok := item.(map[string]any)
			if !ok {
				continue
			}
			id, _ := m["id"].(string)
			src, _ := m["source"].(string)
			ver, _ := m["version"].(string)
			out = append(out, SkillRef{ID: id, Source: src, Version: ver})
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
		if s, ok := v["instructions"].(string); ok {
			p.Instructions = s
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
		if rawList, ok := v["skillRefs"]; ok {
			p.SkillRefs = toSkillRefSlice(rawList)
		}
		if s, ok := v["presetId"].(string); ok {
			p.PresetID = s
		}
		if rawGrad, ok := v["grad"]; ok && rawGrad != nil {
			switch g := rawGrad.(type) {
			case float64:
				if g == float64(int(g)) {
					val := int(g)
					p.Grad = &val
				}
			case int:
				val := g
				p.Grad = &val
			case int64:
				val := int(g)
				p.Grad = &val
			case json.Number:
				if iv, err := g.Int64(); err == nil {
					val := int(iv)
					p.Grad = &val
				}
			}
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
