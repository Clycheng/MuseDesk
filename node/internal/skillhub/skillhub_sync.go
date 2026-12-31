package skillhub

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
)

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
		Name: skillID, DisplayName: meta.DisplayName, DisplayNameEn: meta.DisplayNameEn,
		Description: meta.Description, DescriptionEn: meta.DescriptionEn, Category: meta.Category,
		Source: SourceAgent, Version: meta.Version, AgentID: agentID, Path: dstDir, Enabled: true,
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
	linkDir(h.SharedDir())
	linkDir(h.OfficialSkillsDir())
	return nil
}

// NormalizeSkillMD ensures SKILL.md starts with valid YAML frontmatter containing name and description.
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
		_ = exec.CommandContext(ctx, "git", "-C", dst, "pull", "--ff-only").Run()
	} else {
		if out, err := exec.CommandContext(ctx, "git", "clone", "--depth", "1", url, dst).CombinedOutput(); err != nil {
			return nil, fmt.Errorf("git clone %s failed: %w (%s)", url, err, strings.TrimSpace(string(out)))
		}
	}
	_ = NormalizeSkillMD(dst, name)
	if err := h.SyncAll(); err != nil {
		return nil, err
	}
	meta := parseSkillFrontmatter(filepath.Join(dst, "SKILL.md"))
	return &Skill{
		Name: name, DisplayName: meta.DisplayName, DisplayNameEn: meta.DisplayNameEn,
		Description: meta.Description, DescriptionEn: meta.DescriptionEn, Category: meta.Category,
		Source: SourcePrivate, Version: meta.Version, Path: dst, Enabled: true,
		Mounted: []string{"claude", "codex", "antigravity"},
	}, nil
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
