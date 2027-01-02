package orchestrator

import (
	"context"
	"fmt"
	"log"
	"maps"
	"slices"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
)

func (o *Orchestrator) snapshotSyncCoreLocked() (string, []*AgentRecord, []*ThreadRecord, []liveTurnSnapshot, []ActiveAdminPermissionSnapshot) {
	defaultWS := o.defaultWorkspace
	agents := make([]*AgentRecord, 0, len(o.agents))
	for _, a := range o.agents {
		cp := *a
		cp.Profile = protocol.CloneAgentProfile(a.Profile)
		agents = append(agents, &cp)
	}
	threads := make([]*ThreadRecord, 0, len(o.threads))
	for _, t := range o.threads {
		cp := *t
		cp.Members = slices.Clone(t.Members)
		cp.NativeRefs = maps.Clone(t.NativeRefs)
		cp.SyncedCounts = maps.Clone(t.SyncedCounts)
		cp.Workflow = protocol.CloneWorkflowState(t.Workflow)
		cp.RelayCheckpoint = t.RelayCheckpoint.PublicView()
		cp.Autopilot = t.Autopilot.Clone()
		if t.Messages != nil {
			cp.Messages = append([]MessageRecord(nil), t.Messages...)
		}
		threads = append(threads, &cp)
	}
	activeTurns := make([]liveTurnSnapshot, 0, len(o.liveTurns))
	for _, lt := range o.liveTurns {
		if lt == nil {
			continue
		}
		cp := *lt
		if len(lt.Citations) > 0 {
			cp.Citations = append([]protocol.MemoryCitation(nil), lt.Citations...)
		}
		if len(lt.RelayReceipts) > 0 {
			cp.RelayReceipts = append([]protocol.RelayReceipt(nil), lt.RelayReceipts...)
		}
		if len(lt.AdminReceipts) > 0 {
			cp.AdminReceipts = append([]protocol.AdminReceipt(nil), lt.AdminReceipts...)
		}
		activeTurns = append(activeTurns, cp)
	}
	return defaultWS, agents, threads, activeTurns, o.snapshotActiveAdminPermissionsLocked()
}

func resolveThreadsGitRepo(threads []*ThreadRecord, defaultWS string) {
	gitRepoCache := make(map[string]bool, len(threads))
	for _, cp := range threads {
		ws := cp.WorkspacePath
		if ws == "" {
			ws = defaultWS
		}
		isGit, ok := gitRepoCache[ws]
		if !ok {
			isGit = isGitRepoDir(ws)
			gitRepoCache[ws] = isGit
		}
		v := isGit
		cp.IsGitRepo = &v
	}
}

func (o *Orchestrator) handleSyncNow(ctx context.Context) { o.handleSyncNowWithMode(ctx, false) }
func (o *Orchestrator) handleSyncNowWithMode(ctx context.Context, pagedHistory bool) {
	o.handleSyncNowWithModeForClient(ctx, pagedHistory, "")
}

func applyHostStateSyncBudget(body map[string]any, pagedHistory bool) {
	if pagedHistory {
		enforcePagedHostStateBodyBudget(body, hostStatePagedHardBudgetBytes-1024)
		return
	}
	budgetStats := enforceHostStateBodyBudget(body, hostStateHardBudgetBytes)
	if budgetStats.ForcedEmergencyLight {
		body["syncMode"] = "emergency_light"
		if _, exists := body["syncNotice"]; !exists {
			body["syncNotice"] = formatEmergencySyncNotice("body_budget_exceeded")
		}
	}
	if budgetStats.TrimmedDocs || budgetStats.TrimmedActiveTurns || budgetStats.ForcedThreadCap >= 0 {
		log.Printf("host.state hard budget enforced: initialBytes=%d finalBytes=%d trimmedDocs=%v trimmedActiveTurns=%v threadCap=%d emergency=%v",
			budgetStats.InitialBytes, budgetStats.FinalBytes, budgetStats.TrimmedDocs, budgetStats.TrimmedActiveTurns, budgetStats.ForcedThreadCap, budgetStats.ForcedEmergencyLight)
	}
}

func (o *Orchestrator) handleSyncNowWithModeForClient(ctx context.Context, pagedHistory bool, targetClientID string) {
	o.mu.Lock()
	defaultWS, agents, threads, activeTurns, activeAdminPerms := o.snapshotSyncCoreLocked()
	o.mu.Unlock()

	// Resolve isGitRepo outside o.mu, deduplicated per unique workspace path.
	resolveThreadsGitRepo(threads, defaultWS)

	emergencyActive, emergencyReason := o.IsEmergencyLightSyncActive()
	if pagedHistory {
		applyPagedHistoryMetadata(threads)
	} else if emergencyActive {
		stripAllThreadMessagesForEmergency(threads)
	} else {
		logHostStateCompaction(compactHostStateThreads(threads, hostStateSoftBudgetBytes))
	}

	var skills []skillhub.Skill
	if o.skills != nil {
		skills = o.skills.List()
	}
	workspaces, _ := o.store.ListRealWorkspaces()
	stats, _ := o.store.ArchiveSummary()
	docs, _ := o.store.ListSharedDocs("all", "")
	if pagedHistory {
		docs = trimSharedDocSummaries(docs, maxPagedDocSummaryRunes)
	}
	pendingDrafts, _ := o.store.ListAllPendingDraftPlans(50)

	body := map[string]any{
		"workspace": defaultWS, "agents": agents, "threads": threads, "activeTurns": activeTurns,
		"queuedMessages": o.snapshotAllQueues(), "contextHealth": o.snapshotAllContextHealth(),
		"skills": skills, "workspaces": workspaces, "archiveStats": stats, "docs": docs, "pendingDrafts": pendingDrafts,
	}
	if len(activeAdminPerms) > 0 {
		body["activeAdminPermissions"] = activeAdminPerms
	}
	if readCursors := o.snapshotReadCursors(); len(readCursors) > 0 {
		body["readCursors"] = readCursors
	}
	if pagedHistory {
		body["historyPaged"] = true
		body["protocolCapabilities"] = []string{capPagedHistoryV1}
	}
	if emergencyActive {
		body["syncMode"] = "emergency_light"
		body["syncNotice"] = formatEmergencySyncNotice(emergencyReason)
	}

	applyHostStateSyncBudget(body, pagedHistory)
	o.sendTargetedEnv(targetClientID, "host.state", "", "", body)
	o.emitCachedQuotas()
	o.broadcastAccountsState()
	o.mu.Lock()
	lastAt := o.lastQuotaAt
	o.mu.Unlock()
	if lastAt.IsZero() {
		go o.RefreshQuotas(ctx, true)
	} else if time.Since(lastAt) > 2*time.Minute {
		go o.RefreshQuotas(ctx, false)
	}
}
func formatEmergencySyncNotice(reason string) string {
	if reason == "" {
		return "已进入轻量保活同步模式以防止断连"
	}
	return fmt.Sprintf("已进入轻量保活同步模式以防止断连（%s）", reason)
}

func stripAllThreadMessagesForEmergency(threads []*ThreadRecord) {
	for _, t := range threads {
		if t == nil {
			continue
		}
		if len(t.Messages) > 0 {
			if t.TotalMessages < len(t.Messages) {
				t.TotalMessages = len(t.Messages)
			}
			t.HistoryTruncated = true
		}
		t.Messages = []MessageRecord{}
	}
}
