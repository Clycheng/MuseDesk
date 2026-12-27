package protocol

import (
	"strings"
	"testing"
	"unicode/utf8"
)

func TestNormalizeAgentProfileRuneTruncationDedupAndCaps(t *testing.T) {
	longSummary := strings.Repeat("你", 140)
	longStrength := strings.Repeat("汉", 30)
	longPrompt := strings.Repeat("示", 160)
	longSkill := strings.Repeat("s", 100)

	in := &AgentProfile{
		Summary: "  " + longSummary + "  ",
		Strengths: []string{
			" React ",
			"react",
			"REACT",
			"   ",
			longStrength,
			"Tag3",
			"Tag4",
			"Tag5",
			"Tag6",
			"Tag7Overflow",
		},
		ExamplePrompts: []string{
			"  Prompt A  ",
			"Prompt A",
			longPrompt,
			"Prompt 3",
			"Prompt 4",
			"Prompt 5 Overflow",
		},
		BoundSkills: []string{
			"skill-1", "skill-1", longSkill,
			"s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10", "s11", "s12", "s13-overflow",
		},
	}

	got := NormalizeAgentProfile(in)
	if got == nil {
		t.Fatal("expected normalized profile, got nil")
	}
	if !utf8.ValidString(got.Summary) || utf8.RuneCountInString(got.Summary) != MaxProfileSummaryRunes {
		t.Fatalf("expected valid UTF-8 summary of %d runes, got %d runes (valid=%v)",
			MaxProfileSummaryRunes, utf8.RuneCountInString(got.Summary), utf8.ValidString(got.Summary))
	}
	if len(got.Strengths) != MaxProfileStrengths {
		t.Fatalf("expected %d strengths, got %d: %v", MaxProfileStrengths, len(got.Strengths), got.Strengths)
	}
	if got.Strengths[0] != "React" {
		t.Fatalf("expected first casing preserved ('React'), got %q", got.Strengths[0])
	}
	if !utf8.ValidString(got.Strengths[1]) || utf8.RuneCountInString(got.Strengths[1]) != MaxProfileStrengthRunes {
		t.Fatalf("expected truncated Chinese strength of %d runes, got %d (%q)",
			MaxProfileStrengthRunes, utf8.RuneCountInString(got.Strengths[1]), got.Strengths[1])
	}
	if len(got.ExamplePrompts) != MaxProfileExamplePrompts {
		t.Fatalf("expected %d examplePrompts, got %d", MaxProfileExamplePrompts, len(got.ExamplePrompts))
	}
	if !utf8.ValidString(got.ExamplePrompts[1]) || utf8.RuneCountInString(got.ExamplePrompts[1]) != MaxProfileExamplePromptRunes {
		t.Fatalf("expected truncated Chinese prompt of %d runes, got %d",
			MaxProfileExamplePromptRunes, utf8.RuneCountInString(got.ExamplePrompts[1]))
	}
	if len(got.BoundSkills) != MaxProfileBoundSkills {
		t.Fatalf("expected %d boundSkills, got %d", MaxProfileBoundSkills, len(got.BoundSkills))
	}
	if utf8.RuneCountInString(got.BoundSkills[1]) != MaxProfileSkillNameRunes {
		t.Fatalf("expected truncated skill name of %d runes, got %d",
			MaxProfileSkillNameRunes, utf8.RuneCountInString(got.BoundSkills[1]))
	}
}

