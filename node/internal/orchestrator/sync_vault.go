package orchestrator

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"sort"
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
	AgentsMerged      int `json:"agentsMerged"`
	ThreadsMerged     int `json:"threadsMerged"`
	MessagesAdded     int `json:"messagesAdded"`
	DocsMerged        int `json:"docsMerged"`
	SchedulesMerged   int `json:"schedulesMerged"`
	MemoryItemsMerged int `json:"memoryItemsMerged"`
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
	st.Agents = len(agents)
	st.Threads = len(threads)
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
		p = strings.TrimSpace(p)
		if p == "" {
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
			ID:             a.ID,
			Name:           a.Name,
			Role:           a.Role,
			Engine:         a.Engine,
			WorkspacePath:  a.WorkspacePath,
			GitRemote:      gitFor(a.WorkspacePath),
			PermissionMode: a.PermissionMode,
		})
	}
	for _, t := range threads {
		// Deliberately strip NativeRefs & SyncedCounts so target machines run
		// 4-Layer Bootstrap on first message with full portable context.
		payload.Threads = append(payload.Threads, syncvault.SyncedThread{
			ID:            t.ID,
			Type:          t.Type,
			Name:          t.Name,
			AgentID:       t.AgentID,
			Members:       append([]string(nil), t.Members...),
			LeadAgentID:   t.LeadAgentID,
			WorkspacePath: t.WorkspacePath,
			GitRemote:     gitFor(t.WorkspacePath),
		})
		for _, m := range msgs[t.ID] {
			payload.Messages = append(payload.Messages, syncvault.SyncedMessage{
				ThreadID:        m.ThreadID,
				From:            m.From,
				Engine:          m.Engine,
				Text:            m.Text,
				Steps:           m.Steps,
				AttachmentsJSON: m.AttachmentsJSON,
				CitationsJSON:   m.CitationsJSON,
				TS:              m.TS,
			})
		}
		if memItems, err := o.store.ListMemoryItems(t.ID); err == nil {
			payload.MemoryItems = append(payload.MemoryItems, memItems...)
		}
	}

	wsRemotes := map[string]string{}
	if wss, err := o.store.ListWorkspaces(); err == nil {
		for _, w := range wss {
			if rem := gitFor(w.RootPath); rem != "" {
				wsRemotes[w.ID] = rem
			}
		}
	}
	if docs, err := o.store.ListSharedDocs("all", ""); err == nil {
		for _, d := range docs {
			var content string
			if o.harvester != nil {
				if body, rerr := o.harvester.ReadDocContent(&d); rerr == nil {
					if len(body) > maxSyncedDocBytes {
						body = body[:maxSyncedDocBytes]
					}
					content = body
				}
			}
			if content == "" && d.MirrorPath != "" {
				if raw, rerr := os.ReadFile(d.MirrorPath); rerr == nil {
					if len(raw) > maxSyncedDocBytes {
						raw = raw[:maxSyncedDocBytes]
					}
					content = string(raw)
				}
			}
			payload.Docs = append(payload.Docs, syncvault.SyncedDoc{
				ID:           d.ID,
				WorkspaceID:  d.WorkspaceID,
				GitRemote:    wsRemotes[d.WorkspaceID],
				SourceEngine: d.SourceEngine,
				Title:        d.Title,
				Pinned:       d.Pinned,
				Summary:      d.Summary,
				Content:      content,
				UpdatedAt:    d.UpdatedAt,
			})
		}
	}

	if scheds, err := o.store.ListSchedules(); err == nil {
		payload.Schedules = append(payload.Schedules, scheds...)
	}

	return payload, nil
}

