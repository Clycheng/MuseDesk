package orchestrator

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/storage"
	"github.com/musedesk/musedesk/node/internal/syncvault"
)

const maxSyncedDocBytes = 512 << 10 // 512 KiB per shared markdown doc

type SyncLocalConfig struct {
	Passphrase     string `json:"passphrase,omitempty"`
	AutoSync       bool   `json:"autoSync"`
	LastPushAt     int64  `json:"lastPushAt,omitempty"`
	LastPullAt     int64  `json:"lastPullAt,omitempty"`
	LastSHA256     string `json:"lastSha256,omitempty"`
	LastSourceHost string `json:"lastSourceHost,omitempty"`
}

type CloudVaultMeta struct {
	Exists     bool                 `json:"exists"`
	SHA256     string               `json:"sha256,omitempty"`
	SourceHost string               `json:"sourceHost,omitempty"`
	SizeBytes  int                  `json:"sizeBytes,omitempty"`
	UpdatedAt  int64                `json:"updatedAt,omitempty"`
	Stats      syncvault.VaultStats `json:"stats,omitempty"`
	Error      string               `json:"error,omitempty"`
}

type SyncImportReport struct {
	AgentsMerged       int `json:"agentsMerged"`
	ThreadsMerged      int `json:"threadsMerged"`
	MessagesAdded      int `json:"messagesAdded"`
	DocsMerged         int `json:"docsMerged"`
	SchedulesMerged    int `json:"schedulesMerged"`
	MemoryItemsMerged  int `json:"memoryItemsMerged"`
	WorkspacesRemapped int `json:"workspacesRemapped"`
}

// ConfigureSyncEndpoint sets the upstream MuseDesk server URL and device credentials
// used for zero-knowledge E2EE cross-host vault synchronization.
func (o *Orchestrator) ConfigureSyncEndpoint(serverURL, hostName, deviceToken string) {
	o.syncMu.Lock()
	o.syncServerURL = strings.TrimRight(strings.TrimSpace(serverURL), "/")
	o.syncHostName = strings.TrimSpace(hostName)
	o.syncDeviceToken = strings.TrimSpace(deviceToken)
	o.syncMu.Unlock()
}

// MarkSyncDirty flags that local agents/threads/messages changed and should be
// encrypted and uploaded on the next debounced auto-sync tick.
func (o *Orchestrator) MarkSyncDirty() {
	o.syncDirty.Store(true)
}

func (o *Orchestrator) syncConfigPath() string {
	return filepath.Join(o.dataDir, "sync.json")
}

func (o *Orchestrator) loadSyncConfig() SyncLocalConfig {
	var cfg SyncLocalConfig
	raw, err := os.ReadFile(o.syncConfigPath())
	if err != nil {
		return cfg
	}
	_ = json.Unmarshal(raw, &cfg)
	return cfg
}

func (o *Orchestrator) saveSyncConfig(cfg SyncLocalConfig) error {
	_ = os.MkdirAll(o.dataDir, 0o700)
	raw, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(o.syncConfigPath(), raw, 0o600)
}

func (o *Orchestrator) localVaultStats() syncvault.VaultStats {
	var st syncvault.VaultStats
	if o.store == nil {
		return st
	}
	agents, threads, msgs, _ := o.store.LoadAll()
	st.Agents, st.Threads = len(agents), len(threads)
	for _, list := range msgs {
		st.Messages += len(list)
	}
	if docs, err := o.store.ListSharedDocs("all", ""); err == nil {
		st.Docs = len(docs)
	}
	if scheds, err := o.store.ListSchedules(); err == nil {
		st.Schedules = len(scheds)
	}
	for _, t := range threads {
		if items, err := o.store.ListMemoryItems(t.ID); err == nil {
			st.MemoryItems += len(items)
		}
	}
	return st
}

