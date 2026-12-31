package skillhub

import (
	"bytes"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
)

var safeSlugRe = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$`)

var blockedScriptExts = map[string]struct{}{
	".sh": {}, ".bash": {}, ".zsh": {}, ".py": {}, ".js": {}, ".mjs": {}, ".cjs": {},
	".ts": {}, ".ps1": {}, ".bat": {}, ".cmd": {}, ".exe": {}, ".dll": {}, ".so": {},
	".dylib": {}, ".vbs": {}, ".rb": {}, ".pl": {},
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
	return !config.IsWindowsReservedName(s)
}

// IsBlockedScriptExt reports whether filename ends with a disallowed executable/script extension.
func IsBlockedScriptExt(filename string) bool {
	ext := strings.ToLower(filepath.Ext(strings.TrimSpace(filename)))
	_, blocked := blockedScriptExts[ext]
	return blocked
}

func validateRealSkillRootDir(dir, label string) error {
	info, err := os.Lstat(dir)
	if err != nil {
		return err
	}
	if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
		return fmt.Errorf("%s must be a real directory: %s", label, dir)
	}
	return nil
}

// ValidateZeroScriptDir enforces that dir contains ONLY plain Markdown files (no symlinks,
// no executable scripts, and no non-.md companion files).
func ValidateZeroScriptDir(dir string) error {
	if err := validateRealSkillRootDir(dir, "skill directory"); err != nil {
		return err
	}
	hasSkillMD := false
	err := filepath.WalkDir(dir, func(p string, d fs.DirEntry, werr error) error {
		if werr != nil || p == dir {
			return werr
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

func checkOfficialSkillEntry(skillID, dir, p string, d fs.DirEntry, hasSkillMD *bool) error {
	if d.Type()&os.ModeSymlink != 0 {
		return fmt.Errorf("symlinks are forbidden inside official skill directory: %s", d.Name())
	}
	if strings.HasPrefix(d.Name(), ".") {
		return fmt.Errorf("hidden entry forbidden inside official skill directory: %s", d.Name())
	}
	rel, err := filepath.Rel(dir, p)
	if err != nil {
		return err
	}
	relSlash := filepath.ToSlash(rel)
	if d.IsDir() {
		if relSlash != "scripts" {
			return fmt.Errorf("unexpected subdirectory inside official skill %s: %s", skillID, relSlash)
		}
		return nil
	}
	if relSlash == "SKILL.md" {
		*hasSkillMD = true
		return nil
	}
	if (filepath.Dir(p) == dir && strings.ToLower(filepath.Ext(d.Name())) == ".md") || isAllowedOfficialExtraFile(skillID, relSlash) {
		return nil
	}
	return fmt.Errorf("unapproved file inside official skill %s: %s", skillID, relSlash)
}

// ValidateOfficialSkillDir enforces zero-script validation for standard official skills
// and strict allowlisted-script validation for official skills with vetted helper scripts.
func ValidateOfficialSkillDir(skillID, dir string) error {
	if !hasAllowedOfficialScripts(skillID) {
		return ValidateZeroScriptDir(dir)
	}
	if err := validateRealSkillRootDir(dir, "official skill directory"); err != nil {
		return err
	}
	hasSkillMD := false
	err := filepath.WalkDir(dir, func(p string, d fs.DirEntry, werr error) error {
		if werr != nil || p == dir {
			return werr
		}
		return checkOfficialSkillEntry(skillID, dir, p, d, &hasSkillMD)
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

func verifyReadableSkillDir(matched *Skill) error {
	switch matched.Source {
	case SourceOfficial:
		if config.IsCloudSandboxMode() && IsLocalOnlyOfficialSkill(matched.Name) {
			return fmt.Errorf("official skill %q is unavailable in cloud sandbox mode", matched.Name)
		}
		if verr := ValidateOfficialSkillDir(matched.Name, matched.Path); verr != nil {
			return fmt.Errorf("official skill %q blocked by verification check: %w", matched.Name, verr)
		}
	case SourceAgent:
		if verr := ValidateZeroScriptDir(matched.Path); verr != nil {
			return fmt.Errorf("skill %q blocked by zero-script check: %w", matched.Name, verr)
		}
	}
	return nil
}
