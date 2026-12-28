package orchestrator

import (
	"context"
	"encoding/json"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) handleIncomingAutonomousOrg(ctx context.Context, env protocol.Envelope) bool {
	switch env.Type {
	case "eval.start":
		o.handleWSEvalStart(ctx, env)
	case "eval.list":
		o.handleWSEvalList(env)
	case "eval.get":
		o.handleWSEvalGet(env)
	case "draft.create":
		o.handleWSDraftCreate(env)
	case "draft.list":
		o.handleWSDraftList(env)
	case "draft.approve":
		o.handleWSDraftApprove(ctx, env)
	case "draft.reject":
		o.handleWSDraftReject(env)
	case "task.list":
		o.handleWSTaskList(env)
	case "task.upsert":
		o.handleWSTaskUpsert(env)
	case "factpack.get":
		o.handleWSFactPackGet(env)
	case "org.whitelist.set":
		o.handleWSOrgWhitelistSet(env)
	case "org.whitelist.list":
		o.handleWSOrgWhitelistList(env)
	default:
		return false
	}
	return true
}

func (o *Orchestrator) handleWSEvalStart(ctx context.Context, env protocol.Envelope) {
	wsID, _ := env.Body["workspaceId"].(string)
	topic, _ := env.Body["topic"].(string)
	tid := resolveEnvelopeThreadID(env)
	pref := parseStringListBody(env.Body["preferredAgentIds"])
	o.spawnBG(func() {
		runCtx, cancel := o.withBaseContext(ctx)
		defer cancel()
		res, err := o.StartEvalRun(runCtx, EvalStartRequest{
			WorkspaceID:       wsID,
			ThreadID:          tid,
			Topic:             topic,
			PreferredAgentIDs: pref,
		})
		o.sendEnv("eval.start.result", tid, "", map[string]any{
			"ok":      err == nil,
			"evalRun": res,
			"error":   errString(err),
		})
	})
}

func (o *Orchestrator) handleWSEvalList(env protocol.Envelope) {
	wsID, _ := env.Body["workspaceId"].(string)
	limit := 50
	if f, ok := env.Body["limit"].(float64); ok && int(f) > 0 {
		limit = int(f)
	}
	o.spawnBG(func() {
		if o.store == nil {
			o.sendEnv("eval.list.result", "", "", map[string]any{"ok": false, "error": "store unavailable"})
			return
		}
		runs, err := o.store.ListEvalRuns(wsID, limit)
		o.sendEnv("eval.list.result", "", "", map[string]any{
			"ok":          err == nil,
			"workspaceId": storage.NormalizeWorkspaceScope(wsID),
			"evalRuns":    runs,
			"error":       errString(err),
		})
	})
}

func (o *Orchestrator) handleWSEvalGet(env protocol.Envelope) {
	evalRunID, _ := env.Body["evalRunId"].(string)
	wsID, _ := env.Body["workspaceId"].(string)
	o.spawnBG(func() {
		if o.store == nil {
			o.sendEnv("eval.get.result", "", "", map[string]any{"ok": false, "error": "store unavailable"})
			return
		}
		run, err := o.GetEvalRunWithOpinions(evalRunID, wsID)
		o.sendEnv("eval.get.result", "", "", map[string]any{
			"ok":      err == nil && run != nil,
			"evalRun": run,
			"error":   errString(err),
		})
	})
}

func (o *Orchestrator) handleWSDraftCreate(env protocol.Envelope) {
	raw, err := json.Marshal(env.Body)
	if err != nil {
		o.sendEnv("draft.create.result", "", "", map[string]any{"ok": false, "error": err.Error()})
		return
	}
	var req CreateDraftPlanRequest
	if err := json.Unmarshal(raw, &req); err != nil {
		o.sendEnv("draft.create.result", "", "", map[string]any{"ok": false, "error": err.Error()})
		return
	}
	if req.SourceThreadID == "" {
		req.SourceThreadID = resolveEnvelopeThreadID(env)
	}
	o.spawnBG(func() {
		draft, cerr := o.CreateDraftPlan(req)
		o.sendEnv("draft.create.result", req.SourceThreadID, "", map[string]any{
			"ok":    cerr == nil,
			"draft": draft,
			"error": errString(cerr),
		})
	})
}

func (o *Orchestrator) handleWSDraftList(env protocol.Envelope) {
	wsID, _ := env.Body["workspaceId"].(string)
	status, _ := env.Body["status"].(string)
	limit := 50
	if f, ok := env.Body["limit"].(float64); ok && int(f) > 0 {
		limit = int(f)
	}
	o.spawnBG(func() {
		if o.store == nil {
			o.sendEnv("draft.list.result", "", "", map[string]any{"ok": false, "error": "store unavailable"})
			return
		}
		drafts, err := o.store.ListDraftPlans(wsID, status, limit)
		o.sendEnv("draft.list.result", "", "", map[string]any{
			"ok":          err == nil,
			"workspaceId": storage.NormalizeWorkspaceScope(wsID),
			"drafts":      drafts,
			"error":       errString(err),
		})
	})
}

