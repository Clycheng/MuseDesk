package orchestrator

import (
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	maxWorkspaceActiveRules = 30
	maxWorkspaceRuleRunes   = 300
	workspaceRuleSource     = "user_workspace_rule"
)

func resolveWorkspaceRulesScope(rawWS string) (string, string, error) {
	ws := strings.TrimSpace(rawWS)
	if ws == "" || strings.EqualFold(ws, "all") || strings.EqualFold(ws, storage.LegacySharedWSID) {
		return "", "", fmt.Errorf("请先选择具体空间（不支持全部分组或共享标识）")
	}
	if strings.ContainsAny(ws, "/\\\x00\r\n") || strings.Contains(ws, "..") {
		return "", "", fmt.Errorf("空间标识不合法")
	}
	styleTID := storage.WorkspaceStyleThreadID(ws)
	if styleTID == "" {
		return "", "", fmt.Errorf("当前空间不支持写入空间级规矩")
	}
	return ws, styleTID, nil
}

func (o *Orchestrator) listWorkspaceRulesLockedFree(wsID, styleTID string) []storage.MemoryItem {
	if o.store == nil || styleTID == "" {
		return []storage.MemoryItem{}
	}
	raw, err := o.store.ListMemoryItems(styleTID)
	if err != nil || len(raw) == 0 {
		return []storage.MemoryItem{}
	}
	out := make([]storage.MemoryItem, 0, len(raw))
	for _, it := range raw {
		if strings.TrimSpace(it.WorkspaceID) != wsID {
			continue
		}
		if it.Slot != "constraint" {
			continue
		}
		out = append(out, it)
	}
	return out
}

func countActiveRulesExcluding(items []storage.MemoryItem, excludeID, normContent string) int {
	n := 0
	for _, it := range items {
		if storage.NormalizeMemoryStatus(it.Status) != storage.MemoryStatusActive {
			continue
		}
		if excludeID != "" && it.ID == excludeID {
			continue
		}
		if normContent != "" && strings.EqualFold(strings.TrimSpace(it.Content), normContent) {
			continue
		}
		n++
	}
	return n
}

func (o *Orchestrator) handleWorkspaceRulesList(body map[string]any) {
	rawWS, _ := body["workspaceId"].(string)
	wsID, styleTID, err := resolveWorkspaceRulesScope(rawWS)
	if err != nil {
		o.sendEnv("workspace.rules.list.result", "", "", map[string]any{
			"ok": false, "workspaceId": strings.TrimSpace(rawWS), "items": []storage.MemoryItem{}, "error": err.Error(),
		})
		return
	}
	items := o.listWorkspaceRulesLockedFree(wsID, styleTID)
	o.sendEnv("workspace.rules.list.result", "", "", map[string]any{
		"ok": true, "workspaceId": wsID, "items": items,
	})
}

func (o *Orchestrator) handleWorkspaceRulesUpsert(body map[string]any) {
	rawWS, _ := body["workspaceId"].(string)
	wsID, styleTID, err := resolveWorkspaceRulesScope(rawWS)
	if err != nil {
		o.sendEnv("workspace.rules.upsert.result", "", "", map[string]any{
			"ok": false, "workspaceId": strings.TrimSpace(rawWS), "items": []storage.MemoryItem{}, "error": err.Error(),
		})
		return
	}
	if o.store == nil {
		o.sendEnv("workspace.rules.upsert.result", "", "", map[string]any{
			"ok": false, "workspaceId": wsID, "items": []storage.MemoryItem{}, "error": "本地存储未就绪",
		})
		return
	}
	id := strings.TrimSpace(stringField(body, "id"))
	content := strings.TrimSpace(stringField(body, "content"))
	if content == "" {
		o.sendEnv("workspace.rules.upsert.result", "", "", map[string]any{
			"ok": false, "workspaceId": wsID, "items": o.listWorkspaceRulesLockedFree(wsID, styleTID), "error": "规矩内容不能为空",
		})
		return
	}
	if utf8.RuneCountInString(content) > maxWorkspaceRuleRunes {
		o.sendEnv("workspace.rules.upsert.result", "", "", map[string]any{
			"ok": false, "workspaceId": wsID, "items": o.listWorkspaceRulesLockedFree(wsID, styleTID),
			"error": fmt.Sprintf("单条规矩不能超过 %d 字", maxWorkspaceRuleRunes),
		})
		return
	}

	locked := true
	if v, hasLocked := body["locked"].(bool); hasLocked {
		locked = v
	}

	existingItems := o.listWorkspaceRulesLockedFree(wsID, styleTID)
	status := storage.MemoryStatusActive
	if id != "" {
		existing, _ := o.store.GetMemoryItemByID(id)
		if existing == nil || existing.ThreadID != styleTID || strings.TrimSpace(existing.WorkspaceID) != wsID {
			o.sendEnv("workspace.rules.upsert.result", "", "", map[string]any{
				"ok": false, "workspaceId": wsID, "items": existingItems, "error": "无权修改其他空间的规矩或目标不存在",
			})
			return
		}
		status = storage.NormalizeMemoryStatus(existing.Status)
		if _, hasLocked := body["locked"].(bool); !hasLocked {
			locked = existing.Locked
		}
	}

	if status == storage.MemoryStatusActive && countActiveRulesExcluding(existingItems, id, content) >= maxWorkspaceActiveRules {
		o.sendEnv("workspace.rules.upsert.result", "", "", map[string]any{
			"ok": false, "workspaceId": wsID, "items": existingItems,
			"error": fmt.Sprintf("当前空间最多保留 %d 条活跃规矩，请先停用或删除部分旧规矩", maxWorkspaceActiveRules),
		})
		return
	}

	saved, uerr := o.store.UpsertMemoryItem(storage.MemoryItem{
		ID:          id,
		ThreadID:    styleTID,
		WorkspaceID: wsID,
		Slot:        "constraint",
		Content:     content,
		Source:      workspaceRuleSource,
		Locked:      locked,
		Status:      status,
	})
	if uerr != nil {
		o.sendEnv("workspace.rules.upsert.result", "", "", map[string]any{
			"ok": false, "workspaceId": wsID, "items": existingItems, "error": uerr.Error(),
		})
		return
	}
	updatedItems := o.listWorkspaceRulesLockedFree(wsID, styleTID)
	o.sendEnv("workspace.rules.upsert.result", "", "", map[string]any{
		"ok": true, "workspaceId": wsID, "item": saved, "items": updatedItems,
	})
}

