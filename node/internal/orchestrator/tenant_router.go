package orchestrator

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

// nodeTenantInboundAllowlist is the Node-side defense-in-depth mirror of Cloud's
// isolatedTenantInboundAllowlist. Any command outside this map is rejected fail-closed.
var nodeTenantInboundAllowlist = map[string]bool{
	"host.sync":              true,
	"engines.list":           true,
	"thread.send":            true,
	"thread.messages.fetch":  true,
	"thread.interrupt":       true,
	"turn.interrupt":         true,
	"thread.clear":           true,
	"thread.markRead":        true,
	"thread.mark_read":       true,
	"message.steps.fetch":    true,
	"message.body.fetch":     true,
	"workspace.create":          true,
	"workspace.updateConfig":    true,
	"workspace.search":          true,
	"workspace.rules.list":      true,
	"workspace.rules.upsert":    true,
	"workspace.rules.setStatus": true,
	"workspace.rules.delete":    true,
	"agent.create":              true,
	"agent.update":              true,
	"agent.delete":              true,
	"agent.switchEngine":        true,
	"agent.setPermission":       true,
	"agent.setWorkspace":        true,
	"group.create":              true,
	"group.update":              true,
	"group.delete":              true,
	"workflow.action":           true,
	"workflow.create":           true,
	"workflow.update":           true,
	"workflow.setGateMode":      true,
	"team.bundle.import":        true,
	"doc.list":                  true,
	"doc.read":                  true,
	"memory.get":                true,
	"memory.upsert":             true,
	"memory.delete":             true,
	"memory.setStatus":          true,
	"memory.toggleLock":         true,
	"memory.handoff":            true,
	"memory.setAutoHandoff":     true,
	"fs.shortcuts":              true,
	"fs.list":                   true,
	"fs.read":                   true,
	"fs.readFile":               true,
	"fs.image":                  true,
	"fs.readImage":              true,
	"fs.upload.init":            true,
	"fs.upload.chunk":           true,
	"fs.upload.finish":          true,
	"fs.upload.cancel":          true,
	"fs.uploadFile":             true,
	"fs.uploadFile.chunk":       true,
	"permission.answer":         true,
	"schedules.list":            true,
	"schedules.upsert":          true,
	"schedules.delete":          true,
	"schedules.toggle":          true,
	"schedules.runNow":          true,
}

func (o *Orchestrator) emitTenantError(tenantID, targetClientID, code, message string) {
	if o.emit == nil {
		return
	}
	body := map[string]any{
		"tenantId": tenantID,
		"code":     code,
		"message":  message,
	}
	if targetClientID != "" {
		body["targetClientId"] = targetClientID
	}
	o.emit(protocol.Envelope{
		V:              protocol.ProtocolVersion,
		Type:           "error",
		HostID:         o.hostID,
		TenantID:       tenantID,
		TargetClientID: targetClientID,
		Body:           body,
	})
}

