package orchestrator

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const memberHostStateBudgetBytes = 96 << 10 // strictly < 100 KiB for scoped member host.state

func (o *Orchestrator) cacheThreadWorkspaceKeyLocked(t *ThreadRecord) {
	if o == nil || t == nil || strings.TrimSpace(t.ID) == "" {
		return
	}
	if scope := o.resolveThreadWorkspaceScopeLocked(t); scope != "" {
		o.threadWSKeys.Store(t.ID, scope)
	}
}

func (o *Orchestrator) resolveCachedThreadWorkspaceKey(threadID string) string {
	if o == nil || strings.TrimSpace(threadID) == "" {
		return ""
	}
	if v, ok := o.threadWSKeys.Load(strings.TrimSpace(threadID)); ok {
		s, _ := v.(string)
		return s
	}
	return ""
}

func (o *Orchestrator) sendTargetedEnv(targetClientID, typ, threadID, agentID string, body map[string]any) {
	o.emitEnvelope(strings.TrimSpace(targetClientID), typ, threadID, agentID, body)
}

func (o *Orchestrator) emitEnvelope(targetClientID, typ, threadID, agentID string, body map[string]any) {
	if typ == protocol.EnvelopeTypeAgentEvent && body != nil && o.recentErrors != nil {
		if kind, _ := body["kind"].(string); kind == protocol.EventKindError {
			code, _ := body["code"].(string)
			msg, _ := body["message"].(string)
			if code != protocol.CodeRelayLimitReached && strings.TrimSpace(msg) != "" {
				o.recentErrors.Record("agent", code, msg, o.knownDiagnosticSecrets()...)
			}
		}
	}
	wsKey := o.resolveCachedThreadWorkspaceKey(threadID)
	outBody := body
	if targetClientID != "" || wsKey != "" {
		copied := make(map[string]any, len(body)+2)
		for k, v := range body {
			copied[k] = v
		}
		if targetClientID != "" {
			copied["targetClientId"] = targetClientID
		}
		if wsKey != "" {
			if _, exists := copied["workspaceKey"]; !exists {
				copied["workspaceKey"] = wsKey
			}
		}
		outBody = copied
	}
	env := protocol.Envelope{
		V:              protocol.ProtocolVersion,
		ID:             fmt.Sprintf("ev_%d", time.Now().UnixNano()),
		Seq:            o.seq.Add(1),
		Type:           typ,
		HostID:         o.hostID,
		ThreadID:       threadID,
		AgentID:        agentID,
		TargetClientID: targetClientID,
		WorkspaceKey:   wsKey,
		TS:             time.Now().UnixMilli(),
		Body:           outBody,
	}
	if o.emit != nil {
		o.emit(env)
	}
	if o.channelBridge != nil {
		o.channelBridge.ObserveEnvelope(env)
	}
}

func resolveActorClientID(env protocol.Envelope) string {
	if actor := protocol.ParseTeamActor(env.Body); actor != nil && actor.ClientID != "" {
		return actor.ClientID
	}
	return strings.TrimSpace(env.TargetClientID)
}

func applyOwnerActorToSendOptions(opts *SendOptions, actor *protocol.TeamActor) {
	if opts == nil || actor == nil || actor.IsMember() {
		return
	}
	if actor.UserID != "" {
		opts.SenderUserID = actor.UserID
	}
	if actor.DisplayName != "" {
		opts.SenderName = actor.DisplayName
	}
	opts.SenderRole = protocol.ActorRoleOwner
}

func normalizeAuthorizedMemberScope(actor *protocol.TeamActor) (scopeType, scopeID string, ok bool) {
	if actor == nil || !actor.IsMember() {
		return "", "", false
	}
	st := strings.ToLower(strings.TrimSpace(actor.ScopeType))
	sid := strings.TrimSpace(actor.ScopeID)
	if sid == "" || strings.EqualFold(sid, "all") || strings.EqualFold(sid, storage.LegacySharedWSID) {
		return "", "", false
	}
	switch st {
	case protocol.TeamScopeGroup:
		return protocol.TeamScopeGroup, sid, true
	case protocol.TeamScopeWorkspace:
		norm := storage.NormalizeWorkspaceScope(sid)
		if norm == "" || strings.EqualFold(norm, "all") || strings.EqualFold(norm, storage.LegacySharedWSID) {
			return "", "", false
		}
		return protocol.TeamScopeWorkspace, norm, true
	default:
		return "", "", false
	}
}

func (o *Orchestrator) isThreadAllowedForMemberLocked(th *ThreadRecord, actor *protocol.TeamActor) bool {
	if th == nil || th.Type != "group" {
		return false // Invited members NEVER see private 1:1 DMs or global secretary DMs.
	}
	st, sid, ok := normalizeAuthorizedMemberScope(actor)
	if !ok {
		return false
	}
	if st == protocol.TeamScopeGroup {
		return th.ID == sid
	}
	return o.resolveThreadWorkspaceScopeLocked(th) == sid
}

