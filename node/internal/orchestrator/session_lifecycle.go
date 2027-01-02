package orchestrator

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
	"github.com/musedesk/musedesk/node/internal/workspace"
)

func (o *Orchestrator) agentBoundSkillIDs(agentID string) []string {
	if strings.TrimSpace(agentID) == "" {
		return nil
	}
	o.mu.Lock()
	ag := o.agents[agentID]
	var prof *protocol.AgentProfile
	if ag != nil && ag.Profile != nil {
		prof = ag.Profile
	}
	o.mu.Unlock()
	if prof == nil {
		return nil
	}
	norm := protocol.NormalizeAgentProfile(prof)
	if norm == nil {
		return nil
	}
	return mergePreferredSkillIDs(norm.SkillRefs, norm.BoundSkills)
}

func (o *Orchestrator) buildCapabilityPrimer(agentID string) string {
	var sb strings.Builder
	sb.WriteString("## MuseDesk Global Session Engine (On-Demand Memory MCP)\n")
	if o.store != nil {
		// P0-1: Keep header strictly static (no fluctuating session count) so Prefix Cache stays byte-stable.
		sb.WriteString("You have local MCP tools (`musedesk_search_sessions`, `musedesk_read_session`, `musedesk_search_docs`) covering local sessions and shared docs across Claude Code, Codex, Antigravity, and MuseDesk threads.\n")
	}
	sb.WriteString("Rules: Do NOT load unrelated history. Only when the user refers to earlier work, another engine's conversation, or cross-session context, call `musedesk_search_sessions` first and read only the 1-3 most relevant sessions via `musedesk_read_session`.\n")
	sb.WriteString("Cross-Thread Collaboration: You also have `musedesk_list_targets` and `musedesk_send_message` to notify or hand off work to other local assistants/groups when requested. Default to `mode: \"notify\"`; use `mode: \"handoff\"` only for formal task delegation, and never send courtesy ping-pong replies back to a `notify` message.\n")
	if o.IsAgentPlatformAdmin(agentID) {
		sb.WriteString("Platform Secretary Control Plane: You are explicitly authorized as the Platform Secretary for this local account. Call `musedesk_admin_list_resources` first to check existing workspaces, employees, groups, official/private skills, and ready engines, then batch team setup requests into one `musedesk_admin_apply_plan` call so the Owner confirms once. Never attempt privilege escalation, destructive deletions, or cross-account access.\n")
	}
	if o.skills != nil {
		if cat := o.skills.BuildSmartSkillCatalogForAgentBound(agentID, o.agentBoundSkillIDs(agentID)); cat != "" {
			sb.WriteString("\n")
			sb.WriteString(cat)
			sb.WriteString("\n")
		}
	}
	sb.WriteString("\n## Response Structure (Summary-First)\n")
	sb.WriteString("- For replies over 180 chars or containing long tables, code, or multi-step reasoning, lead with 2-4 plain-language lines stating: verdict/result, key numbers or red-flag risks, and the clear next action (e.g., no action needed, or pick option A vs B). Never open with filler like \"analysis complete, expand below\", and never hide errors, objections, or financial losses only inside the details block.\n")
	sb.WriteString("- Follow the summary with a standalone line `<!--MUSEDESK_DETAILS-->`, then place full tables, source evidence, diffs, and derivations below it.\n")
	sb.WriteString("- For short replies (<= 180 chars), reply directly without the marker. Keep workflow review tags (`[REVIEW:PASS]`/`[REVIEW:REJECT]`) and group `@member` handoffs intact.\n")
	return strings.TrimSpace(sb.String())
}

func (o *Orchestrator) buildMCPServers(threadID, agentID string) []driver.MCPServerConfig {
	exe, err := os.Executable()
	if err != nil || exe == "" {
		return nil
	}
	// Skip spawning test binaries as MCP subprocesses during `go test`
	if strings.HasSuffix(filepath.Base(exe), ".test") {
		return nil
	}
	args := []string{"mcp-memory", "--data-dir", o.dataDir}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		args = append(args, "--home-dir", home)
	}
	if strings.TrimSpace(agentID) != "" {
		args = append(args, "--caller-agent", agentID)
	}
	if strings.TrimSpace(threadID) != "" {
		args = append(args, "--caller-thread", threadID)
	}
	env := map[string]string{}
	if strings.TrimSpace(agentID) != "" {
		env["MUSEDESK_CALLER_AGENT_ID"] = agentID
	}
	if strings.TrimSpace(threadID) != "" {
		env["MUSEDESK_CALLER_THREAD_ID"] = threadID
	}
	if netType, addr, token, ok := o.IPCInfo(); ok {
		env["MUSEDESK_IPC_NETWORK"] = netType
		env["MUSEDESK_IPC_ADDR"] = addr
		env["MUSEDESK_IPC_TOKEN"] = token
	}
	return []driver.MCPServerConfig{{
		Name:    "musedesk",
		Command: exe,
		Args:    args,
		Env:     env,
	}}
}