// ImportVaultPayload idempotently merges a decrypted VaultPayload into local storage,
// automatically remapping repository paths via normalized Git remote URLs when moving
// between different computers.
func (o *Orchestrator) ImportVaultPayload(ctx context.Context, payload *syncvault.VaultPayload) (SyncImportReport, error) {
	var rep SyncImportReport
	if o.store == nil || payload == nil {
		return rep, errors.New("invalid vault payload")
	}

	// Build local GitRemote -> local RootPath index for automatic workspace remapping
	localByRemote := map[string]string{}
	registerLocalDir := func(dir string) {
		dir = strings.TrimSpace(dir)
		if dir == "" {
			return
		}
		info, err := os.Stat(dir)
		if err != nil || !info.IsDir() {
			return
		}
		if rem := syncvault.DetectGitRemote(dir); rem != "" {
			if _, exists := localByRemote[rem]; !exists {
				localByRemote[rem] = dir
			}
		}
	}
	registerLocalDir(o.defaultWorkspace)
	if wss, err := o.store.ListWorkspaces(); err == nil {
		for _, w := range wss {
			registerLocalDir(w.RootPath)
		}
	}
	o.mu.Lock()
	for _, a := range o.agents {
		registerLocalDir(a.WorkspacePath)
	}
	for _, t := range o.threads {
		registerLocalDir(t.WorkspacePath)
	}
	o.mu.Unlock()

	remapWorkspace := func(origPath, gitRemote string) (string, bool) {
		origPath = strings.TrimSpace(origPath)
		if origPath != "" {
			if info, err := os.Stat(origPath); err == nil && info.IsDir() {
				return origPath, false
			}
		}
		norm := syncvault.NormalizeGitRemote(gitRemote)
		if norm != "" {
			if localPath, ok := localByRemote[norm]; ok {
				return localPath, true
			}
		}
		fallback := o.generalWorkspaceDir()
		return fallback, origPath != "" && origPath != fallback
	}

	existingAgents, existingThreads, existingMsgs, _ := o.store.LoadAll()
	existingAgentMap := map[string]storage.AgentRow{}
	for _, a := range existingAgents {
		existingAgentMap[a.ID] = a
	}
	existingThreadMap := map[string]storage.ThreadRow{}
	for _, t := range existingThreads {
		existingThreadMap[t.ID] = t
	}

	// 1. Merge Agents
	for _, sa := range payload.Agents {
		if sa.ID == "" {
			continue
		}
		wsPath, remapped := remapWorkspace(sa.WorkspacePath, sa.GitRemote)
		if prev, ok := existingAgentMap[sa.ID]; ok && prev.WorkspacePath != "" {
			if info, err := os.Stat(prev.WorkspacePath); err == nil && info.IsDir() {
				wsPath = prev.WorkspacePath
				remapped = false
			}
		}
		if remapped {
			rep.WorkspacesRemapped++
		}
		pm := sa.PermissionMode
		if pm == "" {
			pm = "auto"
		}
		prevProfileJSON := ""
		prevTrustedRelayJSON := ""
		prevIsPlatformAdmin := false
		if prev, ok := existingAgentMap[sa.ID]; ok {
			prevProfileJSON = prev.ProfileJSON
			prevTrustedRelayJSON = prev.TrustedRelayTargetsJSON
			prevIsPlatformAdmin = prev.IsPlatformAdmin
		}
		if err := o.store.SaveAgent(storage.AgentRow{
			ID:                      sa.ID,
			Name:                    sa.Name,
			Role:                    sa.Role,
			Engine:                  sa.Engine,
			WorkspacePath:           wsPath,
			PermissionMode:          pm,
			Status:                  "idle",
			ProfileJSON:             prevProfileJSON,
			TrustedRelayTargetsJSON: prevTrustedRelayJSON,
			IsPlatformAdmin:         prevIsPlatformAdmin,
		}); err == nil {
			rep.AgentsMerged++
		}
	}

	// 2. Merge Threads (preserving local NativeRefs/SyncedCounts if already present on THIS machine)
	for _, st := range payload.Threads {
		if st.ID == "" {
			continue
		}
		wsPath, remapped := remapWorkspace(st.WorkspacePath, st.GitRemote)
		var nativeRefs map[string]string
		var syncedCounts map[string]int
		var srcSession string
		var workflowJSON string
		var relayMaxTurns int
		var relayCheckpointJSON string
		if prev, ok := existingThreadMap[st.ID]; ok {
			if prev.WorkspacePath != "" {
				if info, err := os.Stat(prev.WorkspacePath); err == nil && info.IsDir() {
					wsPath = prev.WorkspacePath
					remapped = false
				}
			}
			nativeRefs = prev.NativeRefs
			syncedCounts = prev.SyncedCounts
			srcSession = prev.SourceSessionID
			workflowJSON = prev.WorkflowJSON
			relayMaxTurns = prev.RelayMaxTurns
			relayCheckpointJSON = prev.RelayCheckpointJSON
		}
		if remapped {
			rep.WorkspacesRemapped++
		}
		wsID := o.lookupWorkspaceID(wsPath)
		if err := o.store.SaveThread(storage.ThreadRow{
			ID:                  st.ID,
			Type:                st.Type,
			Name:                st.Name,
			AgentID:             st.AgentID,
			Members:             st.Members,
			LeadAgentID:         st.LeadAgentID,
			WorkspaceID:         wsID,
			WorkspacePath:       wsPath,
			NativeRefs:          nativeRefs,
			SyncedCounts:        syncedCounts,
			SourceSessionID:     srcSession,
			WorkflowJSON:        workflowJSON,
			RelayMaxTurns:       relayMaxTurns,
			RelayCheckpointJSON: relayCheckpointJSON,
		}); err == nil {
			rep.ThreadsMerged++
		}
	}

	// 3. Merge Messages (idempotent deduplication by thread + sender + ts + text)
	seenByThread := map[string]map[string]struct{}{}
	msgKey := func(from string, ts int64, text string) string {
		return fmt.Sprintf("%s|%d|%s", from, ts, text)
	}
	for tid, list := range existingMsgs {
		set := make(map[string]struct{}, len(list))
		for _, m := range list {
			set[msgKey(m.From, m.TS, m.Text)] = struct{}{}
		}
		seenByThread[tid] = set
	}
	sortedMsgs := append([]syncvault.SyncedMessage(nil), payload.Messages...)
	sort.SliceStable(sortedMsgs, func(i, j int) bool {
		return sortedMsgs[i].TS < sortedMsgs[j].TS
	})
	for _, sm := range sortedMsgs {
		if sm.ThreadID == "" {
			continue
		}
		set := seenByThread[sm.ThreadID]
		if set == nil {
			set = map[string]struct{}{}
			seenByThread[sm.ThreadID] = set
		}
		k := msgKey(sm.From, sm.TS, sm.Text)
		if _, dup := set[k]; dup {
			continue
		}
		if err := o.store.AppendMessage(storage.MessageRow{
			ThreadID:        sm.ThreadID,
			From:            sm.From,
			Engine:          sm.Engine,
			Text:            sm.Text,
			Steps:           sm.Steps,
			AttachmentsJSON: sm.AttachmentsJSON,
			CitationsJSON:   sm.CitationsJSON,
			TS:              sm.TS,
		}); err == nil {
			set[k] = struct{}{}
			rep.MessagesAdded++
		}
	}

	// 4. Merge Shared Docs into <dataDir>/workspaces/ws_shared/docs/
	docsDir := filepath.Join(o.dataDir, "workspaces", "ws_shared", "docs")
	_ = os.MkdirAll(docsDir, 0o700)
	for _, sd := range payload.Docs {
		if sd.ID == "" {
			continue
		}
		safeID := sanitizeDocFilename(sd.ID)
		mirrorPath := filepath.Join(docsDir, safeID+".md")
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
			ID:           sd.ID,
			WorkspaceID:  wsID,
			SourceEngine: sd.SourceEngine,
			Title:        sd.Title,
			SourcePath:   mirrorPath,
			MirrorPath:   mirrorPath,
			Pinned:       sd.Pinned,
			Summary:      sd.Summary,
			UpdatedAt:    sd.UpdatedAt,
		}); err == nil {
			rep.DocsMerged++
		}
	}

	// 5. Merge Schedules
	for _, sc := range payload.Schedules {
		if sc.ID == "" {
			continue
		}
		if err := o.store.UpsertSchedule(sc); err == nil {
			rep.SchedulesMerged++
		}
	}

	// 6. Merge Working Memory Items (Anti-Amnesia Engine)
	for _, mi := range payload.MemoryItems {
		if mi.ThreadID == "" || mi.Content == "" {
			continue
		}
		if _, err := o.store.UpsertMemoryItem(mi); err == nil {
			rep.MemoryItemsMerged++
		}
	}

	// Reload in-memory Orchestrator state and push fresh host.state to connected clients
	o.mu.Lock()
	o.agents = map[string]*AgentRecord{}
	o.threads = map[string]*ThreadRecord{}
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

