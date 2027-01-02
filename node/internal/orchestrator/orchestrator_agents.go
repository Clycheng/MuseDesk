package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/genesis"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

// persistAgentLocked writes the full AgentRecord (including normalized ProfileJSON) to SQLite.
// Caller must hold o.mu.
func (o *Orchestrator) persistAgentLocked(a *AgentRecord) {
	if o.store == nil || a == nil {
		return
	}
	trustedJSON := "[]"
	if len(a.TrustedRelayTargets) > 0 {
		if b, err := json.Marshal(normalizeTrustedRelayTargets(a.ID, a.TrustedRelayTargets)); err == nil {
			trustedJSON = string(b)
		}
	}
	_ = o.store.SaveAgent(storage.AgentRow{
		ID:                      a.ID,
		Name:                    a.Name,
		Role:                    a.Role,
		Engine:                  string(a.Engine),
		Model:                   a.Model,
		WorkspacePath:           a.WorkspacePath,
		PermissionMode:          string(a.PermissionMode),
		Status:                  a.Status,
		ProfileJSON:             protocol.MarshalAgentProfile(a.Profile),
		TrustedRelayTargetsJSON: trustedJSON,
		IsPlatformAdmin:         a.IsPlatformAdmin,
	})
}

func (o *Orchestrator) CreateAgent(name, role string, engine protocol.EngineID, workspacePath ...string) *AgentRecord {
	reqWS := ""
	if len(workspacePath) > 0 {
		reqWS = workspacePath[0]
	}
	return o.CreateAgentWithProfile(name, role, engine, reqWS, nil)
}

func (o *Orchestrator) CreateAgentWithProfile(name, role string, engine protocol.EngineID, workspacePath string, profile *protocol.AgentProfile) *AgentRecord {
	return o.CreateAgentWithOptions(CreateAgentOptions{
		Name:          name,
		Role:          role,
		Engine:        engine,
		WorkspacePath: workspacePath,
		Profile:       profile,
	})
}

func (o *Orchestrator) selectDefaultEngineLocked() protocol.EngineID {
	if best := o.pickBestReadyEngineLocked(); best != "" {
		return best
	}
	for _, candidate := range []protocol.EngineID{protocol.EngineClaude, protocol.EngineCodex, protocol.EngineAntigravity} {
		if _, ok := o.drivers[candidate]; ok {
			return candidate
		}
	}
	for _, candidate := range o.customOrder {
		if _, ok := o.drivers[candidate]; ok {
			return candidate
		}
	}
	return protocol.EngineAntigravity
}

