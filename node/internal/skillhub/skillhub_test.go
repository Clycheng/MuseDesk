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

	// Antigravity skills.json contains ~/.agents/skills
	agRaw, err := os.ReadFile(h.AntigravitySkillsJSON())
	if err != nil {
		t.Fatalf("expected skills.json, err=%v", err)
	}
	var parsed struct {
		Entries []struct {
			Path string `json:"path"`
		} `json:"entries"`
	}
	if err := json.Unmarshal(agRaw, &parsed); err != nil || len(parsed.Entries) == 0 || parsed.Entries[0].Path != "~/.agents/skills" {
		t.Fatalf("unexpected skills.json: %s", string(agRaw))
	}
}
