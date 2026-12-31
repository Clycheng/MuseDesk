package skillhub

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func TestSkillSlugAndBlockedScriptExtValidation(t *testing.T) {
	for _, good := range []string{"market-research", "agent_01", "A1-b_2"} {
		if !IsSafeSkillSlug(good) {
			t.Fatalf("IsSafeSkillSlug(%q) should pass", good)
		}
	}
	for _, bad := range []string{"", ".", "..", "../evil", "a/b", `a\b`, "CON", "con", "nul"} {
		if IsSafeSkillSlug(bad) {
			t.Fatalf("IsSafeSkillSlug(%q) should reject", bad)
		}
	}
	for _, blocked := range []string{"run.sh", "tool.PY", "bin.exe", "hook.js", "mod.ts"} {
		if !IsBlockedScriptExt(blocked) {
			t.Fatalf("IsBlockedScriptExt(%q) should block", blocked)
		}
	}
	if IsBlockedScriptExt("SKILL.md") || IsBlockedScriptExt("guide.txt") {
		t.Fatal("markdown/text files must not be blocked as scripts")
	}
}

func TestSafeExtractOfficialFileGuardsAndIdempotency(t *testing.T) {
	dir := t.TempDir()
	for _, badRel := range []string{"../escape.md", "/abs.md", `sub\win.md`, ".hidden/a.md", "sub/.secret"} {
		if err := safeExtractOfficialFile(dir, badRel, []byte("x")); err == nil {
			t.Fatalf("safeExtractOfficialFile(%q) should fail", badRel)
		}
	}
	outside := filepath.Join(t.TempDir(), "outside.md")
	_ = os.WriteFile(outside, []byte("orig"), 0o644)
	symDst := filepath.Join(dir, "link.md")
	if err := os.Symlink(outside, symDst); err == nil {
		if err := safeExtractOfficialFile(dir, "link.md", []byte("overwrite")); err == nil {
			t.Fatal("safeExtractOfficialFile must block symlink destination")
		}
	}
	payload := []byte("# Official Skill\nhello\n")
	if err := safeExtractOfficialFile(dir, "SKILL.md", payload); err != nil {
		t.Fatalf("first extract failed: %v", err)
	}
	if err := safeExtractOfficialFile(dir, "SKILL.md", payload); err != nil {
		t.Fatalf("idempotent extract failed: %v", err)
	}
	got, err := os.ReadFile(filepath.Join(dir, "SKILL.md"))
	if err != nil || string(got) != string(payload) {
		t.Fatalf("unexpected extracted content: %q err=%v", string(got), err)
	}
}

func TestFrontmatterFoldTruncationAndCloudRecommendation(t *testing.T) {
	longDesc := strings.Repeat("测", 150)
	mdPath := filepath.Join(t.TempDir(), "SKILL.md")
	raw := "---\ndisplayName: 市场分析\ndescription: >-\n  " + longDesc + "\n  extra line\ncategory: research\nversion: \"2.0\"\n---\n# Body\n"
	if err := os.WriteFile(mdPath, []byte(raw), 0o644); err != nil {
		t.Fatalf("write SKILL.md: %v", err)
	}
	fm := parseSkillFrontmatter(mdPath)
	if fm.DisplayName != "市场分析" || fm.Category != "research" || fm.Version != "2.0" {
		t.Fatalf("unexpected frontmatter: %+v", fm)
	}
	if !strings.HasSuffix(fm.Description, "…") || len([]rune(fm.Description)) != 141 {
		t.Fatalf("expected 140 runes + ellipsis, got len=%d val=%q", len([]rune(fm.Description)), fm.Description)
	}

	localRecs := RecommendOfficialSkillsForRole("短视频编导", "抖音复刻", false)
	cloudRecs := RecommendOfficialSkillsForRole("短视频编导", "抖音复刻", true)
	if len(localRecs) <= len(cloudRecs) {
		t.Fatalf("cloud sandbox should exclude local-only video skills: local=%v cloud=%v", localRecs, cloudRecs)
	}
	for _, id := range cloudRecs {
		if IsLocalOnlyOfficialSkill(id) {
			t.Fatalf("cloud sandbox leaked local-only skill %q", id)
		}
	}
}

func TestHubConcurrentReadCatalogRace(t *testing.T) {
	h := &Hub{HomeDir: t.TempDir()}
	if err := h.EnsureOfficialSkills(); err != nil {
		t.Fatalf("EnsureOfficialSkills: %v", err)
	}
	if _, err := h.WriteAgentSkill("agent-alpha", "custom-alpha", "# Alpha\nOnly for alpha"); err != nil {
		t.Fatalf("WriteAgentSkill: %v", err)
	}

	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 5; j++ {
				_ = h.List()
				_ = h.ListForAgent("agent-alpha")
				cat := h.BuildSmartSkillCatalogForAgentBound("agent-alpha", []string{"market-research"})
				if !strings.Contains(cat, "custom-alpha") {
					t.Errorf("expected agent exclusive skill in catalog")
				}
			}
		}()
	}
	wg.Wait()
}
