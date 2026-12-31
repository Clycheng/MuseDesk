package skillhub

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
)

const (
	SourceOfficial = "official"
	SourceAgent    = "agent"
	SourcePrivate  = "private"
)

type Skill struct {
	Name          string   `json:"name"`
	DisplayName   string   `json:"displayName,omitempty"`
	DisplayNameEn string   `json:"displayNameEn,omitempty"`
	Description   string   `json:"description"`
	DescriptionEn string   `json:"descriptionEn,omitempty"`
	Category      string   `json:"category,omitempty"`
	Source        string   `json:"source"` // "official" | "agent" | "private"
	Version       string   `json:"version,omitempty"`
	Readonly      bool     `json:"readonly,omitempty"`
	AgentID       string   `json:"agentId,omitempty"`
	Path          string   `json:"path"`
	Enabled       bool     `json:"enabled"`
	Mounted       []string `json:"mountedEngines"`
}

// Hub manages MuseDesk's three physically isolated skill tiers:
// official built-in library, agent-exclusive forged skills, and user private skills.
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

func (h *Hub) OfficialSkillsDir() string {
	return filepath.Join(h.HomeDir, ".musedesk", "skills", "official")
}
func (h *Hub) AgentSkillsRootDir() string {
	return filepath.Join(h.HomeDir, ".musedesk", "skills", "agents")
}

func (h *Hub) AgentSkillsDir(agentID string) (string, error) {
	if !IsSafeSkillSlug(agentID) {
		return "", fmt.Errorf("invalid agent id %q", agentID)
	}
	return filepath.Join(h.AgentSkillsRootDir(), agentID), nil
}

func (h *Hub) SharedDir() string       { return filepath.Join(h.HomeDir, ".agents", "skills") }
func (h *Hub) ClaudeSkillsDir() string { return filepath.Join(h.HomeDir, ".claude", "skills") }
func (h *Hub) CodexSkillsDir() string  { return filepath.Join(h.HomeDir, ".codex", "skills") }
func (h *Hub) AntigravitySkillsJSON() string {
	return filepath.Join(h.HomeDir, ".gemini", "config", "skills.json")
}

func sourceRank(src string) int {
	switch src {
	case SourceOfficial:
		return 0
	case SourceAgent:
		return 1
	default:
		return 2
	}
}

func skillFromMeta(name, source, agentID, fullPath string, meta skillFrontmatter, enabled, readonly bool, mounted []string) Skill {
	return Skill{
		Name: name, DisplayName: meta.DisplayName, DisplayNameEn: meta.DisplayNameEn,
		Description: meta.Description, DescriptionEn: meta.DescriptionEn, Category: meta.Category,
		Source: source, Version: meta.Version, Readonly: readonly, AgentID: agentID, Path: fullPath, Enabled: enabled, Mounted: mounted,
	}
}

func (h *Hub) scanOfficialSkills(officialDir string, disabled map[string]bool, seen map[string]*Skill) {
	entries, err := os.ReadDir(officialDir)
	if err != nil {
		return
	}
	cloudSandbox := config.IsCloudSandboxMode()
	for _, e := range entries {
		if !e.IsDir() || strings.HasPrefix(e.Name(), ".") || !IsSafeSkillSlug(e.Name()) || (cloudSandbox && IsLocalOnlyOfficialSkill(e.Name())) {
			continue
		}
		full := filepath.Join(officialDir, e.Name())
		if err := ValidateOfficialSkillDir(e.Name(), full); err != nil {
			continue
		}
		sk := skillFromMeta(e.Name(), SourceOfficial, "", full, parseSkillFrontmatter(filepath.Join(full, "SKILL.md")), !disabled[e.Name()], true, []string{"antigravity"})
		seen[SourceOfficial+":"+e.Name()] = &sk
	}
}

func scanPrivateSkillDir(dir, engine, officialDir string, disabled map[string]bool, seen map[string]*Skill) {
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
		if isPathWithinDir(full, officialDir) {
			if off, ok := seen[SourceOfficial+":"+e.Name()]; ok {
				off.Mounted = appendUnique(off.Mounted, engine)
			}
			continue
		}
		key := SourcePrivate + ":" + e.Name()
		sk, ok := seen[key]
		if !ok {
			created := skillFromMeta(e.Name(), SourcePrivate, "", full, parseSkillFrontmatter(md), !disabled[e.Name()], false, nil)
			sk = &created
			seen[key] = sk
		}
		sk.Mounted = appendUnique(sk.Mounted, engine)
	}
}

