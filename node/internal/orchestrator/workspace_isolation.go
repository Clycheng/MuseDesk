package orchestrator

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) resolveWorkspaceRowForThread(threadID, wsPath string) *storage.WorkspaceRow {
	if o.store == nil {
		return nil
	}
	var wsID string
	o.mu.Lock()
	if th, ok := o.threads[threadID]; ok && th != nil {
		wsID = strings.TrimSpace(th.WorkspaceID)
		if strings.TrimSpace(wsPath) == "" {
			wsPath = th.WorkspacePath
		}
	}
	o.mu.Unlock()
	if wsID != "" && !storage.IsGeneralWorkspaceID(wsID) {
		if w, err := o.store.GetWorkspace(wsID); err == nil && w != nil {
			return w
		}
	}
	if strings.TrimSpace(wsPath) != "" {
		if w, err := o.store.GetWorkspaceByPath(wsPath); err == nil && w != nil {
			return w
		}
		scope := o.store.ResolveWorkspaceScopeByPath(wsPath)
		if scope != "" && !storage.IsGeneralWorkspaceID(scope) && !strings.HasPrefix(scope, "path:") {
			if w, err := o.store.GetWorkspace(scope); err == nil && w != nil {
				return w
			}
		}
	}
	return nil
}

// apiMemorySearchForThread builds a workspace-scoped MemorySearchFunc for API engines
// (Gate 2 parity: strictly filters sessions, docs, and active memory_items to threadID's workspace).
func (o *Orchestrator) apiMemorySearchForThread(threadID string) driver.MemorySearchFunc {
	return func(_ context.Context, query string, limit int) (string, error) {
		if o.store == nil {
			return "Local memory index is unavailable.", nil
		}
		q := strings.TrimSpace(query)
		if q == "" {
			return "Query is required.", nil
		}
		if limit <= 0 || limit > 20 {
			limit = 8
		}
		o.mu.Lock()
		th := o.threads[threadID]
		scope := o.resolveThreadWorkspaceScopeLocked(th)
		o.mu.Unlock()

		var sb strings.Builder
		hits, err := o.store.SearchGlobalSessionsScoped(scope, q, "", "all", limit)
		if err == nil && len(hits) > 0 {
			sb.WriteString(fmt.Sprintf("## Historical Sessions (%d)\n", len(hits)))
			for _, h := range hits {
				ws := h.WorkspaceName
				if ws == "" {
					ws = filepath.Base(h.WorkspacePath)
				}
				sb.WriteString(fmt.Sprintf("- [%s · %s] %s (%s): %s\n",
					h.Kind, engineDisplayCN(h.Engine), truncateRunes(h.Title, 80), ws, truncateRunes(strings.TrimSpace(h.Preview), 200)))
			}
		}
		memHits, err := o.store.SearchMemoryItems(scope, q, false, limit)
		if err == nil && len(memHits) > 0 {
			if sb.Len() > 0 {
				sb.WriteByte('\n')
			}
			sb.WriteString(fmt.Sprintf("## Active Workspace Memory (%d)\n", len(memHits)))
			for _, m := range memHits {
				sb.WriteString(fmt.Sprintf("- [%s] %s\n", m.Slot, truncateRunes(strings.TrimSpace(m.Content), 200)))
			}
		}
		docs, err := o.store.ListSharedDocs(scope, q)
		if err == nil && len(docs) > 0 {
			if len(docs) > limit {
				docs = docs[:limit]
			}
			if sb.Len() > 0 {
				sb.WriteByte('\n')
			}
			sb.WriteString(fmt.Sprintf("## Shared Documents (%d)\n", len(docs)))
			for _, d := range docs {
				sb.WriteString(fmt.Sprintf("- [doc · %s] %s (%s): %s\n",
					d.SourceEngine, truncateRunes(d.Title, 80), d.SourcePath, truncateRunes(strings.TrimSpace(d.Summary), 200)))
			}
		}
		if sb.Len() == 0 {
			return fmt.Sprintf("No matching workspace sessions, memory items, or shared documents found for %q.", q), nil
		}
		return strings.TrimSpace(sb.String()), nil
	}
}

