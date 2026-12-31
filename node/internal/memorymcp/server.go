package memorymcp

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/diagnostics"
	"github.com/musedesk/musedesk/node/internal/harvester"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const mcpProtocolVersion = "2024-11-05"

// Server implements a zero-LLM-cost local MCP stdio server exposing MuseDesk's
// Global Session Index, Shared Docs/Attachments, and Smart Global Skills.
type Server struct {
	dataDir   string
	store     *storage.Store
	harvester *harvester.Harvester
	skills    *skillhub.Hub
	a2aCfg    A2AConfig
}

func NewServer(dataDir string, store *storage.Store, h *harvester.Harvester, skills *skillhub.Hub) *Server {
	return &Server{dataDir: dataDir, store: store, harvester: h, skills: skills, a2aCfg: A2AConfig{DataDir: dataDir}}
}

// SetA2AConfig configures the immutable caller session identity and optional IPC overrides.
func (s *Server) SetA2AConfig(cfg A2AConfig) {
	if strings.TrimSpace(cfg.DataDir) == "" {
		cfg.DataDir = s.dataDir
	}
	s.a2aCfg = cfg
}

// ServeStdio runs a line-delimited JSON-RPC 2.0 MCP loop on r/w until EOF.
func (s *Server) ServeStdio(r io.Reader, w io.Writer) error {
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 64*1024), 4*1024*1024)
	enc := json.NewEncoder(w)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		var req rpcRequest
		if line == "" || json.Unmarshal([]byte(line), &req) != nil {
			continue
		}
		if resp := s.handleRequest(req); resp != nil {
			if err := enc.Encode(resp); err != nil {
				return err
			}
		}
	}
	return sc.Err()
}

type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

func (s *Server) handleRequest(req rpcRequest) *rpcResponse {
	isNotif := len(req.ID) == 0 || string(req.ID) == "null"
	switch req.Method {
	case "initialize":
		return &rpcResponse{JSONRPC: "2.0", ID: req.ID, Result: map[string]any{
			"protocolVersion": mcpProtocolVersion,
			"capabilities":    map[string]any{"tools": map[string]any{}},
			"serverInfo":      map[string]any{"name": "musedesk", "version": "0.5.0"},
		}}
	case "notifications/initialized", "initialized":
		return nil
	case "ping":
		if isNotif {
			return nil
		}
		return &rpcResponse{JSONRPC: "2.0", ID: req.ID, Result: map[string]any{}}
	case "tools/list":
		return &rpcResponse{JSONRPC: "2.0", ID: req.ID, Result: map[string]any{"tools": s.toolDefinitions()}}
	case "tools/call":
		return s.handleToolsCall(req)
	default:
		if isNotif {
			return nil
		}
		return &rpcResponse{JSONRPC: "2.0", ID: req.ID, Error: &rpcError{Code: -32601, Message: "method not found: " + req.Method}}
	}
}

func (s *Server) handleToolsCall(req rpcRequest) *rpcResponse {
	var p struct {
		Name      string          `json:"name"`
		Arguments json.RawMessage `json:"arguments"`
	}
	if err := json.Unmarshal(req.Params, &p); err != nil {
		return &rpcResponse{JSONRPC: "2.0", ID: req.ID, Error: &rpcError{Code: -32602, Message: "invalid tools/call params"}}
	}
	var args map[string]any
	if len(p.Arguments) > 0 {
		_ = json.Unmarshal(p.Arguments, &args)
	}
	text, isErr := s.callTool(p.Name, args, p.Arguments)
	if shouldSpillMCPToolOutput(p.Name) {
		text = diagnostics.SpillLargeToolOutput(p.Name, text, !isErr, s.toolSpillDir())
	}
	return &rpcResponse{JSONRPC: "2.0", ID: req.ID, Result: map[string]any{"content": []map[string]any{{"type": "text", "text": text}}, "isError": isErr}}
}

func (s *Server) isCallerPlatformAdmin() bool {
	client := newA2AClient(s.a2aCfg)
	if _, callerAgentID := client.resolveIdentity(); callerAgentID == "" {
		return false
	} else if s.store != nil {
		isAdmin, err := s.store.IsAgentPlatformAdmin(callerAgentID)
		return err == nil && isAdmin
	}
	isAdmin, err := client.checkAdminStatus(context.Background())
	return err == nil && isAdmin
}

