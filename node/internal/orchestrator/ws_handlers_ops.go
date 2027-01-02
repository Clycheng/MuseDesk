package orchestrator

import (
	"context"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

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

func (o *Orchestrator) handleIncomingSchedules(ctx context.Context, env protocol.Envelope) {
	if isMemberOrigin(env) {
		if env.Type != "schedules.list" {
			o.sendEnv("schedules.action.result", "", "", map[string]any{"ok": false, "error": "受邀协作成员无权管理定时任务"})
		}
		return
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
		o.handleIncomingSchedules(ctx, env)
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
	case "engines.models.list":
		go o.handleEnginesModelsList(ctx, env.Body)
	default:
		return false
	}
	return true
}

func (o *Orchestrator) handleIncomingSyncVault(ctx context.Context, env protocol.Envelope) bool {
	switch env.Type {
	case "sync.status":
		go o.handleSyncStatus(ctx)
	case "sync.push":
		pass, _ := env.Body["passphrase"].(string)
		savePass := bodyBoolDefault(env.Body, "savePassphrase", true)
		var autoPtr *bool
		if v, ok := env.Body["autoSync"].(bool); ok {
			autoPtr = &v
		}
		go o.handleSyncPush(ctx, pass, savePass, autoPtr)
	case "sync.pull":
		pass, _ := env.Body["passphrase"].(string)
		go o.handleSyncPull(ctx, pass, bodyBoolDefault(env.Body, "savePassphrase", true))
	case "sync.setAuto":
		en, _ := env.Body["autoSync"].(bool)
		pass, _ := env.Body["passphrase"].(string)
		go o.handleSyncSetAuto(ctx, en, pass)
	case "sync.deleteCloud":
		go o.handleSyncDeleteCloud(ctx)
	default:
		return false
	}
	return true
}

func (o *Orchestrator) handleIncomingSyncAndMemory(ctx context.Context, env protocol.Envelope) bool {
	if o.handleIncomingSyncVault(ctx, env) {
		return true
	}
	switch env.Type {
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