func (o *Orchestrator) buildExtraDirs(agentID string) []string {
	dirs := []string{o.attachmentsDir()}
	if o.skills != nil {
		if o.skills.OfficialSkillsDir() != "" {
			dirs = append(dirs, o.skills.OfficialSkillsDir())
		}
		if o.skills.SharedDir() != "" {
			dirs = append(dirs, o.skills.SharedDir())
		}
		if agentID != "" {
			if adir, err := o.skills.AgentSkillsDir(agentID); err == nil {
				if st, serr := os.Stat(adir); serr == nil && st.IsDir() {
					dirs = append(dirs, adir)
				}
			}
		}
	}
	return dirs
}

func formatDeltaLine(m MessageRecord, names map[string]string) string {
	if m.From == "system" || strings.TrimSpace(m.Text) == "" {
		return ""
	}
	who := resolveSenderName(m.From, names)
	if m.From == "user" && strings.EqualFold(m.SenderRole, protocol.ActorRoleMember) {
		name := protocol.SanitizeActorDisplayName(m.SenderName)
		if name == "" {
			name = "协作成员"
		}
		who = fmt.Sprintf("团队成员 · %s", name)
	} else if m.From == "user" && strings.EqualFold(m.SenderRole, protocol.ActorRoleOwner) && strings.TrimSpace(m.SenderName) != "" {
		who = fmt.Sprintf("Owner · %s", protocol.SanitizeActorDisplayName(m.SenderName))
	} else if m.From == "relay" && m.RelayMeta != nil {
		kindLabel := "同步通知"
		if m.RelayMeta.Mode == protocol.RelayModeHandoff {
			kindLabel = "正式转交"
		}
		who = fmt.Sprintf("来自「%s」的%s（受用户委托）", m.RelayMeta.FromAgentName, kindLabel)
	} else if m.From != "user" && m.Engine != "" {
		who = fmt.Sprintf("%s (%s)", who, engineDisplayCN(string(m.Engine)))
	}
	return fmt.Sprintf("- [%s]: %s", who, truncateRunes(strings.TrimSpace(m.Text), 1400))
}

func appendWorkspaceDiffSummary(sb *strings.Builder, wsPath string) {
	if wsPath == "" || storage.IsPseudoWorkspace("", wsPath) {
		return
	}
	gctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	diff, err := workspace.InspectDiff(gctx, wsPath)
	cancel()
	if err != nil || diff == nil || len(diff.ChangedFiles) == 0 {
		return
	}
	limit := len(diff.ChangedFiles)
	if limit > 12 {
		limit = 12
	}
	sb.WriteString("\nCurrent modified files in workspace: " + strings.Join(diff.ChangedFiles[:limit], ", "))
}

// BuildDeltaSyncContext returns ONLY the thread messages added since an engine's last
// synced watermark (for mid-chat engine switching CC -> Codex -> CC or group chat relay).
func (o *Orchestrator) BuildDeltaSyncContext(threadID string, fromIdx, toIdx int) string {
	o.mu.Lock()
	t, ok := o.threads[threadID]
	if !ok || fromIdx < 0 || toIdx <= fromIdx || fromIdx >= len(t.Messages) {
		o.mu.Unlock()
		return ""
	}
	if toIdx > len(t.Messages) {
		toIdx = len(t.Messages)
	}
	slice := make([]MessageRecord, toIdx-fromIdx)
	copy(slice, t.Messages[fromIdx:toIdx])
	wsPath := t.WorkspacePath
	names := map[string]string{}
	for id, a := range o.agents {
		names[id] = a.Name
	}
	o.mu.Unlock()

	var lines []string
	for _, m := range slice {
		if line := formatDeltaLine(m, names); line != "" {
			lines = append(lines, line)
		}
	}
	if len(lines) == 0 {
		return ""
	}
	var sb strings.Builder
	sb.WriteString("<musedesk_sync_delta>\n")
	sb.WriteString("Messages exchanged in this shared thread since your last turn (cross-engine / group handoff):\n")
	sb.WriteString(strings.Join(lines, "\n"))
	appendWorkspaceDiffSummary(&sb, wsPath)
	sb.WriteString("\n</musedesk_sync_delta>")
	return sb.String()
}

// BuildBootstrapContext assembles the Anti-Amnesia Golden Handoff Bootstrap context
// when handing off across engines, rotating context epochs, or inviting agents to groups.
func (o *Orchestrator) BuildBootstrapContext(threadID string) string {
	return o.BuildAntiAmnesiaContext(threadID, "")
}

