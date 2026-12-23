package skillhub

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
)

type Skill struct {
	Name        string   `json:"name"`
	Description string   `json:"description"`
	Path        string   `json:"path"`
	Enabled     bool     `json:"enabled"`
	Mounted     []string `json:"mountedEngines"`
}

// Hub manages ~/.agents/skills as the single source of truth and safely mounts
// skills across Claude Code, Codex, and Antigravity without touching Codex's .system dir.
type Hub struct {
	HomeDir string
}

func NewDefault() (*Hub, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	return &Hub{HomeDir: home}, nil
}

func (h *Hub) SharedDir() string {
	return filepath.Join(h.HomeDir, ".agents", "skills")
}

func (h *Hub) ClaudeSkillsDir() string {
	return filepath.Join(h.HomeDir, ".claude", "skills")
}

func (h *Hub) CodexSkillsDir() string {
	return filepath.Join(h.HomeDir, ".codex", "skills")
}

func (h *Hub) AntigravitySkillsJSON() string {
	return filepath.Join(h.HomeDir, ".gemini", "config", "skills.json")
}

// EnsureAntigravityMount adds ~/.agents/skills into ~/.gemini/config/skills.json
// without overwriting existing entries.
func (h *Hub) EnsureAntigravityMount() error {
	cfgPath := h.AntigravitySkillsJSON()
	if err := os.MkdirAll(filepath.Dir(cfgPath), 0o755); err != nil {
		return err
	}
	type entry struct {
		Path string `json:"path"`
	}
	type doc struct {
		Inherits []any   `json:"inherits,omitempty"`
		Entries  []entry `json:"entries"`
	}
	var d doc
	if raw, err := os.ReadFile(cfgPath); err == nil && len(raw) > 0 {
		_ = json.Unmarshal(raw, &d)
	}
	target := "~/.agents/skills"
	found := false
	for _, e := range d.Entries {
		if e.Path == target || e.Path == h.SharedDir() {
			found = true
			break
		}
	}
	if !found {
		d.Entries = append(d.Entries, entry{Path: target})
	}
	out, err := json.MarshalIndent(d, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(cfgPath, out, 0o644)
}

// SyncAll ensures ~/.agents/skills exists, links individual shared skills into
// ~/.claude/skills/<name> and ~/.codex/skills/<name> (preserving existing skills
// and Codex's .system directory), and registers ~/.agents/skills in Antigravity.
func (h *Hub) SyncAll() error {
	if err := os.MkdirAll(h.SharedDir(), 0o755); err != nil {
		return err
	}
	if err := h.EnsureAntigravityMount(); err != nil {
		return err
	}
	entries, err := os.ReadDir(h.SharedDir())
	if err != nil {
		return err
	}
	for _, targetDir := range []string{h.ClaudeSkillsDir(), h.CodexSkillsDir()} {
		if err := os.MkdirAll(targetDir, 0o755); err != nil {
			continue
		}
		for _, e := range entries {
			if !e.IsDir() || strings.HasPrefix(e.Name(), ".") {
				continue
			}
			src := filepath.Join(h.SharedDir(), e.Name())
			dst := filepath.Join(targetDir, e.Name())
			if _, err := os.Lstat(dst); err == nil {
				continue // Never overwrite an existing user directory or symlink
			}
			_ = os.Symlink(src, dst)
		}
	}
	return nil
}

// NormalizeSkillMD ensures SKILL.md starts with valid YAML frontmatter containing
// both name and description so Antigravity, Claude Code, and Codex all load it.
func NormalizeSkillMD(skillDir, name string) error {
	p := filepath.Join(skillDir, "SKILL.md")
	raw, err := os.ReadFile(p)
	if err != nil {
		return err
	}
	text := string(raw)
	if strings.HasPrefix(strings.TrimSpace(text), "---") {
		return nil
	}
	firstLine := "Reusable skill " + name
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(strings.TrimLeft(line, "# "))
		if line != "" {
			firstLine = line
			break
		}
	}
	wrapped := fmt.Sprintf("---\nname: %s\ndescription: %q\n---\n\n%s", name, firstLine, text)
	return os.WriteFile(p, []byte(wrapped), 0o644)
}

