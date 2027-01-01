package genesis

import (
	"context"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestGenesisRunnerNormalizeHelpers(t *testing.T) {
	if got := sanitizeLogPreview("a\r\n\t\x01b   c\x7fd", 10); got != "a b cd" {
		t.Fatalf("sanitizeLogPreview = %q", got)
	}
	if clampGrad(-1) != 0 || clampGrad(6) != 0 || clampGrad(3) != 3 {
		t.Fatalf("unexpected clampGrad results")
	}
	if _, err := normalizeParsedIdentity(Identity{Name: "OnlyName"}, RunRequest{}); err == nil {
		t.Fatalf("expected incomplete identity error")
	}
	norm, err := normalizeParsedIdentity(Identity{
		Name: " Growth Lead ", Role: " Growth ", Summary: " Drives retention ", Instructions: " Always verify ", Grad: 99,
	}, RunRequest{Locale: "en-US"})
	if err != nil {
		t.Fatalf("normalizeParsedIdentity err = %v", err)
	}
	if norm.Grad != 0 || len(norm.Strengths) == 0 || len(norm.RedLines) == 0 || norm.Greeting == "" || len(norm.ExamplePrompts) == 0 {
		t.Fatalf("expected default secondary fields & clamped grad, got %+v", norm)
	}
	if normalizeCustomSkill(nil) != nil || normalizeCustomSkill(&CustomSkill{}) != nil {
		t.Fatalf("expected empty custom skill to normalize to nil")
	}
	cs := normalizeCustomSkill(&CustomSkill{SkillID: "Bad ID!!", DisplayName: "Playbook", Steps: []string{"s1", "  "}})
	if cs == nil || cs.SkillID == "" || !strings.Contains(cs.Markdown, "Playbook") {
		t.Fatalf("unexpected normalized custom skill: %+v", cs)
	}
	if normalizeRehearsal(nil) != nil || normalizeRehearsal(&Rehearsal{}) != nil {
		t.Fatalf("expected empty rehearsal to normalize to nil")
	}
	if reh := normalizeRehearsal(&Rehearsal{Challenge: "edge", ReinforcedRule: "never guess"}); reh == nil || reh.ReinforcedRule != "never guess" {
		t.Fatalf("unexpected normalized rehearsal: %+v", reh)
	}
}

func TestParseUnifiedCreateAndFlatFallback(t *testing.T) {
	req := RunRequest{
		Locale:         "zh-CN",
		OfficialSkills: []OfficialSkillOption{{ID: "code-review", DisplayName: "CR"}},
	}
	unifiedJSON := `{"identity":{"name":"小墨","role":"研发","summary":"写代码","instructions":"严谨"},"matchedOfficialSkillIds":["code-review","unknown"],"customSkill":{"skillId":"qa-check","displayName":"QA"},"rehearsal":{"challenge":"超时","reinforcedRule":"必须加超时"}}`
	res, err := parseUnifiedCreate(unifiedJSON, req)
	if err != nil || res.identity.Name != "小墨" || res.skills == nil || len(res.skills.matchedIDs) != 1 || res.skills.customSkill == nil || res.rehearsal == nil {
		t.Fatalf("unified parse failed: res=%+v err=%v", res, err)
	}
	flatJSON := `{"name":"平铺员","role":"分析","summary":"看数据","instructions":"只看真实指标"}`
	flat, err := parseUnifiedCreate(flatJSON, req)
	if err != nil || flat.identity.Name != "平铺员" || flat.skills != nil || flat.rehearsal != nil {
		t.Fatalf("flat fallback failed: res=%+v err=%v", flat, err)
	}
}

func TestGenesisRunMissingInvokeSpecializeEnglishGuardrailAndConcurrency(t *testing.T) {
	if _, err := Run(context.Background(), RunRequest{GenesisID: "g0"}); err == nil {
		t.Fatalf("expected missing invoker error")
	}

	var acts []string
	draft, err := Run(context.Background(), RunRequest{
		GenesisID: "g-spec",
		Mode:      ModeSpecialize,
		Prompt:    "focus on SaaS pricing",
		Engine:    protocol.EngineCodex,
		Locale:    "en-US",
		BasePreset: &BasePresetInput{
			PresetID: "pm-base", Name: "PM", Role: "PM", Summary: "S", Instructions: "Base rules",
		},
		Invoke: func(ctx context.Context, engineID protocol.EngineID, sys, user string) (string, error) {
			return `{"matchedOfficialSkillIds":[],"enhancedInstructions":""}`, nil
		},
		OnEvent: func(ev Event) { acts = append(acts, ev.Act+":"+ev.Status) },
	})
	if err != nil {
		t.Fatalf("specialize Run err = %v", err)
	}
	if draft.Rehearsal != nil || !strings.Contains(draft.Instructions, "[Custom Business Training]") {
		t.Fatalf("unexpected specialize draft: %+v", draft)
	}
	for _, a := range acts {
		if strings.HasPrefix(a, ActRehearsal+":") {
			t.Fatalf("specialize mode must skip ActRehearsal, got events=%v", acts)
		}
	}

	var wg sync.WaitGroup
	for i := range 4 {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			d, runErr := Run(context.Background(), RunRequest{
				GenesisID: "g-en",
				Mode:      ModeCreate,
				Engine:    protocol.EngineClaude,
				Locale:    "en-US",
				Prompt:    "audit API",
				Invoke: func(ctx context.Context, engineID protocol.EngineID, sys, user string) (string, error) {
					return `{"identity":{"name":"Auditor","role":"Security","summary":"Audits","instructions":"Base"},"matchedOfficialSkillIds":[],"rehearsal":{"challenge":"auth bypass","blindSpot":"missing check","reinforcedRule":"always verify auth"}}`, nil
				},
			})
			if runErr != nil {
				t.Errorf("concurrent run %d err = %v", idx, runErr)
				return
			}
			if !strings.Contains(d.Instructions, "[Pre-Hire Rehearsal Guardrail]\n- always verify auth") {
				t.Errorf("missing English guardrail in run %d: %q", idx, d.Instructions)
			}
		}(i)
	}
	wg.Wait()
}