func resolveSenderName(from string, names map[string]string) string {
	if from == "user" {
		return "User"
	}
	if from == "system" {
		return "System"
	}
	if n, ok := names[from]; ok {
		return n
	}
	return from
}

func (o *Orchestrator) evictSession(threadID, agentID string) {
	key := threadID + ":" + agentID
	var toClose driver.EngineSession
	o.mu.Lock()
	if cur, ok := o.sessions[key]; ok {
		if cur != nil {
			toClose = cur.sess
		}
		delete(o.sessions, key)
	}
	o.mu.Unlock()
	if toClose != nil {
		_ = toClose.Close()
	}
}

func (o *Orchestrator) makeSessionReleaseFn(entry *activeSession) func() {
	var once sync.Once
	return func() {
		once.Do(func() {
			if entry == nil {
				return
			}
			o.mu.Lock()
			if entry.inFlight > 0 {
				entry.inFlight--
			}
			entry.lastUsedAt = time.Now()
			o.mu.Unlock()
		})
	}
}

func (o *Orchestrator) buildSkillCallbacks(agentID string) (string, driver.SkillListFunc, driver.SkillReadFunc) {
	if o.skills == nil {
		return "", nil, nil
	}
	skillsDir := o.skills.SharedDir()
	aid := agentID
	hub := o.skills
	listFn := func() string {
		list := hub.ListForAgent(aid)
		var lines []string
		for _, sk := range list {
			if !sk.Enabled {
				continue
			}
			label := sk.Name
			if sk.DisplayName != "" {
				label = fmt.Sprintf("%s (%s)", sk.Name, sk.DisplayName)
			}
			if sk.Description != "" {
				lines = append(lines, fmt.Sprintf("- %s [%s]: %s", label, sk.Source, sk.Description))
			} else {
				lines = append(lines, fmt.Sprintf("- %s [%s]", label, sk.Source))
			}
		}
		if len(lines) == 0 {
			return "No installed skills found."
		}
		return fmt.Sprintf("Installed skills (%d):\n%s", len(lines), strings.Join(lines, "\n"))
	}
	readFn := func(name string) (string, error) {
		content, _, _, rerr := hub.ReadSkillContentForAgent(aid, name)
		if rerr != nil {
			return "", rerr
		}
		return fmt.Sprintf("# Skill: %s\n\n%s", name, content), nil
	}
	return skillsDir, listFn, readFn
}

func (o *Orchestrator) resolveWorkspaceSessionEnv(threadID, wsPath string, envOv map[string]string) (map[string]string, []string, string, string) {
	wsRow := o.resolveWorkspaceRowForThread(threadID, wsPath)
	if wsRow == nil {
		return envOv, nil, "", ""
	}
	allowedRoots := append([]string(nil), wsRow.AllowedRoots...)
	gitAuthorName := strings.TrimSpace(wsRow.GitAuthorName)
	gitAuthorEmail := strings.TrimSpace(wsRow.GitAuthorEmail)
	if gitAuthorName != "" || gitAuthorEmail != "" {
		if envOv == nil {
			envOv = map[string]string{}
		}
		if gitAuthorName != "" {
			envOv["GIT_AUTHOR_NAME"] = gitAuthorName
			envOv["GIT_COMMITTER_NAME"] = gitAuthorName
		}
		if gitAuthorEmail != "" {
			envOv["GIT_AUTHOR_EMAIL"] = gitAuthorEmail
			envOv["GIT_COMMITTER_EMAIL"] = gitAuthorEmail
		}
	}
	return envOv, allowedRoots, gitAuthorName, gitAuthorEmail
}

func (o *Orchestrator) lookupOrPrepareSession(
	key, threadID, agentID, syncKey string,
	drvID protocol.EngineID,
	acct AccountProfile,
	overridePerm protocol.PermissionMode,
) (reused *activeSession, stale driver.EngineSession, resumeID string, permMode protocol.PermissionMode, agentModel string) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if a, ok := o.agents[agentID]; ok {
		agentModel = a.Model
	}
	if overridePerm == "" {
		if cur, ok := o.sessions[key]; ok && cur != nil && cur.engine == drvID && cur.model == agentModel && cur.accountID == acct.ID && cur.sess != nil && cur.sess.Alive() {
			cur.inFlight++
			cur.lastUsedAt = time.Now()
			return cur, nil, "", "", agentModel
		}
	}
	if cur, ok := o.sessions[key]; ok {
		if cur != nil {
			stale = cur.sess
		}
		delete(o.sessions, key)
	}
	if th, ok := o.threads[threadID]; ok && th.NativeRefs != nil {
		resumeID = th.NativeRefs[syncKey]
		if resumeID == "" && th.Type == "dm" && (acct.ID == "" || acct.ID == DefaultAccountID) {
			resumeID = th.NativeRefs[string(drvID)]
		}
	}
	permMode = protocol.PermissionAuto
	if a, ok := o.agents[agentID]; ok && a.PermissionMode != "" {
		permMode = a.PermissionMode
	}
	if overridePerm != "" {
		permMode = overridePerm
	}
	return nil, stale, resumeID, permMode, agentModel
}

