package orchestrator

import (
	"errors"
	"fmt"
	"os"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) handleIncomingEvolutionDrafts(env protocol.Envelope) bool {
	switch env.Type {
	case "evolution.drafts.list", "evolution.lesson.record", "evolution.drafts.approve", "evolution.drafts.dismiss", "evolution.drafts.rollback":
		if isMemberOrigin(env) {
			return true
		}
		targetClientID := resolveActorClientID(env)
		switch env.Type {
		case "evolution.drafts.list":
			o.handleEvolutionDraftsList(targetClientID, strField(env.Body, "workspaceId"))
		case "evolution.lesson.record":
			o.handleEvolutionLessonRecord(targetClientID, env.Body)
		case "evolution.drafts.approve":
			o.handleEvolutionDraftApprove(targetClientID, env.Body)
		case "evolution.drafts.dismiss":
			o.handleEvolutionDraftDismiss(targetClientID, env.Body)
		case "evolution.drafts.rollback":
			o.handleEvolutionDraftRollback(targetClientID, env.Body)
		}
		return true
	default:
		return false
	}
}

func (o *Orchestrator) handleEvolutionDraftsList(targetClientID, rawWorkspaceID string) {
	wsID := resolveEvolutionWS(rawWorkspaceID)
	drafts, pending := []storage.EvolutionDraftRow{}, 0
	if o.store != nil {
		if rows, p, err := o.store.ListEvolutionDrafts(wsID); err == nil {
			drafts, pending = rows, p
		}
	}
	o.sendTargetedEnv(targetClientID, "evolution.drafts.state", "", "", map[string]any{
		"workspaceId": wsID, "pendingCount": pending, "maxPending": storage.EvolutionMaxPendingDrafts, "drafts": drafts,
	})
}

func (o *Orchestrator) sendEvolutionDraftResult(targetClientID, action, wsID string, ok bool, draft *storage.EvolutionDraftRow, errMsg string, extra map[string]any) {
	body := map[string]any{"ok": ok, "action": action, "workspaceId": wsID}
	if draft != nil {
		body["draft"] = draft
	}
	if errMsg != "" {
		body["error"] = errMsg
	}
	for k, v := range extra {
		body[k] = v
	}
	o.sendTargetedEnv(targetClientID, "evolution.drafts.action.result", "", "", body)
	o.handleEvolutionDraftsList(targetClientID, wsID)
}

func (o *Orchestrator) handleEvolutionLessonRecord(targetClientID string, body map[string]any) {
	wsID := resolveEvolutionWS(strField(body, "workspaceId"))
	res, err := o.ingestEvolutionNegativeFeedback(evolutionFeedbackInput{
		WorkspaceID: wsID, SourceKind: strField(body, "sourceKind"), Title: strField(body, "title"),
		TriggerCond: strField(body, "triggerCond"), RootCause: strField(body, "rootCause"),
		CorrectAction: strField(body, "correctAction"), VerifyCmd: strField(body, "verifyCmd"),
		TargetKind: strField(body, "targetKind"),
	})
	if err != nil {
		o.sendEvolutionDraftResult(targetClientID, "record", wsID, false, nil, err.Error(), nil)
		return
	}
	extra := map[string]any{"hitCount": res.HitCount, "thresholdReached": res.ThresholdReached}
	errMsg := ""
	if res.PendingCapReached {
		errMsg = fmt.Sprintf("当前空间待确认草案已达上限（%d 条），请先处理现有草案", storage.EvolutionMaxPendingDrafts)
	}
	o.sendEvolutionDraftResult(targetClientID, "record", wsID, !res.PendingCapReached, res.Draft, errMsg, extra)
}

func (o *Orchestrator) applyEvolutionDraftLocked(wsID string, body map[string]any) (*storage.EvolutionDraftRow, error) {
	draftID := strings.TrimSpace(strField(body, "draftId"))
	draft, err := o.store.GetEvolutionDraft(wsID, draftID)
	if err != nil || draft.Status != storage.EvolutionDraftStatusPending {
		return nil, errors.New("草案不存在或已处理")
	}
	wsRoot, wsName, err := o.resolveEvolutionWorkspaceDir(wsID)
	if err != nil {
		return nil, err
	}
	targetKind := normalizeEvolutionTargetKind(firstNonEmpty(strField(body, "targetKind"), draft.TargetKind))
	targetScope := storage.EvolutionTargetScopeWorkspace
	if strings.TrimSpace(strField(body, "targetScope")) == storage.EvolutionTargetScopeGlobal {
		targetScope = storage.EvolutionTargetScopeGlobal
	}
	slug := strings.TrimSpace(firstNonEmpty(strField(body, "slug"), draft.Slug))
	confirmGlobal, _ := body["confirmGlobalSanitized"].(bool)
	if targetScope == storage.EvolutionTargetScopeGlobal && !confirmGlobal {
		return nil, errors.New("写入全局 Skill 前必须显式勾选脱敏确认")
	}
	targetPath, err := o.resolveSafeEvolutionTargetPath(wsRoot, targetKind, targetScope, slug)
	if err != nil {
		return nil, err
	}
	draftCopy := *draft
	draftCopy.Slug, draftCopy.TargetKind, draftCopy.TargetScope = slug, targetKind, targetScope
	rendered := renderEvolutionSkillMarkdown(draftCopy)
	if targetKind == storage.EvolutionTargetKindAgentsRule {
		rendered = renderEvolutionAgentsBlock(draftCopy)
	}
	if targetScope == storage.EvolutionTargetScopeGlobal {
		if violations := ValidateGlobalEvolutionSanitized(rendered, wsName, wsRoot); len(violations) > 0 {
			return nil, errors.New("全局脱敏校验未通过：" + strings.Join(violations, "；"))
		}
	}
	return o.commitEvolutionDraftWrite(wsID, draft, targetKind, targetScope, slug, targetPath, rendered)
}

