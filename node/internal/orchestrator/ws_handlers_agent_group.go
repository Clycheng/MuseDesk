package orchestrator

import (
	"context"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func (o *Orchestrator) handleIncomingAgent(ctx context.Context, env protocol.Envelope) bool {
	switch env.Type {
	case "agent.switchEngine", "agent.switch_engine":
		aid, _ := env.Body["agentId"].(string)
		eng, _ := env.Body["engine"].(string)
		modelVal, hasModel := env.Body["model"].(string)
		if err := o.SwitchAgentEngineWithModel(aid, protocol.EngineID(eng), modelVal, hasModel); err != nil {
			o.sendEnv("error", "dm-"+aid, aid, map[string]any{"code": "invalid_model", "message": err.Error()})
		}
	case "agent.setPermission":
		aid, _ := env.Body["agentId"].(string)
		mode, _ := env.Body["permissionMode"].(string)
		_ = o.SetAgentPermission(aid, protocol.PermissionMode(mode))
	case "agent.setWorkspace":
		aid, _ := env.Body["agentId"].(string)
		wsPath, _ := env.Body["workspacePath"].(string)
		_ = o.SetAgentWorkspace(aid, wsPath)
	case "agent.setPlatformAdmin":
		aid := env.AgentID
		if aid == "" {
			aid, _ = env.Body["agentId"].(string)
		}
		enabled, _ := env.Body["enabled"].(bool)
		_ = o.SetAgentPlatformAdmin(ctx, aid, enabled)
	case "agent.update":
		o.handleIncomingAgentUpdate(env.Body)
	case "agent.delete":
		aid, _ := env.Body["agentId"].(string)
		_ = o.DeleteAgent(ctx, aid)
	case "agent.create":
		o.handleIncomingAgentCreate(env.Body)
	case "agent.genesis.uploadChunk":
		o.handleGenesisUploadChunk(env.Body)
	case "agent.genesis.start":
		o.handleGenesisStart(env.Body)
	case "agent.genesis.confirm":
		o.handleGenesisConfirm(env.Body)
	case "agent.genesis.cancel":
		o.handleGenesisCancel(env.Body)
	case "agent.genesis.status":
		o.handleGenesisStatus()
	default:
		return false
	}
	return true
}

func (o *Orchestrator) handleIncomingAgentUpdate(body map[string]any) {
	aid, _ := body["agentId"].(string)
	name, _ := body["name"].(string)
	role, _ := body["role"].(string)
	var parsedProfile *protocol.AgentProfile
	profilePresent := false
	if rawProfile, hasProfileKey := body["profile"]; hasProfileKey {
		if p, ok := protocol.ParseAgentProfile(rawProfile); ok {
			parsedProfile = p
			profilePresent = true
		}
	}
	var parsedTrusted []string
	trustedPresent := false
	if rawTrusted, hasTrustedKey := body["trustedRelayTargets"]; hasTrustedKey {
		trustedPresent = true
		switch arr := rawTrusted.(type) {
		case []any:
			for _, item := range arr {
				if s, ok := item.(string); ok && strings.TrimSpace(s) != "" {
					parsedTrusted = append(parsedTrusted, strings.TrimSpace(s))
				}
			}
		case []string:
			parsedTrusted = append(parsedTrusted, arr...)
		}
	}
	_ = o.UpdateAgentProfileWithOptions(aid, name, role, parsedProfile, profilePresent, parsedTrusted, trustedPresent)
	if rawModel, hasModel := body["model"]; hasModel {
		modelStr, _ := rawModel.(string)
		if err := o.SetAgentModel(aid, modelStr); err != nil {
			o.sendEnv("error", "dm-"+aid, aid, map[string]any{"code": "invalid_model", "message": err.Error()})
		}
	}
}

func (o *Orchestrator) validateSandboxWorkspacePath(wsPath string) (string, bool) {
	if !isCloudSandboxMode() || strings.TrimSpace(wsPath) == "" || strings.TrimSpace(wsPath) == GeneralWorkspaceKey {
		return wsPath, true
	}
	safeWS, serr := validateCloudSandboxWorkspaceDir(wsPath)
	if serr != nil {
		o.sendEnv("error", "", "", map[string]any{"code": "cloud_sandbox_restricted", "message": serr.Error()})
		return "", false
	}
	return safeWS, true
}

func (o *Orchestrator) handleIncomingAgentCreate(body map[string]any) {
	name, _ := body["name"].(string)
	role, _ := body["role"].(string)
	eng, _ := body["engine"].(string)
	modelStr, _ := body["model"].(string)
	wsPath, _ := body["workspacePath"].(string)
	greeting, _ := body["greeting"].(string)
	var parsedProfile *protocol.AgentProfile
	if rawProfile, hasProfileKey := body["profile"]; hasProfileKey {
		if p, ok := protocol.ParseAgentProfile(rawProfile); ok {
			parsedProfile = p
		}
	}
	safeWS, ok := o.validateSandboxWorkspacePath(wsPath)
	if !ok {
		return
	}
	o.CreateAgentWithOptions(CreateAgentOptions{
		Name:          name,
		Role:          role,
		Engine:        protocol.EngineID(eng),
		Model:         modelStr,
		WorkspacePath: safeWS,
		Profile:       parsedProfile,
		Greeting:      greeting,
	})
}

func (o *Orchestrator) handleIncomingGroupCreate(body map[string]any) {
	name, _ := body["name"].(string)
	leadID, _ := body["leadAgentId"].(string)
	wsPath, _ := body["workspacePath"].(string)
	safeWS, ok := o.validateSandboxWorkspacePath(wsPath)
	if !ok {
		return
	}
	var members []string
	if rawMembers, ok := body["members"].([]any); ok {
		for _, m := range rawMembers {
			if s, ok := m.(string); ok && s != "" {
				members = append(members, s)
			}
		}
	}
	if _, hasWorkflow := body["workflow"]; hasWorkflow {
		o.handleCreateGroupWithWorkflow(body, name, members, leadID, safeWS)
	} else {
		o.CreateGroup(name, members, leadID, safeWS)
	}
}

func (o *Orchestrator) handleIncomingGroupAndWorkflow(ctx context.Context, env protocol.Envelope) bool {
	switch env.Type {
	case "group.delete":
		_ = o.DeleteGroup(ctx, resolveEnvelopeThreadID(env))
	case "group.create":
		o.handleIncomingGroupCreate(env.Body)
	case "group.update":
		action, _ := env.Body["action"].(string)
		aid, _ := env.Body["agentId"].(string)
		o.UpdateGroup(resolveEnvelopeThreadID(env), action, aid)
	case "workflow.setGateMode":
		mode, _ := env.Body["gateMode"].(string)
		o.SetWorkflowGateMode(resolveEnvelopeThreadID(env), protocol.WorkflowGateMode(mode))
	case "workflow.action":
		action, _ := env.Body["action"].(string)
		tid := resolveEnvelopeThreadID(env)
		o.clearWorkflowRecoverySystem(tid)
		o.spawnBG(func() {
			runCtx, cancel := o.withBaseContext(ctx)
			defer cancel()
			o.HandleWorkflowAction(runCtx, tid, action)
		})
	case "relay.checkpoint.action":
		action, _ := env.Body["action"].(string)
		tid := resolveEnvelopeThreadID(env)
		o.spawnBG(func() {
			runCtx, cancel := o.withBaseContext(ctx)
			defer cancel()
			o.HandleRelayCheckpointAction(runCtx, tid, action)
		})
	case "group.setRelayLimit":
		maxTurns := 0
		switch v := env.Body["maxTurns"].(type) {
		case float64:
			maxTurns = int(v)
		case int:
			maxTurns = v
		}
		_ = o.SetGroupRelayLimit(resolveEnvelopeThreadID(env), maxTurns)
	default:
		return false
	}
	return true
}
