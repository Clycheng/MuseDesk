package orchestrator

import (
	"strings"

	"github.com/musedesk/musedesk/node/internal/genesis"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
)

func buildGenesisAgentProfile(body map[string]any, draft *genesis.Draft) *protocol.AgentProfile {
	var parsedProfile *protocol.AgentProfile
	if rawProfile, hasProfile := body["profile"]; hasProfile {
		if p, ok := protocol.ParseAgentProfile(rawProfile); ok {
			parsedProfile = p
		}
	}
	if parsedProfile == nil {
		g := draft.Grad
		return &protocol.AgentProfile{
			PresetID:       draft.PresetID,
			Grad:           &g,
			Summary:        draft.Summary,
			Instructions:   draft.Instructions,
			Strengths:      draft.Strengths,
			ExamplePrompts: draft.ExamplePrompts,
			SkillRefs:      draft.SkillRefs,
		}
	}
	if parsedProfile.PresetID == "" && draft.PresetID != "" {
		parsedProfile.PresetID = draft.PresetID
	}
	if parsedProfile.Grad == nil {
		g := draft.Grad
		parsedProfile.Grad = &g
	}
	return parsedProfile
}

func (o *Orchestrator) attachGenesisCustomSkill(agentID string, draft *genesis.Draft) *skillhub.Skill {
	if draft.CustomSkill == nil || o.skills == nil || strings.TrimSpace(draft.CustomSkill.Markdown) == "" {
		return nil
	}
	sk, err := o.skills.WriteAgentSkill(agentID, draft.CustomSkill.SkillID, draft.CustomSkill.Markdown)
	if err != nil || sk == nil {
		return nil
	}
	o.mu.Lock()
	if liveAgent := o.agents[agentID]; liveAgent != nil {
		cp := protocol.CloneAgentProfile(liveAgent.Profile)
		if cp == nil {
			cp = &protocol.AgentProfile{}
		}
		cp.SkillRefs = append(cp.SkillRefs, protocol.SkillRef{
			ID:      sk.Name,
			Source:  "agent",
			Version: "1.0.0",
		})
		liveAgent.Profile = protocol.NormalizeAgentProfile(cp)
		o.persistAgentLocked(liveAgent)
		agentSnap := *liveAgent
		agentSnap.Profile = protocol.CloneAgentProfile(liveAgent.Profile)
		o.mu.Unlock()
		o.sendEnv("agent.updated", "dm-"+agentID, agentID, map[string]any{"agent": &agentSnap})
	} else {
		o.mu.Unlock()
	}
	o.sendEnv("skills.updated", "", "", map[string]any{"skills": o.skills.List()})
	return sk
}

func (o *Orchestrator) snapshotConfirmedGenesis(agentID string) (*AgentRecord, *ThreadRecord) {
	o.mu.Lock()
	defer o.mu.Unlock()
	var agentSnap *AgentRecord
	var threadSnap *ThreadRecord
	if a := o.agents[agentID]; a != nil {
		cp := *a
		cp.Profile = protocol.CloneAgentProfile(a.Profile)
		agentSnap = &cp
	}
	if t := o.threads["dm-"+agentID]; t != nil {
		cp := *t
		threadSnap = &cp
	}
	return agentSnap, threadSnap
}

func (o *Orchestrator) handleGenesisConfirm(body map[string]any) {
	genesisID := strings.TrimSpace(strField(body, "genesisId"))
	name := strings.TrimSpace(strField(body, "name"))
	role := strings.TrimSpace(strField(body, "role"))
	eng := protocol.EngineID(strings.ToLower(strings.TrimSpace(strField(body, "engine"))))
	wsPath := strings.TrimSpace(strField(body, "workspacePath"))
	greeting := strings.TrimSpace(strField(body, "greeting"))
	includeCustomSkill := bodyBoolDefault(body, "includeCustomSkill", true)

	o.genesisMu.Lock()
	sess := o.activeGenesis
	var draft *genesis.Draft
	if sess != nil && (genesisID == "" || sess.genesisID == genesisID) {
		draft = sess.draft
		if eng == "" {
			eng = sess.engine
		}
		if genesisID == "" {
			genesisID = sess.genesisID
		}
	}
	mgr := o.ensureGenesisUploadsLocked()
	o.genesisMu.Unlock()

	if draft == nil {
		o.sendEnv("agent.genesis.confirmed", "", "", map[string]any{
			"ok":        false,
			"genesisId": genesisID,
			"error":     "genesis draft not ready or already consumed",
		})
		return
	}

	if name == "" {
		name = draft.Name
	}
	if role == "" {
		role = draft.Role
	}
	if greeting == "" {
		greeting = draft.Greeting
	}
	parsedProfile := buildGenesisAgentProfile(body, draft)

	// Ensure non-colliding employee name right before persisting.
	name = genesis.ResolveUniqueName(name, o.listExistingAgentNames())

	agent := o.CreateAgentWithOptions(CreateAgentOptions{
		Name:          name,
		Role:          role,
		Engine:        eng,
		WorkspacePath: wsPath,
		Profile:       parsedProfile,
		Greeting:      greeting,
	})
	if agent == nil {
		o.sendEnv("agent.genesis.confirmed", "", "", map[string]any{
			"ok":        false,
			"genesisId": genesisID,
			"error":     "failed to create agent",
		})
		return
	}

	var writtenSkill *skillhub.Skill
	if includeCustomSkill {
		writtenSkill = o.attachGenesisCustomSkill(agent.ID, draft)
	}

	o.genesisMu.Lock()
	if o.activeGenesis == sess {
		o.activeGenesis = nil
	}
	o.genesisMu.Unlock()
	mgr.Cleanup(genesisID)

	agentSnap, threadSnap := o.snapshotConfirmedGenesis(agent.ID)
	resp := map[string]any{
		"ok":        true,
		"genesisId": genesisID,
		"agent":     agentSnap,
		"thread":    threadSnap,
	}
	if writtenSkill != nil {
		resp["customSkill"] = writtenSkill
	}
	o.sendEnv("agent.genesis.confirmed", "dm-"+agent.ID, agent.ID, resp)
}