func (o *Orchestrator) routeIsolatedTenantEnvelope(ctx context.Context, env protocol.Envelope, actor *protocol.TeamActor) {
	if actor == nil || !actor.IsIsolatedTenant() {
		return
	}
	tenantID := strings.TrimSpace(actor.TenantID)
	clientID := strings.TrimSpace(actor.ClientID)
	if !nodeTenantInboundAllowlist[env.Type] {
		o.emitTenantError(tenantID, clientID, protocol.CodeForbiddenForMember, fmt.Sprintf("command %q is forbidden in isolated tenant mode", env.Type))
		return
	}

	mgr := o.getOrInitTenantManager()
	entry, to, err := mgr.acquireForOp(tenantID, actor.MembershipID)
	if err != nil {
		o.emitTenantError(tenantID, clientID, protocol.CodeForbiddenForMember, err.Error())
		return
	}
	defer entry.opWG.Done()

	// Clone body and strip _actor / _serverControl so inner tenant orchestrator runs
	// as the tenant's own local workspace without tripping shared_scope member guards.
	cleanBody := cloneSanitizedTenantBody(env.Body)
	if clientID != "" {
		cleanBody["_tenantClientId"] = clientID
	}
	cleanEnv := env
	cleanEnv.TenantID = tenantID
	cleanEnv.TargetClientID = clientID
	cleanEnv.Body = cleanBody

	// Handle tenant-specific security-critical commands before generic dispatch.
	if to.handleTenantCustomCommand(ctx, cleanEnv, clientID) {
		return
	}

	// Validate & sanitize mutations before forwarding to tenant orchestrator.
	if code, msg := to.validateAndSanitizeTenantCommand(&cleanEnv); code != "" {
		o.emitTenantError(tenantID, clientID, code, msg)
		return
	}

	// Normalize aliases to match standard orchestrator handlers.
	switch cleanEnv.Type {
	case "thread.interrupt":
		cleanEnv.Type = "turn.interrupt"
	case "thread.markRead":
		cleanEnv.Type = "thread.mark_read"
	}

	raw, err := json.Marshal(cleanEnv)
	if err != nil {
		return
	}
	to.HandleIncoming(ctx, raw)
}

func cloneSanitizedTenantBody(src map[string]any) map[string]any {
	out := make(map[string]any, len(src))
	for k, v := range src {
		if k == "_actor" || k == "_serverControl" || k == "isPlatformAdmin" || k == "platformAdmin" {
			continue
		}
		out[k] = v
	}
	return out
}

func (o *Orchestrator) handleTenantCustomCommand(ctx context.Context, env protocol.Envelope, clientID string) bool {
	switch env.Type {
	case "engines.list":
		o.handleTenantEnginesList(ctx, clientID)
		return true
	case "doc.read":
		o.handleTenantDocRead(env.Body, clientID)
		return true
	case "fs.shortcuts", "fs.list", "fs.read", "fs.readFile", "fs.image", "fs.readImage",
		"fs.upload.init", "fs.upload.chunk", "fs.upload.finish", "fs.upload.cancel",
		"fs.uploadFile", "fs.uploadFile.chunk":
		o.handleTenantFS(env, clientID)
		return true
	default:
		return false
	}
}

// handleTenantDocRead safely reads a shared doc strictly from the tenant's own
// SQLite + sandboxed filesystem without ever touching host harvester.
func (o *Orchestrator) handleTenantDocRead(body map[string]any, clientID string) {
	docID, _ := body["docId"].(string)
	docID = strings.TrimSpace(docID)
	if o.store == nil || docID == "" {
		o.sendTargetedEnv(clientID, "doc.read.result", "", "", map[string]any{"ok": false, "docId": docID, "error": "文档不存在"})
		return
	}
	doc, err := o.store.GetSharedDoc(docID)
	if err != nil || doc == nil {
		o.sendTargetedEnv(clientID, "doc.read.result", "", "", map[string]any{"ok": false, "docId": docID, "error": "文档不存在"})
		return
	}
	realRoot, rerr := evalExistingRealDir(o.tenantRoot)
	if rerr != nil {
		o.sendTargetedEnv(clientID, "doc.read.result", "", "", map[string]any{"ok": false, "docId": docID, "error": "隔离区存储不可用"})
		return
	}
	rawPath := strings.TrimSpace(doc.MirrorPath)
	if rawPath == "" {
		rawPath = strings.TrimSpace(doc.SourcePath)
	}
	if rawPath == "" {
		o.sendTargetedEnv(clientID, "doc.read.result", "", "", map[string]any{"ok": true, "docId": docID, "doc": doc, "content": doc.Summary})
		return
	}
	safePath, perr := resolvePathStrictlyInsideRoot(realRoot, rawPath)
	if perr != nil || config.IsSensitiveLocalPath(safePath) || config.IsSensitiveFilename(filepath.Base(safePath)) {
		o.sendTargetedEnv(clientID, "doc.read.result", "", "", map[string]any{"ok": false, "docId": docID, "error": "access denied: document path escapes isolated tenant sandbox"})
		return
	}
	info, serr := os.Stat(safePath)
	if serr != nil || info.IsDir() || info.Size() > tenantMaxFSReadBytes {
		o.sendTargetedEnv(clientID, "doc.read.result", "", "", map[string]any{"ok": false, "docId": docID, "error": "文档不可读或超过预览大小限制"})
		return
	}
	raw, ferr := os.ReadFile(safePath)
	if ferr != nil {
		o.sendTargetedEnv(clientID, "doc.read.result", "", "", map[string]any{"ok": false, "docId": docID, "error": ferr.Error()})
		return
	}
	o.sendTargetedEnv(clientID, "doc.read.result", "", "", map[string]any{
		"ok": true, "docId": docID, "doc": doc, "content": string(raw), "error": "",
	})
}

