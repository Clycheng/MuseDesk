package orchestrator

import (
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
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
