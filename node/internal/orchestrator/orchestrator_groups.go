package orchestrator

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) CreateGroup(name string, members []string, leadID string, workspacePath ...string) *ThreadRecord {
	ws := ""
	if len(workspacePath) > 0 {
		ws = workspacePath[0]
	}
	return o.CreateGroupWithOptions(CreateGroupOptions{
		Name:          name,
		Members:       members,
		LeadID:        leadID,
		WorkspacePath: ws,
	})
}

func (o *Orchestrator) CreateGroupWithOptions(opts CreateGroupOptions) *ThreadRecord {
	name := opts.Name
	members := opts.Members
	leadID := opts.LeadID
	o.mu.Lock()
	valid := make([]string, 0, len(members))
	seen := map[string]bool{}
	for _, mid := range members {
		if _, ok := o.agents[mid]; ok && !seen[mid] {
			seen[mid] = true
			valid = append(valid, mid)
		}
	}
	if len(valid) < 2 {
		o.mu.Unlock()
		if strings.TrimSpace(opts.Source) != "platform_admin" {
			o.emitGroupCreateFailed("insufficient_members", "至少需要 2 位有效团队成员才能创建群聊。")
		}
		return nil
	}
	if leadID == "" || !seen[leadID] {
		leadID = valid[0]
	}
	if strings.TrimSpace(name) == "" {
		names := make([]string, 0, len(valid))
		for _, mid := range valid {
			names = append(names, o.agents[mid].Name)
		}
		name = strings.Join(names, "、")
	}
	ws := o.defaultWorkspace
	if strings.TrimSpace(opts.WorkspacePath) != "" {
		ws = strings.TrimSpace(opts.WorkspacePath)
	} else if leadAgent, ok := o.agents[leadID]; ok && leadAgent.WorkspacePath != "" {
		ws = leadAgent.WorkspacePath
	}
	ws, _ = o.ensureValidWorkspacePath(ws)
	wsID := o.lookupWorkspaceID(ws)

	id := fmt.Sprintf("g_%d", time.Now().UnixNano())
	for _, exists := o.threads[id]; exists; _, exists = o.threads[id] {
		id = fmt.Sprintf("g_%d_%d", time.Now().UnixNano(), o.seq.Add(1))
	}
	leadName := o.agents[leadID].Name
	sysMsg := MessageRecord{From: "system", Text: fmt.Sprintf("群聊已创建，%s 担任组长；全群共用同一份代码、上下文与共享文档。", leadName), TS: time.Now().UnixMilli()}
	t := &ThreadRecord{
		ID:            id,
		Type:          "group",
		Name:          strings.TrimSpace(name),
		Members:       valid,
		LeadAgentID:   leadID,
		WorkspaceID:   wsID,
		WorkspacePath: ws,
		NativeRefs:    map[string]string{},
		SyncedCounts:  map[string]int{},
		Messages:      []MessageRecord{sysMsg},
	}
	o.threads[id] = t
	o.persistThreadLocked(t)
	if id, err := o.store.AppendMessageWithID(storage.MessageRow{ThreadID: t.ID, From: sysMsg.From, Text: sysMsg.Text, TS: sysMsg.TS}); err == nil && id > 0 {
		t.Messages[0].ID = id
	}
	threadSnap := *t
	threadSnap.Workflow = protocol.CloneWorkflowState(t.Workflow)
	isGit := isGitRepoDir(t.WorkspacePath)
	threadSnap.IsGitRepo = &isGit
	o.mu.Unlock()
	body := map[string]any{"thread": &threadSnap}
	if strings.TrimSpace(opts.Source) != "" {
		body["source"] = strings.TrimSpace(opts.Source)
	}
	o.sendEnv("group.created", t.ID, "", body)
	return t
}

