package memorymcp

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/harvester"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const mcpProtocolVersion = "2024-11-05"

// Server implements a zero-LLM-cost, 100% local MCP stdio server exposing MuseDesk's
// Global Session Index, Shared Docs/Attachments, and Smart Global Skills so Claude Code,
// Codex, and Antigravity can autonomously search & read only the context they need.
type Server struct {
	dataDir   string
	store     *storage.Store
	harvester *harvester.Harvester
	skills    *skillhub.Hub
}

func NewServer(dataDir string, store *storage.Store, h *harvester.Harvester, skills *skillhub.Hub) *Server {
	return &Server{
		dataDir:   dataDir,
		store:     store,
		harvester: h,
		skills:    skills,
	}
}

// ServeStdio runs a line-delimited JSON-RPC 2.0 MCP loop on r/w until EOF.
func (s *Server) ServeStdio(r io.Reader, w io.Writer) error {
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 64*1024), 4*1024*1024)
	enc := json.NewEncoder(w)

	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		var req rpcRequest
		if err := json.Unmarshal([]byte(line), &req); err != nil {
			continue
		}
		resp := s.handleRequest(req)
		if resp != nil {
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
	// Notifications have no ID and must not receive a response.
	isNotif := len(req.ID) == 0 || string(req.ID) == "null"

	switch req.Method {
	case "initialize":
		return &rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result: map[string]any{
				"protocolVersion": mcpProtocolVersion,
				"capabilities": map[string]any{
					"tools": map[string]any{},
				},
				"serverInfo": map[string]any{
					"name":    "musedesk",
					"version": "0.5.0",
				},
			},
		}
	case "notifications/initialized", "initialized":
		return nil
	case "ping":
		if isNotif {
			return nil
		}
		return &rpcResponse{JSONRPC: "2.0", ID: req.ID, Result: map[string]any{}}
	case "tools/list":
		return &rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result:  map[string]any{"tools": toolDefinitions()},
		}
	case "tools/call":
		var p struct {
			Name      string         `json:"name"`
			Arguments map[string]any `json:"arguments"`
		}
		if err := json.Unmarshal(req.Params, &p); err != nil {
			return &rpcResponse{
				JSONRPC: "2.0",
				ID:      req.ID,
				Error:   &rpcError{Code: -32602, Message: "invalid tools/call params"},
			}
		}
		text, isErr := s.callTool(p.Name, p.Arguments)
		return &rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result: map[string]any{
				"content": []map[string]any{{"type": "text", "text": text}},
				"isError": isErr,
			},
		}
	default:
		if isNotif {
			return nil
		}
		return &rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Error:   &rpcError{Code: -32601, Message: "method not found: " + req.Method},
		}
	}
}

