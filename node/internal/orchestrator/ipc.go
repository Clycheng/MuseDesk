package orchestrator

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type localIPCServer struct {
	network  string
	addr     string
	token    string
	metaPath string
	sockPath string
	listener net.Listener
	srv      *http.Server
}

type ipcMetadataDisk struct {
	Network string `json:"network"`
	Addr    string `json:"addr"`
	Token   string `json:"token"`
}

func randomHexToken(numBytes int) string {
	b := make([]byte, numBytes)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func writeIPCMetadataAtomic(path string, meta ipcMetadataDisk) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	raw, err := json.Marshal(meta)
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".node-ipc-*.tmp")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	cleanup := func() {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
	}
	if err := tmp.Chmod(0o600); err != nil {
		cleanup()
		return err
	}
	if _, err := tmp.Write(raw); err != nil {
		cleanup()
		return err
	}
	if err := tmp.Sync(); err != nil {
		cleanup()
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return nil
}

// StartIPC starts the local 0600 IPC HTTP bridge used by musedesk-node mcp-memory subprocesses
// to call musedesk_list_targets and musedesk_send_message with Bearer token authentication.
func (o *Orchestrator) StartIPC() error {
	o.mu.Lock()
	if o.ipcSrv != nil {
		o.mu.Unlock()
		return nil
	}
	dataDir := o.dataDir
	o.mu.Unlock()

	ln, network, addr, err := listenLocalIPC(dataDir)
	if err != nil {
		return err
	}
	token := randomHexToken(32)
	metaPath := filepath.Join(dataDir, "node-ipc.json")
	if err := writeIPCMetadataAtomic(metaPath, ipcMetadataDisk{
		Network: network,
		Addr:    addr,
		Token:   token,
	}); err != nil {
		_ = ln.Close()
		if network == "unix" {
			_ = os.Remove(addr)
		}
		return err
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/internal/a2a/targets", o.withIPCAuth(token, o.handleIPCTargets))
	mux.HandleFunc("/internal/a2a/send", o.withIPCAuth(token, o.handleIPCSend))
	mux.HandleFunc("/internal/workflow/update", o.withIPCAuth(token, o.handleIPCWorkflowUpdate))
	mux.HandleFunc("/internal/admin/status", o.withIPCAuth(token, o.handleIPCAdminStatus))
	mux.HandleFunc("/internal/admin/resources", o.withIPCAuth(token, o.handleIPCAdminResources))
	mux.HandleFunc("/internal/admin/apply-plan", o.withIPCAuth(token, o.handleIPCAdminApplyPlan))
	mux.HandleFunc("/internal/admin/genesis-batch", o.withIPCAuth(token, o.handleIPCAdminGenesisBatch))
	mux.HandleFunc("/internal/admin/genesis-status", o.withIPCAuth(token, o.handleIPCAdminGenesisStatus))

	srv := &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
	}
	sockPath := ""
	if network == "unix" {
		sockPath = addr
	}
	ipc := &localIPCServer{
		network:  network,
		addr:     addr,
		token:    token,
		metaPath: metaPath,
		sockPath: sockPath,
		listener: ln,
		srv:      srv,
	}

	o.mu.Lock()
	if o.ipcSrv != nil {
		o.mu.Unlock()
		_ = ln.Close()
		if sockPath != "" {
			_ = os.Remove(sockPath)
		}
		return nil
	}
	o.ipcSrv = ipc
	o.mu.Unlock()

	go func() {
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) && !errors.Is(err, net.ErrClosed) {
			// Server closed normally during shutdown or test cleanup.
		}
	}()
	return nil
}

// StopIPC shuts down the local IPC bridge and removes its socket and metadata files.
func (o *Orchestrator) StopIPC() {
	o.mu.Lock()
	ipc := o.ipcSrv
	o.ipcSrv = nil
	o.mu.Unlock()
	if ipc == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	_ = ipc.srv.Shutdown(ctx)
	_ = ipc.listener.Close()
	if ipc.metaPath != "" {
		_ = os.Remove(ipc.metaPath)
	}
	if ipc.sockPath != "" {
		_ = os.Remove(ipc.sockPath)
	}
}

// IPCInfo returns the active IPC transport metadata if StartIPC has been called.
func (o *Orchestrator) IPCInfo() (network, addr, token string, ok bool) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.ipcSrv == nil {
		return "", "", "", false
	}
	return o.ipcSrv.network, o.ipcSrv.addr, o.ipcSrv.token, true
}

func (o *Orchestrator) withIPCAuth(expectedToken string, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		auth := strings.TrimSpace(r.Header.Get("Authorization"))
		const prefix = "Bearer "
		if !strings.HasPrefix(auth, prefix) {
			writeIPCJSON(w, http.StatusUnauthorized, map[string]any{"error": "unauthorized"})
			return
		}
		got := strings.TrimSpace(strings.TrimPrefix(auth, prefix))
		if len(got) != len(expectedToken) || subtle.ConstantTimeCompare([]byte(got), []byte(expectedToken)) != 1 {
			writeIPCJSON(w, http.StatusUnauthorized, map[string]any{"error": "unauthorized"})
			return
		}
		next(w, r)
	}
}