func (o *Orchestrator) readSyncedDocContent(d storage.SharedDocRow) string {
	var body string
	if o.harvester != nil {
		if b, err := o.harvester.ReadDocContent(&d); err == nil {
			body = b
		}
	}
	if body == "" && d.MirrorPath != "" {
		if raw, err := os.ReadFile(d.MirrorPath); err == nil {
			body = string(raw)
		}
	}
	if len(body) > maxSyncedDocBytes {
		return body[:maxSyncedDocBytes]
	}
	return body
}

func (o *Orchestrator) collectVaultDocs(gitFor func(string) string) []syncvault.SyncedDoc {
	wsRemotes := map[string]string{}
	if wss, err := o.store.ListWorkspaces(); err == nil {
		for _, w := range wss {
			if rem := gitFor(w.RootPath); rem != "" {
				wsRemotes[w.ID] = rem
			}
		}
	}
	docs, err := o.store.ListSharedDocs("all", "")
	if err != nil {
		return nil
	}
	out := make([]syncvault.SyncedDoc, 0, len(docs))
	for _, d := range docs {
		out = append(out, syncvault.SyncedDoc{
			ID: d.ID, WorkspaceID: d.WorkspaceID, GitRemote: wsRemotes[d.WorkspaceID],
			SourceEngine: d.SourceEngine, Title: d.Title, Pinned: d.Pinned,
			Summary: d.Summary, Content: o.readSyncedDocContent(d), UpdatedAt: d.UpdatedAt,
		})
	}
	return out
}

// BuildVaultPayload snapshots all Agents, Threads, Messages, SharedDocs, Schedules,
// and Working Memory Items into a portable VaultPayload tagged with normalized Git remotes.
func (o *Orchestrator) BuildVaultPayload() (syncvault.VaultPayload, error) {
	o.syncMu.Lock()
	hostName := o.syncHostName
	o.syncMu.Unlock()
	if hostName == "" {
		hostName, _ = os.Hostname()
	}
	payload := syncvault.VaultPayload{
		SchemaVersion: syncvault.VaultVersion,
		ExportedAt:    time.Now().UnixMilli(),
		SourceHost:    hostName,
	}
	if o.store == nil {
		return payload, errors.New("storage unavailable")
	}
	gitCache := map[string]string{}
	gitFor := func(p string) string {
		if p = strings.TrimSpace(p); p == "" {
			return ""
		}
		if v, ok := gitCache[p]; ok {
			return v
		}
		rem := syncvault.DetectGitRemote(p)
		gitCache[p] = rem
		return rem
	}
	agents, threads, msgs, err := o.store.LoadAll()
	if err != nil {
		return payload, err
	}
	for _, a := range agents {
		payload.Agents = append(payload.Agents, syncvault.SyncedAgent{
			ID: a.ID, Name: a.Name, Role: a.Role, Engine: a.Engine,
			WorkspacePath: a.WorkspacePath, GitRemote: gitFor(a.WorkspacePath), PermissionMode: a.PermissionMode,
		})
	}
	for _, t := range threads {
		// Deliberately strip NativeRefs & SyncedCounts so target machines run 4-Layer Bootstrap.
		payload.Threads = append(payload.Threads, syncvault.SyncedThread{
			ID: t.ID, Type: t.Type, Name: t.Name, AgentID: t.AgentID,
			Members: append([]string(nil), t.Members...), LeadAgentID: t.LeadAgentID,
			WorkspacePath: t.WorkspacePath, GitRemote: gitFor(t.WorkspacePath),
		})
		for _, m := range msgs[t.ID] {
			payload.Messages = append(payload.Messages, syncvault.SyncedMessage{
				ThreadID: m.ThreadID, From: m.From, Engine: m.Engine, Text: m.Text,
				Steps: m.Steps, AttachmentsJSON: m.AttachmentsJSON, CitationsJSON: m.CitationsJSON, TS: m.TS,
			})
		}
		if memItems, err := o.store.ListMemoryItems(t.ID); err == nil {
			payload.MemoryItems = append(payload.MemoryItems, memItems...)
		}
	}
	payload.Docs = o.collectVaultDocs(gitFor)
	if scheds, err := o.store.ListSchedules(); err == nil {
		payload.Schedules = append(payload.Schedules, scheds...)
	}
	return payload, nil
}
