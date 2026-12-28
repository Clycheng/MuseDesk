package skillhub

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBuildSmartSkillCatalogForAgentBoundLazyLoadingAndCap8(t *testing.T) {
	home := t.TempDir()
	hub := &Hub{HomeDir: home}

	// Create 15 enabled shared skills.
	for i := 1; i <= 15; i++ {
		dir := filepath.Join(hub.SharedDir(), fmt.Sprintf("global-skill-%02d", i))
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		md := fmt.Sprintf("---\nname: global-skill-%02d\ndescription: Global skill %02d\n---\n# Skill\n", i, i)
		if err := os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte(md), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	// Bind 10 skills to agent "a_1" -> catalog must expand at most 8 bound skills and omit unbound ones.
	var bound []string
	for i := 1; i <= 10; i++ {
		bound = append(bound, fmt.Sprintf("global-skill-%02d", i))
	}
	cat := hub.BuildSmartSkillCatalogForAgentBound("a_1", bound)
	if !strings.Contains(cat, "musedesk_list_skills") {
		t.Fatalf("expected static on-demand musedesk_list_skills hint, got:\n%s", cat)
	}
	expandedCount := 0
	for i := 1; i <= 15; i++ {
		name := fmt.Sprintf("global-skill-%02d", i)
		if strings.Contains(cat, "**"+name) {
			expandedCount++
			if i > 10 {
				t.Fatalf("unbound skill %s leaked into cold-start catalog:\n%s", name, cat)
			}
		}
	}
	if expandedCount != maxBoundSkillCatalogItems {
		t.Fatalf("expected exactly %d bound skills expanded, got %d:\n%s", maxBoundSkillCatalogItems, expandedCount, cat)
	}

	// Agent with 0 bound skills gets ONLY the 1-line on-demand hint, zero skill bodies.
	catEmpty := hub.BuildSmartSkillCatalogForAgentBound("a_unbound", nil)
	if strings.Contains(catEmpty, "**global-skill-") {
		t.Fatalf("expected unbound agent to have 0 expanded skills, got:\n%s", catEmpty)
	}
	if !strings.Contains(catEmpty, "musedesk_list_skills") {
		t.Fatalf("expected on-demand hint for unbound agent, got:\n%s", catEmpty)
	}
}
