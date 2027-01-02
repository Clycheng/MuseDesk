package orchestrator

import (
	"context"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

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
