package orchestrator

import (
	"context"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func (o *Orchestrator) snapshotDraftDefaults() (protocol.EngineID, map[string]string) {
	o.mu.Lock()
	defer o.mu.Unlock()
	defaultEng := o.pickBestReadyEngineLocked()
	if defaultEng == "" {
		if order := o.deterministicDriverOrderLocked(); len(order) > 0 {
			defaultEng = order[0]
		}
	}
	if defaultEng == "" {
		defaultEng = protocol.EngineAntigravity
	}
	existingNames := make(map[string]string, len(o.agents))
	for id, ag := range o.agents {
		if ag != nil {
			existingNames[id] = ag.Name
		}
	}
	return defaultEng, existingNames
}

func (o *Orchestrator) hydrateCommittedDraftEntities(built *preparedDraftApproval) {
	o.mu.Lock()
	for _, ag := range built.memAgents {
		o.agents[ag.ID] = ag
	}
	for _, th := range built.memThreads {
		o.threads[th.ID] = th
		o.cacheThreadWorkspaceKeyLocked(th)
	}
	o.mu.Unlock()

	for _, ag := range built.memAgents {
		if dm := o.getThread("dm-" + ag.ID); dm != nil {
			o.sendEnv("agent.created", dm.ID, ag.ID, map[string]any{"agent": ag, "thread": dm, "source": "draft_plan"})
		}
	}
	for _, th := range built.memThreads {
		if th.Type == "group" {
			o.sendEnv("group.created", th.ID, "", map[string]any{"thread": th, "source": "draft_plan"})
		}
	}
	for _, tr := range built.txInput.TaskRuns {
		o.sendEnv("task.updated", tr.ThreadID, tr.OwnerAgentID, map[string]any{"task": tr})
	}
	if updated, err := o.store.GetDraftPlan(built.txInput.DraftID, built.txInput.WorkspaceID); err == nil && updated != nil {
		o.sendEnv("draft.updated", updated.SourceThreadID, "", map[string]any{"draft": updated})
	}
}

func (o *Orchestrator) dispatchDraftKickoff(ctx context.Context, groupID, prompt string) {
	th := o.getThread(groupID)
	if th == nil {
		return
	}
	o.appendMessage(groupID, MessageRecord{
		From: "system",
		Text: prompt,
		TS:   time.Now().UnixMilli(),
	})
	o.sendEnv("agent.event", groupID, "", map[string]any{
		"kind":    "system.notice",
		"message": prompt,
	})
	recipients := o.ResolveRecipients(groupID, prompt)
	if len(recipients) == 0 {
		return
	}
	thMu := o.getThreadTurnMutex(groupID)
	thMu.Lock()
	defer thMu.Unlock()
	turnCtx, cancel := context.WithCancel(ctx)
	gen := o.setTurnCancel(groupID, cancel)
	defer func() {
		cancel()
		o.clearTurnCancelIfMatch(groupID, gen)
	}()
	o.dispatchChainWithMeta(turnCtx, groupID, prompt, recipients, 0, nil, nil, a2aTurnMeta{
		TriggerMode: TriggerModeSystem,
		HopCount:    1,
	})
}
