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