func TestNormalizeAndParseEmptyOrClearProfile(t *testing.T) {
	if got := NormalizeAgentProfile(&AgentProfile{
		Summary:        "   ",
		Strengths:      []string{"", "  "},
		ExamplePrompts: []string{"\t"},
		BoundSkills:    []string{},
	}); got != nil {
		t.Fatalf("expected nil for empty profile, got %+v", got)
	}

	// Explicit nil -> valid clear signal
	p, ok := ParseAgentProfile(nil)
	if !ok || p != nil {
		t.Fatalf("expected (nil, true) for explicit nil, got (%+v, %v)", p, ok)
	}

	// Explicit empty map -> valid clear signal
	p, ok = ParseAgentProfile(map[string]any{})
	if !ok || p != nil {
		t.Fatalf("expected (nil, true) for empty object, got (%+v, %v)", p, ok)
	}

	// Invalid type -> ok=false
	p, ok = ParseAgentProfile("invalid-string")
	if ok || p != nil {
		t.Fatalf("expected (nil, false) for invalid type, got (%+v, %v)", p, ok)
	}

	// Valid map payload
	p, ok = ParseAgentProfile(map[string]any{
		"summary":        "整理日报与周报",
		"strengths":      []any{"日报", "日报", "周报"},
		"examplePrompts": []any{"整理今日日报"},
		"boundSkills":    []any{"oil-tone"},
	})
	if !ok || p == nil || p.Summary != "整理日报与周报" || len(p.Strengths) != 2 || len(p.BoundSkills) != 1 {
		t.Fatalf("unexpected parsed profile: (%+v, %v)", p, ok)
	}

	raw := MarshalAgentProfile(p)
	if raw == "" {
		t.Fatal("expected non-empty JSON from MarshalAgentProfile")
	}
	roundTrip := UnmarshalAgentProfile(raw)
	if !AgentProfilesEqual(p, roundTrip) {
		t.Fatalf("round-trip mismatch: want %+v, got %+v", p, roundTrip)
	}
	if MarshalAgentProfile(nil) != "" {
		t.Fatal("expected empty string for nil profile")
	}
	if UnmarshalAgentProfile("{corrupt-json") != nil {
		t.Fatal("expected nil for corrupt JSON")
	}
}

