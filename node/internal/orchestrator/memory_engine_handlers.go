package orchestrator

import (
	"context"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) snapshotAllContextHealth() map[string]protocol.ContextHealth {
	o.mu.Lock()
	tids := make([]string, 0, len(o.threads))
	for tid := range o.threads {
		tids = append(tids, tid)
	}
	o.mu.Unlock()

	out := make(map[string]protocol.ContextHealth, len(tids))
	for _, tid := range tids {
		out[tid] = o.buildThreadHealth(tid)
	}
	return out
}

func (o *Orchestrator) broadcastMemoryState(threadID string) {
	if threadID == "" {
		return
	}
	_, _, wsPath, wsID := o.resolveDefaultThreadAgent(threadID)
	docScope := o.resolveEffectiveScope(wsID, wsPath)
	if wsPath != "" && !storage.IsPseudoWorkspace("", wsPath) {
		o.refreshMemoryStaleness(threadID, wsPath)
	}
	var items []storage.MemoryItem
	var epochs []storage.SessionEpoch
	var injectedDocs []map[string]any
	if o.store != nil {
		items = o.listThreadMemoryItems(threadID, false)
		epochs, _ = o.store.ListSessionEpochs(threadID, 50)
		if docs, err := o.store.ListSharedDocs(docScope, ""); err == nil {
			pinnedCount := 0
			for _, d := range docs {
				if !d.Pinned || pinnedCount >= maxL0PinnedDocs {
					continue
				}
				injectedDocs = append(injectedDocs, map[string]any{
					"id":           d.ID,
					"title":        d.Title,
					"pinned":       d.Pinned,
					"sourceEngine": d.SourceEngine,
					"workspaceId":  d.WorkspaceID,
					"summary":      d.Summary,
				})
				pinnedCount++
			}
		}
	}
	if items == nil {
		items = []storage.MemoryItem{}
	}
	if epochs == nil {
		epochs = []storage.SessionEpoch{}
	}
	if injectedDocs == nil {
		injectedDocs = []map[string]any{}
	}
	health := o.buildThreadHealth(threadID)
	o.sendEnv("memory.state", threadID, health.AgentID, map[string]any{
		"threadId":     threadID,
		"workspaceId":  docScope,
		"items":        items,
		"epochs":       epochs,
		"health":       health,
		"injectedDocs": injectedDocs,
	})
}

// extractMemoryFromUserMessage runs zero-LLM deterministic extraction for explicit decisions
// from a user message. Broad keyword regex constraint auto-extraction is intentionally disabled

func (o *Orchestrator) handleMemoryGet(threadID string) {
	threadID = strings.TrimSpace(threadID)
	if threadID == "" {
		return
	}
	o.broadcastMemoryState(threadID)
}

func (o *Orchestrator) handleMemoryUpsert(threadID, id, slot, content, agentID, filePath string, hasLocked, locked bool) {
	threadID = strings.TrimSpace(threadID)
	slot = strings.TrimSpace(slot)
	content = strings.TrimSpace(content)
	if o.store == nil || threadID == "" || slot == "" || content == "" {
		return
	}
	_, _, wsPath, wsID := o.resolveDefaultThreadAgent(threadID)
	wsID = o.resolveEffectiveScope(wsID, wsPath)

	source := "user_explicit"
	if locked {
		source = "user_locked"
	}

	fileHash := ""
	if strings.TrimSpace(filePath) != "" {
		fullPath := strings.TrimSpace(filePath)
		if !filepath.IsAbs(fullPath) && wsPath != "" {
			fullPath = filepath.Join(wsPath, fullPath)
		}
		fileHash = computeFileHash12(fullPath)
	}

	targetThreadID := threadID
	// Preserve existing lock state and verify thread/workspace ownership when updating an existing item.
	if id != "" {
		authTID, existing, ok := o.resolveAuthorizedMemoryTarget(threadID, id)
		if existing != nil && !ok {
			return
		}
		if ok && authTID != "" {
			targetThreadID = authTID
		}
		if existing != nil && !hasLocked {
			locked = existing.Locked
			if locked {
				source = "user_locked"
			}
		}
	}

	_, _ = o.store.UpsertMemoryItem(storage.MemoryItem{
		ID:          id,
		ThreadID:    targetThreadID,
		WorkspaceID: wsID,
		AgentID:     strings.TrimSpace(agentID),
		Slot:        slot,
		Content:     content,
		Source:      source,
		Locked:      locked,
		FilePath:    strings.TrimSpace(filePath),
		FileHash:    fileHash,
	})
	o.broadcastMemoryState(threadID)
}

