package orchestrator

import (
	"context"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/workspace"
)

func (o *Orchestrator) handleWorkspaceGitAction(ctx context.Context, env protocol.Envelope) bool {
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
	default:
		return false
	}
	return true
}

func (o *Orchestrator) handleIncomingWorkspaceAndSkills(ctx context.Context, env protocol.Envelope) bool {
	if o.handleWorkspaceGitAction(ctx, env) {
		return true
	}
	switch env.Type {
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

func (o *Orchestrator) handleDocReadTargeted(targetClientID, docID string) {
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
		go o.handleDocReadTargeted(targetClientID, docID)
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
