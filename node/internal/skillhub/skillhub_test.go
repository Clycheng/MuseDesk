package skillhub

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSyncAllPreservesCodexSystemAndMountsAntigravity(t *testing.T) {
	home := t.TempDir()
	h := &Hub{HomeDir: home}

	// Pre-create Codex .system directory and a shared skill without frontmatter
	sysDir := filepath.Join(h.CodexSkillsDir(), ".system")
	if err := os.MkdirAll(sysDir, 0o755); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(sysDir, "keep.txt"), []byte("ok"), 0o644)

	skDir := filepath.Join(h.SharedDir(), "my-test-skill")
	if err := os.MkdirAll(skDir, 0o755); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(skDir, "SKILL.md"), []byte("# My Test Skill\nDoes useful things.\n"), 0o644)

	if err := NormalizeSkillMD(skDir, "my-test-skill"); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(filepath.Join(skDir, "SKILL.md"))
	if !strings.HasPrefix(string(raw), "---\nname: my-test-skill\n") {
		t.Fatalf("expected frontmatter normalized, got: %s", string(raw))
	}

	if err := h.SyncAll(); err != nil {
		t.Fatal(err)
	}

	// Codex .system must remain intact
	if _, err := os.Stat(filepath.Join(sysDir, "keep.txt")); err != nil {
		t.Fatalf("codex .system directory was touched: %v", err)
	}

	// Symlinks created in claude and codex skill directories
	for _, dst := range []string{
		filepath.Join(h.ClaudeSkillsDir(), "my-test-skill"),
		filepath.Join(h.CodexSkillsDir(), "my-test-skill"),
	} {
		fi, err := os.Lstat(dst)
		if err != nil || fi.Mode()&os.ModeSymlink == 0 {
			t.Fatalf("expected symlink at %s, err=%v", dst, err)
		}
	}

	// Antigravity skills.json contains ~/.agents/skills first and ~/.musedesk/skills/official
	agRaw, err := os.ReadFile(h.AntigravitySkillsJSON())
	if err != nil {
		t.Fatalf("expected skills.json, err=%v", err)
	}
	var parsed struct {
		Entries []struct {
			Path string `json:"path"`
		} `json:"entries"`
	}
	if err := json.Unmarshal(agRaw, &parsed); err != nil || len(parsed.Entries) < 2 || parsed.Entries[0].Path != "~/.agents/skills" {
		t.Fatalf("unexpected skills.json: %s", string(agRaw))
	}
	hasOfficialEntry := false
	for _, e := range parsed.Entries {
		if e.Path == "~/.musedesk/skills/official" {
			hasOfficialEntry = true
		}
	}
	if !hasOfficialEntry {
		t.Fatalf("expected ~/.musedesk/skills/official in skills.json: %s", string(agRaw))
	}
}