func (o *Orchestrator) CreateAgentWithOptions(opts CreateAgentOptions) *AgentRecord {
	name := strings.TrimSpace(opts.Name)
	role := strings.TrimSpace(opts.Role)
	engine := opts.Engine
	ws := o.resolveWorkspacePath(opts.WorkspacePath)
	wsID := o.lookupWorkspaceID(ws)
	if engine == "" && o.store != nil {
		if wsRow := o.resolveWorkspaceRowForThread("", ws); wsRow != nil && strings.TrimSpace(wsRow.DefaultEngine) != "" {
			engine = protocol.EngineID(strings.TrimSpace(wsRow.DefaultEngine))
		}
	}
	normProfile := protocol.NormalizeAgentProfile(opts.Profile)
	greeting := strings.TrimSpace(opts.Greeting)
	if greeting != "" {
		if runes := []rune(greeting); len(runes) > genesis.MaxGreetingRunes {
			greeting = strings.TrimSpace(string(runes[:genesis.MaxGreetingRunes]))
		}
	}

	o.mu.Lock()
	id := fmt.Sprintf("a_%d", time.Now().UnixNano())
	for _, exists := o.agents[id]; exists; _, exists = o.agents[id] {
		id = fmt.Sprintf("a_%d_%d", time.Now().UnixNano(), o.seq.Add(1))
	}
	if name == "" {
		name = "新助手"
	}
	if engine == "" {
		engine = o.selectDefaultEngineLocked()
	}
	permMode := opts.PermissionMode
	switch permMode {
	case protocol.PermissionAuto, protocol.PermissionAsk, protocol.PermissionReadOnly:
	default:
		permMode = protocol.PermissionAuto
	}
	safeModel, _ := driver.ValidateModelName(opts.Model)
	a := &AgentRecord{
		ID:             id,
		Name:           name,
		Role:           role,
		Engine:         engine,
		Model:          safeModel,
		WorkspacePath:  ws,
		PermissionMode: permMode,
		Status:         "idle",
		Profile:        normProfile,
	}
	o.agents[id] = a
	wsLabel := ws
	if storage.IsPseudoWorkspace("", ws) {
		wsLabel = "通用工作区（免项目绑定，全局记忆与技能已联通）"
	}
	welcomeText := greeting
	if welcomeText == "" {
		welcomeText = fmt.Sprintf("你好，我是%s（AI 引擎：%s）。随时可在底部切换其他引擎接力，并按需检索全部跨端历史会话。工作目录：%s", name, o.engineDisplayNameLocked(engine), wsLabel)
	}
	welcome := MessageRecord{From: id, Engine: engine, Text: welcomeText, TS: time.Now().UnixMilli()}
	t := &ThreadRecord{
		ID: "dm-" + id, Type: "dm", Name: name, AgentID: id,
		WorkspaceID: wsID, WorkspacePath: ws, NativeRefs: map[string]string{}, SyncedCounts: map[string]int{},
		Messages: []MessageRecord{welcome},
	}
	o.threads[t.ID] = t
	o.persistAgentLocked(a)
	_ = o.store.SaveThread(storage.ThreadRow{ID: t.ID, Type: t.Type, Name: t.Name, AgentID: t.AgentID, WorkspaceID: t.WorkspaceID, WorkspacePath: t.WorkspacePath, NativeRefs: t.NativeRefs, SyncedCounts: t.SyncedCounts})
	if id, err := o.store.AppendMessageWithID(storage.MessageRow{ThreadID: t.ID, From: welcome.From, Engine: string(welcome.Engine), Text: welcome.Text, TS: welcome.TS}); err == nil && id > 0 {
		t.Messages[0].ID = id
	}
	agentSnap := *a
	agentSnap.Profile = protocol.CloneAgentProfile(a.Profile)
	threadSnap := *t
	isGit := isGitRepoDir(t.WorkspacePath)
	threadSnap.IsGitRepo = &isGit
	o.mu.Unlock()
	if !opts.SilentAutoHire {
		body := map[string]any{"agent": &agentSnap, "thread": &threadSnap}
		if strings.TrimSpace(opts.Source) != "" {
			body["source"] = strings.TrimSpace(opts.Source)
		}
		o.sendEnv("agent.created", t.ID, a.ID, body)
	}
	return a
}

// SwitchAgentEngine changes an agent's engine and closes its old native session
// so the next prompt seamlessly bootstraps the new engine with 4-layer shared memory.
func (o *Orchestrator) SwitchAgentEngine(agentID string, newEngine protocol.EngineID) error {
	return o.SwitchAgentEngineWithModel(agentID, newEngine, "", false)
}

// SwitchAgentEngineWithModel changes an agent's engine (and optional model override)
// and closes its old native session so the next prompt starts cleanly on the new target.
func (o *Orchestrator) SwitchAgentEngineWithModel(agentID string, newEngine protocol.EngineID, model string, modelPresent bool) error {
	safeModel := ""
	if modelPresent {
		validated, err := driver.ValidateModelName(model)
		if err != nil {
			return err
		}
		safeModel = validated
	}
	o.mu.Lock()
	a, ok := o.agents[agentID]
	if !ok {
		o.mu.Unlock()
		return fmt.Errorf("agent %s not found", agentID)
	}
	engineChanged := newEngine != "" && a.Engine != newEngine
	if newEngine != "" {
		a.Engine = newEngine
	}
	if modelPresent {
		a.Model = safeModel
	} else if engineChanged {
		a.Model = ""
	}
	o.persistAgentLocked(a)
	for k, as := range o.sessions {
		if strings.HasSuffix(k, ":"+agentID) {
			_ = as.sess.Close()
			delete(o.sessions, k)
		}
	}
	agentSnap := *a
	agentSnap.Profile = protocol.CloneAgentProfile(a.Profile)
	o.mu.Unlock()
	o.sendEnv("agent.updated", "dm-"+agentID, agentID, map[string]any{"agent": &agentSnap})
	return nil
}