func TestNormalizeAndParseInstructionsAndSkillRefs(t *testing.T) {
	longInstr := "  第一条红线\r\n第二条红线\r" + strings.Repeat("规", 2050) + "  "
	refs := []SkillRef{
		{ID: "meeting-minutes", Source: "official", Version: "1.0.0"},
		{ID: "MEETING-MINUTES", Source: "official", Version: "2.0.0"}, // duplicate case-insensitive same source
		{ID: "meeting-minutes", Source: "private"},                    // different source allowed
		{ID: "bad-src-skill", Source: "evil"},                         // invalid source -> fallback private
		{ID: "", Source: "official"},                                  // empty ID dropped
	}
	for i := 0; i < 15; i++ {
		refs = append(refs, SkillRef{ID: "extra-" + string(rune('a'+i)), Source: "agent", Version: strings.Repeat("1", 40)})
	}

	got := NormalizeAgentProfile(&AgentProfile{
		Instructions: longInstr,
		SkillRefs:    refs,
	})
	if got == nil {
		t.Fatal("expected normalized profile with instructions and skillRefs")
	}
	if strings.Contains(got.Instructions, "\r") {
		t.Fatalf("expected CR normalized to LF, got %q", got.Instructions[:32])
	}
	if !strings.HasPrefix(got.Instructions, "第一条红线\n第二条红线\n") {
		t.Fatalf("expected internal newlines preserved, got prefix %q", got.Instructions[:40])
	}
	if !utf8.ValidString(got.Instructions) || utf8.RuneCountInString(got.Instructions) != MaxProfileInstructionsRunes {
		t.Fatalf("expected %d runes in instructions, got %d", MaxProfileInstructionsRunes, utf8.RuneCountInString(got.Instructions))
	}
	if len(got.SkillRefs) != MaxProfileSkillRefs {
		t.Fatalf("expected %d skillRefs, got %d", MaxProfileSkillRefs, len(got.SkillRefs))
	}
	if got.SkillRefs[0].ID != "meeting-minutes" || got.SkillRefs[0].Source != "official" || got.SkillRefs[0].Version != "1.0.0" {
		t.Fatalf("unexpected first skillRef: %+v", got.SkillRefs[0])
	}
	if got.SkillRefs[1].ID != "meeting-minutes" || got.SkillRefs[1].Source != "private" {
		t.Fatalf("unexpected second skillRef: %+v", got.SkillRefs[1])
	}
	if got.SkillRefs[2].ID != "bad-src-skill" || got.SkillRefs[2].Source != "private" {
		t.Fatalf("expected invalid source fallback to private, got %+v", got.SkillRefs[2])
	}
	if utf8.RuneCountInString(got.SkillRefs[3].Version) != MaxProfileSkillVersionRunes {
		t.Fatalf("expected version truncated to %d runes, got %d", MaxProfileSkillVersionRunes, utf8.RuneCountInString(got.SkillRefs[3].Version))
	}

	// ParseAgentProfile via WS map payload + SQLite JSON round-trip + backward compat with legacy boundSkills-only JSON
	parsed, ok := ParseAgentProfile(map[string]any{
		"instructions": "先结论\r\n后细节",
		"skillRefs": []any{
			map[string]any{"id": "weekly-report", "source": "official", "version": "1.0.0"},
		},
	})
	if !ok || parsed == nil || parsed.Instructions != "先结论\n后细节" || len(parsed.SkillRefs) != 1 {
		t.Fatalf("ParseAgentProfile failed: (%+v, %v)", parsed, ok)
	}
	cloned := CloneAgentProfile(parsed)
	if !AgentProfilesEqual(parsed, cloned) {
		t.Fatalf("CloneAgentProfile mismatch")
	}
	legacy := UnmarshalAgentProfile(`{"summary":"老数据","boundSkills":["oil-tone"]}`)
	if legacy == nil || legacy.Summary != "老数据" || len(legacy.BoundSkills) != 1 || legacy.Instructions != "" || len(legacy.SkillRefs) != 0 {
		t.Fatalf("legacy profile_json compatibility broken: %+v", legacy)
	}

	// PresetID normalization, parsing, cloning, and equality
	withPreset, ok := ParseAgentProfile(map[string]any{
		"presetId": "  preset-chenmo  ",
		"summary":  "合同审校",
	})
	if !ok || withPreset == nil || withPreset.PresetID != "preset-chenmo" {
		t.Fatalf("expected PresetID parsed and trimmed, got %+v (ok=%v)", withPreset, ok)
	}
	if !AgentProfilesEqual(withPreset, CloneAgentProfile(withPreset)) {
		t.Fatal("expected cloned profile with PresetID to be equal")
	}
	otherPreset := CloneAgentProfile(withPreset)
	otherPreset.PresetID = "preset-xuzhi"
	if AgentProfilesEqual(withPreset, otherPreset) {
		t.Fatal("expected different PresetIDs not to be equal")
	}

	// Grad normalization, bounds, parsing, cloning, and equality (CR-03D2-N2)
	withGrad, ok := ParseAgentProfile(map[string]any{
		"summary": "色系持久化测试",
		"grad":    float64(4),
	})
	if !ok || withGrad == nil || withGrad.Grad == nil || *withGrad.Grad != 4 {
		t.Fatalf("expected Grad=4 parsed, got %+v (ok=%v)", withGrad, ok)
	}
	gradClone := CloneAgentProfile(withGrad)
	if !AgentProfilesEqual(withGrad, gradClone) {
		t.Fatal("expected cloned profile with Grad to be equal")
	}
	g5 := 5
	gradClone.Grad = &g5
	if AgentProfilesEqual(withGrad, gradClone) {
		t.Fatal("expected different Grads not to be equal")
	}
	gradRoundTrip := UnmarshalAgentProfile(MarshalAgentProfile(withGrad))
	if gradRoundTrip == nil || gradRoundTrip.Grad == nil || *gradRoundTrip.Grad != 4 {
		t.Fatalf("expected Grad=4 round-trip, got %+v", gradRoundTrip)
	}
	invalidGrad, ok := ParseAgentProfile(map[string]any{
		"summary": "越界色系应忽略",
		"grad":    float64(99),
	})
	if !ok || invalidGrad == nil || invalidGrad.Grad != nil {
		t.Fatalf("expected out-of-range Grad dropped, got %+v", invalidGrad)
	}
}
