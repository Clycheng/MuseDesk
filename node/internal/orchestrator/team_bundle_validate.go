package orchestrator

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

const (
	teamBundleSchemaVersion = 1
	teamBundleKind          = "musedesk.team_bundle"
	maxTeamBundleBytes      = 256 * 1024
	maxTeamBundleAgents     = 12
	maxTeamBundleGroups     = 5
	maxTeamBundleRules      = 30
	maxTeamBundleRelayTurns = 60
)

var reValidBundleSkillSlug = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,63}$`)

type teamBundlePayload struct {
	SchemaVersion  int               `json:"schemaVersion"`
	Kind           string            `json:"kind"`
	BundleName     string            `json:"bundleName"`
	Description    string            `json:"description,omitempty"`
	ExportedAt     string            `json:"exportedAt,omitempty"`
	Agents         []teamBundleAgent `json:"agents"`
	Groups         []teamBundleGroup `json:"groups,omitempty"`
	WorkspaceRules []teamBundleRule  `json:"workspaceRules,omitempty"`
}

type teamBundleAgent struct {
	LocalRef       string             `json:"localRef"`
	Name           string             `json:"name"`
	Role           string             `json:"role"`
	Grad           *int               `json:"grad,omitempty"`
	PermissionMode string             `json:"permissionMode,omitempty"`
	Profile        *teamBundleProfile `json:"profile,omitempty"`
}

type teamBundleProfile struct {
	Summary        string   `json:"summary,omitempty"`
	Instructions   string   `json:"instructions,omitempty"`
	Strengths      []string `json:"strengths,omitempty"`
	ExamplePrompts []string `json:"examplePrompts,omitempty"`
	BoundSkills    []string `json:"boundSkills,omitempty"`
	PresetID       string   `json:"presetId,omitempty"`
}

type teamBundleGroup struct {
	Name          string              `json:"name"`
	MemberRefs    []string            `json:"memberRefs"`
	LeadRef       string              `json:"leadRef,omitempty"`
	RelayMaxTurns int                 `json:"relayMaxTurns,omitempty"`
	Workflow      *teamBundleWorkflow `json:"workflow,omitempty"`
}

type teamBundleWorkflow struct {
	GateMode   string                   `json:"gateMode,omitempty"`
	MaxBounces int                      `json:"maxBounces,omitempty"`
	Steps      []teamBundleWorkflowStep `json:"steps"`
}

type teamBundleWorkflowStep struct {
	Title                 string `json:"title"`
	MemberRef             string `json:"memberRef"`
	IsReviewStep          bool   `json:"isReviewStep,omitempty"`
	RejectTargetStepIndex *int   `json:"rejectTargetStepIndex,omitempty"`
}

type teamBundleRule struct {
	Content string `json:"content"`
	Locked  *bool  `json:"locked,omitempty"`
}

type sanitizedBundleAgent struct {
	localRef string
	name     string
	role     string
	perm     protocol.PermissionMode
	profile  *protocol.AgentProfile
}

type sanitizedBundleGroup struct {
	name          string
	memberRefs    []string
	leadRef       string
	relayMaxTurns int
	workflow      *teamBundleWorkflow
}

type sanitizedBundleRule struct {
	content string
	locked  bool
}

func decodeTeamBundle(raw any) (*teamBundlePayload, error) {
	if raw == nil {
		return nil, fmt.Errorf("缺少班底配置包内容（bundle）")
	}
	var data []byte
	switch v := raw.(type) {
	case string:
		data = []byte(v)
	default:
		b, err := json.Marshal(v)
		if err != nil {
			return nil, fmt.Errorf("班底配置包 JSON 编码无效")
		}
		data = b
	}
	if len(data) == 0 {
		return nil, fmt.Errorf("班底配置包内容为空")
	}
	if len(data) > maxTeamBundleBytes {
		return nil, fmt.Errorf("班底配置包超过 256 KB 上限，已拒绝导入")
	}
	var payload teamBundlePayload
	if err := json.Unmarshal(data, &payload); err != nil {
		return nil, fmt.Errorf("班底配置包 JSON 格式错误：%v", err)
	}
	if payload.SchemaVersion != teamBundleSchemaVersion || strings.TrimSpace(payload.Kind) != teamBundleKind {
		return nil, fmt.Errorf("不支持的班底包格式（需要 schemaVersion=1 且 kind=musedesk.team_bundle）")
	}
	bName := strings.TrimSpace(payload.BundleName)
	if bName == "" || utf8.RuneCountInString(bName) > 48 {
		return nil, fmt.Errorf("班底名称长度需为 1..48 字")
	}
	if utf8.RuneCountInString(strings.TrimSpace(payload.Description)) > 240 {
		return nil, fmt.Errorf("班底简介不能超过 240 字")
	}
	return &payload, nil
}

func sanitizeBundleAgents(raw []teamBundleAgent) ([]sanitizedBundleAgent, map[string]bool, []string, error) {
	if len(raw) < 1 || len(raw) > maxTeamBundleAgents {
		return nil, nil, nil, fmt.Errorf("班底成员数量需在 1..%d 人之间", maxTeamBundleAgents)
	}
	out := make([]sanitizedBundleAgent, 0, len(raw))
	refSet := make(map[string]bool, len(raw))
	var warnings []string
	for i, a := range raw {
		ref := strings.TrimSpace(a.LocalRef)
		name := strings.TrimSpace(a.Name)
		if ref == "" || refSet[ref] {
			return nil, nil, nil, fmt.Errorf("第 %d 位成员缺少或重复 localRef", i+1)
		}
		if name == "" || utf8.RuneCountInString(name) > 64 {
			return nil, nil, nil, fmt.Errorf("成员 %q 名称长度需为 1..64 字", ref)
		}
		refSet[ref] = true
		perm := protocol.PermissionMode(strings.ToLower(strings.TrimSpace(a.PermissionMode)))
		if perm != protocol.PermissionAuto && perm != protocol.PermissionAsk && perm != protocol.PermissionReadOnly {
			if strings.TrimSpace(a.PermissionMode) != "" {
				warnings = append(warnings, fmt.Sprintf("成员「%s」权限 %q 非白名单值，已安全回退为手动审批", name, a.PermissionMode))
			}
			perm = protocol.PermissionAsk
		}
		prof := sanitizeBundleProfile(name, a.Profile, a.Grad, &warnings)
		out = append(out, sanitizedBundleAgent{
			localRef: ref,
			name:     name,
			role:     truncateRunes(strings.TrimSpace(a.Role), 64),
			perm:     perm,
			profile:  prof,
		})
	}
	return out, refSet, warnings, nil
}

func sanitizeBundleProfile(agentName string, raw *teamBundleProfile, grad *int, warnings *[]string) *protocol.AgentProfile {
	prof := &protocol.AgentProfile{}
	if raw != nil {
		prof.Summary = strings.TrimSpace(raw.Summary)
		prof.Instructions = strings.TrimSpace(raw.Instructions)
		prof.Strengths = raw.Strengths
		prof.ExamplePrompts = raw.ExamplePrompts
		prof.PresetID = strings.TrimSpace(raw.PresetID)
		for _, slug := range raw.BoundSkills {
			clean := strings.ToLower(strings.TrimSpace(slug))
			if reValidBundleSkillSlug.MatchString(clean) {
				prof.BoundSkills = append(prof.BoundSkills, clean)
			} else if strings.TrimSpace(slug) != "" {
				*warnings = append(*warnings, fmt.Sprintf("成员「%s」包含非法技能标识 %q，已安全丢弃", agentName, slug))
			}
		}
	}
	if grad != nil && *grad >= 0 && *grad <= 12 {
		g := *grad
		prof.Grad = &g
	}
	return protocol.NormalizeAgentProfile(prof)
}

func sanitizeBundleGroups(raw []teamBundleGroup, refSet map[string]bool) ([]sanitizedBundleGroup, error) {
	if len(raw) > maxTeamBundleGroups {
		return nil, fmt.Errorf("班底群聊数量不能超过 %d 个", maxTeamBundleGroups)
	}
	out := make([]sanitizedBundleGroup, 0, len(raw))
	for i, g := range raw {
		name := strings.TrimSpace(g.Name)
		if name == "" || utf8.RuneCountInString(name) > 64 {
			return nil, fmt.Errorf("第 %d 个群聊名称长度需为 1..64 字", i+1)
		}
		members := make([]string, 0, len(g.MemberRefs))
		seen := map[string]bool{}
		for _, ref := range g.MemberRefs {
			r := strings.TrimSpace(ref)
			if !refSet[r] {
				return nil, fmt.Errorf("群聊「%s」引用了不存在的成员 localRef=%q", name, r)
			}
			if !seen[r] {
				seen[r] = true
				members = append(members, r)
			}
		}
		if len(members) < 2 {
			return nil, fmt.Errorf("群聊「%s」至少需要 2 位有效成员", name)
		}
		lead := strings.TrimSpace(g.LeadRef)
		if lead != "" && !seen[lead] {
			return nil, fmt.Errorf("群聊「%s」组长 leadRef=%q 不在成员列表内", name, lead)
		}
		if lead == "" {
			lead = members[0]
		}
		if g.Workflow != nil {
			if err := validateBundleWorkflow(name, g.Workflow, refSet); err != nil {
				return nil, err
			}
		}
		relayLimit := g.RelayMaxTurns
		if relayLimit < 0 {
			relayLimit = 0
		} else if relayLimit > maxTeamBundleRelayTurns {
			relayLimit = maxTeamBundleRelayTurns
		}
		out = append(out, sanitizedBundleGroup{
			name: name, memberRefs: members, leadRef: lead, relayMaxTurns: relayLimit, workflow: g.Workflow,
		})
	}
	return out, nil
}

func validateBundleWorkflow(groupName string, wf *teamBundleWorkflow, refSet map[string]bool) error {
	if len(wf.Steps) < minWorkflowSteps || len(wf.Steps) > maxWorkflowSteps {
		return fmt.Errorf("工作流群「%s」步骤数需在 %d..%d 步之间", groupName, minWorkflowSteps, maxWorkflowSteps)
	}
	for i, st := range wf.Steps {
		if strings.TrimSpace(st.Title) == "" {
			return fmt.Errorf("工作流群「%s」第 %d 步缺少标题", groupName, i+1)
		}
		ref := strings.TrimSpace(st.MemberRef)
		if !refSet[ref] {
			return fmt.Errorf("工作流群「%s」第 %d 步引用了不存在的成员 %q", groupName, i+1, ref)
		}
		if st.RejectTargetStepIndex != nil && (*st.RejectTargetStepIndex < 0 || *st.RejectTargetStepIndex >= i) {
			return fmt.Errorf("工作流群「%s」第 %d 步打回目标索引越界", groupName, i+1)
		}
	}
	return nil
}

func sanitizeBundleRules(raw []teamBundleRule) ([]sanitizedBundleRule, error) {
	if len(raw) > maxTeamBundleRules {
		return nil, fmt.Errorf("附带空间规矩不能超过 %d 条", maxTeamBundleRules)
	}
	out := make([]sanitizedBundleRule, 0, len(raw))
	for i, r := range raw {
		content := strings.TrimSpace(r.Content)
		if content == "" || utf8.RuneCountInString(content) > maxWorkspaceRuleRunes {
			return nil, fmt.Errorf("第 %d 条附带规矩长度需为 1..%d 字", i+1, maxWorkspaceRuleRunes)
		}
		locked := true
		if r.Locked != nil {
			locked = *r.Locked
		}
		out = append(out, sanitizedBundleRule{content: content, locked: locked})
	}
	return out, nil
}