func toolDefinitions() []map[string]any {
	return []map[string]any{
		{
			"name":        "musedesk_search_sessions",
			"description": "Search across ALL local historical sessions (Claude Code, Codex, Antigravity) and MuseDesk threads on this computer. Returns compact catalog cards (~150 tokens) so you can selectively pick only the 1-3 sessions relevant to the current task.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"query":   map[string]any{"type": "string", "description": "Keywords (Chinese or English) describing the topic, feature, bug, or decision to look up. Leave empty to list recent sessions."},
					"project": map[string]any{"type": "string", "description": "Optional project/workspace name filter (e.g. fastgrowth, musedesk)."},
					"engine":  map[string]any{"type": "string", "description": "Optional engine filter: claude | codex | antigravity | musedesk | all."},
					"limit":   map[string]any{"type": "integer", "description": "Maximum sessions to return (default 6, max 15)."},
				},
			},
		},
		{
			"name":        "musedesk_read_session",
			"description": "Read targeted conversation turns from a specific historical or MuseDesk session returned by musedesk_search_sessions. Pass keyword to extract only the relevant snippet window without flooding context.",
			"inputSchema": map[string]any{
				"type":     "object",
				"required": []string{"sessionId"},
				"properties": map[string]any{
					"sessionId": map[string]any{"type": "string", "description": "Session or thread ID returned by musedesk_search_sessions."},
					"keyword":   map[string]any{"type": "string", "description": "Optional keyword to center the returned turns around."},
					"maxTurns":  map[string]any{"type": "integer", "description": "Maximum turns to return (default 14, max 40)."},
				},
			},
		},
		{
			"name":        "musedesk_search_docs",
			"description": "Search shared Markdown documents, architecture notes, artifacts, and uploaded files/screenshots indexed by MuseDesk.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"query":     map[string]any{"type": "string", "description": "Optional search keywords."},
					"workspace": map[string]any{"type": "string", "description": "Optional workspace ID or name filter."},
				},
			},
		},
		{
			"name":        "musedesk_list_skills",
			"description": "List globally installed MuseDesk skills (synced across Claude Code, Codex, and Antigravity) with descriptions so you can autonomously pick matching skills for the user's task.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"query": map[string]any{"type": "string", "description": "Optional keyword filter across skill names and descriptions."},
				},
			},
		},
		{
			"name":        "musedesk_read_skill",
			"description": "Load the full SKILL.md instructions and companion files of an installed global skill so you can execute its workflow automatically without asking the user to invoke it.",
			"inputSchema": map[string]any{
				"type":     "object",
				"required": []string{"name"},
				"properties": map[string]any{
					"name": map[string]any{"type": "string", "description": "Skill name from the Global Installed Skills catalog or musedesk_list_skills."},
				},
			},
		},
	}
}

func (s *Server) callTool(name string, args map[string]any) (string, bool) {
	switch name {
	case "musedesk_search_sessions":
		return s.toolSearchSessions(args)
	case "musedesk_read_session":
		return s.toolReadSession(args)
	case "musedesk_search_docs":
		return s.toolSearchDocs(args)
	case "musedesk_list_skills":
		return s.toolListSkills(args)
	case "musedesk_read_skill":
		return s.toolReadSkill(args)
	default:
		return "unknown tool: " + name, true
	}
}

func (s *Server) toolSearchSessions(args map[string]any) (string, bool) {
	if s.store == nil {
		return "MuseDesk store unavailable", true
	}
	query := strArg(args, "query")
	project := strArg(args, "project")
	engine := strArg(args, "engine")
	limit := intArg(args, "limit", 6)
	if limit > 15 {
		limit = 15
	}
	hits, err := s.store.SearchGlobalSessions(query, project, engine, limit)
	if err != nil {
		return fmt.Sprintf("search error: %v", err), true
	}
	if len(hits) == 0 {
		return "No matching historical sessions found.", false
	}
	var sb strings.Builder
	sb.WriteString(fmt.Sprintf("Found %d relevant session(s):\n", len(hits)))
	for i, h := range hits {
		ts := ""
		if h.LastActiveAt > 0 {
			ts = time.UnixMilli(h.LastActiveAt).Format("2006-01-02 15:04")
		}
		proj := h.WorkspaceName
		if proj == "" && h.WorkspacePath != "" {
			proj = filepath.Base(h.WorkspacePath)
		}
		sb.WriteString(fmt.Sprintf("%d. [%s] id=`%s` | engine=%s | project=%s | turns=%d | updated=%s\n   Title: %s\n",
			i+1, h.Kind, h.ID, h.Engine, proj, h.MessageCount, ts, h.Title))
		if strings.TrimSpace(h.Preview) != "" {
			sb.WriteString(fmt.Sprintf("   Preview: %s\n", truncateRunes(strings.Join(strings.Fields(h.Preview), " "), 160)))
		}
	}
	sb.WriteString("\nCall `musedesk_read_session(sessionId, keyword?)` only on the 1-3 sessions actually needed.")
	return sb.String(), false
}