func (o *Orchestrator) broadcastWorkspacesUpdated() {
	if o.store == nil {
		return
	}
	workspaces, _ := o.store.ListRealWorkspaces()
	o.sendEnv("workspaces.updated", "", "", map[string]any{
		"workspaces": workspaces,
	})
}

func (o *Orchestrator) bindThreadWorkspaceID(threadID, wsID string) {
	tid := strings.TrimSpace(threadID)
	id := strings.TrimSpace(wsID)
	if tid == "" || id == "" {
		return
	}
	o.mu.Lock()
	th, ok := o.threads[tid]
	if !ok || th == nil || strings.TrimSpace(th.WorkspaceID) != "" {
		o.mu.Unlock()
		return
	}
	th.WorkspaceID = id
	o.persistThreadLocked(th)
	o.mu.Unlock()
}

func isFilesystemRootPath(p string) bool {
	clean := filepath.Clean(strings.TrimSpace(p))
	if clean == "" || clean == "." {
		return false
	}
	return filepath.Dir(clean) == clean
}

func (o *Orchestrator) sanitizeWorkspaceRoots(currentWSID, currentRootPath string, raw []string) ([]string, error) {
	var otherWorkspaces []storage.WorkspaceRow
	if o != nil && o.store != nil {
		if list, err := o.store.ListWorkspaces(); err == nil {
			normCurrent := normalizeWorkspaceCompare(currentRootPath)
			for _, w := range list {
				if storage.IsPseudoWorkspace(w.ID, w.RootPath) {
					continue
				}
				if currentWSID != "" && w.ID == currentWSID {
					continue
				}
				otherRoot := normalizeWorkspaceCompare(w.RootPath)
				if otherRoot == "" || (normCurrent != "" && otherRoot == normCurrent) {
					continue
				}
				otherWorkspaces = append(otherWorkspaces, w)
			}
		}
	}
	out := make([]string, 0, len(raw))
	seen := map[string]bool{}
	for _, r := range raw {
		p := resolveLocalPath(r)
		if p == "" {
			continue
		}
		norm := normalizeWorkspaceCompare(p)
		if isFilesystemRootPath(p) || isFilesystemRootPath(norm) {
			return nil, fmt.Errorf("filesystem root directory %q is blocked by security policy", p)
		}
		if config.IsSensitiveDir(p) || config.IsSensitiveLocalPath(p) ||
			(norm != "" && (config.IsSensitiveDir(norm) || config.IsSensitiveLocalPath(norm))) {
			return nil, fmt.Errorf("directory %q is blocked by security policy", filepath.Base(p))
		}
		if sandboxed, serr := validateCloudSandboxWorkspaceDir(p); serr != nil {
			return nil, serr
		} else if isCloudSandboxMode() {
			p = sandboxed
			norm = normalizeWorkspaceCompare(p)
		}
		checkPath := norm
		if checkPath == "" {
			checkPath = p
		}
		for _, ow := range otherWorkspaces {
			otherRoot := normalizeWorkspaceCompare(ow.RootPath)
			if otherRoot == "" {
				continue
			}
			if config.IsWithinRootCrossPlatform(checkPath, otherRoot) || config.IsWithinRootCrossPlatform(otherRoot, checkPath) {
				otherName := strings.TrimSpace(ow.Name)
				if otherName == "" {
					otherName = ow.ID
				}
				return nil, fmt.Errorf("directory %q overlaps another registered workspace %q", filepath.Base(p), otherName)
			}
		}
		if !seen[p] {
			seen[p] = true
			out = append(out, p)
		}
	}
	return out, nil
}