func (o *Orchestrator) handleTenantEnginesList(ctx context.Context, clientID string) {
	o.mu.Lock()
	order := append([]protocol.EngineID(nil), o.customOrder...)
	driversCopy := make(map[protocol.EngineID]driver.EngineDriver, len(o.drivers))
	for k, v := range o.drivers {
		driversCopy[k] = v
	}
	o.mu.Unlock()

	sanitized := make([]map[string]any, 0, len(order))
	for _, id := range order {
		drv := driversCopy[id]
		if drv == nil {
			continue
		}
		st, err := drv.Detect(ctx)
		if err != nil || !st.LoggedIn {
			continue
		}
		sanitized = append(sanitized, map[string]any{
			"id":            string(st.Engine),
			"displayName":   st.DisplayName,
			"kind":          st.Kind,
			"provider":      st.Provider,
			"model":         st.Model,
			"accentColor":   st.AccentColor,
			"contextWindow": st.ContextWindow,
			"enabled":       true,
			"loggedIn":      true,
			"capabilities":  st.Capabilities,
			"source":        "host_proxy",
		})
	}
	o.sendTargetedEnv(clientID, "engines.list.result", "", "", map[string]any{
		"ok":             true,
		"configPath":     "",
		"builtinEngines": []any{},
		"customEngines":  sanitized,
	})
}

func (o *Orchestrator) sanitizeTenantBodyWorkspacePath(body map[string]any, allowGeneral bool) (code, msg string) {
	wsPath, _ := body["workspacePath"].(string)
	trimmed := strings.TrimSpace(wsPath)
	if trimmed == "" || (allowGeneral && trimmed == GeneralWorkspaceKey) {
		return "", ""
	}
	safeWS, err := resolvePathStrictlyInsideRoot(o.tenantRoot, trimmed)
	if err != nil {
		return protocol.CodeForbiddenForMember, "workspacePath is outside isolated tenant sandbox"
	}
	body["workspacePath"] = safeWS
	return "", ""
}

func (o *Orchestrator) validateTenantWorkspaceMutation(env *protocol.Envelope, isCreate bool) (code, msg string) {
	if isCreate {
		if err := o.tenantQuota.CheckDiskQuota(0); err != nil {
			return protocol.CodeTenantQuotaExceeded, err.Error()
		}
	}
	// Always ignore client-supplied rootPath and allowedRoots in isolated tenant mode.
	delete(env.Body, "rootPath")
	delete(env.Body, "allowedRoots")
	if eng, _ := env.Body["defaultEngine"].(string); strings.TrimSpace(eng) != "" {
		if !o.isAllowedTenantEngine(protocol.EngineID(strings.TrimSpace(eng))) {
			return protocol.CodeForbiddenForMember, fmt.Sprintf("engine %q is forbidden in isolated tenant mode", eng)
		}
	}
	return "", ""
}