func (o *Orchestrator) syncEndpointSnapshot() (serverURL, deviceToken string, err error) {
	o.syncMu.Lock()
	serverURL = o.syncServerURL
	deviceToken = o.syncDeviceToken
	o.syncMu.Unlock()
	if serverURL == "" || deviceToken == "" {
		return "", "", errors.New("当前主机尚未连接云端同步端点，请确认已配对 MuseDesk 服务端")
	}
	return serverURL, deviceToken, nil
}

// FetchCloudVaultMeta queries ONLY the encrypted vault metadata (never downloads ciphertext).
func (o *Orchestrator) FetchCloudVaultMeta(ctx context.Context) CloudVaultMeta {
	serverURL, token, err := o.syncEndpointSnapshot()
	if err != nil {
		return CloudVaultMeta{Error: err.Error()}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, serverURL+"/api/sync/vault?meta=1", nil)
	if err != nil {
		return CloudVaultMeta{Error: err.Error()}
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("X-Host-ID", o.hostID)

	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return CloudVaultMeta{Error: err.Error()}
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return CloudVaultMeta{Error: fmt.Sprintf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))}
	}
	var meta CloudVaultMeta
	if err := json.NewDecoder(resp.Body).Decode(&meta); err != nil {
		return CloudVaultMeta{Error: err.Error()}
	}
	return meta
}

