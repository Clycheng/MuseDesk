package orchestrator

import (
	"fmt"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func BuildAgentProfileBlock(a *AgentRecord) string {
	if a == nil || a.Profile == nil {
		return ""
	}
	norm := protocol.NormalizeAgentProfile(a.Profile)
	if norm == nil {
		return ""
	}
	if norm.Summary == "" && norm.Instructions == "" && len(norm.Strengths) == 0 && len(norm.BoundSkills) == 0 && len(norm.SkillRefs) == 0 {
		return ""
	}
	var sb strings.Builder
	sb.WriteString("<agent_profile>\n")
	if norm.Summary != "" {
		sb.WriteString("Summary: " + norm.Summary + "\n")
	}
	if norm.Instructions != "" {
		sb.WriteString("Core Instructions:\n" + norm.Instructions + "\n")
	}
	if len(norm.Strengths) > 0 {
		sb.WriteString("Strengths: " + strings.Join(norm.Strengths, ", ") + "\n")
	}
	preferredSkills := mergePreferredSkillIDs(norm.SkillRefs, norm.BoundSkills)
	if len(preferredSkills) > 0 {
		sb.WriteString("Preferred Skills: " + strings.Join(preferredSkills, ", ") + " (Prioritize invoking these installed skills when relevant; other global skills remain available on demand.)\n")
	}
	sb.WriteString("</agent_profile>")
	return sb.String()
}

func mergePreferredSkillIDs(refs []protocol.SkillRef, legacy []string) []string {
	if len(refs) == 0 && len(legacy) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(refs)+len(legacy))
	out := make([]string, 0, len(refs)+len(legacy))
	for _, r := range refs {
		id := strings.TrimSpace(r.ID)
		if id == "" {
			continue
		}
		key := strings.ToLower(id)
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, id)
	}
	for _, id := range legacy {
		id = strings.TrimSpace(id)
		if id == "" {
			continue
		}
		key := strings.ToLower(id)
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, id)
	}
	return out
}

// buildAgentIdentityHeader creates a crisp `<agent_identity>` block (followed by `<agent_profile>`
// when configured) so an agent in a group or multi-engine session never loses its persona or capabilities.
func (o *Orchestrator) buildAgentIdentityHeader(threadID, agentID string) string {
	o.mu.Lock()
	a := o.agents[agentID]
	t := o.threads[threadID]
	if a == nil {
		o.mu.Unlock()
		return ""
	}
	agentCopy := *a
	agentCopy.Profile = protocol.CloneAgentProfile(a.Profile)
	var isGroup bool
	var groupName string
	var leadLabel string
	var memberLabels []string
	if t != nil && t.Type == "group" {
		isGroup = true
		groupName = t.Name
		for _, mid := range t.Members {
			if ma, ok := o.agents[mid]; ok && ma != nil {
				role := strings.TrimSpace(ma.Role)
				if role == "" {
					role = "成员"
				}
				label := fmt.Sprintf("%s (%s)", ma.Name, role)
				memberLabels = append(memberLabels, label)
				if mid == t.LeadAgentID {
					leadLabel = label
				}
			}
		}
	}
	o.mu.Unlock()

	role := strings.TrimSpace(agentCopy.Role)
	if role == "" {
		role = "AI 助手"
	}
	var sb strings.Builder
	sb.WriteString("<agent_identity>\n")
	fmt.Fprintf(&sb, "You are %s (Role: %s, Engine: %s, Workspace: %s).\n",
		agentCopy.Name, role, engineDisplayCN(string(agentCopy.Engine)), agentCopy.WorkspacePath)
	if isGroup {
		if groupName != "" {
			fmt.Fprintf(&sb, "Group Thread: %s\n", groupName)
		}
		if len(memberLabels) > 0 {
			sb.WriteString("Group Members: " + strings.Join(memberLabels, ", ") + "\n")
		}
		if leadLabel != "" {
			sb.WriteString("Group Lead: " + leadLabel + "\n")
		}
		fmt.Fprintf(&sb, "Rule: Answer STRICTLY as %s (%s). Never impersonate, speak as, or sign off as any other group member.\n", agentCopy.Name, role)
	} else {
		fmt.Fprintf(&sb, "Rule: Answer strictly in your role as %s (%s).\n", agentCopy.Name, role)
	}
	sb.WriteString("</agent_identity>")
	if profileBlock := BuildAgentProfileBlock(&agentCopy); profileBlock != "" {
		sb.WriteString("\n\n")
		sb.WriteString(profileBlock)
	}
	return sb.String()
}

// buildConstraintHeartbeat (Defense 1) injects a compact <=600-char reminder of hard constraints
// when context occupancy >= 35% or >= 4 messages have elapsed since the previous heartbeat.
func (o *Orchestrator) buildConstraintHeartbeat(threadID string) string {
	if o.store == nil || threadID == "" {
		return ""
	}
	items := o.listThreadMemoryItems(threadID, true)
	if len(items) == 0 {
		return ""
	}
	var constraints []storage.MemoryItem
	for _, it := range items {
		if it.Slot == "constraint" {
			constraints = append(constraints, it)
		}
	}
	if len(constraints) == 0 {
		return ""
	}

	cfg, _ := o.store.GetThreadMemoryConfig(threadID)
	msgCount := o.threadMessageCount(threadID)
	usedPct := 0.0
	o.mu.Lock()
	if o.threadHealth != nil {
		if h := o.threadHealth[threadID]; h != nil {
			usedPct = h.UsedPercent
		}
	}
	o.mu.Unlock()

	if usedPct < 35 && (msgCount-cfg.LastHeartbeatMsgCount) < 4 {
		return ""
	}

	sort.SliceStable(constraints, func(i, j int) bool {
		if constraints[i].Locked != constraints[j].Locked {
			return constraints[i].Locked
		}
		return constraints[i].UpdatedAt > constraints[j].UpdatedAt
	})
	constraints = dedupeAndFilterConstraints(constraints, maxInjectedConstraints)
	if len(constraints) == 0 {
		return ""
	}

	var sb strings.Builder
	sb.WriteString("<active_constraints_heartbeat>\n")
	sb.WriteString("Hard constraints (NEVER VIOLATE):\n")
	const maxRunes = 600
	closing := "</active_constraints_heartbeat>"
	for _, c := range constraints {
		prefix := "- "
		if c.Locked {
			prefix = "- [LOCKED] "
		}
		line := prefix + truncateRunes(strings.TrimSpace(c.Content), 110) + "\n"
		if utf8.RuneCountInString(sb.String())+utf8.RuneCountInString(line)+utf8.RuneCountInString(closing) > maxRunes {
			break
		}
		sb.WriteString(line)
	}
	sb.WriteString(closing)

	cfg.LastHeartbeatMsgCount = msgCount
	_ = o.store.SaveThreadMemoryConfig(cfg)
	return sb.String()
}

// BuildAntiAmnesiaContext assembles the Golden Handoff Bootstrap context:
// Identity Guard + Capability Primer & L0 Docs + Hard Constraints + User Verbatim Timeline