func (o *Orchestrator) cacheOpenedSession(key, threadID, syncKey string, entry *activeSession) {
	var replacedSess driver.EngineSession
	o.mu.Lock()
	if prev, ok := o.sessions[key]; ok && prev != nil {
		replacedSess = prev.sess
	}
	o.sessions[key] = entry
	if nid := entry.sess.NativeID(); nid != "" {
		if th, ok := o.threads[threadID]; ok {
			if th.NativeRefs == nil {
				th.NativeRefs = map[string]string{}
			}
			th.NativeRefs[syncKey] = nid
			o.persistThreadLocked(th)
		}
	}
	o.mu.Unlock()
	if replacedSess != nil && replacedSess != entry.sess {
		_ = replacedSess.Close()
	}
}

func (o *Orchestrator) getOrOpenSession(ctx context.Context, threadID, agentID string, drv driver.EngineDriver, wsPath, syncKey string, acct AccountProfile, permOverride ...protocol.PermissionMode) (driver.EngineSession, bool, func(), error) {
	overridePerm := protocol.PermissionMode("")
	if len(permOverride) > 0 {
		overridePerm = permOverride[0]
	}
	key := threadID + ":" + agentID
	reused, staleSess, resumeID, permMode, agentModel := o.lookupOrPrepareSession(key, threadID, agentID, syncKey, drv.ID(), acct, overridePerm)
	if reused != nil {
		return reused.sess, false, o.makeSessionReleaseFn(reused), nil
	}
	if staleSess != nil {
		_ = staleSess.Close()
	}
	if err := o.checkProcessWatermarkAndReclaim(true); err != nil {
		return nil, false, nil, err
	}
	if err := o.enforceActiveSessionCap(); err != nil {
		return nil, false, nil, err
	}

	skillsDir, skillListFn, skillReadFn := o.buildSkillCallbacks(agentID)
	envOv, isolatedSrv := envOverridesForProfile(acct)
	envOv, allowedRoots, gitAuthorName, gitAuthorEmail := o.resolveWorkspaceSessionEnv(threadID, wsPath, envOv)
	var workflowUpdateFn driver.WorkflowUpdateFunc
	if o.isWorkflowThread(threadID) {
		workflowUpdateFn = o.apiWorkflowUpdate(threadID, agentID)
	}
	sess, err := drv.OpenSession(ctx, driver.SessionOptions{
		WorkspacePath:      wsPath,
		ResumeID:           resumeID,
		BootstrapCtx:       o.BuildAntiAmnesiaContext(threadID, agentID),
		SystemAppend:       o.buildCapabilityPrimer(agentID),
		SkillsDir:          skillsDir,
		SkillList:          skillListFn,
		SkillRead:          skillReadFn,
		AttachmentsDir:     o.attachmentsDir(),
		ExtraDirs:          o.buildExtraDirs(agentID),
		AllowedRoots:       allowedRoots,
		GitAuthorName:      gitAuthorName,
		GitAuthorEmail:     gitAuthorEmail,
		MCPServers:         o.buildMCPServers(threadID, agentID),
		Permission:         permMode,
		EnvOverrides:       envOv,
		Model:              agentModel,
		IsolatedServer:     isolatedSrv,
		MemorySearch:       o.apiMemorySearchForThread(threadID),
		RelayListTargets:   o.apiRelayListTargets(threadID, agentID),
		RelaySendMessage:   o.apiRelaySendMessage(threadID, agentID),
		WorkflowUpdate:     workflowUpdateFn,
		AdminAuthorized:    o.apiAdminAuthorized(agentID),
		AdminListResources: o.apiAdminListResources(threadID, agentID),
		AdminApplyPlan:     o.apiAdminApplyPlan(threadID, agentID),
	})
	if err != nil {
		return nil, false, nil, err
	}
	if overridePerm != "" {
		return sess, resumeID == "", func() { _ = sess.Close() }, nil
	}
	entry := &activeSession{
		threadID: threadID, agentID: agentID, engine: drv.ID(), model: agentModel,
		accountID: acct.ID, sess: sess, inFlight: 1, lastUsedAt: time.Now(),
	}
	o.cacheOpenedSession(key, threadID, syncKey, entry)
	return sess, resumeID == "", o.makeSessionReleaseFn(entry), nil
}