func (o *Orchestrator) handleWSDraftApprove(ctx context.Context, env protocol.Envelope) {
	draftID, _ := env.Body["draftId"].(string)
	wsID, _ := env.Body["workspaceId"].(string)
	payloadHash, _ := env.Body["payloadHash"].(string)
	ownerNote, _ := env.Body["ownerNote"].(string)
	o.spawnBG(func() {
		runCtx, cancel := o.withBaseContext(ctx)
		defer cancel()
		res, err := o.ApproveDraftPlan(runCtx, ApproveDraftPlanRequest{
			DraftID:     draftID,
			WorkspaceID: wsID,
			PayloadHash: payloadHash,
			OwnerNote:   ownerNote,
		})
		o.sendEnv("draft.approve.result", "", "", map[string]any{
			"ok":     err == nil,
			"result": res,
			"error":  errString(err),
		})
	})
}

func (o *Orchestrator) handleWSDraftReject(env protocol.Envelope) {
	draftID, _ := env.Body["draftId"].(string)
	wsID, _ := env.Body["workspaceId"].(string)
	ownerNote, _ := env.Body["ownerNote"].(string)
	o.spawnBG(func() {
		err := o.RejectDraftPlan(draftID, wsID, ownerNote)
		o.sendEnv("draft.reject.result", "", "", map[string]any{
			"ok":      err == nil,
			"draftId": strings.TrimSpace(draftID),
			"error":   errString(err),
		})
	})
}

func (o *Orchestrator) handleWSTaskList(env protocol.Envelope) {
	wsID, _ := env.Body["workspaceId"].(string)
	status, _ := env.Body["status"].(string)
	limit := 100
	if f, ok := env.Body["limit"].(float64); ok && int(f) > 0 {
		limit = int(f)
	}
	o.spawnBG(func() {
		if o.store == nil {
			o.sendEnv("task.list.result", "", "", map[string]any{"ok": false, "error": "store unavailable"})
			return
		}
		tasks, err := o.ListTaskRuns(wsID, status, limit)
		o.sendEnv("task.list.result", "", "", map[string]any{
			"ok":          err == nil,
			"workspaceId": storage.NormalizeWorkspaceScope(wsID),
			"tasks":       tasks,
			"error":       errString(err),
		})
	})
}

func (o *Orchestrator) handleWSTaskUpsert(env protocol.Envelope) {
	raw, err := json.Marshal(env.Body)
	if err != nil {
		o.sendEnv("task.upsert.result", "", "", map[string]any{"ok": false, "error": err.Error()})
		return
	}
	var row storage.TaskRunRow
	if err := json.Unmarshal(raw, &row); err != nil {
		o.sendEnv("task.upsert.result", "", "", map[string]any{"ok": false, "error": err.Error()})
		return
	}
	if row.ThreadID == "" {
		row.ThreadID = resolveEnvelopeThreadID(env)
	}
	o.spawnBG(func() {
		saved, uerr := o.UpsertTaskRun(row)
		o.sendEnv("task.upsert.result", row.ThreadID, "", map[string]any{
			"ok":    uerr == nil,
			"task":  saved,
			"error": errString(uerr),
		})
	})
}

func (o *Orchestrator) handleWSFactPackGet(env protocol.Envelope) {
	wsID, _ := env.Body["workspaceId"].(string)
	reqID, _ := env.Body["requestId"].(string)
	o.spawnBG(func() {
		pack, err := o.BuildWorkspaceFactPack(wsID)
		o.sendEnv("factpack.result", "", "", map[string]any{
			"ok":        err == nil,
			"requestId": strings.TrimSpace(reqID),
			"factPack":  pack,
			"error":     errString(err),
		})
	})
}

func (o *Orchestrator) handleWSOrgWhitelistSet(env protocol.Envelope) {
	wsID, _ := env.Body["workspaceId"].(string)
	srcID, _ := env.Body["sourceThreadId"].(string)
	dstID, _ := env.Body["targetThreadId"].(string)
	allow, _ := env.Body["allow"].(bool)
	o.spawnBG(func() {
		err := o.SetOrgRelayWhitelist(wsID, srcID, dstID, allow)
		o.sendEnv("org.whitelist.set.result", "", "", map[string]any{
			"ok":    err == nil,
			"error": errString(err),
		})
	})
}

func (o *Orchestrator) handleWSOrgWhitelistList(env protocol.Envelope) {
	wsID, _ := env.Body["workspaceId"].(string)
	o.spawnBG(func() {
		if o.store == nil {
			o.sendEnv("org.whitelist.list.result", "", "", map[string]any{"ok": false, "error": "store unavailable"})
			return
		}
		rules, err := o.ListOrgRelayWhitelist(wsID)
		o.sendEnv("org.whitelist.list.result", "", "", map[string]any{
			"ok":          err == nil,
			"workspaceId": storage.NormalizeWorkspaceScope(wsID),
			"rules":       rules,
			"error":       errString(err),
		})
	})
}
