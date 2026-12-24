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

// List discovers skills across ~/.agents/skills, ~/.claude/skills, ~/.codex/skills,
// and ~/.gemini/antigravity/skills (never touching Codex's .system dir).
func (h *Hub) List() []Skill {
	disabled := h.loadDisabledMap()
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
					Enabled:     !disabled[e.Name()],
				}
				seen[e.Name()] = sk
			}
			sk.Mounted = appendUnique(sk.Mounted, engine)
		}
	}
	scan(h.SharedDir(), "antigravity")
	scan(filepath.Join(h.HomeDir, ".gemini", "antigravity", "skills"), "antigravity")
	scan(h.ClaudeSkillsDir(), "claude")
	scan(h.CodexSkillsDir(), "codex")

	out := make([]Skill, 0, len(seen))
	for _, sk := range seen {
		out = append(out, *sk)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

func (h *Hub) statePath() string {
	return filepath.Join(h.HomeDir, ".musedesk", "skills-state.json")
}

func (h *Hub) loadDisabledMap() map[string]bool {
	out := map[string]bool{}
	raw, err := os.ReadFile(h.statePath())
	if err != nil {
		return out
	}
	_ = json.Unmarshal(raw, &out)
	return out
}

// SetEnabled persists enable/disable state for smart auto-invocation across all engines.
func (h *Hub) SetEnabled(name string, enabled bool) error {
	disabled := h.loadDisabledMap()
	if enabled {
		delete(disabled, name)
	} else {
		disabled[name] = true
	}
	if err := os.MkdirAll(filepath.Dir(h.statePath()), 0o700); err != nil {
		return err
	}
	b, err := json.MarshalIndent(disabled, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(h.statePath(), b, 0o600)
}

// Remove deletes a skill from ~/.agents/skills and cleans up symlinks created in engine dirs.
func (h *Hub) Remove(name string) error {
	name = filepath.Base(strings.TrimSpace(name))
	if name == "" || name == "." || name == "/" || strings.HasPrefix(name, ".") {
		return fmt.Errorf("invalid skill name")
	}
	for _, dir := range []string{h.ClaudeSkillsDir(), h.CodexSkillsDir()} {
		dst := filepath.Join(dir, name)
		if fi, err := os.Lstat(dst); err == nil && fi.Mode()&os.ModeSymlink != 0 {
			_ = os.Remove(dst)
		}
	}
	shared := filepath.Join(h.SharedDir(), name)
	if _, err := os.Stat(shared); err == nil {
		return os.RemoveAll(shared)
	}
	return nil
}

// ReadSkillContent loads full SKILL.md instructions plus lists companion files in the skill folder.
func (h *Hub) ReadSkillContent(name string) (content string, skillMDPath string, extraFiles []string, err error) {
	target := strings.ToLower(strings.TrimSpace(name))
	if target == "" {
		return "", "", nil, fmt.Errorf("skill name is required")
	}
	skills := h.List()
	var matched *Skill
	for i := range skills {
		if strings.ToLower(skills[i].Name) == target {
			matched = &skills[i]
			break
		}
	}
	if matched == nil {
		for i := range skills {
			if strings.Contains(strings.ToLower(skills[i].Name), target) {
				matched = &skills[i]
				break
			}
		}
	}
	if matched == nil {
		return "", "", nil, fmt.Errorf("skill %q not found", name)
	}
	skillMDPath = filepath.Join(matched.Path, "SKILL.md")
	raw, err := os.ReadFile(skillMDPath)
	if err != nil {
		return "", "", nil, err
	}
	_ = filepath.WalkDir(matched.Path, func(p string, d os.DirEntry, werr error) error {
		if werr != nil {
			return nil
		}
		if d.IsDir() && strings.HasPrefix(d.Name(), ".") {
			return filepath.SkipDir
		}
		if !d.IsDir() && p != skillMDPath {
			if rel, rerr := filepath.Rel(matched.Path, p); rerr == nil && len(extraFiles) < 20 {
				extraFiles = append(extraFiles, rel)
			}
		}
		return nil
	})
	return string(raw), skillMDPath, extraFiles, nil
}

// BuildSmartSkillCatalog generates a lightweight skill index (~150-400 tokens) so any
// engine (Claude, Codex, Antigravity) autonomously decides when to invoke a user-installed
// global skill without the user needing to type manual slash commands.
func (h *Hub) BuildSmartSkillCatalog() string {
	skills := h.List()
	var enabled []Skill
	for _, s := range skills {
		if s.Enabled {
			enabled = append(enabled, s)
		}
	}
	if len(enabled) == 0 {
		return ""
	}
	var sb strings.Builder
	sb.WriteString("## Global Installed Skills (Auto-Invocation Enabled)\n")
	sb.WriteString("The user installed these global skills once in MuseDesk and expects you to invoke them AUTOMATICALLY whenever a task matches—never ask the user to manually type a skill command.\n")
	sb.WriteString("If a skill matches the current request, call MCP tool `musedesk_read_skill(name)` (or read its SKILL.md path directly) first, then follow its workflow. Ignore unrelated skills.\n")
	limit := len(enabled)
	if limit > 25 {
		limit = 25
	}
	for _, s := range enabled[:limit] {
		desc := strings.TrimSpace(s.Description)
		if desc == "" {
			desc = "Reusable global skill"
		}
		sb.WriteString(fmt.Sprintf("- **%s**: %s (`%s`)\n", s.Name, desc, filepath.Join(s.Path, "SKILL.md")))
	}
	if len(enabled) > limit {
		sb.WriteString(fmt.Sprintf("- ...(%d more skills available via `musedesk_list_skills`)\n", len(enabled)-limit))
	}
	return strings.TrimSpace(sb.String())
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
	for i, line := range lines {
		t := strings.TrimSpace(line)
		if strings.HasPrefix(t, "description:") {
			d := strings.TrimSpace(strings.TrimPrefix(t, "description:"))
			d = strings.Trim(d, `"'`)
			if d == ">-" || d == ">" || d == "|" || d == "|-" || d == "" {
				var parts []string
				for j := i + 1; j < len(lines) && j < i+6; j++ {
					sub := lines[j]
					if strings.HasPrefix(sub, " ") || strings.HasPrefix(sub, "\t") {
						trimmed := strings.TrimSpace(sub)
						if trimmed != "" {
							parts = append(parts, trimmed)
						}
					} else {
						break
					}
				}
				d = strings.Join(parts, " ")
			}
			if d != "" {
				r := []rune(d)
				if len(r) > 140 {
					return string(r[:140]) + "…"
				}
				return d
			}
		}
	}
	return ""
}
