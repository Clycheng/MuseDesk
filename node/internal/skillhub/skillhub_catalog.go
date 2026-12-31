package skillhub

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

const maxBoundSkillCatalogItems = 8

// BuildSmartSkillCatalog generates a lightweight skill index across global skills.
func (h *Hub) BuildSmartSkillCatalog() string {
	return h.BuildSmartSkillCatalogForAgent("")
}

// BuildSmartSkillCatalogForAgent generates a lazy skill catalog expanding ONLY agentID's exclusive skills.
func (h *Hub) BuildSmartSkillCatalogForAgent(agentID string) string {
	return h.BuildSmartSkillCatalogForAgentBound(agentID, nil)
}

// BuildSmartSkillCatalogForAgentBound expands ONLY skills explicitly bound to agentID (capped at 8).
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
		if !isBound {
			hasOtherEnabled = true
			continue
		}
		if !seen[key] && len(expanded) < maxBoundSkillCatalogItems {
			seen[key] = true
			expanded = append(expanded, s)
		} else if !seen[key] {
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
// a role and goal, excluding local-CLI heavy skills when cloudSandbox is true.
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

func readFrontmatterScalar(lines []string, idx int, key string) (string, int) {
	val := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(lines[idx]), key+":"))
	val = strings.Trim(val, `"'`)
	if val != ">-" && val != ">" && val != "|" && val != "|-" && val != "" {
		return val, idx
	}
	var parts []string
	j := idx + 1
	for ; j < len(lines) && j < idx+6; j++ {
		sub := lines[j]
		if !strings.HasPrefix(sub, " ") && !strings.HasPrefix(sub, "\t") {
			break
		}
		if trimmed := strings.TrimSpace(sub); trimmed != "" {
			parts = append(parts, trimmed)
		}
	}
	return strings.Join(parts, " "), j - 1
}

func parseSkillFrontmatter(path string) skillFrontmatter {
	raw, err := os.ReadFile(path)
	if err != nil {
		return skillFrontmatter{}
	}
	lines := strings.Split(strings.ReplaceAll(string(raw), "\r\n", "\n"), "\n")
	var fm skillFrontmatter
	inFrontmatter, startIdx := false, 0
	if len(lines) > 0 && strings.TrimSpace(lines[0]) == "---" {
		inFrontmatter, startIdx = true, 1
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
			fm.DisplayName, i = readFrontmatterScalar(lines, i, "displayName")
		case strings.HasPrefix(t, "displayNameEn:"):
			fm.DisplayNameEn, i = readFrontmatterScalar(lines, i, "displayNameEn")
		case strings.HasPrefix(t, "description:"):
			fm.Description, i = readFrontmatterScalar(lines, i, "description")
		case strings.HasPrefix(t, "descriptionEn:"):
			fm.DescriptionEn, i = readFrontmatterScalar(lines, i, "descriptionEn")
		case strings.HasPrefix(t, "category:"):
			fm.Category, i = readFrontmatterScalar(lines, i, "category")
		case strings.HasPrefix(t, "version:"):
			fm.Version, i = readFrontmatterScalar(lines, i, "version")
		}
	}
	if fm.Description != "" {
		if r := []rune(fm.Description); len(r) > 140 {
			fm.Description = string(r[:140]) + "…"
		}
	}
	return fm
}