func (o *Orchestrator) handleMemoryDelete(threadID, id string) {
	threadID = strings.TrimSpace(threadID)
	id = strings.TrimSpace(id)
	if o.store == nil || threadID == "" || id == "" {
		return
	}
	if targetTID, _, ok := o.resolveAuthorizedMemoryTarget(threadID, id); ok {
		_ = o.store.DeleteMemoryItem(targetTID, id)
	}
	o.broadcastMemoryState(threadID)
}

func (o *Orchestrator) handleMemorySetStatus(threadID, id, status string) {
	threadID = strings.TrimSpace(threadID)
	id = strings.TrimSpace(id)
	if o.store == nil || threadID == "" || id == "" {
		return
	}
	if targetTID, _, ok := o.resolveAuthorizedMemoryTarget(threadID, id); ok {
		_ = o.store.SetMemoryItemStatus(targetTID, id, status)
	}
	o.broadcastMemoryState(threadID)
}

func (o *Orchestrator) handleMemoryToggleLock(threadID, id string, locked bool) {
	threadID = strings.TrimSpace(threadID)
	id = strings.TrimSpace(id)
	if o.store == nil || threadID == "" || id == "" {
		return
	}
	// Update both locked bit and source label (`user_locked` when locked; `user_explicit` when unlocked from `user_locked`).
	_, target, ok := o.resolveAuthorizedMemoryTarget(threadID, id)
	if !ok || target == nil {
		return
	}
	target.Locked = locked
	if locked {
		target.Source = "user_locked"
	} else if target.Source == "user_locked" {
		target.Source = "user_explicit"
	}
	_, _ = o.store.UpsertMemoryItem(*target)
	o.broadcastMemoryState(threadID)
}

func (o *Orchestrator) handleMemoryHandoff(ctx context.Context, threadID, agentID, reason string) {
	threadID = strings.TrimSpace(threadID)
	err := o.PerformContextHandoff(ctx, threadID, strings.TrimSpace(agentID), strings.TrimSpace(reason))
	var items []storage.MemoryItem
	var epochs []storage.SessionEpoch
	if o.store != nil && threadID != "" {
		items = o.listThreadMemoryItems(threadID, false)
		epochs, _ = o.store.ListSessionEpochs(threadID, 50)
	}
	if items == nil {
		items = []storage.MemoryItem{}
	}
	if epochs == nil {
		epochs = []storage.SessionEpoch{}
	}
	health := o.buildThreadHealth(threadID)
	o.sendEnv("memory.handoff.result", threadID, health.AgentID, map[string]any{
		"ok":       err == nil,
		"threadId": threadID,
		"error":    errString(err),
		"state": map[string]any{
			"threadId": threadID,
			"items":    items,
			"epochs":   epochs,
			"health":   health,
		},
	})
}

func (o *Orchestrator) handleMemorySetAutoHandoff(threadID string, enabled bool) {
	threadID = strings.TrimSpace(threadID)
	if o.store == nil || threadID == "" {
		return
	}
	cfg, _ := o.store.GetThreadMemoryConfig(threadID)
	cfg.AutoHandoff = enabled
	_ = o.store.SaveThreadMemoryConfig(cfg)
	o.broadcastMemoryState(threadID)
}
