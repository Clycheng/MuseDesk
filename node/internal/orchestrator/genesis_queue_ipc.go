package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) resolveAuthorizedGenesisScopePath(
	callerScopeID, reqWorkspaceID string,
	wsByID map[string]storage.WorkspaceRow,
) (wsScope, wsPath string, statusCode int, status, detail string) {
	wsScope = callerScopeID
	if reqWS := strings.TrimSpace(reqWorkspaceID); reqWS != "" {
		reqScope := storage.NormalizeWorkspaceScope(reqWS)
		if reqScope != callerScopeID {
			return "", "", http.StatusForbidden, "blocked_cross_workspace",
				fmt.Sprintf("cross-workspace genesis denied: caller scope %q cannot target %q", callerScopeID, reqScope)
		}
		wsScope = reqScope
	}
	if wsScope == "" {
		return "", "", http.StatusForbidden, "blocked_cross_workspace", "unresolved caller workspace scope"
	}
	if wsScope == storage.GeneralWorkspaceID {
		authRoot, _ := o.resolveAuthoritativeDraftRoots(wsScope)
		return wsScope, authRoot, 0, "", ""
	}
	if row, ok := wsByID[wsScope]; ok && strings.TrimSpace(row.RootPath) != "" {
		validated, err := o.validateAdminWorkspacePath(row.RootPath)
		if err != nil {
			return "", "", http.StatusForbidden, "blocked_unsafe_path", err.Error()
		}
		return wsScope, validated, 0, "", ""
	}
	if strings.HasPrefix(wsScope, "path:") {
		rawPath := strings.TrimPrefix(wsScope, "path:")
		validated, err := o.validateAdminWorkspacePath(rawPath)
		if err != nil {
			return "", "", http.StatusForbidden, "blocked_unsafe_path", err.Error()
		}
		return wsScope, validated, 0, "", ""
	}
	return "", "", http.StatusBadRequest, "invalid_workspace", fmt.Sprintf("workspace %q is not registered", wsScope)
}

func (o *Orchestrator) verifyAdminGenesisCaller(
	callerThreadID, callerAgentID, reqWorkspaceID string,
	requireUserTurn bool,
) (callerName, wsScope, wsPath string, statusCode int, status, detail string) {
	tid := strings.TrimSpace(callerThreadID)
	aid := strings.TrimSpace(callerAgentID)
	if tid == "" || aid == "" {
		return "", "", "", http.StatusForbidden, "blocked_not_admin", "caller identity is missing"
	}
	_, wsByID, wsByPath := o.loadAdminWorkspaceMaps()
	o.mu.Lock()
	ag, th := o.agents[aid], o.threads[tid]
	isAdmin := ag != nil && ag.IsPlatformAdmin
	var callerWSID, callerWSPath string
	if ag != nil {
		callerName, callerWSPath = ag.Name, strings.TrimSpace(ag.WorkspacePath)
	}
	if th != nil {
		callerWSID = strings.TrimSpace(th.WorkspaceID)
		if strings.TrimSpace(th.WorkspacePath) != "" {
			callerWSPath = strings.TrimSpace(th.WorkspacePath)
		}
	}
	turn := o.activeTurns[sessionKey(tid, aid)]
	turnVoiceOrigin := turn != nil && turn.VoiceOrigin
	turnMemberOrigin := turn != nil && turn.MemberOrigin
	o.mu.Unlock()

	if !isAdmin && o.store != nil {
		if ok, err := o.store.IsAgentPlatformAdmin(aid); err == nil && ok {
			isAdmin = true
		}
	}
	if !isAdmin {
		return callerName, "", "", http.StatusForbidden, "blocked_not_admin", "caller is not an authorized platform admin"
	}
	if turnMemberOrigin {
		return callerName, "", "", http.StatusForbidden, "blocked_member_origin", "platform admin genesis is strictly forbidden on team collaborator turns"
	}
	if requireUserTurn {
		if turn == nil || turn.TriggerMode != "user" || turn.HopCount > 0 || turn.GroupRelayHop > 0 {
			return callerName, "", "", http.StatusForbidden, "blocked_relayed_turn",
				"batch genesis requires an active direct user turn (relayed/system turns are blocked)"
		}
		if turnVoiceOrigin {
			return callerName, "", "", http.StatusForbidden, "blocked_voice_requires_confirmation",
				"batch genesis is blocked on voice-originated turns; use musedesk_admin_apply_plan to request explicit click confirmation"
		}
		o.mu.Lock()
		if curTurn := o.activeTurns[sessionKey(tid, aid)]; curTurn != nil && curTurn.AdminPlanApplied >= AdminMaxAppliedPerTurn {
			o.mu.Unlock()
			return callerName, "", "", http.StatusTooManyRequests, "blocked_rate_limit",
				"per-turn admin mutation limit already reached"
		}
		o.mu.Unlock()
	}

	callerScopeID, _, _ := o.workspaceDisplayInfo(callerWSID, callerWSPath, wsByID, wsByPath)
	wsScope, wsPath, statusCode, status, detail = o.resolveAuthorizedGenesisScopePath(callerScopeID, reqWorkspaceID, wsByID)
	if statusCode != 0 {
		return callerName, "", "", statusCode, status, detail
	}
	return callerName, wsScope, wsPath, 0, "", ""
}