func (o *Orchestrator) handleWorkspaceRulesSetStatus(body map[string]any) {
	rawWS, _ := body["workspaceId"].(string)
	wsID, styleTID, err := resolveWorkspaceRulesScope(rawWS)
	if err != nil {
		o.sendEnv("workspace.rules.setStatus.result", "", "", map[string]any{
			"ok": false, "workspaceId": strings.TrimSpace(rawWS), "items": []storage.MemoryItem{}, "error": err.Error(),
		})
		return
	}
	id := strings.TrimSpace(stringField(body, "id"))
	rawStatus := strings.ToLower(strings.TrimSpace(stringField(body, "status")))
	if o.store == nil || id == "" || (rawStatus != storage.MemoryStatusActive && rawStatus != storage.MemoryStatusArchived) {
		o.sendEnv("workspace.rules.setStatus.result", "", "", map[string]any{
			"ok": false, "workspaceId": wsID, "items": o.listWorkspaceRulesLockedFree(wsID, styleTID), "error": "参数无效（status 仅支持 active 或 archived）",
		})
		return
	}
	existingItems := o.listWorkspaceRulesLockedFree(wsID, styleTID)
	existing, _ := o.store.GetMemoryItemByID(id)
	if existing == nil || existing.ThreadID != styleTID || strings.TrimSpace(existing.WorkspaceID) != wsID {
		o.sendEnv("workspace.rules.setStatus.result", "", "", map[string]any{
			"ok": false, "workspaceId": wsID, "items": existingItems, "error": "无权操作其他空间的规矩或目标不存在",
		})
		return
	}
	if rawStatus == storage.MemoryStatusActive && storage.NormalizeMemoryStatus(existing.Status) != storage.MemoryStatusActive {
		if countActiveRulesExcluding(existingItems, id, "") >= maxWorkspaceActiveRules {
			o.sendEnv("workspace.rules.setStatus.result", "", "", map[string]any{
				"ok": false, "workspaceId": wsID, "items": existingItems,
				"error": fmt.Sprintf("当前空间已有 %d 条活跃规矩，请先停用部分旧规矩再启用", maxWorkspaceActiveRules),
			})
			return
		}
	}
	if serr := o.store.SetMemoryItemStatus(styleTID, id, rawStatus); serr != nil {
		o.sendEnv("workspace.rules.setStatus.result", "", "", map[string]any{
			"ok": false, "workspaceId": wsID, "items": existingItems, "error": serr.Error(),
		})
		return
	}
	o.sendEnv("workspace.rules.setStatus.result", "", "", map[string]any{
		"ok": true, "workspaceId": wsID, "items": o.listWorkspaceRulesLockedFree(wsID, styleTID),
	})
}

func (o *Orchestrator) handleWorkspaceRulesDelete(body map[string]any) {
	rawWS, _ := body["workspaceId"].(string)
	wsID, styleTID, err := resolveWorkspaceRulesScope(rawWS)
	if err != nil {
		o.sendEnv("workspace.rules.delete.result", "", "", map[string]any{
			"ok": false, "workspaceId": strings.TrimSpace(rawWS), "items": []storage.MemoryItem{}, "error": err.Error(),
		})
		return
	}
	id := strings.TrimSpace(stringField(body, "id"))
	existingItems := o.listWorkspaceRulesLockedFree(wsID, styleTID)
	if o.store == nil || id == "" {
		o.sendEnv("workspace.rules.delete.result", "", "", map[string]any{
			"ok": false, "workspaceId": wsID, "items": existingItems, "error": "缺少规则 ID",
		})
		return
	}
	existing, _ := o.store.GetMemoryItemByID(id)
	if existing == nil || existing.ThreadID != styleTID || strings.TrimSpace(existing.WorkspaceID) != wsID {
		o.sendEnv("workspace.rules.delete.result", "", "", map[string]any{
			"ok": false, "workspaceId": wsID, "items": existingItems, "error": "无权删除其他空间的规矩或目标不存在",
		})
		return
	}
	if derr := o.store.DeleteMemoryItem(styleTID, id); derr != nil {
		o.sendEnv("workspace.rules.delete.result", "", "", map[string]any{
			"ok": false, "workspaceId": wsID, "items": existingItems, "error": derr.Error(),
		})
		return
	}
	o.sendEnv("workspace.rules.delete.result", "", "", map[string]any{
		"ok": true, "workspaceId": wsID, "items": o.listWorkspaceRulesLockedFree(wsID, styleTID),
	})
}