// SetAgentModel updates an agent's optional model override without changing its engine.
func (o *Orchestrator) SetAgentModel(agentID, model string) error {
	validated, err := driver.ValidateModelName(model)
	if err != nil {
		return err
	}
	o.mu.Lock()
	a, ok := o.agents[agentID]
	if !ok {
		o.mu.Unlock()
		return fmt.Errorf("agent %s not found", agentID)
	}
	if a.Model == validated {
		o.mu.Unlock()
		return nil
	}
	a.Model = validated
	o.persistAgentLocked(a)
	if a.Status != "working" && a.Status != "waiting" {
		for k, as := range o.sessions {
			if strings.HasSuffix(k, ":"+agentID) {
				_ = as.sess.Close()
				delete(o.sessions, k)
			}
		}
	}
	agentSnap := *a
	agentSnap.Profile = protocol.CloneAgentProfile(a.Profile)
	o.mu.Unlock()
	o.sendEnv("agent.updated", "dm-"+agentID, agentID, map[string]any{"agent": &agentSnap})
	return nil
}

// SetAgentPermission switches an agent between auto-execute, manual approval, and read-only modes.
func (o *Orchestrator) SetAgentPermission(agentID string, mode protocol.PermissionMode) error {
	switch mode {
	case protocol.PermissionAuto, protocol.PermissionAsk, protocol.PermissionReadOnly:
	default:
		mode = protocol.PermissionAuto
	}
	o.mu.Lock()
	a, ok := o.agents[agentID]
	if !ok {
		o.mu.Unlock()
		return fmt.Errorf("agent %s not found", agentID)
	}
	a.PermissionMode = mode
	o.persistAgentLocked(a)
	for k, as := range o.sessions {
		if strings.HasSuffix(k, ":"+agentID) {
			_ = as.sess.Close()
			delete(o.sessions, k)
		}
	}
	agentSnap := *a
	agentSnap.Profile = protocol.CloneAgentProfile(a.Profile)
	o.mu.Unlock()
	o.sendEnv("agent.updated", "dm-"+agentID, agentID, map[string]any{"agent": &agentSnap})
	return nil
}

// SetAgentWorkspace updates an agent and its DM thread to operate inside a different project folder.
func (o *Orchestrator) SetAgentWorkspace(agentID, wsPath string) error {
	wsPath = strings.TrimSpace(wsPath)
	if wsPath == "" {
		return nil
	}
	if wsPath == GeneralWorkspaceKey {
		wsPath = o.generalWorkspaceDir()
	}
	if sandboxWS, serr := validateCloudSandboxWorkspaceDir(wsPath); serr != nil {
		o.sendEnv("error", "dm-"+agentID, agentID, map[string]any{"code": "cloud_sandbox_restricted", "message": serr.Error()})
		return serr
	} else if isCloudSandboxMode() {
		wsPath = sandboxWS
	}
	wsID := o.lookupWorkspaceID(wsPath)
	o.mu.Lock()
	a, ok := o.agents[agentID]
	if !ok {
		o.mu.Unlock()
		return fmt.Errorf("agent %s not found", agentID)
	}
	a.WorkspacePath = wsPath
	o.persistAgentLocked(a)
	if th, ok := o.threads["dm-"+agentID]; ok {
		th.WorkspacePath = wsPath
		th.WorkspaceID = wsID
		o.persistThreadLocked(th)
	}
	for k, as := range o.sessions {
		if strings.HasSuffix(k, ":"+agentID) {
			_ = as.sess.Close()
			delete(o.sessions, k)
		}
	}
	agentSnap := *a
	agentSnap.Profile = protocol.CloneAgentProfile(a.Profile)
	o.mu.Unlock()
	o.sendEnv("agent.updated", "dm-"+agentID, agentID, map[string]any{"agent": &agentSnap})
	return nil
}

// UpdateAgentProfile updates an agent's display name, role, and optional structured capability profile without resetting its history.
func (o *Orchestrator) UpdateAgentProfile(agentID, name, role string, profile *protocol.AgentProfile, profilePresent bool) error {
	return o.UpdateAgentProfileWithOptions(agentID, name, role, profile, profilePresent, nil, false)
}