func (o *Orchestrator) handleIPCAdminGenesisBatch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeIPCJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 256*1024)
	defer func() { _ = r.Body.Close() }()

	rawBody, err := io.ReadAll(r.Body)
	if err != nil {
		writeIPCJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "status": "invalid_request", "message": err.Error()})
		return
	}
	var rawObj any
	if err := json.Unmarshal(rawBody, &rawObj); err == nil {
		if blockedStatus, detail := scanRawAdminPlanForbiddenKeys(rawObj); blockedStatus != "" {
			writeIPCJSON(w, http.StatusForbidden, map[string]any{"ok": false, "status": blockedStatus, "message": detail})
			return
		}
	}
	var env struct {
		CallerThreadID string                   `json:"callerThreadId"`
		CallerAgentID  string                   `json:"callerAgentId"`
		Payload        AdminGenesisBatchRequest `json:"payload"`
	}
	if err := json.Unmarshal(rawBody, &env); err != nil {
		writeIPCJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "status": "invalid_request", "message": err.Error()})
		return
	}
	callerName, wsScope, wsPath, code, status, detail := o.verifyAdminGenesisCaller(env.CallerThreadID, env.CallerAgentID, env.Payload.WorkspaceID, true)
	if code != 0 {
		o.appendAdminAudit(strings.TrimSpace(env.CallerAgentID), callerName, strings.TrimSpace(env.CallerThreadID), "genesis_batch", "batch forge blocked", status, nil, detail)
		writeIPCJSON(w, code, map[string]any{"ok": false, "status": status, "message": detail})
		return
	}
	req := env.Payload
	req.WorkspaceID = wsScope
	req.WorkspacePath = wsPath
	req.CallerAgentID = strings.TrimSpace(env.CallerAgentID)
	req.CallerThreadID = strings.TrimSpace(env.CallerThreadID)

	job, err := o.EnqueueAdminGenesisBatch(context.Background(), req)
	if err != nil {
		o.appendAdminAudit(req.CallerAgentID, callerName, req.CallerThreadID, "genesis_batch", "batch forge rejected", "invalid_request", nil, err.Error())
		writeIPCJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "status": "invalid_request", "message": err.Error()})
		return
	}
	o.mu.Lock()
	if curTurn := o.activeTurns[sessionKey(req.CallerThreadID, req.CallerAgentID)]; curTurn != nil {
		curTurn.AdminPlanApplied++
	}
	o.mu.Unlock()
	auditID := o.appendAdminAudit(req.CallerAgentID, callerName, req.CallerThreadID, "genesis_batch", "batch forge queued", "queued", map[string]any{
		"jobId": job.JobID, "workspaceId": job.WorkspaceID, "total": job.Total,
	}, "")
	writeIPCJSON(w, http.StatusOK, map[string]any{"ok": true, "status": job.Status, "auditId": auditID, "job": job})
}

func (o *Orchestrator) handleIPCAdminGenesisStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeIPCJSON(w, http.StatusMethodNotAllowed, map[string]any{"ok": false, "error": "method not allowed"})
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 32*1024)
	defer func() { _ = r.Body.Close() }()

	var env struct {
		CallerThreadID string `json:"callerThreadId"`
		CallerAgentID  string `json:"callerAgentId"`
		Payload        struct {
			JobID       string `json:"jobId"`
			WorkspaceID string `json:"workspaceId,omitempty"`
		} `json:"payload"`
	}
	if err := json.NewDecoder(r.Body).Decode(&env); err != nil {
		writeIPCJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "status": "invalid_request", "message": err.Error()})
		return
	}
	_, wsScope, _, code, status, detail := o.verifyAdminGenesisCaller(env.CallerThreadID, env.CallerAgentID, env.Payload.WorkspaceID, false)
	if code != 0 {
		writeIPCJSON(w, code, map[string]any{"ok": false, "status": status, "message": detail})
		return
	}
	job, ok := o.GetAdminGenesisJobStatus(strings.TrimSpace(env.Payload.JobID), wsScope)
	if !ok {
		writeIPCJSON(w, http.StatusNotFound, map[string]any{"ok": false, "status": "not_found", "message": "genesis batch job not found in this workspace"})
		return
	}
	writeIPCJSON(w, http.StatusOK, map[string]any{"ok": true, "status": job.Status, "job": job})
}