// Install clones a git skill repo (owner/repo or https URL) into ~/.agents/skills/<name>,
// normalizes frontmatter, and mounts it across all three engines.
func (h *Hub) Install(ctx context.Context, source string) (*Skill, error) {
	source = strings.TrimSpace(source)
	if source == "" {
		return nil, fmt.Errorf("skill source is empty")
	}
	url := source
	if !strings.HasPrefix(url, "http://") && !strings.HasPrefix(url, "https://") && !strings.HasPrefix(url, "git@") {
		url = "https://github.com/" + strings.TrimPrefix(url, "/")
	}
	parts := strings.Split(strings.TrimSuffix(strings.TrimRight(url, "/"), ".git"), "/")
	name := strings.ToLower(parts[len(parts)-1])
	if name == "" {
		return nil, fmt.Errorf("cannot derive skill name from %q", source)
	}
	if err := os.MkdirAll(h.SharedDir(), 0o755); err != nil {
		return nil, err
	}
	dst := filepath.Join(h.SharedDir(), name)
	if _, err := os.Stat(dst); err == nil {
		cmd := exec.CommandContext(ctx, "git", "-C", dst, "pull", "--ff-only")
		_ = cmd.Run()
	} else {
		cmd := exec.CommandContext(ctx, "git", "clone", "--depth", "1", url, dst)
		if out, err := cmd.CombinedOutput(); err != nil {
			return nil, fmt.Errorf("git clone %s failed: %w (%s)", url, err, strings.TrimSpace(string(out)))
		}
	}
	_ = NormalizeSkillMD(dst, name)
	if err := h.SyncAll(); err != nil {
		return nil, err
	}
	desc := readDescription(filepath.Join(dst, "SKILL.md"))
	return &Skill{
		Name:        name,
		Description: desc,
		Path:        dst,
		Enabled:     true,
		Mounted:     []string{"claude", "codex", "antigravity"},
	}, nil
}

// List discovers skills across ~/.agents/skills, ~/.claude/skills, and ~/.codex/skills.
func (h *Hub) List() []Skill {
	seen := map[string]*Skill{}
	scan := func(dir, engine string) {
		entries, err := os.ReadDir(dir)
		if err != nil {
			return
		}
		for _, e := range entries {
			if strings.HasPrefix(e.Name(), ".") {
				continue
			}
			full := filepath.Join(dir, e.Name())
			md := filepath.Join(full, "SKILL.md")
			if _, err := os.Stat(md); err != nil {
				continue
			}
			sk, ok := seen[e.Name()]
			if !ok {
				sk = &Skill{
					Name:        e.Name(),
					Description: readDescription(md),
					Path:        full,
					Enabled:     true,
				}
				seen[e.Name()] = sk
			}
			sk.Mounted = appendUnique(sk.Mounted, engine)
		}
	}
	scan(h.SharedDir(), "antigravity")
	scan(h.ClaudeSkillsDir(), "claude")
	scan(h.CodexSkillsDir(), "codex")

	out := make([]Skill, 0, len(seen))
	for _, sk := range seen {
		out = append(out, *sk)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

func appendUnique(s []string, v string) []string {
	for _, x := range s {
		if x == v {
			return s
		}
	}
	return append(s, v)
}

func readDescription(path string) string {
	raw, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	lines := strings.Split(string(raw), "\n")
	for _, line := range lines {
		t := strings.TrimSpace(line)
		if strings.HasPrefix(t, "description:") {
			d := strings.TrimSpace(strings.TrimPrefix(t, "description:"))
			d = strings.Trim(d, `"'`)
			if d != "" && d != ">-" && d != "|" {
				if len(d) > 120 {
					return d[:120] + "…"
				}
				return d
			}
		}
	}
	return ""
}