func (o *Orchestrator) appendGroupSystemMsgLocked(t *ThreadRecord, text string) {
	sysMsg := MessageRecord{From: "system", Text: text, TS: time.Now().UnixMilli()}
	if id, err := o.store.AppendMessageWithID(storage.MessageRow{ThreadID: t.ID, From: sysMsg.From, Text: sysMsg.Text, TS: sysMsg.TS}); err == nil && id > 0 {
		sysMsg.ID = id
	}
	t.Messages = append(t.Messages, sysMsg)
}

func (o *Orchestrator) addGroupMemberLocked(t *ThreadRecord, agentID string) {
	a, exists := o.agents[agentID]
	if !exists {
		return
	}
	for _, m := range t.Members {
		if m == agentID {
			return
		}
	}
	t.Members = append(t.Members, agentID)
	o.appendGroupSystemMsgLocked(t, fmt.Sprintf("%s 加入了群聊，已共享之前的上下文与项目文档。", a.Name))
}

func (o *Orchestrator) removeGroupMemberLocked(t *ThreadRecord, threadID, agentID string) {
	if agentID == t.LeadAgentID {
		return
	}
	filtered := make([]string, 0, len(t.Members))
	for _, m := range t.Members {
		if m != agentID {
			filtered = append(filtered, m)
		}
	}
	t.Members = filtered
	if o.agentHealth != nil {
		delete(o.agentHealth, threadID+":"+agentID)
	}
	if o.needsRescue != nil {
		delete(o.needsRescue, threadID+":"+agentID)
	}
	if a, exists := o.agents[agentID]; exists {
		o.appendGroupSystemMsgLocked(t, fmt.Sprintf("%s 已移出群聊。", a.Name))
	}
}

func (o *Orchestrator) setGroupLeadLocked(t *ThreadRecord, agentID string) {
	for _, m := range t.Members {
		if m == agentID {
			t.LeadAgentID = agentID
			if a, exists := o.agents[agentID]; exists {
				o.appendGroupSystemMsgLocked(t, fmt.Sprintf("%s 成为新组长。", a.Name))
			}
			return
		}
	}
}

func (o *Orchestrator) UpdateGroup(threadID, action, agentID string) {
	o.mu.Lock()
	t, ok := o.threads[threadID]
	if !ok || t.Type != "group" {
		o.mu.Unlock()
		return
	}
	switch action {
	case "add":
		o.addGroupMemberLocked(t, agentID)
	case "remove":
		o.removeGroupMemberLocked(t, threadID, agentID)
	case "setLead":
		o.setGroupLeadLocked(t, agentID)
	case "rename":
		if newName := strings.TrimSpace(agentID); newName != "" {
			t.Name = newName
		}
	}
	o.persistThreadLocked(t)
	o.mu.Unlock()
	o.sendEnv("group.updated", threadID, "", map[string]any{"threadId": threadID})
}

// DeleteGroup dissolves a group thread and closes any active sessions belonging to it.
func (o *Orchestrator) DeleteGroup(ctx context.Context, threadID string) error {
	if strings.TrimSpace(threadID) == "" {
		return nil
	}
	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok || th.Type != "group" {
		o.mu.Unlock()
		return fmt.Errorf("group %s not found", threadID)
	}
	if cancel, ok := o.turnCancels[threadID]; ok {
		cancel()
		delete(o.turnCancels, threadID)
	}
	o.cancelThreadAutonomousLocked(threadID)
	o.clearThreadQueueWithWS(threadID, th.WorkspaceID)
	for k, as := range o.sessions {
		if strings.HasPrefix(k, threadID+":") {
			_ = as.sess.Close()
			delete(o.sessions, k)
		}
	}
	delete(o.threads, threadID)
	o.threadWSKeys.Delete(threadID)
	delete(o.threadHealth, threadID)
	for k := range o.agentHealth {
		if strings.HasPrefix(k, threadID+":") {
			delete(o.agentHealth, k)
		}
	}
	_ = o.store.DeleteThread(threadID)
	_ = o.store.DeleteThreadRun(threadID)
	o.mu.Unlock()
	o.sendEnv("group.deleted", threadID, "", map[string]any{"threadId": threadID})
	o.handleSync(ctx)
	return nil
}