func (o *Orchestrator) handleIPCTargets(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeIPCJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method not allowed"})
		return
	}
	q := r.URL.Query()
	callerThreadID := strings.TrimSpace(q.Get("callerThreadId"))
	callerAgentID := strings.TrimSpace(q.Get("callerAgentId"))
	query := strings.TrimSpace(q.Get("query"))
	includeGroups := true
	if raw := strings.TrimSpace(strings.ToLower(q.Get("includeGroups"))); raw == "false" || raw == "0" {
		includeGroups = false
	}
	targets := o.ListA2ATargets(callerThreadID, callerAgentID, query, includeGroups)
	writeIPCJSON(w, http.StatusOK, map[string]any{"targets": targets})
}

func (o *Orchestrator) handleIPCSend(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeIPCJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method not allowed"})
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 64*1024)
	defer r.Body.Close()

	var req A2ASendRequest
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(&req); err != nil {
		writeIPCJSON(w, http.StatusBadRequest, A2ASendResult{
			OK:      false,
			Status:  "error",
			Message: "invalid request body: " + err.Error(),
		})
		return
	}
	res := o.ExecuteA2ASend(r.Context(), req)
	writeIPCJSON(w, http.StatusOK, res)
}

func (o *Orchestrator) handleIPCWorkflowUpdate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeIPCJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method not allowed"})
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 64*1024)
	defer r.Body.Close()

	var req WorkflowUpdateIPCRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeIPCJSON(w, http.StatusBadRequest, WorkflowUpdateResult{
			OK:      false,
			Code:    "invalid_request",
			Message: "invalid request body: " + err.Error(),
		})
		return
	}
	status, res := o.ExecuteWorkflowUpdate(r.Context(), req)
	writeIPCJSON(w, status, res)
}

func (o *Orchestrator) handleIPCAdminStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeIPCJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method not allowed"})
		return
	}
	callerAgentID := strings.TrimSpace(r.URL.Query().Get("callerAgentId"))
	callerThreadID := strings.TrimSpace(r.URL.Query().Get("callerThreadId"))
	isAdmin := o.IsAgentPlatformAdmin(callerAgentID)
	if isAdmin && o.isActiveTurnMemberOrigin(callerThreadID, callerAgentID) {
		isAdmin = false
	}
	writeIPCJSON(w, http.StatusOK, map[string]any{
		"isPlatformAdmin": isAdmin,
	})
}

func (o *Orchestrator) handleIPCAdminResources(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeIPCJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method not allowed"})
		return
	}
	q := r.URL.Query()
	callerThreadID := strings.TrimSpace(q.Get("callerThreadId"))
	callerAgentID := strings.TrimSpace(q.Get("callerAgentId"))
	query := strings.TrimSpace(q.Get("query"))
	var scopes []string
	if rawScopes := strings.TrimSpace(q.Get("scopes")); rawScopes != "" {
		for _, part := range strings.Split(rawScopes, ",") {
			if s := strings.TrimSpace(part); s != "" {
				scopes = append(scopes, s)
			}
		}
	}
	status, res := o.ListAdminResourcesForThread(callerThreadID, callerAgentID, scopes, query)
	writeIPCJSON(w, status, res)
}

func (o *Orchestrator) handleIPCAdminApplyPlan(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeIPCJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method not allowed"})
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 256*1024)
	defer r.Body.Close()

	rawBody, err := io.ReadAll(r.Body)
	if err != nil {
		writeIPCJSON(w, http.StatusBadRequest, AdminApplyPlanResult{
			OK:      false,
			Status:  "invalid_plan",
			Message: "failed to read request body: " + err.Error(),
		})
		return
	}
	var envelope struct {
		CallerThreadID string          `json:"callerThreadId"`
		CallerAgentID  string          `json:"callerAgentId"`
		Plan           json.RawMessage `json:"plan"`
	}
	if err := json.Unmarshal(rawBody, &envelope); err != nil {
		writeIPCJSON(w, http.StatusBadRequest, AdminApplyPlanResult{
			OK:      false,
			Status:  "invalid_plan",
			Message: "invalid JSON request body",
		})
		return
	}
	// Accept either wrapped {"callerThreadId", "callerAgentId", "plan": {...}} or flat payload
	// where callerThreadId/callerAgentId live alongside plan fields.
	planBytes := rawBody
	if len(envelope.Plan) > 0 && string(envelope.Plan) != "null" {
		planBytes = envelope.Plan
	} else {
		var flat map[string]any
		if json.Unmarshal(rawBody, &flat) == nil && flat != nil {
			delete(flat, "callerThreadId")
			delete(flat, "callerAgentId")
			if stripped, merr := json.Marshal(flat); merr == nil {
				planBytes = stripped
			}
		}
	}
	status, res := o.ExecuteAdminApplyPlan(r.Context(), planBytes, envelope.CallerThreadID, envelope.CallerAgentID)
	writeIPCJSON(w, status, res)
}

func writeIPCJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
