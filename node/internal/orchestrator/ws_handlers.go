package orchestrator

import (
	"context"
	"encoding/json"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/workspace"
)

func isMemberOrigin(env protocol.Envelope) bool {
	mOrigin, _ := env.Body["memberOrigin"].(bool)
	return mOrigin || protocol.ParseTeamActor(env.Body).IsMember()
}

func resolveEnvelopeThreadID(env protocol.Envelope) string {
	if env.ThreadID != "" {
		return env.ThreadID
	}
	tid, _ := env.Body["threadId"].(string)
	return tid
}

// HandleIncoming dispatches a command envelope received from the cloud relay.
func (o *Orchestrator) HandleIncoming(ctx context.Context, raw []byte) {
	var env protocol.Envelope
	if err := json.Unmarshal(raw, &env); err != nil {
		return
	}
	actor := protocol.ParseTeamActor(env.Body)
	if env.Type == "tenant.revoke" {
		o.handleTenantRevoke(env, actor)
		return
	}
	if actor.IsIsolatedTenant() {
		o.routeIsolatedTenantEnvelope(ctx, env, actor)
		return
	}
	if actor.IsMember() {
		o.handleIncomingMemberEnvelope(ctx, env, actor)
		return
	}
	if o.handleIncomingCore(ctx, env) ||
		o.handleIncomingRuntime(ctx, env) ||
		o.handleIncomingAutonomousOrg(ctx, env) ||
		o.handleIncomingAgent(ctx, env) ||
		o.handleIncomingGroupAndWorkflow(ctx, env) ||
		o.handleIncomingWorkspaceAndSkills(ctx, env) ||
		o.handleIncomingArchiveAndDocs(ctx, env) ||
		o.handleIncomingFS(env) ||
		o.handleIncomingChannelsAndSchedules(ctx, env) ||
		o.handleIncomingAccountsAndEngines(ctx, env) ||
		o.handleIncomingSyncAndMemory(ctx, env) ||
		o.handleIncomingMaintenance(ctx, env) {
		return
	}
}

func (o *Orchestrator) handleIncomingCore(ctx context.Context, env protocol.Envelope) bool {
	targetClientID := resolveActorClientID(env)
	switch env.Type {
	case "host.sync":
		o.handleSyncWithCapabilitiesForClient(ctx, parseSyncCapabilities(env.Body), targetClientID)
	case "thread.messages.fetch":
		o.spawnBG(func() { o.handleThreadMessagesFetchTargeted(env, targetClientID) })
	case "message.steps.fetch":
		o.spawnBG(func() { o.handleMessageStepsFetchTargeted(env, targetClientID) })
	case "message.body.fetch":
		o.spawnBG(func() { o.handleMessageBodyFetchTargeted(env, targetClientID) })
	case "thread.mark_read":
		o.handleThreadMarkRead(env)
	case "thread.send", "message.send", "group.message.send":
		text, _ := env.Body["text"].(string)
		tid := resolveEnvelopeThreadID(env)
		opts := parseSendOptions(env.Body)
		applyOwnerActorToSendOptions(&opts, protocol.ParseTeamActor(env.Body))
		if tid != "" && (strings.TrimSpace(text) != "" || len(opts.Attachments) > 0) {
			o.EnqueueUserMessage(ctx, tid, text, opts)
		}
	case "queue.remove":
		mid, _ := env.Body["messageId"].(string)
		o.RemoveQueuedMessage(resolveEnvelopeThreadID(env), mid)
	case "queue.clear":
		o.ClearThreadQueue(resolveEnvelopeThreadID(env))
	case "queue.steerNow":
		if tid := resolveEnvelopeThreadID(env); tid != "" {
			o.spawnBG(func() {
				runCtx, cancel := o.withBaseContext(ctx)
				defer cancel()
				o.SteerThreadNow(runCtx, tid)
			})
		}
	case "permission.answer":
		reqID, _ := env.Body["requestId"].(string)
		allow, _ := env.Body["allow"].(bool)
		trustTarget, _ := env.Body["trustTarget"].(bool)
		_ = o.AnswerPermissionWithOptions(ctx, reqID, allow, trustTarget)
	case "thread.clear":
		_ = o.ClearThread(ctx, resolveEnvelopeThreadID(env))
	case "turn.interrupt":
		if tid := resolveEnvelopeThreadID(env); tid != "" {
			o.spawnBG(func() {
				runCtx, cancel := o.withBaseContext(ctx)
				defer cancel()
				o.HandleRuntimeStop(runCtx, tid)
			})
		}
	case "host.diagnostics":
		reqID, _ := env.Body["requestId"].(string)
		go o.handleHostDiagnostics(reqID)
	case "node.upgrade":
		// Security: deliberately ignore any fields in env.Body (never trust client-supplied URLs/hashes).
		go o.HandleNodeUpgrade(ctx)
	case "quota.refresh":
		go o.RefreshQuotas(ctx, true)
	default:
		return false
	}
	return true
}

