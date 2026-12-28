package orchestrator

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"

	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) resolveAdminGenesisWorkspacePath(wsScope, fallback string) string {
	if wsScope == storage.GeneralWorkspaceID {
		authRoot, _ := o.resolveAuthoritativeDraftRoots(wsScope)
		return authRoot
	}
	if o.store != nil {
		if rows, err := o.store.ListWorkspaces(); err == nil {
			for _, row := range rows {
				if row.ID == wsScope {
					return row.RootPath
				}
			}
		}
	}
	if strings.TrimSpace(fallback) != "" {
		return fallback
	}
	return o.defaultWorkspace
}

func (o *Orchestrator) verifyAdminCallerAndScope(callerThreadID, callerAgentID, reqWorkspaceID string) (callerName, wsScope, wsPath string, statusCode int, status, detail string) {
	tid := strings.TrimSpace(callerThreadID)
	aid := strings.TrimSpace(callerAgentID)
	if tid == "" || aid == "" {
		return "", "", "", http.StatusForbidden, "blocked_not_admin", "caller identity is missing"
	}
	o.mu.Lock()
	ag, th := o.agents[aid], o.threads[tid]
	isAdmin := ag != nil && ag.IsPlatformAdmin
	var callerWSID string
	if ag != nil {
		callerName, wsPath = ag.Name, strings.TrimSpace(ag.WorkspacePath)
	}
	if th != nil {
		callerWSID = strings.TrimSpace(th.WorkspaceID)
		if wsPath == "" {
			wsPath = strings.TrimSpace(th.WorkspacePath)
		}
	}
	o.mu.Unlock()
	if !isAdmin && o.store != nil {
		if ok, err := o.store.IsAgentPlatformAdmin(aid); err == nil && ok {
			isAdmin = true
		}
	}
	if !isAdmin {
		return callerName, "", "", http.StatusForbidden, "blocked_not_admin", "caller is not an authorized platform admin"
	}

	wsScope = storage.NormalizeWorkspaceScope(callerWSID)
	if reqWS := strings.TrimSpace(reqWorkspaceID); reqWS != "" {
		reqScope := storage.NormalizeWorkspaceScope(reqWS)
		if reqScope != wsScope && wsScope != storage.GeneralWorkspaceID {
			return callerName, "", "", http.StatusForbidden, "blocked_cross_workspace", "cannot target another workspace from a scoped thread"
		}
		wsScope = reqScope
	}
	return callerName, wsScope, o.resolveAdminGenesisWorkspacePath(wsScope, wsPath), 0, "", ""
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
	var env struct {
		CallerThreadID string                   `json:"callerThreadId"`
		CallerAgentID  string                   `json:"callerAgentId"`
		Payload        AdminGenesisBatchRequest `json:"payload"`
	}
	if err := json.Unmarshal(rawBody, &env); err != nil {
		writeIPCJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "status": "invalid_request", "message": err.Error()})
		return
	}
	callerName, wsScope, wsPath, code, status, detail := o.verifyAdminCallerAndScope(env.CallerThreadID, env.CallerAgentID, env.Payload.WorkspaceID)
	if code != 0 {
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
	_, wsScope, _, code, status, detail := o.verifyAdminCallerAndScope(env.CallerThreadID, env.CallerAgentID, env.Payload.WorkspaceID)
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
