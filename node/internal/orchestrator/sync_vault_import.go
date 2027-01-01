package orchestrator

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/storage"
	"github.com/musedesk/musedesk/node/internal/syncvault"
)

func (o *Orchestrator) buildLocalRemoteIndex() map[string]string {
	localByRemote := map[string]string{}
	register := func(dir string) {
		if dir = strings.TrimSpace(dir); !isExistingDir(dir) {
			return
		}
		if rem := syncvault.DetectGitRemote(dir); rem != "" {
			if _, exists := localByRemote[rem]; !exists {
				localByRemote[rem] = dir
			}
		}
	}
	register(o.defaultWorkspace)
	if wss, err := o.store.ListWorkspaces(); err == nil {
		for _, w := range wss {
			register(w.RootPath)
		}
	}
	o.mu.Lock()
	for _, a := range o.agents {
		register(a.WorkspacePath)
	}
	for _, t := range o.threads {
		register(t.WorkspacePath)
	}
	o.mu.Unlock()
	return localByRemote
}

func (o *Orchestrator) remapVaultWorkspace(origPath, gitRemote string, localByRemote map[string]string) (string, bool) {
	if origPath = strings.TrimSpace(origPath); isExistingDir(origPath) {
		return origPath, false
	}
	if norm := syncvault.NormalizeGitRemote(gitRemote); norm != "" {
		if localPath, ok := localByRemote[norm]; ok {
			return localPath, true
		}
	}
	fallback := o.generalWorkspaceDir()
	return fallback, origPath != "" && origPath != fallback
}

func (o *Orchestrator) mergeVaultAgents(agents []syncvault.SyncedAgent, existing map[string]storage.AgentRow, localByRemote map[string]string, rep *SyncImportReport) {
	for _, sa := range agents {
		if sa.ID == "" {
			continue
		}
		wsPath, remapped := o.remapVaultWorkspace(sa.WorkspacePath, sa.GitRemote, localByRemote)
		var prevProfileJSON, prevTrustedRelayJSON string
		var prevIsPlatformAdmin bool
		if prev, ok := existing[sa.ID]; ok {
			if isExistingDir(prev.WorkspacePath) {
				wsPath, remapped = prev.WorkspacePath, false
			}
			prevProfileJSON, prevTrustedRelayJSON, prevIsPlatformAdmin = prev.ProfileJSON, prev.TrustedRelayTargetsJSON, prev.IsPlatformAdmin
		}
		if remapped {
			rep.WorkspacesRemapped++
		}
		pm := sa.PermissionMode
		if pm == "" {
			pm = "auto"
		}
		if err := o.store.SaveAgent(storage.AgentRow{
			ID: sa.ID, Name: sa.Name, Role: sa.Role, Engine: sa.Engine,
			WorkspacePath: wsPath, PermissionMode: pm, Status: "idle",
			ProfileJSON: prevProfileJSON, TrustedRelayTargetsJSON: prevTrustedRelayJSON, IsPlatformAdmin: prevIsPlatformAdmin,
		}); err == nil {
			rep.AgentsMerged++
		}
	}
}

func (o *Orchestrator) mergeVaultThreads(threads []syncvault.SyncedThread, existing map[string]storage.ThreadRow, localByRemote map[string]string, rep *SyncImportReport) {
	for _, st := range threads {
		if st.ID == "" {
			continue
		}
		wsPath, remapped := o.remapVaultWorkspace(st.WorkspacePath, st.GitRemote, localByRemote)
		row := storage.ThreadRow{
			ID: st.ID, Type: st.Type, Name: st.Name, AgentID: st.AgentID,
			Members: st.Members, LeadAgentID: st.LeadAgentID,
		}
		if prev, ok := existing[st.ID]; ok {
			if isExistingDir(prev.WorkspacePath) {
				wsPath, remapped = prev.WorkspacePath, false
			}
			row.NativeRefs, row.SyncedCounts = prev.NativeRefs, prev.SyncedCounts
			row.SourceSessionID, row.WorkflowJSON, row.RelayMaxTurns, row.RelayCheckpointJSON = prev.SourceSessionID, prev.WorkflowJSON, prev.RelayMaxTurns, prev.RelayCheckpointJSON
		}
		if remapped {
			rep.WorkspacesRemapped++
		}
		row.WorkspaceID, row.WorkspacePath = o.lookupWorkspaceID(wsPath), wsPath
		if o.store.SaveThread(row) == nil {
			rep.ThreadsMerged++
		}
	}
}

