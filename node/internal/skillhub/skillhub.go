package skillhub

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
)

const (
	SourceOfficial = "official"
	SourceAgent    = "agent"
	SourcePrivate  = "private"
)

var safeSlugRe = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$`)

var blockedScriptExts = map[string]struct{}{
	".sh":    {},
	".bash":  {},
	".zsh":   {},
	".py":    {},
	".js":    {},
	".mjs":   {},
	".cjs":   {},
	".ts":    {},
	".ps1":   {},
	".bat":   {},
	".cmd":   {},
	".exe":   {},
	".dll":   {},
	".so":    {},
	".dylib": {},
	".vbs":   {},
	".rb":    {},
	".pl":    {},
}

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
// 1. Official built-in zero-script library (~/.musedesk/skills/official)
// 2. Agent-exclusive forged skills (~/.musedesk/skills/agents/<agentId>)
// 3. User private skills (~/.agents/skills + engine skill dirs)
// It safely mounts skills across Claude Code, Codex, and Antigravity without
// touching Codex's .system dir or overwriting user private skills.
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

// AgentSkillsDir returns the isolated directory for one agent's exclusive skills.
func (h *Hub) AgentSkillsDir(agentID string) (string, error) {
	if !IsSafeSkillSlug(agentID) {
		return "", fmt.Errorf("invalid agent id %q", agentID)
	}
	return filepath.Join(h.AgentSkillsRootDir(), agentID), nil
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

// IsSafeSkillSlug enforces strict slug hygiene and blocks path traversal or Windows reserved names.
func IsSafeSkillSlug(slug string) bool {
	s := strings.TrimSpace(slug)
	if !safeSlugRe.MatchString(s) {
		return false
	}
	if strings.Contains(s, "..") || strings.ContainsAny(s, `/\:`) {
		return false
	}
	if config.IsWindowsReservedName(s) {
		return false
	}
	return true
}

// IsBlockedScriptExt reports whether filename ends with a disallowed executable/script extension.
func IsBlockedScriptExt(filename string) bool {
	ext := strings.ToLower(filepath.Ext(strings.TrimSpace(filename)))
	_, blocked := blockedScriptExts[ext]
	return blocked
}

// ValidateZeroScriptDir enforces that dir contains ONLY plain Markdown files (no symlinks,
// no executable scripts, and no non-.md companion files).
func ValidateZeroScriptDir(dir string) error {
	info, err := os.Lstat(dir)
	if err != nil {
		return err
	}
	if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
		return fmt.Errorf("skill directory must be a real directory: %s", dir)
	}
	hasSkillMD := false
	err = filepath.WalkDir(dir, func(p string, d fs.DirEntry, werr error) error {
		if werr != nil {
			return werr
		}
		if p == dir {
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 {
			return fmt.Errorf("symlinks are forbidden inside zero-script skill directory: %s", d.Name())
		}
		if d.IsDir() {
			if strings.HasPrefix(d.Name(), ".") {
				return fmt.Errorf("hidden directory forbidden inside zero-script skill directory: %s", d.Name())
			}
			return nil
		}
		name := d.Name()
		if IsBlockedScriptExt(name) {
			return fmt.Errorf("executable/script file forbidden in zero-script skill: %s", name)
		}
		if strings.ToLower(filepath.Ext(name)) != ".md" {
			return fmt.Errorf("non-markdown file forbidden in zero-script skill: %s", name)
		}
		if name == "SKILL.md" && filepath.Dir(p) == dir {
			hasSkillMD = true
		}
		return nil
	})
	if err != nil {
		return err
	}
	if !hasSkillMD {
		return fmt.Errorf("missing SKILL.md in %s", dir)
	}
	return nil
}

// ValidateOfficialSkillDir enforces zero-script validation for standard official skills
// and strict allowlisted-script validation for official skills with vetted helper scripts.
func ValidateOfficialSkillDir(skillID, dir string) error {
	if !hasAllowedOfficialScripts(skillID) {
		return ValidateZeroScriptDir(dir)
	}
	info, err := os.Lstat(dir)
	if err != nil {
		return err
	}
	if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
		return fmt.Errorf("official skill directory must be a real directory: %s", dir)
	}
	hasSkillMD := false
	err = filepath.WalkDir(dir, func(p string, d fs.DirEntry, werr error) error {
		if werr != nil {
			return werr
		}
		if p == dir {
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 {
			return fmt.Errorf("symlinks are forbidden inside official skill directory: %s", d.Name())
		}
		if strings.HasPrefix(d.Name(), ".") {
			return fmt.Errorf("hidden entry forbidden inside official skill directory: %s", d.Name())
		}
		rel, rerr := filepath.Rel(dir, p)
		if rerr != nil {
			return rerr
		}
		relSlash := filepath.ToSlash(rel)
		if d.IsDir() {
			if relSlash != "scripts" {
				return fmt.Errorf("unexpected subdirectory inside official skill %s: %s", skillID, relSlash)
			}
			return nil
		}
		if relSlash == "SKILL.md" {
			hasSkillMD = true
			return nil
		}
		if filepath.Dir(p) == dir && strings.ToLower(filepath.Ext(d.Name())) == ".md" {
			return nil
		}
		if isAllowedOfficialExtraFile(skillID, relSlash) {
			return nil
		}
		return fmt.Errorf("unapproved file inside official skill %s: %s", skillID, relSlash)
	})
	if err != nil {
		return err
	}
	if !hasSkillMD {
		return fmt.Errorf("missing SKILL.md in %s", dir)
	}
	return nil
}

func safeExtractOfficialFile(skillDir, relPath string, content []byte) error {
	cleaned := path.Clean(strings.TrimSpace(relPath))
	if cleaned == "" || cleaned == "." || strings.HasPrefix(cleaned, "/") || strings.HasPrefix(cleaned, "..") || strings.Contains(cleaned, `\`) {
		return fmt.Errorf("unsafe official skill relative path: %q", relPath)
	}
	for _, seg := range strings.Split(cleaned, "/") {
		if seg == "" || seg == "." || seg == ".." || strings.HasPrefix(seg, ".") {
			return fmt.Errorf("unsafe official skill path segment in %q", relPath)
		}
	}
	dst := filepath.Join(skillDir, filepath.FromSlash(cleaned))
	if !config.IsWithinRootCrossPlatform(dst, skillDir) {
		return fmt.Errorf("path traversal blocked while extracting %q", relPath)
	}
	parent := filepath.Dir(dst)
	if err := os.MkdirAll(parent, 0o755); err != nil {
		return err
	}
	if !isPathWithinDir(parent, skillDir) {
		return fmt.Errorf("symlink escape blocked while extracting %q", relPath)
	}
	if fi, err := os.Lstat(dst); err == nil && fi.Mode()&os.ModeSymlink != 0 {
		return fmt.Errorf("symlink destination blocked while extracting %q", relPath)
	}
	existing, rerr := os.ReadFile(dst)
	if rerr != nil || !bytes.Equal(existing, content) {
		if err := os.WriteFile(dst, content, 0o644); err != nil {
			return err
		}
	}
	return nil
}

// EnsureOfficialSkills idempotently extracts all embedded official skills (including
// allowlisted companion scripts) into ~/.musedesk/skills/official/<id>/ without touching ~/.agents/skills.
func (h *Hub) EnsureOfficialSkills() error {
	if strings.TrimSpace(h.HomeDir) == "" {
		return fmt.Errorf("home directory not configured")
	}
	assets, err := EmbeddedOfficialSkills()
	if err != nil {
		return err
	}
	root := h.OfficialSkillsDir()
	if err := os.MkdirAll(root, 0o755); err != nil {
		return err
	}
	cloudSandbox := config.IsCloudSandboxMode()
	for _, asset := range assets {
		if !IsSafeSkillSlug(asset.ID) {
			return fmt.Errorf("invalid embedded official skill id: %q", asset.ID)
		}
		skillDir := filepath.Join(root, asset.ID)
		if cloudSandbox && IsLocalOnlyOfficialSkill(asset.ID) {
			_ = os.RemoveAll(skillDir)
			continue
		}
		if err := os.MkdirAll(skillDir, 0o755); err != nil {
			return err
		}
		if err := safeExtractOfficialFile(skillDir, "SKILL.md", asset.Content); err != nil {
			return err
		}
		if cloudSandbox {
			_ = os.RemoveAll(filepath.Join(skillDir, "scripts"))
		}
		for _, ef := range asset.ExtraFiles {
			if cloudSandbox && isAllowedOfficialExtraFile(asset.ID, ef.RelPath) {
				continue
			}
			if err := safeExtractOfficialFile(skillDir, ef.RelPath, ef.Content); err != nil {
				return fmt.Errorf("official skill %s extra file %q: %w", asset.ID, ef.RelPath, err)
			}
		}
		if err := ValidateOfficialSkillDir(asset.ID, skillDir); err != nil {
			return fmt.Errorf("official skill %s failed verification: %w", asset.ID, err)
		}
	}
	return nil
}

// WriteAgentSkill safely persists an agent-exclusive pure Markdown skill into
// ~/.musedesk/skills/agents/<agentId>/<skillId>/SKILL.md.
func (h *Hub) WriteAgentSkill(agentID, skillID, markdownContent string) (*Skill, error) {
	agentDir, err := h.AgentSkillsDir(agentID)
	if err != nil {
		return nil, err
	}
	if !IsSafeSkillSlug(skillID) {
		return nil, fmt.Errorf("invalid skill id %q", skillID)
	}
	if IsBlockedScriptExt(skillID) {
		return nil, fmt.Errorf("blocked script suffix in skill id %q", skillID)
	}
	content := strings.TrimSpace(markdownContent)
	if content == "" {
		return nil, fmt.Errorf("skill markdown content is empty")
	}
	if err := config.ValidateUnsafeWindowsPath(agentID); err != nil {
		return nil, err
	}
	if err := config.ValidateUnsafeWindowsPath(skillID); err != nil {
		return nil, err
	}

	dstDir := filepath.Join(agentDir, skillID)
	if err := os.MkdirAll(dstDir, 0o755); err != nil {
		return nil, err
	}
	mdPath := filepath.Join(dstDir, "SKILL.md")
	if err := os.WriteFile(mdPath, []byte(content+"\n"), 0o644); err != nil {
		return nil, err
	}
	if err := NormalizeSkillMD(dstDir, skillID); err != nil {
		return nil, err
	}
	if err := ValidateZeroScriptDir(dstDir); err != nil {
		_ = os.RemoveAll(dstDir)
		return nil, err
	}
	meta := parseSkillFrontmatter(mdPath)
	return &Skill{
		Name:          skillID,
		DisplayName:   meta.DisplayName,
		DisplayNameEn: meta.DisplayNameEn,
		Description:   meta.Description,
		DescriptionEn: meta.DescriptionEn,
		Category:      meta.Category,
		Source:        SourceAgent,
		Version:       meta.Version,
		AgentID:       agentID,
		Path:          dstDir,
		Enabled:       true,
	}, nil
}

// EnsureAntigravityMount adds ~/.agents/skills and ~/.musedesk/skills/official
// into ~/.gemini/config/skills.json without overwriting existing entries.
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
	ensurePath := func(tildePath, absPath string) {
		for _, e := range d.Entries {
			if e.Path == tildePath || e.Path == absPath {
				return
			}
		}
		d.Entries = append(d.Entries, entry{Path: tildePath})
	}
	// Keep ~/.agents/skills first for backward compatibility, then append official library.
	ensurePath("~/.agents/skills", h.SharedDir())
	ensurePath("~/.musedesk/skills/official", h.OfficialSkillsDir())

	out, err := json.MarshalIndent(d, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(cfgPath, out, 0o644)
}

// SyncAll ensures official built-in skills and ~/.agents/skills exist, links individual
// skills into ~/.claude/skills/<name> and ~/.codex/skills/<name> (preserving existing
// user skills and Codex's .system directory), and registers roots in Antigravity.
func (h *Hub) SyncAll() error {
	if err := h.EnsureOfficialSkills(); err != nil {
		return err
	}
	if err := os.MkdirAll(h.SharedDir(), 0o755); err != nil {
		return err
	}
	if err := h.EnsureAntigravityMount(); err != nil {
		return err
	}

	linkDir := func(srcRoot string) {
		entries, err := os.ReadDir(srcRoot)
		if err != nil {
			return
		}
		for _, targetDir := range []string{h.ClaudeSkillsDir(), h.CodexSkillsDir()} {
			if err := os.MkdirAll(targetDir, 0o755); err != nil {
				continue
			}
			for _, e := range entries {
				if !e.IsDir() || strings.HasPrefix(e.Name(), ".") {
					continue
				}
				src := filepath.Join(srcRoot, e.Name())
				dst := filepath.Join(targetDir, e.Name())
				if _, err := os.Lstat(dst); err == nil {
					continue // Never overwrite an existing user directory or symlink
				}
				_ = os.Symlink(src, dst)
			}
		}
	}
	// Mount user private skills first so user skills always win on name collision.
	linkDir(h.SharedDir())
	linkDir(h.OfficialSkillsDir())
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
	meta := parseSkillFrontmatter(filepath.Join(dst, "SKILL.md"))
	return &Skill{
		Name:          name,
		DisplayName:   meta.DisplayName,
		DisplayNameEn: meta.DisplayNameEn,
		Description:   meta.Description,
		DescriptionEn: meta.DescriptionEn,
		Category:      meta.Category,
		Source:        SourcePrivate,
		Version:       meta.Version,
		Path:          dst,
		Enabled:       true,
		Mounted:       []string{"claude", "codex", "antigravity"},
	}, nil
}

func isPathWithinDir(target, root string) bool {
	if target == "" || root == "" {
		return false
	}
	cleanTarget := filepath.Clean(target)
	cleanRoot := filepath.Clean(root)
	if evalT, err := filepath.EvalSymlinks(cleanTarget); err == nil {
		cleanTarget = evalT
	}
	if evalR, err := filepath.EvalSymlinks(cleanRoot); err == nil {
		cleanRoot = evalR
	}
	return config.IsWithinRootCrossPlatform(cleanTarget, cleanRoot)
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

// List discovers all global skills: the 15 built-in official skills (~/.musedesk/skills/official)
// plus user private skills (~/.agents/skills, ~/.claude/skills, ~/.codex/skills,
// ~/.gemini/antigravity/skills), keeping official and private tiers strictly isolated.
func (h *Hub) List() []Skill {
	_ = h.EnsureOfficialSkills()
	disabled := h.loadDisabledMap()
	seen := map[string]*Skill{}

	officialDir := h.OfficialSkillsDir()
	cloudSandbox := config.IsCloudSandboxMode()
	// 1. Scan official built-in skills (strict zero-script verification; omit local-only skills in cloud sandbox)
	if entries, err := os.ReadDir(officialDir); err == nil {
		for _, e := range entries {
			if !e.IsDir() || strings.HasPrefix(e.Name(), ".") || !IsSafeSkillSlug(e.Name()) {
				continue
			}
			if cloudSandbox && IsLocalOnlyOfficialSkill(e.Name()) {
				continue
			}
			full := filepath.Join(officialDir, e.Name())
			if err := ValidateOfficialSkillDir(e.Name(), full); err != nil {
				continue
			}
			md := filepath.Join(full, "SKILL.md")
			meta := parseSkillFrontmatter(md)
			key := SourceOfficial + ":" + e.Name()
			seen[key] = &Skill{
				Name:          e.Name(),
				DisplayName:   meta.DisplayName,
				DisplayNameEn: meta.DisplayNameEn,
				Description:   meta.Description,
				DescriptionEn: meta.DescriptionEn,
				Category:      meta.Category,
				Source:        SourceOfficial,
				Version:       meta.Version,
				Readonly:      true,
				Path:          full,
				Enabled:       !disabled[e.Name()],
				Mounted:       []string{"antigravity"},
			}
		}
	}

	// 2. Scan private skills across shared & engine dirs without misclassifying official symlinks
	scanPrivate := func(dir, engine string) {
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
			// If this entry in Claude/Codex dir is a symlink to our official library,
			// attach the mounted engine tag to the official skill instead of duplicating as private.
			if isPathWithinDir(full, officialDir) {
				if off, ok := seen[SourceOfficial+":"+e.Name()]; ok {
					off.Mounted = appendUnique(off.Mounted, engine)
				}
				continue
			}
			key := SourcePrivate + ":" + e.Name()
			sk, ok := seen[key]
			if !ok {
				meta := parseSkillFrontmatter(md)
				sk = &Skill{
					Name:          e.Name(),
					DisplayName:   meta.DisplayName,
					DisplayNameEn: meta.DisplayNameEn,
					Description:   meta.Description,
					DescriptionEn: meta.DescriptionEn,
					Category:      meta.Category,
					Source:        SourcePrivate,
					Version:       meta.Version,
					Path:          full,
					Enabled:       !disabled[e.Name()],
				}
				seen[key] = sk
			}
			sk.Mounted = appendUnique(sk.Mounted, engine)
		}
	}
	scanPrivate(h.SharedDir(), "antigravity")
	scanPrivate(filepath.Join(h.HomeDir, ".gemini", "antigravity", "skills"), "antigravity")
	scanPrivate(h.ClaudeSkillsDir(), "claude")
	scanPrivate(h.CodexSkillsDir(), "codex")

	out := make([]Skill, 0, len(seen))
	for _, sk := range seen {
		out = append(out, *sk)
	}
	sort.Slice(out, func(i, j int) bool {
		ri, rj := sourceRank(out[i].Source), sourceRank(out[j].Source)
		if ri != rj {
			return ri < rj
		}
		return out[i].Name < out[j].Name
	})
	return out
}

// ListAgentExclusiveSkills returns only the zero-script skills belonging to agentID.
// Invalid directories or directories containing executable scripts are skipped.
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
		meta := parseSkillFrontmatter(filepath.Join(full, "SKILL.md"))
		out = append(out, Skill{
			Name:          e.Name(),
			DisplayName:   meta.DisplayName,
			DisplayNameEn: meta.DisplayNameEn,
			Description:   meta.Description,
			DescriptionEn: meta.DescriptionEn,
			Category:      meta.Category,
			Source:        SourceAgent,
			Version:       meta.Version,
			AgentID:       agentID,
			Path:          full,
			Enabled:       !disabled[e.Name()],
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

// ListForAgent returns agentID's own exclusive skills (never another agent's skills)
// combined with official and private skills.
func (h *Hub) ListForAgent(agentID string) []Skill {
	global := h.List()
	agentSkills := h.ListAgentExclusiveSkills(agentID)
	if len(agentSkills) == 0 {
		return global
	}
	out := make([]Skill, 0, len(agentSkills)+len(global))
	out = append(out, agentSkills...)
	out = append(out, global...)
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

// Remove deletes a private skill from ~/.agents/skills and cleans up symlinks pointing to it.
// Built-in official skills are strictly read-only and cannot be deleted.
func (h *Hub) Remove(name string) error {
	name = filepath.Base(strings.TrimSpace(name))
	if name == "" || name == "." || name == "/" || strings.HasPrefix(name, ".") {
		return fmt.Errorf("invalid skill name")
	}
	shared := filepath.Join(h.SharedDir(), name)
	_, sharedErr := os.Stat(shared)
	official := filepath.Join(h.OfficialSkillsDir(), name)
	_, officialErr := os.Stat(official)
	if sharedErr != nil && officialErr == nil {
		return fmt.Errorf("cannot delete built-in official skill %q", name)
	}
	for _, dir := range []string{h.ClaudeSkillsDir(), h.CodexSkillsDir()} {
		dst := filepath.Join(dir, name)
		if fi, err := os.Lstat(dst); err == nil && fi.Mode()&os.ModeSymlink != 0 {
			if isPathWithinDir(dst, h.OfficialSkillsDir()) {
				continue
			}
			_ = os.Remove(dst)
		}
	}
	if sharedErr == nil {
		return os.RemoveAll(shared)
	}
	return nil
}

// ReadSkillContent loads full SKILL.md instructions from global (official + private) skills.
func (h *Hub) ReadSkillContent(name string) (content string, skillMDPath string, extraFiles []string, err error) {
	return h.ReadSkillContentForAgent("", name)
}

// ReadSkillContentForAgent resolves agentID's own exclusive skills first, then official
// and private skills, without ever leaking another agent's exclusive skills.
func (h *Hub) ReadSkillContentForAgent(agentID, name string) (content string, skillMDPath string, extraFiles []string, err error) {
	target := strings.ToLower(strings.TrimSpace(name))
	if target == "" {
		return "", "", nil, fmt.Errorf("skill name is required")
	}
	skills := h.ListForAgent(agentID)
	var matched *Skill
	for i := range skills {
		if strings.ToLower(skills[i].Name) == target {
			matched = &skills[i]
			break
		}
	}
	if matched == nil {
		for i := range skills {
			if strings.Contains(strings.ToLower(skills[i].Name), target) ||
				(skills[i].DisplayName != "" && strings.Contains(strings.ToLower(skills[i].DisplayName), target)) {
				matched = &skills[i]
				break
			}
		}
	}
	if matched == nil {
		return "", "", nil, fmt.Errorf("skill %q not found", name)
	}
	switch matched.Source {
	case SourceOfficial:
		if config.IsCloudSandboxMode() && IsLocalOnlyOfficialSkill(matched.Name) {
			return "", "", nil, fmt.Errorf("official skill %q is unavailable in cloud sandbox mode", matched.Name)
		}
		if verr := ValidateOfficialSkillDir(matched.Name, matched.Path); verr != nil {
			return "", "", nil, fmt.Errorf("official skill %q blocked by verification check: %w", matched.Name, verr)
		}
	case SourceAgent:
		if verr := ValidateZeroScriptDir(matched.Path); verr != nil {
			return "", "", nil, fmt.Errorf("skill %q blocked by zero-script check: %w", matched.Name, verr)
		}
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

// BuildSmartSkillCatalog generates a lightweight skill index across global skills.
func (h *Hub) BuildSmartSkillCatalog() string {
	return h.BuildSmartSkillCatalogForAgent("")
}

// BuildSmartSkillCatalogForAgent generates a lazy skill catalog expanding ONLY
// agentID's own exclusive skills (up to 8); unbound skills stay on demand via musedesk_list_skills.
func (h *Hub) BuildSmartSkillCatalogForAgent(agentID string) string {
	return h.BuildSmartSkillCatalogForAgentBound(agentID, nil)
}

const maxBoundSkillCatalogItems = 8

// BuildSmartSkillCatalogForAgentBound expands ONLY skills explicitly bound to agentID
// (agent-exclusive skills plus enabled global skills listed in boundSkillIDs, capped at 8).
// Unbound global skills are omitted from the cold-start prompt to minimize prompt bloat
// and preserve Prefix Cache stability, leaving a single static on-demand hint.
func (h *Hub) BuildSmartSkillCatalogForAgentBound(agentID string, boundSkillIDs []string) string {
	all := h.ListForAgent(agentID)
	boundSet := make(map[string]bool, len(boundSkillIDs))
	for _, id := range boundSkillIDs {
		if key := strings.ToLower(strings.TrimSpace(id)); key != "" {
			boundSet[key] = true
		}
	}
	var expanded []Skill
	seen := make(map[string]bool, maxBoundSkillCatalogItems)
	hasOtherEnabled := false
	for _, s := range all {
		if !s.Enabled {
			continue
		}
		key := strings.ToLower(strings.TrimSpace(s.Name))
		isBound := (agentID != "" && s.Source == SourceAgent && s.AgentID == agentID) || boundSet[key]
		if isBound {
			if !seen[key] && len(expanded) < maxBoundSkillCatalogItems {
				seen[key] = true
				expanded = append(expanded, s)
			} else if !seen[key] {
				hasOtherEnabled = true
			}
		} else {
			hasOtherEnabled = true
		}
	}
	if len(expanded) == 0 && !hasOtherEnabled {
		return ""
	}
	var sb strings.Builder
	sb.WriteString("## Bound Skills (Auto-Invocation Enabled)\n")
	if len(expanded) > 0 {
		sb.WriteString("Invoke matching bound skills automatically via `musedesk_read_skill(name)` (or read `SKILL.md` directly):\n")
		for _, s := range expanded {
			desc := strings.TrimSpace(s.Description)
			if desc == "" {
				desc = "Reusable skill"
			}
			label := s.Name
			if s.DisplayName != "" {
				label = fmt.Sprintf("%s (%s)", s.Name, s.DisplayName)
			}
			fmt.Fprintf(&sb, "- **%s**: %s (`%s`)\n", label, desc, filepath.Join(s.Path, "SKILL.md"))
		}
	}
	if hasOtherEnabled {
		sb.WriteString("- Additional installed skills are available on demand via `musedesk_list_skills` and `musedesk_read_skill`.\n")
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

type roleSkillRule struct {
	keywords []string
	skills   []string
}

var roleSkillRules = []roleSkillRule{
	{
		keywords: []string{
			"short-video", "short video", "短视频", "抖音", "douyin", "小红书", "xiaohongshu",
			"rednote", "tiktok", "复刻", "编导", "视频运营", "爆款视频", "口播视频", "reels", "shorts",
		},
		skills: []string{"short-video-fetch", "short-video-deconstruct", "social-copywriting", "editorial-critique"},
	},
	{
		keywords: []string{"拆片", "拉片", "分镜", "逐帧", "镜头拆解", "deconstruct", "storyboard"},
		skills:   []string{"short-video-deconstruct", "social-copywriting"},
	},
	{
		keywords: []string{"视频下载", "下载视频", "拉取视频", "抓视频", "视频链接", "video fetch", "short-video-fetch"},
		skills:   []string{"short-video-fetch"},
	},
	{
		keywords: []string{"文案", "公众号", "小红书笔记", "新媒体", "内容运营", "主笔", "编辑", "审稿", "copywriting", "editorial"},
		skills:   []string{"social-copywriting", "plain-tone-polish", "editorial-critique"},
	},
	{
		keywords: []string{"痛点", "选品", "用户需求", "需求挖掘", "付费意愿", "市场痛点", "pain", "wtp", "market-pain-miner"},
		skills:   []string{"market-pain-miner", "market-research"},
	},
	{
		keywords: []string{"调研", "竞品", "行业分析", "市场分析", "市场研究", "市场", "战略", "market research", "market", "research", "analyst", "strategy"},
		skills:   []string{"market-pain-miner", "market-research", "spreadsheet-insights"},
	},
	{
		keywords: []string{"数据", "报表", "增长", "获客", "roi", "excel", "csv", "spreadsheet", "analytics", "growth"},
		skills:   []string{"spreadsheet-insights", "market-pain-miner"},
	},
	{
		keywords: []string{"代码", "开发", "研发", "工程", "架构", "审查", "review", "engineer", "developer"},
		skills:   []string{"code-review-guard"},
	},
	{
		keywords: []string{"产品", "prd", "需求", "pm", "方案", "评审", "product manager", "product"},
		skills:   []string{"prd-spec-writer", "market-pain-miner", "decision-memo", "proposal-audit"},
	},
	{
		keywords: []string{"合同", "法务", "合规", "条款", "contract", "legal"},
		skills:   []string{"contract-review"},
	},
	{
		keywords: []string{"会议", "纪要", "周报", "项目经理", "pmo", "助理", "秘书", "文档整理"},
		skills:   []string{"meeting-minutes", "weekly-report", "doc-structuring"},
	},
	{
		keywords: []string{"商务", "邮件", "销售", "bd", "客户", "谈判", "面试", "hr", "outreach"},
		skills:   []string{"business-email", "interview-prep"},
	},
}

func matchesAnyKeyword(haystack string, keywords []string) bool {
	for _, kw := range keywords {
		if strings.Contains(haystack, kw) {
			return true
		}
	}
	return false
}

// RecommendOfficialSkillsForRole returns deterministic official skill IDs tailored to
// a role and goal. When cloudSandbox is true (512MB shell-free cloud containers),
// local-CLI heavy skills (such as short-video-fetch and short-video-deconstruct) are
// strictly excluded.
func RecommendOfficialSkillsForRole(role, goal string, cloudSandbox bool) []string {
	haystack := strings.ToLower(strings.TrimSpace(role + " " + goal))
	if haystack == "" {
		return nil
	}
	var out []string
	for _, rule := range roleSkillRules {
		if !matchesAnyKeyword(haystack, rule.keywords) {
			continue
		}
		for _, id := range rule.skills {
			if cloudSandbox && IsLocalOnlyOfficialSkill(id) {
				continue
			}
			out = appendUnique(out, id)
		}
	}
	return out
}

type skillFrontmatter struct {
	DisplayName   string
	DisplayNameEn string
	Description   string
	DescriptionEn string
	Category      string
	Version       string
}

func parseSkillFrontmatter(path string) skillFrontmatter {
	raw, err := os.ReadFile(path)
	if err != nil {
		return skillFrontmatter{}
	}
	text := strings.ReplaceAll(string(raw), "\r\n", "\n")
	lines := strings.Split(text, "\n")

	var fm skillFrontmatter
	inFrontmatter := false
	startIdx := 0
	if len(lines) > 0 && strings.TrimSpace(lines[0]) == "---" {
		inFrontmatter = true
		startIdx = 1
	}

	readScalar := func(idx int, key string) (string, int) {
		val := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(lines[idx]), key+":"))
		val = strings.Trim(val, `"'`)
		if val == ">-" || val == ">" || val == "|" || val == "|-" || val == "" {
			var parts []string
			j := idx + 1
			for ; j < len(lines) && j < idx+6; j++ {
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
			val = strings.Join(parts, " ")
			return val, j - 1
		}
		return val, idx
	}

	limit := len(lines)
	if !inFrontmatter && limit > 20 {
		limit = 20
	}
	for i := startIdx; i < limit; i++ {
		t := strings.TrimSpace(lines[i])
		if inFrontmatter && t == "---" {
			break
		}
		switch {
		case strings.HasPrefix(t, "displayName:"):
			fm.DisplayName, i = readScalar(i, "displayName")
		case strings.HasPrefix(t, "displayNameEn:"):
			fm.DisplayNameEn, i = readScalar(i, "displayNameEn")
		case strings.HasPrefix(t, "description:"):
			fm.Description, i = readScalar(i, "description")
		case strings.HasPrefix(t, "descriptionEn:"):
			fm.DescriptionEn, i = readScalar(i, "descriptionEn")
		case strings.HasPrefix(t, "category:"):
			fm.Category, i = readScalar(i, "category")
		case strings.HasPrefix(t, "version:"):
			fm.Version, i = readScalar(i, "version")
		}
	}
	if fm.Description != "" {
		r := []rune(fm.Description)
		if len(r) > 140 {
			fm.Description = string(r[:140]) + "…"
		}
	}
	return fm
}