func (s *Server) toolDefinitions() []map[string]any {
	defs := baseToolDefinitions()
	if s.isCallerPlatformAdmin() {
		defs = append(defs, adminToolDefinitions()...)
	}
	return defs
}

func (s *Server) callTool(name string, args map[string]any, rawArgs json.RawMessage) (string, bool) {
	handlers := map[string]func() (string, bool){
		"musedesk_search_sessions":      func() (string, bool) { return s.toolSearchSessions(args) },
		"musedesk_read_session":         func() (string, bool) { return s.toolReadSession(args) },
		"musedesk_search_docs":          func() (string, bool) { return s.toolSearchDocs(args) },
		"musedesk_list_skills":          func() (string, bool) { return s.toolListSkills(args) },
		"musedesk_read_skill":           func() (string, bool) { return s.toolReadSkill(args) },
		"musedesk_read_turn":            func() (string, bool) { return s.toolReadTurn(args) },
		"musedesk_get_working_memory":   func() (string, bool) { return s.toolGetWorkingMemory(args) },
		"musedesk_list_targets":         func() (string, bool) { return s.toolListTargets(args) },
		"musedesk_send_message":         func() (string, bool) { return s.toolSendMessage(args) },
		"musedesk_workflow_update":      func() (string, bool) { return s.toolWorkflowUpdate(args) },
		"musedesk_admin_list_resources": func() (string, bool) { return s.toolAdminListResources(args) },
		"musedesk_admin_apply_plan":     func() (string, bool) { return s.toolAdminApplyPlan(rawArgs) },
		"musedesk_admin_genesis_batch":  func() (string, bool) { return s.toolAdminGenesisCall("/internal/admin/genesis-batch", rawArgs) },
		"musedesk_admin_genesis_status": func() (string, bool) { return s.toolAdminGenesisCall("/internal/admin/genesis-status", rawArgs) },
	}
	if fn, ok := handlers[name]; ok {
		return fn()
	}
	return "unknown tool: " + name, true
}

func shouldSpillMCPToolOutput(name string) bool {
	return name == "musedesk_search_sessions" || name == "musedesk_search_docs" || name == "musedesk_list_skills"
}

func sanitizeSpillScope(callerWS string) string {
	trimmed := strings.TrimSpace(callerWS)
	if trimmed == "" {
		return "default"
	}
	mapped := strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			return r
		}
		return '_'
	}, trimmed)
	if len(mapped) > 48 {
		return mapped[:48]
	}
	return mapped
}

func (s *Server) toolSpillDir() string {
	scope := "default"
	if callerWS, scoped, err := s.resolveCallerWorkspaceScope(); err == nil && scoped {
		scope = sanitizeSpillScope(callerWS)
	}
	base := strings.TrimSpace(s.dataDir)
	if base == "" {
		base = os.TempDir()
	}
	return filepath.Join(base, "tmp", "mcp-tool-outputs", scope)
}

func (s *Server) resolveCallerWorkspaceScope() (string, bool, error) {
	if ws := strings.TrimSpace(s.a2aCfg.CallerWorkspaceID); ws != "" {
		return storage.NormalizeWorkspaceScope(ws), true, nil
	}
	callerThreadID, callerAgentID := newA2AClient(s.a2aCfg).resolveIdentity()
	if callerThreadID == "" && callerAgentID == "" {
		return "", false, nil
	}
	if s.store == nil {
		return "", true, fmt.Errorf("403 Forbidden: store unavailable to verify caller workspace scope")
	}
	if callerThreadID != "" {
		if ws, found, err := s.store.ResolveThreadWorkspaceScope(callerThreadID); err == nil && found {
			return ws, true, nil
		}
	}
	if callerAgentID != "" {
		if ws, found, err := s.store.ResolveAgentWorkspaceScope(callerAgentID); err == nil && found {
			return ws, true, nil
		}
	}
	return "", true, fmt.Errorf("403 Forbidden: caller workspace identity cannot be verified (fail-closed)")
}

func (s *Server) isSameWorkspaceScope(callerWS, targetWS, targetPath string) bool {
	cScope := storage.NormalizeWorkspaceScope(callerWS)
	if tScope := strings.TrimSpace(targetWS); tScope != "" {
		return cScope == storage.NormalizeWorkspaceScope(tScope)
	}
	if s.store != nil {
		return cScope == s.store.ResolveWorkspaceScopeByPath(targetPath)
	}
	return cScope == storage.GeneralWorkspaceID
}