// PushVaultToCloud encrypts local working memory with passphrase and uploads ONLY ciphertext.
func (o *Orchestrator) PushVaultToCloud(ctx context.Context, passphrase string, savePass bool, setAuto *bool) (*syncvault.VaultEnvelope, int, error) {
	cfg := o.loadSyncConfig()
	pass := strings.TrimSpace(passphrase)
	if pass == "" {
		pass = strings.TrimSpace(cfg.Passphrase)
	}
	if pass == "" {
		return nil, 0, syncvault.ErrEmptyPassphrase
	}

	serverURL, token, err := o.syncEndpointSnapshot()
	if err != nil {
		return nil, 0, err
	}

	payload, err := o.BuildVaultPayload()
	if err != nil {
		return nil, 0, err
	}
	env, err := syncvault.Seal(payload, pass)
	if err != nil {
		return nil, 0, err
	}
	raw, err := json.Marshal(env)
	if err != nil {
		return nil, 0, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPut, serverURL+"/api/sync/vault", bytes.NewReader(raw))
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("X-Host-ID", o.hostID)

	client := &http.Client{Timeout: 45 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, 0, fmt.Errorf("上传密文失败: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
		return nil, 0, fmt.Errorf("服务端拒绝同步 (HTTP %d): %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	now := time.Now().UnixMilli()
	if savePass || cfg.Passphrase != "" {
		cfg.Passphrase = pass
	}
	if setAuto != nil {
		cfg.AutoSync = *setAuto
	}
	cfg.LastPushAt = now
	cfg.LastSHA256 = env.SHA256
	cfg.LastSourceHost = env.SourceHost
	_ = o.saveSyncConfig(cfg)
	o.syncDirty.Store(false)
	return env, len(raw), nil
}

// PullVaultFromCloud downloads the ciphertext envelope, decrypts it locally using passphrase,
// and smart-merges it into local SQLite storage.
func (o *Orchestrator) PullVaultFromCloud(ctx context.Context, passphrase string, savePass bool) (SyncImportReport, *syncvault.VaultEnvelope, error) {
	var rep SyncImportReport
	cfg := o.loadSyncConfig()
	pass := strings.TrimSpace(passphrase)
	if pass == "" {
		pass = strings.TrimSpace(cfg.Passphrase)
	}
	if pass == "" {
		return rep, nil, syncvault.ErrEmptyPassphrase
	}

	serverURL, token, err := o.syncEndpointSnapshot()
	if err != nil {
		return rep, nil, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, serverURL+"/api/sync/vault", nil)
	if err != nil {
		return rep, nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("X-Host-ID", o.hostID)

	client := &http.Client{Timeout: 45 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return rep, nil, fmt.Errorf("拉取云端密文失败: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
		return rep, nil, fmt.Errorf("拉取失败 (HTTP %d): %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var res struct {
		Exists   bool                     `json:"exists"`
		Envelope *syncvault.VaultEnvelope `json:"envelope"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&res); err != nil {
		return rep, nil, fmt.Errorf("解析密文信封失败: %w", err)
	}
	if !res.Exists || res.Envelope == nil {
		return rep, nil, errors.New("云端暂无加密备份，请先在旧电脑点击「加密备份到云端」")
	}

	payload, err := syncvault.Open(res.Envelope, pass)
	if err != nil {
		return rep, nil, err
	}
	rep, err = o.ImportVaultPayload(ctx, payload)
	if err != nil {
		return rep, nil, err
	}

	if savePass || cfg.Passphrase != "" {
		cfg.Passphrase = pass
	}
	cfg.LastPullAt = time.Now().UnixMilli()
	cfg.LastSHA256 = res.Envelope.SHA256
	cfg.LastSourceHost = res.Envelope.SourceHost
	_ = o.saveSyncConfig(cfg)
	o.syncDirty.Store(false)
	return rep, res.Envelope, nil
}

// DeleteCloudVault removes the ciphertext blob from the server.
func (o *Orchestrator) DeleteCloudVault(ctx context.Context) error {
	serverURL, token, err := o.syncEndpointSnapshot()
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodDelete, serverURL+"/api/sync/vault", nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("X-Host-ID", o.hostID)

	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("删除云端密文失败 (HTTP %d)", resp.StatusCode)
	}
	return nil
}

// StartAutoSyncLoop periodically encrypts & pushes changes when autoSync is enabled.
func (o *Orchestrator) StartAutoSyncLoop(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(90 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if !o.syncDirty.Load() {
					continue
				}
				cfg := o.loadSyncConfig()
				if !cfg.AutoSync || strings.TrimSpace(cfg.Passphrase) == "" {
					continue
				}
				if _, size, err := o.PushVaultToCloud(ctx, cfg.Passphrase, true, nil); err != nil {
					slog.Warn("auto-sync vault push failed", "err", err)
				} else {
					slog.Info("auto-sync E2EE vault pushed", "bytes", size)
				}
			}
		}
	}()
}

// --- WebSocket Handlers ---

func (o *Orchestrator) handleSyncStatus(ctx context.Context) {
	cfg := o.loadSyncConfig()
	local := o.localVaultStats()
	cloud := o.FetchCloudVaultMeta(ctx)
	o.syncMu.Lock()
	hostName := o.syncHostName
	o.syncMu.Unlock()
	if hostName == "" {
		hostName, _ = os.Hostname()
	}

	o.sendEnv("sync.status.result", "", "", map[string]any{
		"hostName":      hostName,
		"hasPassphrase": strings.TrimSpace(cfg.Passphrase) != "",
		"autoSync":      cfg.AutoSync,
		"lastPushAt":    cfg.LastPushAt,
		"lastPullAt":    cfg.LastPullAt,
		"lastSha256":    cfg.LastSHA256,
		"inSync":        cloud.Exists && cloud.SHA256 != "" && cloud.SHA256 == cfg.LastSHA256,
		"local":         local,
		"cloud":         cloud,
	})
}

func (o *Orchestrator) handleSyncPush(ctx context.Context, passphrase string, savePass bool, autoSync *bool) {
	env, sizeBytes, err := o.PushVaultToCloud(ctx, passphrase, savePass, autoSync)
	if err != nil {
		o.sendEnv("sync.push.result", "", "", map[string]any{
			"ok":    false,
			"error": err.Error(),
		})
		return
	}
	o.sendEnv("sync.push.result", "", "", map[string]any{
		"ok":         true,
		"sizeBytes":  sizeBytes,
		"sha256":     env.SHA256,
		"sourceHost": env.SourceHost,
		"updatedAt":  env.UpdatedAt,
		"stats":      env.Stats,
	})
	o.handleSyncStatus(ctx)
}

func (o *Orchestrator) handleSyncPull(ctx context.Context, passphrase string, savePass bool) {
	rep, env, err := o.PullVaultFromCloud(ctx, passphrase, savePass)
	if err != nil {
		o.sendEnv("sync.pull.result", "", "", map[string]any{
			"ok":    false,
			"error": err.Error(),
		})
		return
	}
	o.sendEnv("sync.pull.result", "", "", map[string]any{
		"ok":         true,
		"report":     rep,
		"sourceHost": env.SourceHost,
		"updatedAt":  env.UpdatedAt,
		"stats":      env.Stats,
	})
	o.handleSyncStatus(ctx)
}

func (o *Orchestrator) handleSyncSetAuto(ctx context.Context, autoSync bool, passphrase string) {
	cfg := o.loadSyncConfig()
	if strings.TrimSpace(passphrase) != "" {
		cfg.Passphrase = strings.TrimSpace(passphrase)
	}
	if autoSync && strings.TrimSpace(cfg.Passphrase) == "" {
		o.sendEnv("sync.setAuto.result", "", "", map[string]any{
			"ok":    false,
			"error": "开启自动加密同步前，请先设置一次同步口令",
		})
		return
	}
	cfg.AutoSync = autoSync
	_ = o.saveSyncConfig(cfg)
	o.sendEnv("sync.setAuto.result", "", "", map[string]any{
		"ok":       true,
		"autoSync": cfg.AutoSync,
	})
	o.handleSyncStatus(ctx)
}

func (o *Orchestrator) handleSyncDeleteCloud(ctx context.Context) {
	if err := o.DeleteCloudVault(ctx); err != nil {
		o.sendEnv("sync.deleteCloud.result", "", "", map[string]any{
			"ok":    false,
			"error": err.Error(),
		})
		return
	}
	o.sendEnv("sync.deleteCloud.result", "", "", map[string]any{"ok": true})
	o.handleSyncStatus(ctx)
}