func (o *Orchestrator) isThreadAllowedForMember(threadID string, actor *protocol.TeamActor) bool {
	tid := strings.TrimSpace(threadID)
	if tid == "" {
		return false
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.isThreadAllowedForMemberLocked(o.threads[tid], actor)
}

func (o *Orchestrator) resolveMemberAuthorizedWorkspaceScope(actor *protocol.TeamActor) string {
	st, sid, ok := normalizeAuthorizedMemberScope(actor)
	if !ok {
		return ""
	}
	if st == protocol.TeamScopeWorkspace {
		return sid
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	th := o.threads[sid]
	if th == nil || th.Type != "group" {
		return ""
	}
	return o.resolveThreadWorkspaceScopeLocked(th)
}

func (o *Orchestrator) sendMemberForbidden(actor *protocol.TeamActor, threadID, detail string) {
	clientID := ""
	if actor != nil {
		clientID = actor.ClientID
	}
	msg := strings.TrimSpace(detail)
	if msg == "" {
		msg = "该操作仅限主机 Owner 执行"
	}
	o.sendTargetedEnv(clientID, "error", threadID, "", map[string]any{
		"code":    protocol.CodeForbiddenForMember,
		"status":  403,
		"message": msg,
	})
}

// handleIncomingMemberEnvelope enforces the Node-side fail-closed 6-command whitelist
// for Cloud-authenticated team members (defense-in-depth behind Cloud Relay).
func (o *Orchestrator) handleIncomingMemberEnvelope(ctx context.Context, env protocol.Envelope, actor *protocol.TeamActor) {
	tid := strings.TrimSpace(resolveEnvelopeThreadID(env))
	switch env.Type {
	case "host.sync":
		o.spawnBG(func() {
			runCtx, cancel := o.withBaseContext(ctx)
			defer cancel()
			o.handleScopedMemberSync(runCtx, actor)
		})
	case "thread.messages.fetch":
		if !o.isThreadAllowedForMember(tid, actor) {
			o.sendMemberForbidden(actor, tid, "无权查看该会话历史消息")
			return
		}
		o.spawnBG(func() { o.handleThreadMessagesFetchTargeted(env, actor.ClientID) })
	case "message.steps.fetch":
		if !o.isThreadAllowedForMember(tid, actor) {
			o.sendMemberForbidden(actor, tid, "无权查看该会话执行步骤")
			return
		}
		o.spawnBG(func() { o.handleMessageStepsFetchTargeted(env, actor.ClientID) })
	case "message.body.fetch":
		if !o.isThreadAllowedForMember(tid, actor) {
			o.sendMemberForbidden(actor, tid, "无权查看该会话消息全文")
			return
		}
		o.spawnBG(func() { o.handleMessageBodyFetchTargeted(env, actor.ClientID) })
	case "thread.send":
		if !o.isThreadAllowedForMember(tid, actor) {
			o.sendMemberForbidden(actor, tid, "无权向该会话发送消息")
			return
		}
		text, _ := env.Body["text"].(string)
		opts := parseSendOptions(env.Body)
		opts.CitedSessionIDs = nil // Prevent cross-workspace session citation injection by members.
		opts.MemberOrigin = true
		opts.SenderUserID = actor.UserID
		opts.SenderName = actor.DisplayName
		opts.SenderRole = protocol.ActorRoleMember
		if tid != "" && (strings.TrimSpace(text) != "" || len(opts.Attachments) > 0) {
			o.EnqueueUserMessage(ctx, tid, text, opts)
		}
	case "doc.list":
		q, _ := env.Body["query"].(string)
		o.spawnBG(func() { o.handleMemberDocList(actor, q) })
	case "doc.read":
		docID, _ := env.Body["docId"].(string)
		o.spawnBG(func() { o.handleMemberDocRead(actor, strings.TrimSpace(docID)) })
	default:
		o.sendMemberForbidden(actor, tid, fmt.Sprintf("指令 %s 仅限主机 Owner 执行", env.Type))
	}
}

func sanitizeAgentForMember(src *AgentRecord) *AgentRecord {
	cp := *src
	cp.WorkspacePath = ""
	cp.TrustedRelayTargets = nil
	cp.IsPlatformAdmin = false
	if src.Profile != nil {
		prof := protocol.CloneAgentProfile(src.Profile)
		prof.Instructions = ""
		cp.Profile = prof
	}
	return &cp
}

func sanitizeThreadForMember(src *ThreadRecord) *ThreadRecord {
	cp := *src
	cp.WorkspacePath = ""
	cp.NativeRefs = nil
	cp.SyncedCounts = nil
	cp.SourceSessionID = ""
	cp.Workflow = protocol.CloneWorkflowState(src.Workflow)
	cp.RelayCheckpoint = src.RelayCheckpoint.PublicView()
	if src.Messages != nil {
		cp.Messages = append([]MessageRecord(nil), src.Messages...)
	}
	return &cp
}

func sanitizeDocForMember(d storage.SharedDocRow) storage.SharedDocRow {
	d.SourcePath, d.MirrorPath = "", ""
	return d
}

func sanitizeWorkspaceForMember(w storage.WorkspaceRow) storage.WorkspaceRow {
	w.RootPath, w.GitCommonDir, w.GitAuthorName, w.GitAuthorEmail = "", "", "", ""
	w.AllowedRoots = nil
	return w
}

func (o *Orchestrator) snapshotMemberSyncLocked(
	actor *protocol.TeamActor,
	scopeType, wsScope string,
) ([]*ThreadRecord, []*AgentRecord, []liveTurnSnapshot, map[string]bool) {
	allowedThreads := make([]*ThreadRecord, 0, 4)
	allowedThreadSet := map[string]bool{}
	allowedAgentSet := map[string]bool{}
	for _, t := range o.threads {
		if !o.isThreadAllowedForMemberLocked(t, actor) {
			continue
		}
		allowedThreads = append(allowedThreads, sanitizeThreadForMember(t))
		allowedThreadSet[t.ID] = true
		for _, mid := range t.Members {
			allowedAgentSet[mid] = true
		}
	}
	if scopeType == protocol.TeamScopeWorkspace {
		for _, a := range o.agents {
			if a == nil || a.IsPlatformAdmin {
				continue
			}
			aScope := o.resolveWorkspacePathScope(a.WorkspacePath)
			if dm := o.threads["dm-"+a.ID]; dm != nil {
				aScope = o.resolveThreadWorkspaceScopeLocked(dm)
			}
			if aScope == wsScope {
				allowedAgentSet[a.ID] = true
			}
		}
	}
	allowedAgents := make([]*AgentRecord, 0, len(allowedAgentSet))
	for aid := range allowedAgentSet {
		if a, ok := o.agents[aid]; ok && a != nil {
			allowedAgents = append(allowedAgents, sanitizeAgentForMember(a))
		}
	}
	activeTurns := make([]liveTurnSnapshot, 0, len(o.liveTurns))
	for _, lt := range o.liveTurns {
		if lt == nil || !allowedThreadSet[lt.ThreadID] {
			continue
		}
		cp := *lt
		cp.Steps = ""
		cp.Citations = nil
		activeTurns = append(activeTurns, cp)
	}
	return allowedThreads, allowedAgents, activeTurns, allowedThreadSet
}

func (o *Orchestrator) loadMemberScopedWorkspaceAndDocs(wsScope string) ([]storage.WorkspaceRow, []storage.SharedDocRow) {
	workspaces := []storage.WorkspaceRow{}
	docs := []storage.SharedDocRow{}
	if o.store == nil {
		return workspaces, docs
	}
	if !storage.IsGeneralWorkspaceID(wsScope) {
		if w, err := o.store.GetWorkspace(wsScope); err == nil && w != nil {
			workspaces = append(workspaces, sanitizeWorkspaceForMember(*w))
		}
	}
	if rawDocs, err := o.store.ListSharedDocs(wsScope, ""); err == nil {
		for _, d := range trimSharedDocSummaries(rawDocs, maxPagedDocSummaryRunes) {
			if storage.NormalizeWorkspaceScope(d.WorkspaceID) == wsScope {
				docs = append(docs, sanitizeDocForMember(d))
			}
		}
	}
	return workspaces, docs
}

func (o *Orchestrator) handleScopedMemberSync(_ context.Context, actor *protocol.TeamActor) {
	wsScope := o.resolveMemberAuthorizedWorkspaceScope(actor)
	if wsScope == "" {
		o.sendMemberForbidden(actor, "", "当前协作授权作用域无效或已撤销")
		return
	}
	st, _, _ := normalizeAuthorizedMemberScope(actor)

	o.mu.Lock()
	allowedThreads, allowedAgents, activeTurns, allowedThreadSet := o.snapshotMemberSyncLocked(actor, st, wsScope)
	o.mu.Unlock()

	applyPagedHistoryMetadata(allowedThreads)

	scopedQueues := map[string][]QueuedMessage{}
	for tid, items := range o.snapshotAllQueues() {
		if allowedThreadSet[tid] {
			scopedQueues[tid] = items
		}
	}
	scopedWorkspaces, scopedDocs := o.loadMemberScopedWorkspaceAndDocs(wsScope)

	body := map[string]any{
		"workspace":            "",
		"accessRole":           protocol.ActorRoleMember,
		"sharedScope":          map[string]any{"scopeType": actor.ScopeType, "scopeId": actor.ScopeID},
		"agents":               allowedAgents,
		"threads":              allowedThreads,
		"activeTurns":          activeTurns,
		"queuedMessages":       scopedQueues,
		"contextHealth":        map[string]*protocol.ContextHealth{},
		"skills":               []skillhub.Skill{},
		"workspaces":           scopedWorkspaces,
		"docs":                 scopedDocs,
		"pendingDrafts":        []storage.DraftPlanRow{},
		"historyPaged":         true,
		"protocolCapabilities": []string{capPagedHistoryV1},
	}
	enforcePagedHostStateBodyBudget(body, memberHostStateBudgetBytes)
	o.sendTargetedEnv(actor.ClientID, "host.state", "", "", body)
}

func (o *Orchestrator) handleMemberDocList(actor *protocol.TeamActor, query string) {
	wsScope := o.resolveMemberAuthorizedWorkspaceScope(actor)
	if wsScope == "" || o.store == nil {
		o.sendTargetedEnv(actor.ClientID, "doc.list.result", "", "", map[string]any{"docs": []storage.SharedDocRow{}})
		return
	}
	rawDocs, _ := o.store.ListSharedDocs(wsScope, query)
	docs := make([]storage.SharedDocRow, 0, len(rawDocs))
	for _, d := range rawDocs {
		if storage.NormalizeWorkspaceScope(d.WorkspaceID) == wsScope {
			docs = append(docs, sanitizeDocForMember(d))
		}
	}
	o.sendTargetedEnv(actor.ClientID, "doc.list.result", "", "", map[string]any{"docs": docs})
}

func (o *Orchestrator) handleMemberDocRead(actor *protocol.TeamActor, docID string) {
	wsScope := o.resolveMemberAuthorizedWorkspaceScope(actor)
	if wsScope == "" || o.store == nil || docID == "" {
		o.sendMemberForbidden(actor, "", "无权读取该文档")
		return
	}
	doc, err := o.store.GetSharedDoc(docID)
	if err != nil || doc == nil {
		o.sendTargetedEnv(actor.ClientID, "doc.read.result", "", "", map[string]any{"ok": false, "docId": docID, "error": "文档不存在"})
		return
	}
	if storage.NormalizeWorkspaceScope(doc.WorkspaceID) != wsScope {
		o.sendMemberForbidden(actor, "", "无权读取其他工作区的文档")
		return
	}
	content, rerr := o.harvester.ReadDocContent(doc)
	safeDoc := sanitizeDocForMember(*doc)
	o.sendTargetedEnv(actor.ClientID, "doc.read.result", "", "", map[string]any{
		"ok": rerr == nil, "docId": docID, "doc": &safeDoc, "content": content, "error": errString(rerr),
	})
}

func batchHasMemberOrigin(batch []QueuedMessage) bool {
	for _, item := range batch {
		if item.MemberOrigin || strings.EqualFold(item.SenderRole, protocol.ActorRoleMember) {
			return true
		}
	}
	return false
}

func withMemberOrigin(meta a2aTurnMeta, flags ...bool) a2aTurnMeta {
	for _, f := range flags {
		if f {
			meta.MemberOrigin = true
			break
		}
	}
	return meta
}

func applyMemberTurnPromptGuard(prompt string, meta a2aTurnMeta) string {
	if !meta.MemberOrigin {
		return prompt
	}
	note := strings.TrimSpace(protocol.MemberOriginSafetyNote)
	if strings.Contains(prompt, note) {
		return prompt
	}
	if strings.TrimSpace(prompt) == "" {
		return note
	}
	return note + "\n\n" + prompt
}

func formatBatchPromptLine(item QueuedMessage, displayText string) string {
	if item.MemberOrigin || strings.EqualFold(item.SenderRole, protocol.ActorRoleMember) {
		return protocol.FormatMemberPromptText(item.SenderName, displayText)
	}
	return displayText
}

func (o *Orchestrator) isActiveTurnMemberOriginLocked(threadID, agentID string) bool {
	if o == nil {
		return false
	}
	tid, aid := strings.TrimSpace(threadID), strings.TrimSpace(agentID)
	if tid != "" && aid != "" {
		turn := o.activeTurns[sessionKey(tid, aid)]
		return turn != nil && turn.MemberOrigin
	}
	for _, turn := range o.activeTurns {
		if aid != "" && turn != nil && turn.AgentID == aid && turn.MemberOrigin {
			return true
		}
	}
	return false
}

func (o *Orchestrator) isActiveTurnMemberOrigin(threadID, agentID string) bool {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.isActiveTurnMemberOriginLocked(threadID, agentID)
}