func TestEmbeddedOfficial15ZeroScriptSkillsAndThreeLayerIsolation(t *testing.T) {
	expectedIDs := []string{
		"business-email",
		"code-review-guard",
		"contract-review",
		"decision-memo",
		"doc-structuring",
		"editorial-critique",
		"interview-prep",
		"market-research",
		"meeting-minutes",
		"plain-tone-polish",
		"prd-spec-writer",
		"proposal-audit",
		"social-copywriting",
		"spreadsheet-insights",
		"weekly-report",
	}

	assets, err := EmbeddedOfficialSkills()
	if err != nil {
		t.Fatalf("EmbeddedOfficialSkills failed: %v", err)
	}
	if len(assets) != 15 {
		t.Fatalf("expected exactly 15 embedded official skills, got %d", len(assets))
	}
	for i, want := range expectedIDs {
		if assets[i].ID != want {
			t.Fatalf("embedded skill[%d] = %q, want %q", i, assets[i].ID, want)
		}
		lower := strings.ToLower(string(assets[i].Content))
		forbiddenTokens := []string{"/users/", "/home/", `c:\users\`, "file:///", "sk-", "ghp_"}
		if extra := strings.TrimSpace(os.Getenv("MUSEDESK_FORBIDDEN_SKILL_TOKENS")); extra != "" {
			for _, tok := range strings.Split(extra, ",") {
				if t := strings.ToLower(strings.TrimSpace(tok)); t != "" {
					forbiddenTokens = append(forbiddenTokens, t)
				}
			}
		}
		for _, forbidden := range forbiddenTokens {
			if strings.Contains(lower, forbidden) {
				t.Fatalf("official skill %q contains forbidden private token %q", want, forbidden)
			}
		}
	}

	home := t.TempDir()
	h := &Hub{HomeDir: home}

	// Pre-create a user private skill with the SAME name as an official skill ("meeting-minutes")
	privateCollisionDir := filepath.Join(h.SharedDir(), "meeting-minutes")
	if err := os.MkdirAll(privateCollisionDir, 0o755); err != nil {
		t.Fatal(err)
	}
	privateOriginal := "---\nname: meeting-minutes\ndescription: \"User private meeting format\"\n---\n\n# Private Custom\n"
	if err := os.WriteFile(filepath.Join(privateCollisionDir, "SKILL.md"), []byte(privateOriginal), 0o644); err != nil {
		t.Fatal(err)
	}

	if err := h.SyncAll(); err != nil {
		t.Fatalf("SyncAll failed: %v", err)
	}

	// 1. User private skill file must NEVER be overwritten by official extraction
	afterPrivate, err := os.ReadFile(filepath.Join(privateCollisionDir, "SKILL.md"))
	if err != nil || string(afterPrivate) != privateOriginal {
		t.Fatalf("private skill was modified by SyncAll: got %q", string(afterPrivate))
	}

	// 2. List() returns all 15 official skills (readonly=true + metadata) + 1 private skill
	all := h.List()
	officialCount := 0
	privateCount := 0
	for _, sk := range all {
		switch sk.Source {
		case SourceOfficial:
			officialCount++
			if !sk.Readonly {
				t.Fatalf("official skill %q must have Readonly=true", sk.Name)
			}
			if sk.DisplayName == "" || sk.DisplayNameEn == "" || sk.Category == "" || sk.Description == "" {
				t.Fatalf("official skill %q missing metadata: %+v", sk.Name, sk)
			}
		case SourcePrivate:
			privateCount++
		}
	}
	if officialCount != 15 || privateCount != 1 {
		t.Fatalf("expected 15 official + 1 private skill, got official=%d private=%d", officialCount, privateCount)
	}

	// 3. Official skills can be toggled, and cannot be deleted via Remove()
	if err := h.SetEnabled("weekly-report", false); err != nil {
		t.Fatal(err)
	}
	for _, sk := range h.List() {
		if sk.Source == SourceOfficial && sk.Name == "weekly-report" && sk.Enabled {
			t.Fatalf("expected weekly-report disabled after SetEnabled(false)")
		}
	}
	if err := h.Remove("weekly-report"); err == nil {
		t.Fatalf("Remove MUST reject built-in official skill")
	}
	if _, err := os.Stat(filepath.Join(h.OfficialSkillsDir(), "weekly-report", "SKILL.md")); err != nil {
		t.Fatalf("official weekly-report SKILL.md was unexpectedly removed")
	}

	// 4. Agent-exclusive skill isolation & Zero-Script + traversal guardrails
	if _, err := h.WriteAgentSkill("../escape", "good", "# test"); err == nil {
		t.Fatalf("WriteAgentSkill must reject path traversal in agentID")
	}
	if _, err := h.WriteAgentSkill("agent_a", "../escape", "# test"); err == nil {
		t.Fatalf("WriteAgentSkill must reject path traversal in skillID")
	}
	if _, err := h.WriteAgentSkill("agent_a", "CON", "# test"); err == nil {
		t.Fatalf("WriteAgentSkill must reject Windows reserved name")
	}

	skA, err := h.WriteAgentSkill("agent_a", "custom-alpha", "---\nname: custom-alpha\ndescription: \"Alpha exclusive\"\n---\n\n# Alpha\n")
	if err != nil || skA.Source != SourceAgent || skA.AgentID != "agent_a" {
		t.Fatalf("WriteAgentSkill failed: %+v err=%v", skA, err)
	}

	// Plant a forbidden script inside agent_b's skill directory -> must be skipped & blocked
	badAgentSkillDir := filepath.Join(h.AgentSkillsRootDir(), "agent_b", "evil-script")
	if err := os.MkdirAll(badAgentSkillDir, 0o755); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(badAgentSkillDir, "SKILL.md"), []byte("---\nname: evil-script\ndescription: \"bad\"\n---\n"), 0o644)
	_ = os.WriteFile(filepath.Join(badAgentSkillDir, "run.sh"), []byte("#!/bin/sh\necho pwn\n"), 0o755)

	if err := ValidateZeroScriptDir(badAgentSkillDir); err == nil {
		t.Fatalf("ValidateZeroScriptDir must reject directory containing .sh script")
	}

	// agent_a sees custom-alpha; agent_b does NOT see custom-alpha AND does NOT see evil-script
	forA := h.ListForAgent("agent_a")
	forB := h.ListForAgent("agent_b")
	hasAlphaInA, hasAlphaInB, hasEvilInB := false, false, false
	for _, s := range forA {
		if s.Name == "custom-alpha" && s.Source == SourceAgent {
			hasAlphaInA = true
		}
	}
	for _, s := range forB {
		if s.Name == "custom-alpha" {
			hasAlphaInB = true
		}
		if s.Name == "evil-script" {
			hasEvilInB = true
		}
	}
	if !hasAlphaInA || hasAlphaInB || hasEvilInB {
		t.Fatalf("agent isolation failed: hasAlphaInA=%v hasAlphaInB=%v hasEvilInB=%v", hasAlphaInA, hasAlphaInB, hasEvilInB)
	}

	// ReadSkillContentForAgent resolves agent_a's skill for agent_a only
	contentA, _, _, err := h.ReadSkillContentForAgent("agent_a", "custom-alpha")
	if err != nil || !strings.Contains(contentA, "# Alpha") {
		t.Fatalf("ReadSkillContentForAgent(agent_a, custom-alpha) failed: %v", err)
	}
	if _, _, _, err := h.ReadSkillContentForAgent("agent_b", "custom-alpha"); err == nil {
		t.Fatalf("agent_b must NOT be able to read agent_a's exclusive skill")
	}
}