func (s *Server) toolReadSession(args map[string]any) (string, bool) {
	if s.store == nil {
		return "MuseDesk store unavailable", true
	}
	sid := strArg(args, "sessionId")
	if sid == "" {
		return "sessionId is required", true
	}
	keyword := strings.ToLower(strArg(args, "keyword"))
	maxTurns := intArg(args, "maxTurns", 14)
	if maxTurns > 40 {
		maxTurns = 40
	}

	type turn struct {
		From   string
		Engine string
		Text   string
	}
	var title, engine, wsPath string
	var turns []turn

	// Try MuseDesk-native thread first
	if th, msgs, err := s.store.GetThreadWithMessages(sid, 120); err == nil && th != nil {
		title = th.Name
		if title == "" {
			title = th.ID
		}
		engine = "musedesk"
		wsPath = th.WorkspacePath
		for _, m := range msgs {
			if m.From == "system" || strings.TrimSpace(m.Text) == "" {
				continue
			}
			turns = append(turns, turn{From: m.From, Engine: m.Engine, Text: m.Text})
		}
	} else if sess, err := s.store.GetImportedSession(sid); err == nil && sess != nil {
		title = sess.Title
		engine = sess.SourceEngine
		wsPath = sess.WorkspacePath
		if s.harvester != nil {
			if norm, rerr := s.harvester.ReadSessionMessages(sess, 120); rerr == nil {
				for _, m := range norm {
					if strings.TrimSpace(m.Text) == "" {
						continue
					}
					turns = append(turns, turn{From: m.From, Engine: m.Engine, Text: m.Text})
				}
			}
		}
	} else {
		return fmt.Sprintf("Session %q not found.", sid), true
	}

	if len(turns) == 0 {
		return fmt.Sprintf("Session %q (%s) has no readable messages.", title, sid), false
	}

	// Narrow to keyword window if requested, otherwise take most recent turns
	selected := turns
	if keyword != "" && len(turns) > maxTurns {
		matchIdx := -1
		for i := len(turns) - 1; i >= 0; i-- {
			if strings.Contains(strings.ToLower(turns[i].Text), keyword) {
				matchIdx = i
				break
			}
		}
		if matchIdx >= 0 {
			start := matchIdx - maxTurns/2
			if start < 0 {
				start = 0
			}
			end := start + maxTurns
			if end > len(turns) {
				end = len(turns)
				start = end - maxTurns
				if start < 0 {
					start = 0
				}
			}
			selected = turns[start:end]
		} else {
			selected = turns[len(turns)-maxTurns:]
		}
	} else if len(turns) > maxTurns {
		selected = turns[len(turns)-maxTurns:]
	}

	var sb strings.Builder
	sb.WriteString(fmt.Sprintf("# Session: %s (`%s`, engine=%s, workspace=%s)\n", title, sid, engine, wsPath))
	sb.WriteString(fmt.Sprintf("Showing %d of %d turns:\n\n", len(selected), len(turns)))
	totalBudget := 9000
	written := 0
	for _, t := range selected {
		role := t.From
		if role != "user" && t.Engine != "" {
			role = "assistant(" + t.Engine + ")"
		}
		body := truncateRunes(strings.TrimSpace(t.Text), 900)
		entry := fmt.Sprintf("[%s]: %s\n\n", role, body)
		if written+len(entry) > totalBudget {
			sb.WriteString("...(truncated to stay token-efficient)\n")
			break
		}
		sb.WriteString(entry)
		written += len(entry)
	}
	return sb.String(), false
}