func (o *Orchestrator) handleIncomingAgent(ctx context.Context, env protocol.Envelope) bool {
	switch env.Type {
	case "agent.switchEngine":
		aid, _ := env.Body["agentId"].(string)
		eng, _ := env.Body["engine"].(string)
		_ = o.SwitchAgentEngine(aid, protocol.EngineID(eng))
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
}

func (o *Orchestrator) handleIncomingAgentCreate(body map[string]any) {
	name, _ := body["name"].(string)
	role, _ := body["role"].(string)
	eng, _ := body["engine"].(string)
	wsPath, _ := body["workspacePath"].(string)
	greeting, _ := body["greeting"].(string)
	var parsedProfile *protocol.AgentProfile
	if rawProfile, hasProfileKey := body["profile"]; hasProfileKey {
		if p, ok := protocol.ParseAgentProfile(rawProfile); ok {
			parsedProfile = p
		}
	}
	if isCloudSandboxMode() && strings.TrimSpace(wsPath) != "" && strings.TrimSpace(wsPath) != GeneralWorkspaceKey {
		safeWS, serr := validateCloudSandboxWorkspaceDir(wsPath)
		if serr != nil {
			o.sendEnv("error", "", "", map[string]any{"code": "cloud_sandbox_restricted", "message": serr.Error()})
			return
		}
		wsPath = safeWS
	}
	o.CreateAgentWithOptions(CreateAgentOptions{
		Name:          name,
		Role:          role,
		Engine:        protocol.EngineID(eng),
		WorkspacePath: wsPath,
		Profile:       parsedProfile,
		Greeting:      greeting,
	})
}

func (o *Orchestrator) handleIncomingGroupAndWorkflow(ctx context.Context, env protocol.Envelope) bool {
	switch env.Type {
	case "group.delete":
		_ = o.DeleteGroup(ctx, resolveEnvelopeThreadID(env))
	case "group.create":
		name, _ := env.Body["name"].(string)
		leadID, _ := env.Body["leadAgentId"].(string)
		wsPath, _ := env.Body["workspacePath"].(string)
		if isCloudSandboxMode() && strings.TrimSpace(wsPath) != "" && strings.TrimSpace(wsPath) != GeneralWorkspaceKey {
			safeWS, serr := validateCloudSandboxWorkspaceDir(wsPath)
			if serr != nil {
				o.sendEnv("error", "", "", map[string]any{"code": "cloud_sandbox_restricted", "message": serr.Error()})
				return true
			}
			wsPath = safeWS
		}
		var members []string
		if rawMembers, ok := env.Body["members"].([]any); ok {
			for _, m := range rawMembers {
				if s, ok := m.(string); ok && s != "" {
					members = append(members, s)
				}
			}
		}
		if _, hasWorkflow := env.Body["workflow"]; hasWorkflow {
			o.handleCreateGroupWithWorkflow(env.Body, name, members, leadID, wsPath)
		} else {
			o.CreateGroup(name, members, leadID, wsPath)
		}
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

func (o *Orchestrator) handleIncomingWorkspaceAndSkills(ctx context.Context, env protocol.Envelope) bool {
	switch env.Type {
	case "workspace.diff":
		if isCloudSandboxMode() {
			o.sendEnv("workspace.diff.result", env.ThreadID, "", map[string]any{"diff": "", "error": cloudSandboxShellLockMsg})
			return true
		}
		ws := o.defaultWorkspace
		if t := o.getThread(env.ThreadID); t != nil && t.WorkspacePath != "" {
			ws = t.WorkspacePath
		}
		diff, _ := workspace.InspectDiff(ctx, ws)
		o.sendEnv("workspace.diff.result", env.ThreadID, "", map[string]any{"diff": diff})
	case "workspace.commit":
		if isCloudSandboxMode() {
			o.sendEnv("workspace.commit.result", env.ThreadID, "", map[string]any{"ok": false, "error": cloudSandboxShellLockMsg})
			return true
		}
		msg, _ := env.Body["message"].(string)
		ws := o.defaultWorkspace
		if t := o.getThread(env.ThreadID); t != nil && t.WorkspacePath != "" {
			ws = t.WorkspacePath
		}
		var gitName, gitEmail string
		if wsRow := o.resolveWorkspaceRowForThread(env.ThreadID, ws); wsRow != nil {
			gitName = wsRow.GitAuthorName
			gitEmail = wsRow.GitAuthorEmail
		}
		out, err := workspace.CommitAllWithIdentity(ctx, ws, msg, gitName, gitEmail)
		o.sendEnv("workspace.commit.result", env.ThreadID, "", map[string]any{"ok": err == nil, "output": out, "error": errString(err)})
	case "workspace.create":
		o.handleWorkspaceCreate(env.Body)
	case "workspace.updateConfig":
		o.handleWorkspaceUpdateConfig(env.Body)
	case "workspace.copyStyle":
		o.handleWorkspaceCopyStyle(env.Body)
	case "workspace.rules.list":
		o.handleWorkspaceRulesList(env.Body)
	case "workspace.rules.upsert":
		o.handleWorkspaceRulesUpsert(env.Body)
	case "workspace.rules.setStatus":
		o.handleWorkspaceRulesSetStatus(env.Body)
	case "workspace.rules.delete":
		o.handleWorkspaceRulesDelete(env.Body)
	case "team.bundle.import":
		if isMemberOrigin(env) {
			o.sendTeamBundleImportFail("受邀协作成员无权导入团队或雇佣员工")
			return true
		}
		o.handleTeamBundleImport(ctx, env.Body)
	case "skill.sync":
		o.handleIncomingSkillSync(env.Body)
	default:
		return false
	}
	return true
}

func (o *Orchestrator) handleIncomingSkillSync(body map[string]any) {
	action, _ := body["action"].(string)
	if action == "install" && isCloudSandboxMode() {
		o.sendEnv("skill.sync.result", "", "", map[string]any{"ok": false, "error": cloudSandboxShellLockMsg})
		return
	}
	if o.skills == nil {
		return
	}
	switch action {
	case "install":
		if skMap, ok := body["skill"].(map[string]any); ok {
			if src, _ := skMap["source"].(string); src != "" {
				go func() {
					sk, err := o.skills.Install(context.Background(), src)
					o.sendEnv("skill.sync.result", "", "", map[string]any{"ok": err == nil, "skill": sk, "error": errString(err)})
					o.sendEnv("skills.updated", "", "", map[string]any{"skills": o.skills.List()})
				}()
			}
		}
	case "toggle":
		name, _ := body["name"].(string)
		enabled, _ := body["enabled"].(bool)
		if skMap, ok := body["skill"].(map[string]any); ok {
			if n, _ := skMap["name"].(string); n != "" {
				name = n
			}
			if e, ok := skMap["enabled"].(bool); ok {
				enabled = e
			}
		}
		if name != "" {
			err := o.skills.SetEnabled(name, enabled)
			o.sendEnv("skill.sync.result", "", "", map[string]any{"ok": err == nil, "action": "toggle", "name": name, "enabled": enabled, "error": errString(err)})
			o.sendEnv("skills.updated", "", "", map[string]any{"skills": o.skills.List()})
		}
	case "delete", "remove":
		name, _ := body["name"].(string)
		if skMap, ok := body["skill"].(map[string]any); ok && name == "" {
			name, _ = skMap["name"].(string)
		}
		if name != "" {
			err := o.skills.Remove(name)
			o.sendEnv("skill.sync.result", "", "", map[string]any{"ok": err == nil, "action": "remove", "name": name, "error": errString(err)})
			o.sendEnv("skills.updated", "", "", map[string]any{"skills": o.skills.List()})
		}
	}
}

func (o *Orchestrator) handleIncomingArchiveAndDocs(ctx context.Context, env protocol.Envelope) bool {
	switch env.Type {
	case "archive.scan":
		go func() {
			o.RunHarvest(ctx)
			o.handleArchiveList("all", "all", "")
		}()
	case "archive.list":
		wsID, _ := env.Body["workspaceId"].(string)
		eng, _ := env.Body["engine"].(string)
		q, _ := env.Body["query"].(string)
		go o.handleArchiveList(wsID, eng, q)
	case "archive.preview":
		sid, _ := env.Body["sessionId"].(string)
		go o.handleArchivePreview(sid)
	case "archive.adopt":
		sid, _ := env.Body["sessionId"].(string)
		targetEng, _ := env.Body["targetEngine"].(string)
		mode, _ := env.Body["mode"].(string)
		go func() {
			t, a, err := o.AdoptSession(sid, protocol.EngineID(targetEng), mode)
			if err != nil {
				o.sendEnv("archive.adopt.result", "", "", map[string]any{"ok": false, "error": err.Error()})
				return
			}
			o.sendEnv("archive.adopt.result", t.ID, a.ID, map[string]any{
				"ok": true, "sessionId": sid, "thread": t, "agent": a,
			})
			o.handleSync(ctx)
		}()
	case "doc.list":
		wsID, _ := env.Body["workspaceId"].(string)
		q, _ := env.Body["query"].(string)
		targetClientID := resolveActorClientID(env)
		go func() {
			docs, _ := o.store.ListSharedDocs(wsID, q)
			o.sendTargetedEnv(targetClientID, "doc.list.result", "", "", map[string]any{"docs": docs})
		}()
	case "doc.read":
		docID, _ := env.Body["docId"].(string)
		targetClientID := resolveActorClientID(env)
		go func() {
			doc, err := o.store.GetSharedDoc(docID)
			if err != nil || doc == nil {
				o.sendTargetedEnv(targetClientID, "doc.read.result", "", "", map[string]any{"ok": false, "docId": docID, "error": "文档不存在"})
				return
			}
			if o.harvester == nil {
				o.sendTargetedEnv(targetClientID, "doc.read.result", "", "", map[string]any{"ok": false, "docId": docID, "error": "文档读取服务不可用"})
				return
			}
			content, rerr := o.harvester.ReadDocContent(doc)
			o.sendTargetedEnv(targetClientID, "doc.read.result", "", "", map[string]any{
				"ok": rerr == nil, "docId": docID, "doc": doc, "content": content, "error": errString(rerr),
			})
		}()
	case "doc.pin":
		docID, _ := env.Body["docId"].(string)
		pinned, _ := env.Body["pinned"].(bool)
		go func() {
			_ = o.store.SetSharedDocPinned(docID, pinned)
			docs, _ := o.store.ListSharedDocs("all", "")
			o.sendEnv("doc.list.result", "", "", map[string]any{"docs": docs})
		}()
	case "doc.save":
		wsID, _ := env.Body["workspaceId"].(string)
		title, _ := env.Body["title"].(string)
		content, _ := env.Body["content"].(string)
		pinned, _ := env.Body["pinned"].(bool)
		go func() {
			if o.harvester == nil {
				o.sendEnv("doc.save.result", "", "", map[string]any{"ok": false, "error": "文档保存服务不可用"})
				return
			}
			doc, err := o.harvester.SaveCustomDoc(wsID, title, content, pinned)
			docs, _ := o.store.ListSharedDocs("all", "")
			stats, _ := o.store.ArchiveSummary()
			o.sendEnv("doc.save.result", "", "", map[string]any{
				"ok": err == nil, "doc": doc, "docs": docs, "stats": stats, "error": errString(err),
			})
		}()
	default:
		return false
	}
	return true
}

func (o *Orchestrator) handleIncomingFS(env protocol.Envelope) bool {
	switch env.Type {
	case "attachment.read":
		attID, _ := env.Body["attachmentId"].(string)
		go o.handleAttachmentRead(strings.TrimSpace(attID))
	case "fs.list":
		rawPath, _ := env.Body["path"].(string)
		wsPath, _ := env.Body["workspacePath"].(string)
		showHidden, _ := env.Body["showHidden"].(bool)
		go o.handleFSList(rawPath, wsPath, showHidden)
	case "fs.readImage":
		rawPath, _ := env.Body["path"].(string)
		reqID, _ := env.Body["requestId"].(string)
		go o.handleFSReadImage(rawPath, strings.TrimSpace(reqID))
	case "fs.readFile":
		rawPath, _ := env.Body["path"].(string)
		reqID, _ := env.Body["requestId"].(string)
		go o.handleFSReadFile(rawPath, strings.TrimSpace(reqID))
	case "fs.uploadFile":
		reqID, _ := env.Body["requestId"].(string)
		dirPath, _ := env.Body["dirPath"].(string)
		wsPath, _ := env.Body["workspacePath"].(string)
		fileName, _ := env.Body["fileName"].(string)
		sizeF, _ := env.Body["size"].(float64)
		dataB64, _ := env.Body["dataBase64"].(string)
		go o.handleFSUploadFile(strings.TrimSpace(reqID), dirPath, wsPath, fileName, int64(sizeF), dataB64)
	case "fs.uploadFile.chunk":
		reqID, _ := env.Body["requestId"].(string)
		dirPath, _ := env.Body["dirPath"].(string)
		wsPath, _ := env.Body["workspacePath"].(string)
		fileName, _ := env.Body["fileName"].(string)
		totalSizeF, _ := env.Body["totalSize"].(float64)
		chunkIdxF, _ := env.Body["chunkIndex"].(float64)
		totalChunksF, _ := env.Body["totalChunks"].(float64)
		dataB64, _ := env.Body["dataBase64"].(string)
		o.handleFSUploadChunk(strings.TrimSpace(reqID), dirPath, wsPath, fileName, int64(totalSizeF), int(chunkIdxF), int(totalChunksF), dataB64)
	default:
		return false
	}
	return true
}

func (o *Orchestrator) handleIncomingChannelsAndSchedules(ctx context.Context, env protocol.Envelope) bool {
	switch env.Type {
	case "channels.status":
		go o.handleChannelsStatus()
	case "channels.feishu.save":
		enabled, _ := env.Body["enabled"].(bool)
		appID, _ := env.Body["appId"].(string)
		appSecret, _ := env.Body["appSecret"].(string)
		domain, _ := env.Body["domain"].(string)
		go o.handleChannelsFeishuSave(enabled, appID, appSecret, domain)
	case "channels.weixin.qr":
		baseURL, _ := env.Body["baseUrl"].(string)
		go o.handleChannelsWeixinQR(baseURL)
	case "channels.weixin.poll":
		baseURL, _ := env.Body["baseUrl"].(string)
		qrcode, _ := env.Body["qrcode"].(string)
		go o.handleChannelsWeixinPoll(baseURL, qrcode)
	case "channels.weixin.toggle":
		enabled, _ := env.Body["enabled"].(bool)
		logout, _ := env.Body["logout"].(bool)
		go o.handleChannelsWeixinToggle(enabled, logout)
	case "channels.setDefaultThread":
		tid, _ := env.Body["threadId"].(string)
		go o.handleChannelsSetDefaultThread(tid)
	case "schedules.list", "schedules.upsert", "schedules.toggle", "schedules.delete", "schedules.runNow":
		if isMemberOrigin(env) {
			if env.Type != "schedules.list" {
				o.sendEnv("schedules.action.result", "", "", map[string]any{"ok": false, "error": "受邀协作成员无权管理定时任务"})
			}
			return true
		}
		switch env.Type {
		case "schedules.list":
			go o.handleSchedulesList()
		case "schedules.upsert":
			go o.handleScheduleUpsert(env.Body)
		case "schedules.toggle":
			id, _ := env.Body["id"].(string)
			enabled, _ := env.Body["enabled"].(bool)
			go o.handleScheduleToggle(id, enabled)
		case "schedules.delete":
			id, _ := env.Body["id"].(string)
			go o.handleScheduleDelete(id)
		case "schedules.runNow":
			id, _ := env.Body["id"].(string)
			go o.handleScheduleRunNow(ctx, id)
		}
	default:
		return false
	}
	return true
}

func (o *Orchestrator) handleIncomingAccountsAndEngines(ctx context.Context, env protocol.Envelope) bool {
	switch env.Type {
	case "accounts.list":
		go o.handleAccountsList()
	case "accounts.probe":
		eng, _ := env.Body["engine"].(string)
		aid, _ := env.Body["accountId"].(string)
		go o.probeAccountPool(ctx, protocol.EngineID(strings.ToLower(strings.TrimSpace(eng))), strings.TrimSpace(aid))
	case "accounts.add":
		eng, _ := env.Body["engine"].(string)
		name, _ := env.Body["name"].(string)
		go o.handleAccountsAdd(eng, name)
	case "accounts.rename":
		aid, _ := env.Body["accountId"].(string)
		name, _ := env.Body["name"].(string)
		go o.handleAccountsRename(aid, name)
	case "accounts.setActive":
		eng, _ := env.Body["engine"].(string)
		aid, _ := env.Body["accountId"].(string)
		go o.handleAccountsSetActive(ctx, eng, aid)
	case "accounts.setAutoRotate":
		en, _ := env.Body["enabled"].(bool)
		go o.handleAccountsSetAutoRotate(en)
	case "accounts.delete":
		aid, _ := env.Body["accountId"].(string)
		go o.handleAccountsDelete(aid)
	case "engines.list":
		go o.handleEnginesList(ctx)
	case "engines.upsert":
		go o.handleEnginesUpsert(ctx, env.Body)
	case "engines.delete":
		id, _ := env.Body["id"].(string)
		go o.handleEnginesDelete(ctx, id)
	case "engines.test":
		go o.handleEnginesTest(ctx, env.Body)
	default:
		return false
	}
	return true
}

func (o *Orchestrator) handleIncomingSyncAndMemory(ctx context.Context, env protocol.Envelope) bool {
	switch env.Type {
	case "sync.status":
		go o.handleSyncStatus(ctx)
	case "sync.push":
		pass, _ := env.Body["passphrase"].(string)
		savePass := true
		if v, ok := env.Body["savePassphrase"].(bool); ok {
			savePass = v
		}
		var autoPtr *bool
		if v, ok := env.Body["autoSync"].(bool); ok {
			autoPtr = &v
		}
		go o.handleSyncPush(ctx, pass, savePass, autoPtr)
	case "sync.pull":
		pass, _ := env.Body["passphrase"].(string)
		savePass := true
		if v, ok := env.Body["savePassphrase"].(bool); ok {
			savePass = v
		}
		go o.handleSyncPull(ctx, pass, savePass)
	case "sync.setAuto":
		en, _ := env.Body["autoSync"].(bool)
		pass, _ := env.Body["passphrase"].(string)
		go o.handleSyncSetAuto(ctx, en, pass)
	case "sync.deleteCloud":
		go o.handleSyncDeleteCloud(ctx)
	case "memory.get":
		o.handleMemoryGet(resolveEnvelopeThreadID(env))
	case "memory.upsert":
		id, _ := env.Body["id"].(string)
		slot, _ := env.Body["slot"].(string)
		content, _ := env.Body["content"].(string)
		aid, _ := env.Body["agentId"].(string)
		fp, _ := env.Body["filePath"].(string)
		locked, hasLocked := env.Body["locked"].(bool)
		o.handleMemoryUpsert(resolveEnvelopeThreadID(env), id, slot, content, aid, fp, hasLocked, locked)
	case "memory.delete":
		id, _ := env.Body["id"].(string)
		o.handleMemoryDelete(resolveEnvelopeThreadID(env), id)
	case "memory.setStatus":
		id, _ := env.Body["id"].(string)
		status, _ := env.Body["status"].(string)
		o.handleMemorySetStatus(resolveEnvelopeThreadID(env), id, status)
	case "memory.toggleLock":
		id, _ := env.Body["id"].(string)
		locked, _ := env.Body["locked"].(bool)
		o.handleMemoryToggleLock(resolveEnvelopeThreadID(env), id, locked)
	case "memory.handoff":
		aid, _ := env.Body["agentId"].(string)
		reason, _ := env.Body["reason"].(string)
		go o.handleMemoryHandoff(ctx, resolveEnvelopeThreadID(env), aid, reason)
	case "memory.setAutoHandoff":
		enabled, _ := env.Body["enabled"].(bool)
		o.handleMemorySetAutoHandoff(resolveEnvelopeThreadID(env), enabled)
	case "workspace.search":
		go o.handleWorkspaceSearch(env)
	default:
		return false
	}
	return true
}
