package genesis

import (
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestGenesisPromptsBuildersAndJSONExtraction(t *testing.T) {
	bigMat := strings.Repeat("材", 9000)
	req := RunRequest{
		Mode:          ModeCreate,
		Locale:        "en-US",
		Prompt:        "Build a security reviewer",
		ExistingNames: []string{"Alex", "alex", "Bo\x00b", "  "},
	}
	catalog := []OfficialSkillOption{{ID: "code-review-guard", DisplayName: "CR", Description: "Audit code"}}

	up := buildUnifiedCreateUserPrompt(req, catalog, bigMat)
	if !strings.Contains(up, "Target Language: en") || !strings.Contains(up, "Alex, Bob") || strings.ContainsRune(up, '\x00') {
		t.Fatalf("unified prompt locale/sanitization mismatch:\n%s", up)
	}
	if len([]rune(up)) >= 8800 {
		t.Fatalf("expected unified material truncated to <=8000 runes, got %d", len([]rune(up)))
	}
	p1 := buildAct1UserPrompt(RunRequest{Locale: "zh-CN", Prompt: "法务"}, bigMat)
	if !strings.Contains(p1, "Target Language: zh-CN") || len([]rune(p1)) >= 6600 {
		t.Fatalf("act1 prompt locale/truncation mismatch: runes=%d", len([]rune(p1)))
	}
	p3 := buildAct3UserPrompt(req, Identity{Name: "Nora", Role: "Sec", Summary: "S", Instructions: "I"}, &CustomSkill{DisplayName: "SOP", Description: "D"}, bigMat)
	if !strings.Contains(p3, "Custom Skill: SOP") || len([]rune(p3)) >= 3600 {
		t.Fatalf("act3 prompt truncation mismatch: runes=%d", len([]rune(p3)))
	}

	// JSON extractor: bare, fenced with embedded ``` inside JSON string, largest valid wins, invalid errors
	if b, err := extractJSONObject(`{"ok":true}`); err != nil || string(b) != `{"ok":true}` {
		t.Fatalf("bare JSON failed: %s err=%v", b, err)
	}
	fenced := "Here you go:\n```json\n{\"small\":1}\n```\n```json\n{\"instructions\":\"use ```sh\\necho hi\\n``` safely\",\"n\":2}\n```"
	got, err := extractJSONObject(fenced)
	if err != nil || !strings.Contains(string(got), `"instructions"`) {
		t.Fatalf("fenced embedded backticks failed: %s err=%v", got, err)
	}
	for _, bad := range []string{"", "plain text only", "{broken:json}", `{"unterminated":1`} {
		if _, err := extractJSONObject(bad); err == nil {
			t.Fatalf("expected error for invalid JSON input %q", bad)
		}
	}
}

func TestGenesisSkillMarkdownAndIdentityConcurrency(t *testing.T) {
	// Path traversal / unsafe slug rejected & fallback sanitized
	if got := SlugifySafeSkillID("../../etc/passwd", "../bad"); got == "" || strings.Contains(got, "/") || strings.Contains(got, "..") {
		t.Fatalf("unsafe slug leaked: %q", got)
	}
	if got := SlugifySafeSkillID("!!!", "???"); got != "custom-playbook" {
		t.Fatalf("expected custom-playbook fallback, got %q", got)
	}

	cs := &CustomSkill{
		SkillID:     "Audit_V2",
		DisplayName: `法务 "红线" 审阅`,
		Description: "检查: 违约条款\n并附证据",
	}
	md := BuildCustomSkillMarkdown(cs)
	if cs.SkillID != "audit-v2" || !strings.Contains(md, `displayName: "法务 \"红线\" 审阅"`) || !strings.Contains(md, "## 核心工作步骤\n1. ") {
		t.Fatalf("unexpected custom skill markdown:\n%s", md)
	}

	catalog := []OfficialSkillOption{
		{ID: "contract-review"}, {ID: "decision-memo"}, {ID: "proposal-audit"}, {ID: "weekly-report"},
	}
	validIDs := filterValidOfficialIDs([]string{"contract-review", "unknown", "contract-review", "decision-memo", "proposal-audit", "weekly-report"}, catalog)
	if len(validIDs) != 3 {
		t.Fatalf("expected 3 unique valid official IDs, got %v", validIDs)
	}
	refs := buildSkillRefsFromIDs(validIDs, []protocol.SkillRef{{ID: "CONTRACT-REVIEW", Version: "2.0.0"}, {ID: "custom-a", Source: "custom", Version: "1.0.0"}})
	if len(refs) != 4 {
		t.Fatalf("expected deduplicated 4 skill refs, got %+v", refs)
	}

	// Name dedup with chained trailing digits & localized DefaultSpecializedName
	if got := ResolveUniqueName("周衡 3 2", []string{"周衡 3 2", "周衡 2"}); got != "周衡 3" {
		t.Fatalf("ResolveUniqueName chained suffix got %q, want %q", got, "周衡 3")
	}
	if got := DefaultSpecializedName("", "en-US", []string{"Specialist · Custom"}); got != "Specialist · Custom 2" {
		t.Fatalf("DefaultSpecializedName en got %q", got)
	}
	if got := DefaultSpecializedName("周衡", "zh-CN", nil); got != "周衡 · 业务特训" {
		t.Fatalf("DefaultSpecializedName zh got %q", got)
	}

	// Concurrent -race safety across pure helpers
	var wg sync.WaitGroup
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_ = ResolveUniqueName("周衡", []string{"周衡", "周衡 2"})
			_ = matchOfficialSkillsByKeyword("审阅合同与财务表格", catalog)
			_, _ = extractJSONObject("prefix {\"a\":1} suffix")
		}()
	}
	wg.Wait()
}
