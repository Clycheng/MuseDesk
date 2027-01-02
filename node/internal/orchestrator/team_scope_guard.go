package orchestrator

import (
	"context"
	"fmt"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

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