func parseStringListBody(v any) []string {
	raw, ok := v.([]any)
	if !ok {
		return nil
	}
	out := make([]string, 0, len(raw))
	for _, item := range raw {
		if s, ok := item.(string); ok && strings.TrimSpace(s) != "" {
			out = append(out, strings.TrimSpace(s))
		}
	}
	return out
}

func (o *Orchestrator) handleWorkspaceUpdateConfig(body map[string]any) {
	if o.store == nil {
		o.sendEnv("workspace.updateConfig.result", "", "", map[string]any{"ok": false, "error": "store unavailable"})
		return
	}
	wsID, _ := body["workspaceId"].(string)
	wsID = strings.TrimSpace(wsID)
	if wsID == "" {
		o.sendEnv("workspace.updateConfig.result", "", "", map[string]any{"ok": false, "error": "workspaceId is required"})
		return
	}
	name, _ := body["name"].(string)
	defaultEngine, _ := body["defaultEngine"].(string)
	gitAuthorName, _ := body["gitAuthorName"].(string)
	gitAuthorEmail, _ := body["gitAuthorEmail"].(string)
	accentColor, _ := body["accentColor"].(string)

	var currentRoot string
	if existingWS, err := o.store.GetWorkspace(wsID); err == nil && existingWS != nil {
		currentRoot = existingWS.RootPath
	}
	allowedRoots, err := o.sanitizeWorkspaceRoots(wsID, currentRoot, parseStringListBody(body["allowedRoots"]))
	if err != nil {
		o.sendEnv("workspace.updateConfig.result", "", "", map[string]any{"ok": false, "error": err.Error()})
		return
	}

	updated, err := o.store.UpdateWorkspaceConfig(wsID, name, allowedRoots, defaultEngine, gitAuthorName, gitAuthorEmail, accentColor)
	if err != nil {
		o.sendEnv("workspace.updateConfig.result", "", "", map[string]any{"ok": false, "error": err.Error()})
		return
	}
	// Evict cached sessions belonging to this workspace so updated AllowedRoots / Git identity
	// take effect immediately on the next turn.
	var staleSessions []driver.EngineSession
	o.mu.Lock()
	for k, as := range o.sessions {
		idx := strings.LastIndex(k, ":")
		if idx <= 0 {
			continue
		}
		tid := k[:idx]
		if th := o.threads[tid]; th != nil && o.resolveThreadWorkspaceScopeLocked(th) == wsID {
			if as != nil && as.sess != nil {
				staleSessions = append(staleSessions, as.sess)
			}
			delete(o.sessions, k)
		}
	}
	o.mu.Unlock()
	for _, s := range staleSessions {
		_ = s.Close()
	}
	o.MarkSyncDirty()
	o.broadcastWorkspacesUpdated()
	o.sendEnv("workspace.updateConfig.result", "", "", map[string]any{
		"ok":        true,
		"workspace": updated,
	})
}