func (s *Server) toolSearchDocs(args map[string]any) (string, bool) {
	if s.store == nil {
		return "MuseDesk store unavailable", true
	}
	query := strArg(args, "query")
	ws := strArg(args, "workspace")
	docs, err := s.store.ListSharedDocs("all", query)
	if err != nil {
		return fmt.Sprintf("doc search error: %v", err), true
	}
	wsLow := strings.ToLower(ws)
	var sb strings.Builder
	count := 0
	for _, d := range docs {
		if wsLow != "" && !strings.Contains(strings.ToLower(d.WorkspaceID+" "+d.WorkspaceName), wsLow) {
			continue
		}
		p := d.MirrorPath
		if p == "" {
			p = d.SourcePath
		}
		pin := ""
		if d.Pinned {
			pin = "[PINNED] "
		}
		sb.WriteString(fmt.Sprintf("- %s%s (engine=%s, path=`%s`): %s\n", pin, d.Title, d.SourceEngine, p, truncateRunes(d.Summary, 140)))
		count++
		if count >= 12 {
			break
		}
	}

	// Also list recent uploaded attachments/screenshots in <dataDir>/attachments
	attDir := filepath.Join(s.dataDir, "attachments")
	if entries, err := os.ReadDir(attDir); err == nil && len(entries) > 0 {
		qLow := strings.ToLower(query)
		var matchedAtts []string
		for i := len(entries) - 1; i >= 0 && len(matchedAtts) < 8; i-- {
			e := entries[i]
			if e.IsDir() {
				continue
			}
			if qLow == "" || strings.Contains(strings.ToLower(e.Name()), qLow) {
				matchedAtts = append(matchedAtts, filepath.Join(attDir, e.Name()))
			}
		}
		if len(matchedAtts) > 0 {
			sb.WriteString("\nUploaded attachments / screenshots:\n")
			for _, p := range matchedAtts {
				sb.WriteString(fmt.Sprintf("- `%s`\n", p))
			}
			count += len(matchedAtts)
		}
	}

	if count == 0 {
		return "No matching shared docs or attachments found.", false
	}
	return sb.String(), false
}

func (s *Server) toolListSkills(args map[string]any) (string, bool) {
	if s.skills == nil {
		return "SkillHub unavailable", true
	}
	qLow := strings.ToLower(strArg(args, "query"))
	list := s.skills.List()
	var sb strings.Builder
	count := 0
	for _, sk := range list {
		if !sk.Enabled {
			continue
		}
		if qLow != "" && !strings.Contains(strings.ToLower(sk.Name+" "+sk.Description), qLow) {
			continue
		}
		sb.WriteString(fmt.Sprintf("- **%s**: %s (path=`%s`)\n", sk.Name, sk.Description, filepath.Join(sk.Path, "SKILL.md")))
		count++
	}
	if count == 0 {
		return "No matching installed global skills found.", false
	}
	sb.WriteString("\nCall `musedesk_read_skill(name)` to load full instructions before executing a matching skill.")
	return sb.String(), false
}

func (s *Server) toolReadSkill(args map[string]any) (string, bool) {
	if s.skills == nil {
		return "SkillHub unavailable", true
	}
	name := strArg(args, "name")
	content, mdPath, extras, err := s.skills.ReadSkillContent(name)
	if err != nil {
		return fmt.Sprintf("Failed to read skill %q: %v", name, err), true
	}
	var sb strings.Builder
	sb.WriteString(fmt.Sprintf("# Global Skill: %s\nPath: `%s`\n", name, mdPath))
	if len(extras) > 0 {
		sb.WriteString("Companion files in skill directory: " + strings.Join(extras, ", ") + "\n")
	}
	sb.WriteString("\n---\n\n")
	sb.WriteString(truncateRunes(content, 16000))
	return sb.String(), false
}

func strArg(m map[string]any, k string) string {
	if m == nil {
		return ""
	}
	if v, ok := m[k].(string); ok {
		return strings.TrimSpace(v)
	}
	return ""
}

func intArg(m map[string]any, k string, def int) int {
	if m == nil {
		return def
	}
	switch v := m[k].(type) {
	case float64:
		if int(v) > 0 {
			return int(v)
		}
	case int:
		if v > 0 {
			return v
		}
	}
	return def
}

func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max]) + "…"
}