func (o *Orchestrator) validateTenantAgentMutation(env *protocol.Envelope, isCreate bool) (code, msg string) {
	engRaw, _ := env.Body["engine"].(string)
	eng := protocol.EngineID(strings.TrimSpace(engRaw))
	if isCreate && eng == "" {
		first := o.firstAllowedTenantEngine()
		if first == "" {
			return protocol.CodeForbiddenForMember, "host has no ready API engines available for isolated tenants"
		}
		env.Body["engine"] = string(first)
	} else if eng != "" && !o.isAllowedTenantEngine(eng) {
		return protocol.CodeForbiddenForMember, fmt.Sprintf("engine %q is forbidden in isolated tenant mode (CLI/Antigravity engines are disabled)", eng)
	}
	return o.sanitizeTenantBodyWorkspacePath(env.Body, true)
}

func (o *Orchestrator) validateTenantScheduleUpsert(body map[string]any) (code, msg string) {
	probeRaw, _ := body["probeType"].(string)
	if strings.EqualFold(strings.TrimSpace(probeRaw), ProbeTypeGitChanged) {
		return protocol.CodeForbiddenForMember, "probeType git_changed is forbidden in isolated tenant mode (subprocess execution disabled)"
	}
	return "", ""
}

func (o *Orchestrator) validateTenantBundleImport(body map[string]any) (code, msg string) {
	if err := o.tenantQuota.CheckDiskQuota(0); err != nil {
		return protocol.CodeTenantQuotaExceeded, err.Error()
	}
	engRaw, _ := body["targetEngine"].(string)
	eng := protocol.EngineID(strings.TrimSpace(engRaw))
	if eng == "" {
		first := o.firstAllowedTenantEngine()
		if first == "" {
			return protocol.CodeForbiddenForMember, "host has no ready API engines available for isolated tenants"
		}
		body["targetEngine"] = string(first)
	} else if !o.isAllowedTenantEngine(eng) {
		return protocol.CodeForbiddenForMember, fmt.Sprintf("targetEngine %q is forbidden in isolated tenant mode", engRaw)
	}
	return o.sanitizeTenantBodyWorkspacePath(body, true)
}

func (o *Orchestrator) validateAndSanitizeTenantCommand(env *protocol.Envelope) (code, msg string) {
	switch env.Type {
	case "workspace.create":
		return o.validateTenantWorkspaceMutation(env, true)
	case "workspace.updateConfig":
		return o.validateTenantWorkspaceMutation(env, false)
	case "agent.create":
		return o.validateTenantAgentMutation(env, true)
	case "agent.update", "agent.switchEngine":
		return o.validateTenantAgentMutation(env, false)
	case "agent.setWorkspace", "group.create":
		return o.sanitizeTenantBodyWorkspacePath(env.Body, true)
	case "workspace.rules.list", "workspace.rules.upsert", "workspace.rules.setStatus", "workspace.rules.delete":
		return o.sanitizeTenantBodyWorkspacePath(env.Body, false)
	case "schedules.upsert":
		return o.validateTenantScheduleUpsert(env.Body)
	case "team.bundle.import":
		return o.validateTenantBundleImport(env.Body)
	case "thread.send":
		if err := o.tenantQuota.CheckDiskQuota(0); err != nil {
			return protocol.CodeTenantQuotaExceeded, err.Error()
		}
	}
	return "", ""
}

func (o *Orchestrator) isAllowedTenantEngine(id protocol.EngineID) bool {
	if id == "" || protocol.IsBuiltinEngineID(id) {
		return false
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	drv, ok := o.drivers[id]
	if !ok || drv == nil {
		return false
	}
	_, isProxy := drv.(*tenantAPIDriverProxy)
	return isProxy
}

func (o *Orchestrator) firstAllowedTenantEngine() protocol.EngineID {
	o.mu.Lock()
	defer o.mu.Unlock()
	for _, id := range o.customOrder {
		if _, isProxy := o.drivers[id].(*tenantAPIDriverProxy); isProxy {
			return id
		}
	}
	for id, drv := range o.drivers {
		if _, isProxy := drv.(*tenantAPIDriverProxy); isProxy {
			return id
		}
	}
	return ""
}

func isQuotaExceededErr(err error) bool {
	return errors.Is(err, errTenantQuotaExceeded)
}