func (o *Orchestrator) handleWorkspaceCreate(body map[string]any) {
	if o.store == nil {
		o.sendEnv("workspace.create.result", "", "", map[string]any{"ok": false, "error": "store unavailable"})
		return
	}
	name, _ := body["name"].(string)
	rootRaw, _ := body["rootPath"].(string)
	defaultEngine, _ := body["defaultEngine"].(string)
	gitAuthorName, _ := body["gitAuthorName"].(string)
	gitAuthorEmail, _ := body["gitAuthorEmail"].(string)
	accentColor, _ := body["accentColor"].(string)
	copyStyleFrom, _ := body["copyStyleFromWorkspaceId"].(string)

	rootPath := resolveLocalPath(rootRaw)
	if rootPath == "" {
		o.sendEnv("workspace.create.result", "", "", map[string]any{"ok": false, "error": "valid rootPath is required"})
		return
	}
	if config.IsSensitiveDir(rootPath) || config.IsSensitiveLocalPath(rootPath) {
		o.sendEnv("workspace.create.result", "", "", map[string]any{"ok": false, "error": "rootPath is blocked by security policy"})
		return
	}
	if sandboxRoot, serr := validateCloudSandboxWorkspaceDir(rootPath); serr != nil {
		o.sendEnv("workspace.create.result", "", "", map[string]any{"ok": false, "error": serr.Error()})
		return
	} else if isCloudSandboxMode() {
		rootPath = sandboxRoot
	}
	if st, err := os.Stat(rootPath); err != nil || !st.IsDir() {
		o.sendEnv("workspace.create.result", "", "", map[string]any{"ok": false, "error": "rootPath does not exist or is not a directory"})
		return
	}
	sum := sha256.Sum256([]byte(filepath.Clean(rootPath)))
	wsID := "ws_" + hex.EncodeToString(sum[:])[:12]

	allowedRoots, err := o.sanitizeWorkspaceRoots(wsID, rootPath, parseStringListBody(body["allowedRoots"]))
	if err != nil {
		o.sendEnv("workspace.create.result", "", "", map[string]any{"ok": false, "error": err.Error()})
		return
	}
	name = strings.TrimSpace(name)
	if name == "" {
		name = filepath.Base(rootPath)
	}

	row := storage.WorkspaceRow{
		ID:             wsID,
		Name:           name,
		RootPath:       filepath.Clean(rootPath),
		AllowedRoots:   allowedRoots,
		DefaultEngine:  strings.TrimSpace(defaultEngine),
		GitAuthorName:  strings.TrimSpace(gitAuthorName),
		GitAuthorEmail: strings.TrimSpace(gitAuthorEmail),
		AccentColor:    strings.TrimSpace(accentColor),
		LastActiveAt:   time.Now().UnixMilli(),
	}
	if err := o.store.UpsertWorkspace(row); err != nil {
		o.sendEnv("workspace.create.result", "", "", map[string]any{"ok": false, "error": err.Error()})
		return
	}
	copiedCount := 0
	if strings.TrimSpace(copyStyleFrom) != "" && strings.TrimSpace(copyStyleFrom) != wsID {
		copiedCount, _ = o.store.CopyWorkspaceStyleSnapshot(strings.TrimSpace(copyStyleFrom), wsID, "")
	}
	saved, _ := o.store.GetWorkspace(wsID)
	o.MarkSyncDirty()
	o.broadcastWorkspacesUpdated()
	o.sendEnv("workspace.create.result", "", "", map[string]any{
		"ok":          true,
		"workspace":   saved,
		"copiedStyle": copiedCount,
	})
}

func (o *Orchestrator) handleWorkspaceCopyStyle(body map[string]any) {
	if o.store == nil {
		o.sendEnv("workspace.copyStyle.result", "", "", map[string]any{"ok": false, "error": "store unavailable"})
		return
	}
	srcWS, _ := body["sourceWorkspaceId"].(string)
	dstWS, _ := body["targetWorkspaceId"].(string)
	dstThread, _ := body["targetThreadId"].(string)
	copied, err := o.store.CopyWorkspaceStyleSnapshot(srcWS, dstWS, dstThread)
	if err != nil {
		o.sendEnv("workspace.copyStyle.result", "", "", map[string]any{"ok": false, "error": err.Error()})
		return
	}
	if strings.TrimSpace(dstThread) != "" {
		o.broadcastMemoryState(strings.TrimSpace(dstThread))
	} else if strings.TrimSpace(dstWS) != "" {
		var affected []string
		o.mu.Lock()
		for tid, th := range o.threads {
			if th != nil && o.resolveThreadWorkspaceScopeLocked(th) == strings.TrimSpace(dstWS) {
				affected = append(affected, tid)
			}
		}
		o.mu.Unlock()
		for _, tid := range affected {
			o.broadcastMemoryState(tid)
		}
	}
	o.MarkSyncDirty()
	o.sendEnv("workspace.copyStyle.result", "", "", map[string]any{
		"ok":     true,
		"copied": copied,
	})
}
