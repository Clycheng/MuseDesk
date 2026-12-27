package skillhub

import (
	"embed"
	"fmt"
	"io/fs"
	"path"
	"sort"
	"strings"
)

//go:embed official_skills/*/*.md
var officialSkillsFS embed.FS

// OfficialSkillAsset represents one clean, zero-script built-in official skill
// embedded directly into the musedesk-node binary.
type OfficialSkillAsset struct {
	ID      string
	Content []byte
}

// EmbeddedOfficialSkills returns all 15 built-in official zero-script skills in deterministic ID order.
// It enforces at read time that every embedded file is a plain Markdown file (Zero-Script invariant).
func EmbeddedOfficialSkills() ([]OfficialSkillAsset, error) {
	var assets []OfficialSkillAsset
	err := fs.WalkDir(officialSkillsFS, "official_skills", func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() {
			return nil
		}
		ext := strings.ToLower(path.Ext(d.Name()))
		if ext != ".md" {
			return fmt.Errorf("non-markdown file embedded in official_skills: %s", p)
		}
		if d.Name() != "SKILL.md" {
			return nil
		}
		rel := strings.TrimPrefix(p, "official_skills/")
		parts := strings.Split(rel, "/")
		if len(parts) != 2 || parts[0] == "" {
			return fmt.Errorf("unexpected official skill path: %s", p)
		}
		raw, rerr := officialSkillsFS.ReadFile(p)
		if rerr != nil {
			return rerr
		}
		assets = append(assets, OfficialSkillAsset{
			ID:      parts[0],
			Content: raw,
		})
		return nil
	})
	if err != nil {
		return nil, err
	}
	sort.Slice(assets, func(i, j int) bool { return assets[i].ID < assets[j].ID })
	return assets, nil
}