// UpdateAgentProfileWithOptions updates an agent's display name, role, structured capability profile,
// and optional trusted relay partner whitelist without resetting its history.
func (o *Orchestrator) UpdateAgentProfileWithOptions(agentID, name, role string, profile *protocol.AgentProfile, profilePresent bool, trustedRelayTargets []string, trustedPresent bool) error {
	name = strings.TrimSpace(name)
	role = strings.TrimSpace(role)
	if name == "" && role == "" && !profilePresent && !trustedPresent {
		return nil
	}
	o.mu.Lock()
	a, ok := o.agents[agentID]
	if !ok {
		o.mu.Unlock()
		return fmt.Errorf("agent %s not found", agentID)
	}
	if name != "" {
		a.Name = name
	}
	if role != "" {
		a.Role = role
	}
	profileChanged := false
	if profilePresent {
		nextProfile := protocol.NormalizeAgentProfile(profile)
		if !protocol.AgentProfilesEqual(a.Profile, nextProfile) {
			a.Profile = nextProfile
			profileChanged = true
		}
	}
	if trustedPresent {
		a.TrustedRelayTargets = normalizeTrustedRelayTargets(agentID, trustedRelayTargets)
	}
	o.persistAgentLocked(a)
	if th, ok := o.threads["dm-"+agentID]; ok && name != "" {
		th.Name = name
		o.persistThreadLocked(th)
	}
	if profileChanged && a.Status != "working" && a.Status != "waiting" {
		for k, as := range o.sessions {
			if strings.HasSuffix(k, ":"+agentID) {
				_ = as.sess.Close()
				delete(o.sessions, k)
			}
		}
	}
	agentSnap := *a
	agentSnap.Profile = protocol.CloneAgentProfile(a.Profile)
	agentSnap.TrustedRelayTargets = append([]string(nil), a.TrustedRelayTargets...)
	o.mu.Unlock()
	o.sendEnv("agent.updated", "dm-"+agentID, agentID, map[string]any{"agent": &agentSnap})
	return nil
}

// DeleteAgent removes an agent, its DM thread, and removes it from any group memberships.
func (o *Orchestrator) DeleteAgent(ctx context.Context, agentID string) error {
	if strings.TrimSpace(agentID) == "" {
		return nil
	}
	o.mu.Lock()
	if _, ok := o.agents[agentID]; !ok {
		o.mu.Unlock()
		return fmt.Errorf("agent %s not found", agentID)
	}
	dmID := "dm-" + agentID
	if cancel, ok := o.turnCancels[dmID]; ok {
		cancel()
		delete(o.turnCancels, dmID)
	}
	for k, as := range o.sessions {
		if strings.HasSuffix(k, ":"+agentID) {
			_ = as.sess.Close()
			delete(o.sessions, k)
		}
	}
	canceledAdminPerms := o.cancelAdminPendingPermsForAgentLocked(agentID)
	delete(o.agents, agentID)
	delete(o.threads, dmID)
	o.threadWSKeys.Delete(dmID)
	delete(o.threadHealth, dmID)
	for k := range o.agentHealth {
		if strings.HasSuffix(k, ":"+agentID) || strings.HasPrefix(k, dmID+":") {
			delete(o.agentHealth, k)
		}
	}
	_ = o.store.DeleteThread(dmID)
	_ = o.store.DeleteThreadRun(dmID)
	_ = o.store.ClearPendingQueue(dmID, "")
	_ = o.store.DeleteAgent(agentID)
	for _, th := range o.threads {
		if th.Type != "group" {
			continue
		}
		changed := false
		filtered := make([]string, 0, len(th.Members))
		for _, m := range th.Members {
			if m == agentID {
				changed = true
				continue
			}
			filtered = append(filtered, m)
		}
		if changed {
			th.Members = filtered
			if th.LeadAgentID == agentID {
				if len(filtered) > 0 {
					th.LeadAgentID = filtered[0]
				} else {
					th.LeadAgentID = ""
				}
			}
			o.persistThreadLocked(th)
		}
	}
	o.mu.Unlock()
	for _, p := range canceledAdminPerms {
		select {
		case p.Ch <- adminApprovalDecision{Allow: false, Interrupted: true, Reason: "revoked"}:
		default:
		}
	}
	o.sendEnv("agent.deleted", dmID, agentID, map[string]any{"agentId": agentID})
	o.handleSync(ctx)
	return nil
}