func (o *Orchestrator) mergeVaultMessages(messages []syncvault.SyncedMessage, existingMsgs map[string][]storage.MessageRow, rep *SyncImportReport) {
	msgKey := func(from string, ts int64, text string) string { return fmt.Sprintf("%s|%d|%s", from, ts, text) }
	seenByThread := map[string]map[string]struct{}{}
	for tid, list := range existingMsgs {
		set := make(map[string]struct{}, len(list))
		for _, m := range list {
			set[msgKey(m.From, m.TS, m.Text)] = struct{}{}
		}
		seenByThread[tid] = set
	}
	sortedMsgs := append([]syncvault.SyncedMessage(nil), messages...)
	sort.SliceStable(sortedMsgs, func(i, j int) bool { return sortedMsgs[i].TS < sortedMsgs[j].TS })
	for _, sm := range sortedMsgs {
		if sm.ThreadID == "" {
			continue
		}
		if seenByThread[sm.ThreadID] == nil {
			seenByThread[sm.ThreadID] = map[string]struct{}{}
		}
		k := msgKey(sm.From, sm.TS, sm.Text)
		if _, dup := seenByThread[sm.ThreadID][k]; dup {
			continue
		}
		if o.store.AppendMessage(storage.MessageRow{
			ThreadID: sm.ThreadID, From: sm.From, Engine: sm.Engine, Text: sm.Text,
			Steps: sm.Steps, AttachmentsJSON: sm.AttachmentsJSON, CitationsJSON: sm.CitationsJSON, TS: sm.TS,
		}) == nil {
			seenByThread[sm.ThreadID][k] = struct{}{}
			rep.MessagesAdded++
		}
	}
}

func (o *Orchestrator) mergeVaultDocs(docs []syncvault.SyncedDoc, localByRemote map[string]string, rep *SyncImportReport) {
	docsDir := filepath.Join(o.dataDir, "workspaces", "ws_shared", "docs")
	_ = os.MkdirAll(docsDir, 0o700)
	for _, sd := range docs {
		if sd.ID == "" {
			continue
		}
		mirrorPath := filepath.Join(docsDir, sanitizeDocFilename(sd.ID)+".md")
		if strings.TrimSpace(sd.Content) != "" {
			if werr := os.WriteFile(mirrorPath, []byte(sd.Content), 0o600); werr == nil {
				o.RecordSelfWrite(mirrorPath)
			}
		}
		wsID := sd.WorkspaceID
		if wsID == "" {
			wsID = "ws_shared"
		}
		if sd.GitRemote != "" {
			if localPath, ok := localByRemote[syncvault.NormalizeGitRemote(sd.GitRemote)]; ok {
				if lid := o.lookupWorkspaceID(localPath); lid != "" {
					wsID = lid
				}
			}
		}
		if err := o.store.UpsertSharedDoc(storage.SharedDocRow{
			ID: sd.ID, WorkspaceID: wsID, SourceEngine: sd.SourceEngine, Title: sd.Title,
			SourcePath: mirrorPath, MirrorPath: mirrorPath, Pinned: sd.Pinned, Summary: sd.Summary, UpdatedAt: sd.UpdatedAt,
		}); err == nil {
			rep.DocsMerged++
		}
	}
}

func (o *Orchestrator) mergeVaultSchedulesAndMemory(schedules []storage.ScheduleRow, memItems []storage.MemoryItem, rep *SyncImportReport) {
	for _, sc := range schedules {
		if sc.ID != "" && o.store.UpsertSchedule(sc) == nil {
			rep.SchedulesMerged++
		}
	}
	for _, mi := range memItems {
		if mi.ThreadID != "" && mi.Content != "" {
			if _, err := o.store.UpsertMemoryItem(mi); err == nil {
				rep.MemoryItemsMerged++
			}
		}
	}
}

// ImportVaultPayload idempotently merges a decrypted VaultPayload into local storage,
// automatically remapping repository paths via normalized Git remote URLs when moving
// between different computers.
func (o *Orchestrator) ImportVaultPayload(ctx context.Context, payload *syncvault.VaultPayload) (SyncImportReport, error) {
	var rep SyncImportReport
	if o.store == nil || payload == nil {
		return rep, errors.New("invalid vault payload")
	}
	localByRemote := o.buildLocalRemoteIndex()
	existingAgents, existingThreads, existingMsgs, _ := o.store.LoadAll()
	existingAgentMap := make(map[string]storage.AgentRow, len(existingAgents))
	for _, a := range existingAgents {
		existingAgentMap[a.ID] = a
	}
	existingThreadMap := make(map[string]storage.ThreadRow, len(existingThreads))
	for _, t := range existingThreads {
		existingThreadMap[t.ID] = t
	}
	o.mergeVaultAgents(payload.Agents, existingAgentMap, localByRemote, &rep)
	o.mergeVaultThreads(payload.Threads, existingThreadMap, localByRemote, &rep)
	o.mergeVaultMessages(payload.Messages, existingMsgs, &rep)
	o.mergeVaultDocs(payload.Docs, localByRemote, &rep)
	o.mergeVaultSchedulesAndMemory(payload.Schedules, payload.MemoryItems, &rep)

	// Reload in-memory Orchestrator state and push fresh host.state to connected clients.
	o.mu.Lock()
	o.agents, o.threads = map[string]*AgentRecord{}, map[string]*ThreadRecord{}
	o.restoreFromDB()
	o.mu.Unlock()
	if ctx != nil {
		o.handleSync(ctx)
	}
	return rep, nil
}

func sanitizeDocFilename(id string) string {
	var b strings.Builder
	for _, r := range id {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		} else {
			b.WriteByte('_')
		}
	}
	if b.Len() == 0 {
		return fmt.Sprintf("doc_%d", time.Now().UnixNano())
	}
	return b.String()
}
