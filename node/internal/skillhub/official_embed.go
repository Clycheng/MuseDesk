package skillhub

import (
	"embed"
	"fmt"
	"io/fs"
	"path"
	"sort"
	"strings"
)

//go:embed official_skills
var officialSkillsFS embed.FS

// OfficialSkillFile represents an additional vetted companion file bundled inside
// an official built-in skill (for example, local-edition Python helper scripts).
type OfficialSkillFile struct {
	RelPath string
	Content []byte
}

// OfficialSkillAsset represents one built-in official skill embedded directly into
// the musedesk-node binary.
type OfficialSkillAsset struct {
	ID         string
	Content    []byte
	ExtraFiles []OfficialSkillFile
}

// localOnlyOfficialSkills enumerates built-in official skills that require local CLI
// runtimes (such as Python, yt-dlp, or ffmpeg) and must never be recommended in
// shell-free cloud sandbox containers.
var localOnlyOfficialSkills = map[string]bool{
	"short-video-fetch":       true,
	"short-video-deconstruct": true,
}

// allowedOfficialScriptFiles strictly allowlists the exact bundled helper scripts
// permitted inside local-edition official skills. All other official skills remain
// strictly zero-script (Markdown only).
var allowedOfficialScriptFiles = map[string]map[string]bool{
	"market-pain-miner": {
		"scripts/mine_pain_points.py": true,
	},
	"short-video-fetch": {
		"scripts/fetch_video.py": true,
	},
	"short-video-deconstruct": {
		"scripts/analyze_video.py": true,
	},
}

// IsLocalOnlyOfficialSkill reports whether skillID requires local CLI tools
// and must be omitted in shell-free cloud sandbox mode.
func IsLocalOnlyOfficialSkill(skillID string) bool {
	return localOnlyOfficialSkills[strings.ToLower(strings.TrimSpace(skillID))]
}

func hasAllowedOfficialScripts(skillID string) bool {
	return len(allowedOfficialScriptFiles[strings.ToLower(strings.TrimSpace(skillID))]) > 0
}

func isAllowedOfficialExtraFile(skillID, relPath string) bool {
	allowed := allowedOfficialScriptFiles[skillID]
	return allowed != nil && allowed[relPath]
}

// EmbeddedOfficialSkills returns all built-in official skills in deterministic ID order.
// Non-allowlisted official skills enforce the strict Zero-Script Markdown-only invariant,
// while allowlisted local-edition skills may bundle only their explicitly vetted scripts/*.py files.
func EmbeddedOfficialSkills() ([]OfficialSkillAsset, error) {
	byID := make(map[string]*OfficialSkillAsset)
	err := fs.WalkDir(officialSkillsFS, "official_skills", func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() {
			if p != "official_skills" && strings.HasPrefix(d.Name(), ".") {
				return fmt.Errorf("hidden directory embedded in official_skills: %s", p)
			}
			return nil
		}
		if strings.HasPrefix(d.Name(), ".") {
			return fmt.Errorf("hidden file embedded in official_skills: %s", p)
		}
		rel := strings.TrimPrefix(p, "official_skills/")
		parts := strings.Split(rel, "/")
		if len(parts) < 2 || parts[0] == "" {
			return fmt.Errorf("unexpected official skill path: %s", p)
		}
		skillID := parts[0]
		subRel := strings.Join(parts[1:], "/")
		if strings.Contains(subRel, "..") || strings.Contains(subRel, `\`) {
			return fmt.Errorf("unsafe embedded official skill path: %s", p)
		}

		raw, rerr := officialSkillsFS.ReadFile(p)
		if rerr != nil {
			return rerr
		}
		asset := byID[skillID]
		if asset == nil {
			asset = &OfficialSkillAsset{ID: skillID}
			byID[skillID] = asset
		}

		if subRel == "SKILL.md" {
			asset.Content = raw
			return nil
		}
		ext := strings.ToLower(path.Ext(d.Name()))
		if len(parts) == 2 && ext == ".md" {
			asset.ExtraFiles = append(asset.ExtraFiles, OfficialSkillFile{
				RelPath: subRel,
				Content: raw,
			})
			return nil
		}
		if isAllowedOfficialExtraFile(skillID, subRel) {
			asset.ExtraFiles = append(asset.ExtraFiles, OfficialSkillFile{
				RelPath: subRel,
				Content: raw,
			})
			return nil
		}
		return fmt.Errorf("disallowed file embedded in official_skills: %s", p)
	})
	if err != nil {
		return nil, err
	}

	assets := make([]OfficialSkillAsset, 0, len(byID))
	for _, asset := range byID {
		if len(asset.Content) == 0 {
			return nil, fmt.Errorf("official skill %q is missing SKILL.md", asset.ID)
		}
		sort.Slice(asset.ExtraFiles, func(i, j int) bool {
			return asset.ExtraFiles[i].RelPath < asset.ExtraFiles[j].RelPath
		})
		assets = append(assets, *asset)
	}
	sort.Slice(assets, func(i, j int) bool { return assets[i].ID < assets[j].ID })
	return assets, nil
}