func (o *Orchestrator) commitEvolutionDraftWrite(wsID string, draft *storage.EvolutionDraftRow, targetKind, targetScope, slug, targetPath, rendered string) (*storage.EvolutionDraftRow, error) {
	prevBytes, rErr := os.ReadFile(targetPath)
	prevExisted, prevContent, prevHash := false, "", ""
	if rErr == nil {
		prevExisted, prevContent, prevHash = true, string(prevBytes), sha256HexBytes(prevBytes)
	} else if !errors.Is(rErr, os.ErrNotExist) {
		return nil, fmt.Errorf("读取原文件失败：%w", rErr)
	}
	nextContent := rendered
	if targetKind == storage.EvolutionTargetKindAgentsRule {
		nextContent = upsertEvolutionAgentsBlock(prevContent, draft.ID, rendered)
	}
	if err := atomicWriteEvolutionFile(targetPath, []byte(nextContent)); err != nil {
		return nil, fmt.Errorf("落盘失败：%w", err)
	}
	nowMs := o.evoHealth.now().UnixMilli()
	if err := o.store.UpdateEvolutionDraftApplied(wsID, draft.ID, targetKind, targetScope, slug, targetPath, sha256HexBytes([]byte(nextContent)), prevExisted, prevContent, prevHash, nowMs); err != nil {
		if prevExisted {
			_ = atomicWriteEvolutionFile(targetPath, []byte(prevContent))
		} else {
			_ = os.Remove(targetPath)
		}
		return nil, err
	}
	return o.store.GetEvolutionDraft(wsID, draft.ID)
}

func (o *Orchestrator) handleEvolutionDraftApprove(targetClientID string, body map[string]any) {
	wsID := resolveEvolutionWS(strField(body, "workspaceId"))
	o.evoHealth.draftMu.Lock()
	updated, err := o.applyEvolutionDraftLocked(wsID, body)
	o.evoHealth.draftMu.Unlock()
	if err != nil {
		o.sendEvolutionDraftResult(targetClientID, "approve", wsID, false, nil, err.Error(), nil)
		return
	}
	o.sendEvolutionDraftResult(targetClientID, "approve", wsID, true, updated, "", nil)
}

func (o *Orchestrator) handleEvolutionDraftDismiss(targetClientID string, body map[string]any) {
	wsID, draftID := resolveEvolutionWS(strField(body, "workspaceId")), strings.TrimSpace(strField(body, "draftId"))
	if err := o.store.UpdateEvolutionDraftStatus(wsID, draftID, storage.EvolutionDraftStatusPending, storage.EvolutionDraftStatusDismissed, o.evoHealth.now().UnixMilli()); err != nil {
		o.sendEvolutionDraftResult(targetClientID, "dismiss", wsID, false, nil, "草案不存在或不可忽略", nil)
		return
	}
	updated, _ := o.store.GetEvolutionDraft(wsID, draftID)
	o.sendEvolutionDraftResult(targetClientID, "dismiss", wsID, true, updated, "", nil)
}

func (o *Orchestrator) handleEvolutionDraftRollback(targetClientID string, body map[string]any) {
	wsID, draftID := resolveEvolutionWS(strField(body, "workspaceId")), strings.TrimSpace(strField(body, "draftId"))
	o.evoHealth.draftMu.Lock()
	defer o.evoHealth.draftMu.Unlock()
	draft, err := o.store.GetEvolutionDraft(wsID, draftID)
	if err != nil || draft.Status != storage.EvolutionDraftStatusApproved || strings.TrimSpace(draft.AppliedPath) == "" {
		o.sendEvolutionDraftResult(targetClientID, "rollback", wsID, false, nil, "仅已转正草案支持回滚", nil)
		return
	}
	wsRoot, _, err := o.resolveEvolutionWorkspaceDir(wsID)
	if err != nil || !o.isEvolutionRollbackPathAllowed(wsRoot, draft) {
		o.sendEvolutionDraftResult(targetClientID, "rollback", wsID, false, nil, "回滚目标路径超出安全边界", nil)
		return
	}
	if err := revertEvolutionAppliedFile(draft); err != nil {
		o.sendEvolutionDraftResult(targetClientID, "rollback", wsID, false, nil, "原子回滚失败："+err.Error(), nil)
		return
	}
	if err := o.store.UpdateEvolutionDraftStatus(wsID, draft.ID, storage.EvolutionDraftStatusApproved, storage.EvolutionDraftStatusRolledBack, o.evoHealth.now().UnixMilli()); err != nil {
		o.sendEvolutionDraftResult(targetClientID, "rollback", wsID, false, nil, err.Error(), nil)
		return
	}
	updated, _ := o.store.GetEvolutionDraft(wsID, draft.ID)
	o.sendEvolutionDraftResult(targetClientID, "rollback", wsID, true, updated, "", nil)
}