// List discovers all global skills (official + user private) while keeping tiers isolated.
func (h *Hub) List() []Skill {
	_ = h.EnsureOfficialSkills()
	disabled := h.loadDisabledMap()
	seen := map[string]*Skill{}
	officialDir := h.OfficialSkillsDir()
	h.scanOfficialSkills(officialDir, disabled, seen)
	scanPrivateSkillDir(h.SharedDir(), "antigravity", officialDir, disabled, seen)
	scanPrivateSkillDir(filepath.Join(h.HomeDir, ".gemini", "antigravity", "skills"), "antigravity", officialDir, disabled, seen)
	scanPrivateSkillDir(h.ClaudeSkillsDir(), "claude", officialDir, disabled, seen)
	scanPrivateSkillDir(h.CodexSkillsDir(), "codex", officialDir, disabled, seen)

	out := make([]Skill, 0, len(seen))
	for _, sk := range seen {
		out = append(out, *sk)
	}
	sort.Slice(out, func(i, j int) bool {
		if ri, rj := sourceRank(out[i].Source), sourceRank(out[j].Source); ri != rj {
			return ri < rj
		}
		return out[i].Name < out[j].Name
	})
	return out
}

// ListAgentExclusiveSkills returns only the zero-script skills belonging to agentID.
func (h *Hub) ListAgentExclusiveSkills(agentID string) []Skill {
	dir, err := h.AgentSkillsDir(agentID)
	if err != nil {
		return nil
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	disabled := h.loadDisabledMap()
	var out []Skill
	for _, e := range entries {
		if !e.IsDir() || strings.HasPrefix(e.Name(), ".") || !IsSafeSkillSlug(e.Name()) {
			continue
		}
		full := filepath.Join(dir, e.Name())
		if err := ValidateZeroScriptDir(full); err != nil {
			continue
		}
		out = append(out, skillFromMeta(e.Name(), SourceAgent, agentID, full, parseSkillFrontmatter(filepath.Join(full, "SKILL.md")), !disabled[e.Name()], false, nil))
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

// ListForAgent returns agentID's own exclusive skills combined with official and private skills.
func (h *Hub) ListForAgent(agentID string) []Skill {
	global := h.List()
	agentSkills := h.ListAgentExclusiveSkills(agentID)
	if len(agentSkills) == 0 {
		return global
	}
	out := make([]Skill, 0, len(agentSkills)+len(global))
	return append(append(out, agentSkills...), global...)
}

func (h *Hub) statePath() string { return filepath.Join(h.HomeDir, ".musedesk", "skills-state.json") }

func (h *Hub) loadDisabledMap() map[string]bool {
	out := map[string]bool{}
	if raw, err := os.ReadFile(h.statePath()); err == nil {
		_ = json.Unmarshal(raw, &out)
	}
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

func findSkillByName(skills []Skill, target string) *Skill {
	for i := range skills {
		if strings.ToLower(skills[i].Name) == target {
			return &skills[i]
		}
	}
	for i := range skills {
		if strings.Contains(strings.ToLower(skills[i].Name), target) ||
			(skills[i].DisplayName != "" && strings.Contains(strings.ToLower(skills[i].DisplayName), target)) {
			return &skills[i]
		}
	}
	return nil
}

func collectSkillExtraFiles(skillDir, skillMDPath string) []string {
	var extraFiles []string
	_ = filepath.WalkDir(skillDir, func(p string, d os.DirEntry, werr error) error {
		if werr != nil {
			return nil
		}
		if d.IsDir() && strings.HasPrefix(d.Name(), ".") {
			return filepath.SkipDir
		}
		if !d.IsDir() && p != skillMDPath {
			if rel, rerr := filepath.Rel(skillDir, p); rerr == nil && len(extraFiles) < 20 {
				extraFiles = append(extraFiles, rel)
			}
		}
		return nil
	})
	return extraFiles
}

// ReadSkillContent loads full SKILL.md instructions from global (official + private) skills.
func (h *Hub) ReadSkillContent(name string) (content string, skillMDPath string, extraFiles []string, err error) {
	return h.ReadSkillContentForAgent("", name)
}

// ReadSkillContentForAgent resolves agentID's own exclusive skills first, then official and private skills.
func (h *Hub) ReadSkillContentForAgent(agentID, name string) (content string, skillMDPath string, extraFiles []string, err error) {
	target := strings.ToLower(strings.TrimSpace(name))
	if target == "" {
		return "", "", nil, fmt.Errorf("skill name is required")
	}
	matched := findSkillByName(h.ListForAgent(agentID), target)
	if matched == nil {
		return "", "", nil, fmt.Errorf("skill %q not found", name)
	}
	if err := verifyReadableSkillDir(matched); err != nil {
		return "", "", nil, err
	}
	skillMDPath = filepath.Join(matched.Path, "SKILL.md")
	raw, err := os.ReadFile(skillMDPath)
	if err != nil {
		return "", "", nil, err
	}
	return string(raw), skillMDPath, collectSkillExtraFiles(matched.Path, skillMDPath), nil
}
