package memorymcp

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/diagnostics"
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
	a2aCfg    A2AConfig
}

func NewServer(dataDir string, store *storage.Store, h *harvester.Harvester, skills *skillhub.Hub) *Server {
	return &Server{
		dataDir:   dataDir,
		store:     store,
		harvester: h,
		skills:    skills,
		a2aCfg: A2AConfig{
			DataDir: dataDir,
		},
	}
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
			Result:  map[string]any{"tools": s.toolDefinitions()},
		}
	case "tools/call":
		var p struct {
			Name      string          `json:"name"`
			Arguments json.RawMessage `json:"arguments"`
		}
		if err := json.Unmarshal(req.Params, &p); err != nil {
			return &rpcResponse{
				JSONRPC: "2.0",
				ID:      req.ID,
				Error:   &rpcError{Code: -32602, Message: "invalid tools/call params"},
			}
		}
		var args map[string]any
		if len(p.Arguments) > 0 {
			_ = json.Unmarshal(p.Arguments, &args)
		}
		text, isErr := s.callTool(p.Name, args, p.Arguments)
		if shouldSpillMCPToolOutput(p.Name) {
			text = diagnostics.SpillLargeToolOutput(p.Name, text, !isErr, s.toolSpillDir())
		}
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

func (s *Server) isCallerPlatformAdmin() bool {
	client := newA2AClient(s.a2aCfg)
	_, callerAgentID := client.resolveIdentity()
	if callerAgentID == "" {
		return false
	}
	if s.store != nil {
		isAdmin, err := s.store.IsAgentPlatformAdmin(callerAgentID)
		if err != nil {
			return false
		}
		return isAdmin
	}
	isAdmin, err := client.checkAdminStatus(context.Background())
	if err != nil {
		return false
	}
	return isAdmin
}

func (s *Server) toolDefinitions() []map[string]any {
	defs := baseToolDefinitions()
	if s.isCallerPlatformAdmin() {
		defs = append(defs, adminToolDefinitions()...)
	}
	return defs
}

func baseToolDefinitions() []map[string]any {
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
		{
			"name":        "musedesk_read_turn",
			"description": "Read exact verbatim conversation messages around a 1-based turn index (from [ref: seq N] citations) in a MuseDesk thread so you can inspect historical errors, constraints, or decisions after a session handoff without guessing.",
			"inputSchema": map[string]any{
				"type":     "object",
				"required": []string{"threadId", "seq"},
				"properties": map[string]any{
					"threadId": map[string]any{"type": "string", "description": "MuseDesk thread ID."},
					"seq":      map[string]any{"type": "integer", "description": "1-based turn index from a [ref: seq N] citation."},
					"window":   map[string]any{"type": "integer", "description": "Number of surrounding turns before and after seq to include (default 2, max 8)."},
				},
			},
		},
		{
			"name":        "musedesk_get_working_memory",
			"description": "Retrieve the structured 6-slot working memory ledger for a MuseDesk thread (locked constraints, decisions, dead ends, working set, facts, cursor, and stale warnings).",
			"inputSchema": map[string]any{
				"type":     "object",
				"required": []string{"threadId"},
				"properties": map[string]any{
					"threadId": map[string]any{"type": "string", "description": "MuseDesk thread ID."},
				},
			},
		},
		{
			"name":        "musedesk_list_targets",
			"description": "List reachable MuseDesk DM assistants and group threads on this local host so you can notify or hand off work to another thread.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"query":         map[string]any{"type": "string", "description": "Optional keyword filter across target name, role, capability summary, group members, or project name."},
					"includeGroups": map[string]any{"type": "boolean", "description": "Whether to include group threads (default true)."},
				},
			},
		},
		{
			"name":        "musedesk_send_message",
			"description": "Deliver a cross-thread notification (mode='notify', default) or formal task handoff (mode='handoff') to another MuseDesk DM or group thread. Server guardrails enforce hop limits, transparent relayed identity, handoff approval/trusted-partner policy, and per-turn rate limits.",
			"inputSchema": map[string]any{
				"type":     "object",
				"required": []string{"targetThreadId", "content"},
				"properties": map[string]any{
					"targetThreadId": map[string]any{"type": "string", "description": "Target DM or group thread ID returned by musedesk_list_targets."},
					"content":        map[string]any{"type": "string", "description": "Concise summary or handoff instructions (non-empty, max 8000 characters)."},
					"mode":           map[string]any{"type": "string", "enum": []string{"notify", "handoff"}, "description": "'notify' (default) shares an update without further auto-propagation; 'handoff' delegates a formal task (may ask the user for approval unless target is a trusted partner and sender is not read-only)."},
					"mentionAgentIds": map[string]any{
						"type":        "array",
						"items":       map[string]any{"type": "string"},
						"description": "Optional member agentIds to mention in a target group thread. When omitted for a group, only the group lead/first member is notified.",
					},
					"artifactPaths": map[string]any{
						"type":        "array",
						"maxItems":    5,
						"items":       map[string]any{"type": "string"},
						"description": "Optional list of up to 5 non-sensitive workspace file/document paths produced for the target thread.",
					},
				},
			},
		},
		{
			"name":        "musedesk_workflow_update",
			"description": "Report completion, blocking pause (awaiting user input), or review rejection for your current step in an active MuseDesk automated project group workflow. Strictly scoped to the active workflow thread and assigned step owner.",
			"inputSchema": map[string]any{
				"type":     "object",
				"required": []string{"action", "summary"},
				"properties": map[string]any{
					"action":           map[string]any{"type": "string", "enum": []string{"complete", "reject", "block"}, "description": "'complete' submits this step's deliverable; 'block' pauses the workflow at this step awaiting user input/files without running downstream steps; 'reject' (review step only) sends concrete revision notes back to the previous step."},
					"summary":          map[string]any{"type": "string", "description": "Concise summary of the deliverable, blocking issue, or review verdict."},
					"deliverableTitle": map[string]any{"type": "string", "description": "Optional title for the stage deliverable card."},
					"deliverablePath":  map[string]any{"type": "string", "description": "Optional workspace-local file path generated for this milestone."},
					"reason":           map[string]any{"type": "string", "description": "Required specific revision or blocking reason when action='reject' or action='block'."},
				},
			},
		},
	}
}

func adminToolDefinitions() []map[string]any {
	return []map[string]any{
		{
			"name":        "musedesk_admin_list_resources",
			"description": "Read-only platform inventory for the dedicated Platform Secretary. Lists sanitized workspaces, employees (agents), groups, official/private skills, ready engines, same-workspace schedules, and local node summary before drafting a team setup plan.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"scopes": map[string]any{
						"type": "array",
						"items": map[string]any{
							"type": "string",
							"enum": []string{"workspaces", "agents", "groups", "skills", "engines", "schedules", "node"},
						},
						"description": "Optional subset of resource scopes to return. Defaults to all scopes.",
					},
					"query": map[string]any{
						"type":        "string",
						"description": "Optional case-insensitive keyword filter across names, roles, skills, or workspaces.",
					},
				},
			},
		},
		{
			"name":        "musedesk_admin_apply_plan",
			"description": "Submit one batched L2/L3 team-orchestration plan (create up to 20 employees, update up to 20 same-workspace non-admin employees' name/role/grad via updateAgents, create up to 5 project groups, incrementally updateGroups, or perform Option-B controlled deletion of same-workspace agents/groups: <=30m direct user turn free-delete, older/mixed/relayed require confirmation). Pure updateAgents on a direct user turn applies immediately without an approval card.",
			"inputSchema": map[string]any{
				"type":     "object",
				"required": []string{"summary"},
				"properties": map[string]any{
					"summary": map[string]any{
						"type":        "string",
						"description": "One-sentence Owner-facing summary of this batch setup plan (1-200 chars).",
					},
					"createAgents": map[string]any{
						"type":        "array",
						"maxItems":    20,
						"description": "Up to 20 new employees to create in this batch.",
						"items": map[string]any{
							"type":     "object",
							"required": []string{"name", "role"},
							"properties": map[string]any{
								"clientRef":      map[string]any{"type": "string", "description": "Unique batch reference ID so createGroups in the same plan can reference this newly created employee."},
								"name":           map[string]any{"type": "string", "description": "Employee display name (1-40 chars)."},
								"role":           map[string]any{"type": "string", "description": "Employee role or title (1-40 chars)."},
								"engine":         map[string]any{"type": "string", "description": "Optional engine ID from musedesk_admin_list_resources. Omit to auto-pick the best ready engine."},
								"workspaceId":    map[string]any{"type": "string", "description": "Preferred registered workspaceId from musedesk_admin_list_resources or '__general__'."},
								"workspacePath":  map[string]any{"type": "string", "description": "Optional existing safe directory path (subject to strict server path security guard)."},
								"permissionMode": map[string]any{"type": "string", "enum": []string{"auto", "ask", "readonly"}, "description": "Optional permission mode (default 'auto')."},
								"profile": map[string]any{
									"type": "object",
									"properties": map[string]any{
										"summary":        map[string]any{"type": "string"},
										"instructions":   map[string]any{"type": "string"},
										"strengths":      map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
										"examplePrompts": map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
										"skillRefs": map[string]any{
											"type": "array",
											"items": map[string]any{
												"type":     "object",
												"required": []string{"id", "source"},
												"properties": map[string]any{
													"id":     map[string]any{"type": "string"},
													"source": map[string]any{"type": "string", "enum": []string{"official", "private"}},
												},
											},
										},
										"grad": map[string]any{"type": "integer", "minimum": 0, "maximum": 5},
									},
								},
							},
						},
					},
					"createGroups": map[string]any{
						"type":        "array",
						"maxItems":    5,
						"description": "Up to 5 new standard or automated project groups to create in this batch.",
						"items": map[string]any{
							"type":     "object",
							"required": []string{"name", "memberRefs"},
							"properties": map[string]any{
								"name":          map[string]any{"type": "string", "description": "Group name (1-60 chars)."},
								"workspaceId":   map[string]any{"type": "string", "description": "Optional workspaceId or '__general__'."},
								"workspacePath": map[string]any{"type": "string", "description": "Optional existing safe directory path."},
								"memberRefs":    map[string]any{"type": "array", "minItems": 2, "maxItems": 20, "items": map[string]any{"type": "string"}, "description": "Existing agentIds or createAgents[].clientRef values (at least 2 unique members)."},
								"leadRef":       map[string]any{"type": "string", "description": "Optional lead memberRef (defaults to first member)."},
								"runMode":       map[string]any{"type": "string", "enum": []string{"discussion", "execution"}, "description": "Optional group run mode ('discussion' default for free groups; 'execution' default when workflow is attached)."},
								"workflow": map[string]any{
									"type":     "object",
									"required": []string{"steps"},
									"properties": map[string]any{
										"gateMode": map[string]any{"type": "string", "enum": []string{"checkpoint", "auto"}},
										"goal":     map[string]any{"type": "string"},
										"steps": map[string]any{
											"type":     "array",
											"minItems": 2,
											"maxItems": 5,
											"items": map[string]any{
												"type":     "object",
												"required": []string{"title", "agentRef"},
												"properties": map[string]any{
													"title":                 map[string]any{"type": "string"},
													"agentRef":              map[string]any{"type": "string"},
													"isReviewStep":          map[string]any{"type": "boolean"},
													"rejectTargetStepIndex": map[string]any{"type": "integer", "minimum": 0},
												},
											},
										},
									},
								},
							},
						},
					},
					"updateAgents": map[string]any{
						"type":        "array",
						"maxItems":    20,
						"description": "Up to 20 existing same-workspace non-admin employees to rename or update role/grad without changing permissions, engine, or workspace. Pure updateAgents on a direct user turn executes immediately without approval card.",
						"items": map[string]any{
							"type":     "object",
							"required": []string{"agentId"},
							"properties": map[string]any{
								"agentId": map[string]any{"type": "string", "description": "Existing same-workspace non-admin agentId."},
								"name":    map[string]any{"type": "string", "description": "Optional new display name (1-40 chars)."},
								"role":    map[string]any{"type": "string", "description": "Optional new role/title (1-60 chars)."},
								"grad":    map[string]any{"type": "integer", "minimum": 0, "maximum": 5, "description": "Optional avatar gradient index (0-5)."},
							},
						},
					},
					"updateGroups": map[string]any{
						"type":        "array",
						"maxItems":    5,
						"description": "Up to 5 existing same-workspace groups to adjust members or leadAgentId while preserving messages and workflows.",
						"items": map[string]any{
							"type":     "object",
							"required": []string{"groupId"},
							"properties": map[string]any{
								"groupId":        map[string]any{"type": "string"},
								"addAgentIds":    map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
								"removeAgentIds": map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
								"leadAgentId":    map[string]any{"type": "string"},
							},
						},
					},
					"deleteAgentIds": map[string]any{
						"type":        "array",
						"maxItems":    20,
						"items":       map[string]any{"type": "string"},
						"description": "Same-workspace non-admin idle agentIds to delete (Option B: <=30m direct user turn free-deletes; >30m/mixed/relayed requires approval).",
					},
					"deleteGroupIds": map[string]any{
						"type":        "array",
						"maxItems":    5,
						"items":       map[string]any{"type": "string"},
						"description": "Same-workspace idle groupIds to delete (Option B: <=30m direct user turn free-deletes; >30m/mixed/relayed requires approval).",
					},
					"upsertSchedules": map[string]any{
						"type":        "array",
						"maxItems":    5,
						"description": "Up to 5 same-workspace scheduled tasks (cron >=5m or once >now+30s; always requires Owner click approval; blocked on voice/member turns).",
						"items": map[string]any{
							"type":     "object",
							"required": []string{"name", "threadId", "prompt", "kind"},
							"properties": map[string]any{
								"id":                map[string]any{"type": "string", "description": "Existing same-workspace scheduleId when updating."},
								"name":              map[string]any{"type": "string", "description": "Schedule name (1-48 chars; duplicate name without id/overwriteExisting returns 409)."},
								"threadId":          map[string]any{"type": "string", "description": "Target same-workspace DM or group threadId."},
								"prompt":            map[string]any{"type": "string", "description": "Scheduled instruction prompt (1-2000 chars)."},
								"kind":              map[string]any{"type": "string", "enum": []string{"cron", "once"}},
								"cronExpr":          map[string]any{"type": "string", "description": "5-field cron expression with >=5m minimum gap between triggers."},
								"runAtMs":           map[string]any{"type": "integer", "description": "Epoch milliseconds (>now+30s) when kind='once'."},
								"enabled":           map[string]any{"type": "boolean"},
								"notifyChannels":    map[string]any{"type": "boolean"},
								"probeType":         map[string]any{"type": "string"},
								"overwriteExisting": map[string]any{"type": "boolean", "description": "Set true to explicitly update a same-workspace schedule with the same name."},
							},
						},
					},
					"toggleSchedules": map[string]any{
						"type":        "array",
						"maxItems":    5,
						"description": "Up to 5 same-workspace schedules to enable/disable (always requires Owner click approval; blocked on voice/member turns).",
						"items": map[string]any{
							"type":     "object",
							"required": []string{"scheduleId", "enabled"},
							"properties": map[string]any{
								"scheduleId": map[string]any{"type": "string"},
								"enabled":    map[string]any{"type": "boolean"},
							},
						},
					},
				},
			},
		},
		{
			"name":        "musedesk_admin_genesis_batch",
			"description": "Enqueue an asynchronous bounded-concurrency (max 2 concurrent) Genesis batch forge job (1-20 employees) with automatic domain-matched official skill binding. Returns jobId immediately.",
			"inputSchema": map[string]any{
				"type":     "object",
				"required": []string{"items"},
				"properties": map[string]any{
					"workspaceId": map[string]any{"type": "string", "description": "Target workspaceId or '__general__'."},
					"locale":      map[string]any{"type": "string", "description": "Optional locale (default 'zh-CN')."},
					"engine":      map[string]any{"type": "string", "description": "Optional default engine ID."},
					"items": map[string]any{
						"type":     "array",
						"minItems": 1,
						"maxItems": 20,
						"items": map[string]any{
							"type":     "object",
							"required": []string{"role"},
							"properties": map[string]any{
								"name":          map[string]any{"type": "string"},
								"role":          map[string]any{"type": "string"},
								"goal":          map[string]any{"type": "string"},
								"prompt":        map[string]any{"type": "string"},
								"engine":        map[string]any{"type": "string"},
								"extraSkillIds": map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
							},
						},
					},
				},
			},
		},
		{
			"name":        "musedesk_admin_genesis_status",
			"description": "Query the progress and created agent IDs of an asynchronous Genesis batch forge job in the current workspace.",
			"inputSchema": map[string]any{
				"type":     "object",
				"required": []string{"jobId"},
				"properties": map[string]any{
					"jobId":       map[string]any{"type": "string", "description": "Job ID returned by musedesk_admin_genesis_batch."},
					"workspaceId": map[string]any{"type": "string", "description": "Optional workspaceId matching the job scope."},
				},
			},
		},
	}
}

func (s *Server) callTool(name string, args map[string]any, rawArgs json.RawMessage) (string, bool) {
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
	case "musedesk_read_turn":
		return s.toolReadTurn(args)
	case "musedesk_get_working_memory":
		return s.toolGetWorkingMemory(args)
	case "musedesk_list_targets":
		return s.toolListTargets(args)
	case "musedesk_send_message":
		return s.toolSendMessage(args)
	case "musedesk_workflow_update":
		return s.toolWorkflowUpdate(args)
	case "musedesk_admin_list_resources":
		return s.toolAdminListResources(args)
	case "musedesk_admin_apply_plan":
		return s.toolAdminApplyPlan(rawArgs)
	case "musedesk_admin_genesis_batch":
		return s.toolAdminGenesisCall("/internal/admin/genesis-batch", rawArgs)
	case "musedesk_admin_genesis_status":
		return s.toolAdminGenesisCall("/internal/admin/genesis-status", rawArgs)
	default:
		return "unknown tool: " + name, true
	}
}

// shouldSpillMCPToolOutput limits 4 KB spill truncation to bulk catalog/search tools so
// structured JSON responses (admin_list_resources / admin_apply_plan) and explicit on-demand
// reads (read_skill / read_turn / read_session / get_working_memory) are never corrupted.
func shouldSpillMCPToolOutput(name string) bool {
	switch name {
	case "musedesk_search_sessions", "musedesk_search_docs", "musedesk_list_skills":
		return true
	default:
		return false
	}
}

func (s *Server) toolSpillDir() string {
	scope := "default"
	if callerWS, scoped, err := s.resolveCallerWorkspaceScope(); err == nil && scoped && strings.TrimSpace(callerWS) != "" {
		var b strings.Builder
		for _, r := range callerWS {
			if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
				b.WriteRune(r)
			} else {
				b.WriteByte('_')
			}
			if b.Len() >= 48 {
				break
			}
		}
		if b.Len() > 0 {
			scope = b.String()
		}
	}
	base := strings.TrimSpace(s.dataDir)
	if base == "" {
		base = os.TempDir()
	}
	return filepath.Join(base, "tmp", "mcp-tool-outputs", scope)
}

// resolveCallerWorkspaceScope authoritatively resolves the caller's workspace boundary
// from immutable CLI flags / env vars (Fail-Closed when caller identity is set but unknown).
func (s *Server) resolveCallerWorkspaceScope() (string, bool, error) {
	if ws := strings.TrimSpace(s.a2aCfg.CallerWorkspaceID); ws != "" {
		return storage.NormalizeWorkspaceScope(ws), true, nil
	}
	client := newA2AClient(s.a2aCfg)
	callerThreadID, callerAgentID := client.resolveIdentity()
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
	tScope := strings.TrimSpace(targetWS)
	if tScope != "" {
		tScope = storage.NormalizeWorkspaceScope(tScope)
	} else if s.store != nil {
		tScope = s.store.ResolveWorkspaceScopeByPath(targetPath)
	} else {
		tScope = storage.GeneralWorkspaceID
	}
	return cScope == tScope
}

func (s *Server) toolSearchSessions(args map[string]any) (string, bool) {
	if s.store == nil {
		return "MuseDesk store unavailable", true
	}
	callerWS, scoped, wsErr := s.resolveCallerWorkspaceScope()
	if wsErr != nil {
		return wsErr.Error(), true
	}
	query := strArg(args, "query")
	project := strArg(args, "project")
	engine := strArg(args, "engine")
	limit := intArg(args, "limit", 8)
	if limit > 20 {
		limit = 20
	}
	scopeArg := ""
	if scoped {
		scopeArg = callerWS
	}
	hits, err := s.store.SearchGlobalSessionsScoped(scopeArg, query, project, engine, limit)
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
	callerWS, scoped, wsErr := s.resolveCallerWorkspaceScope()
	if wsErr != nil {
		return wsErr.Error(), true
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
		if scoped && !s.isSameWorkspaceScope(callerWS, th.WorkspaceID, th.WorkspacePath) {
			return "403 Forbidden: cross-workspace session access denied", true
		}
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
		if scoped && !s.isSameWorkspaceScope(callerWS, sess.WorkspaceID, sess.WorkspacePath) {
			return "403 Forbidden: cross-workspace session access denied", true
		}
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
	callerWS, scoped, wsErr := s.resolveCallerWorkspaceScope()
	if wsErr != nil {
		return wsErr.Error(), true
	}
	query := strArg(args, "query")
	ws := strArg(args, "workspace")
	listScope := "all"
	if scoped {
		listScope = callerWS
	}
	docs, err := s.store.ListSharedDocs(listScope, query)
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

	// Also list recent uploaded attachments/screenshots in <dataDir>/attachments.
	// When workspace-scoped, strictly restrict to attachments referenced by threads in callerWS.
	attDir := filepath.Join(s.dataDir, "attachments")
	if entries, err := os.ReadDir(attDir); err == nil && len(entries) > 0 {
		var allowedAtts map[string]bool
		if scoped {
			allowedAtts, _ = s.store.ListWorkspaceAttachmentPaths(callerWS)
		}
		qLow := strings.ToLower(query)
		var matchedAtts []string
		for i := len(entries) - 1; i >= 0 && len(matchedAtts) < 8; i-- {
			e := entries[i]
			if e.IsDir() {
				continue
			}
			if scoped && !allowedAtts[e.Name()] {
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
	list := s.skills.ListForAgent(s.a2aCfg.CallerAgentID)
	var sb strings.Builder
	count := 0
	for _, sk := range list {
		if !sk.Enabled {
			continue
		}
		if qLow != "" && !strings.Contains(strings.ToLower(sk.Name+" "+sk.DisplayName+" "+sk.Description), qLow) {
			continue
		}
		label := sk.Name
		if sk.DisplayName != "" {
			label = fmt.Sprintf("%s (%s)", sk.Name, sk.DisplayName)
		}
		sb.WriteString(fmt.Sprintf("- **%s** [%s]: %s (path=`%s`)\n", label, sk.Source, sk.Description, filepath.Join(sk.Path, "SKILL.md")))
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
	content, mdPath, extras, err := s.skills.ReadSkillContentForAgent(s.a2aCfg.CallerAgentID, name)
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

func (s *Server) toolReadTurn(args map[string]any) (string, bool) {
	if s.store == nil {
		return "MuseDesk store unavailable", true
	}
	callerWS, scoped, wsErr := s.resolveCallerWorkspaceScope()
	if wsErr != nil {
		return wsErr.Error(), true
	}
	threadID := strArg(args, "threadId")
	if threadID == "" {
		return "threadId is required", true
	}
	if scoped {
		tWS, found, _ := s.store.ResolveThreadWorkspaceScope(threadID)
		if !found || tWS != callerWS {
			return "403 Forbidden: cross-workspace turn access denied", true
		}
	}
	seq := intArgExact(args, "seq", 0)
	if seq < 1 {
		return "seq is required and must be a positive 1-based turn index", true
	}
	window := intArgExact(args, "window", 2)
	if window < 0 {
		window = 0
	}
	if window > 8 {
		window = 8
	}

	msgs, total, err := s.store.GetThreadMessagesRange(threadID, seq, window)
	if err != nil {
		return fmt.Sprintf("read_turn error: %v", err), true
	}
	if total == 0 {
		return fmt.Sprintf("Thread %q has no messages.", threadID), false
	}
	if len(msgs) == 0 {
		return fmt.Sprintf("Turn seq %d is out of range for thread %q (total turns: %d).", seq, threadID, total), true
	}

	startSeq := seq - window
	if startSeq < 1 {
		startSeq = 1
	}
	endSeq := startSeq + len(msgs) - 1

	var sb strings.Builder
	sb.WriteString(fmt.Sprintf("# Verbatim Turns: `%s` (seq %d–%d of %d, target seq %d)\n\n", threadID, startSeq, endSeq, total, seq))
	const totalBudget = 24000
	written := 0
	for i, m := range msgs {
		curSeq := startSeq + i
		role := m.From
		if role != "user" && role != "system" && m.Engine != "" {
			role = "assistant(" + m.Engine + ")"
		}
		targetTag := ""
		if curSeq == seq {
			targetTag = " [TARGET]"
		}
		tsStr := ""
		if m.TS > 0 {
			tsStr = " " + time.UnixMilli(m.TS).Format("2006-01-02 15:04:05")
		}
		var entry strings.Builder
		entry.WriteString(fmt.Sprintf("## [seq %d]%s [%s%s]\n", curSeq, targetTag, role, tsStr))
		entry.WriteString(truncateRunes(strings.TrimSpace(m.Text), 6000))
		entry.WriteString("\n")
		if strings.TrimSpace(m.Steps) != "" {
			entry.WriteString("\nSteps:\n")
			entry.WriteString(truncateRunes(strings.TrimSpace(m.Steps), 1200))
			entry.WriteString("\n")
		}
		entry.WriteString("\n")
		chunk := entry.String()
		if written > 0 && written+len(chunk) > totalBudget {
			sb.WriteString("...(truncated to stay within response budget)\n")
			break
		}
		sb.WriteString(chunk)
		written += len(chunk)
	}
	return sb.String(), false
}

func (s *Server) toolGetWorkingMemory(args map[string]any) (string, bool) {
	if s.store == nil {
		return "MuseDesk store unavailable", true
	}
	callerWS, scoped, wsErr := s.resolveCallerWorkspaceScope()
	if wsErr != nil {
		return wsErr.Error(), true
	}
	threadID := strArg(args, "threadId")
	if threadID == "" {
		return "threadId is required", true
	}
	tWS, found, _ := s.store.ResolveThreadWorkspaceScope(threadID)
	if scoped {
		if !found || tWS != callerWS {
			return "403 Forbidden: cross-workspace working memory access denied", true
		}
	}
	items, err := s.store.ListEffectiveMemoryItems(threadID, tWS, true)
	if err != nil {
		return fmt.Sprintf("working memory lookup error: %v", err), true
	}
	if len(items) == 0 {
		return fmt.Sprintf("No working memory items recorded for thread %q.", threadID), false
	}

	type slotSpec struct {
		key   string
		title string
	}
	slots := []slotSpec{
		{key: "constraint", title: "1. Constraints (Locked & Active)"},
		{key: "decision", title: "2. Decisions"},
		{key: "dead_end", title: "3. Dead Ends (Do Not Retry)"},
		{key: "working_set", title: "4. Working Set"},
		{key: "fact", title: "5. Facts"},
		{key: "cursor", title: "6. Cursor (Current Progress & Next Step)"},
	}
	grouped := map[string][]storage.MemoryItem{}
	var other []storage.MemoryItem
	var staleItems []storage.MemoryItem
	lockedCount := 0

	for _, it := range items {
		if it.Locked {
			lockedCount++
		}
		if it.Stale {
			staleItems = append(staleItems, it)
		}
		canon := canonicalMemorySlot(it.Slot)
		if canon == "" {
			other = append(other, it)
		} else {
			grouped[canon] = append(grouped[canon], it)
		}
	}

	var sb strings.Builder
	sb.WriteString(fmt.Sprintf("# Working Memory Ledger: `%s` (%d items, %d locked, %d stale)\n", threadID, len(items), lockedCount, len(staleItems)))
	if epochs, eerr := s.store.ListSessionEpochs(threadID, 1); eerr == nil && len(epochs) > 0 {
		ep := epochs[0]
		sb.WriteString(fmt.Sprintf("Latest Epoch: #%d (engine=%s, reason=%s, context=%.1f%%, carried=%d)\n",
			ep.EpochNum, ep.Engine, ep.Reason, ep.ContextPercent, ep.CarriedCount))
	}
	sb.WriteString("\n")

	formatItem := func(it storage.MemoryItem, showSlot bool) string {
		var tags []string
		if it.Locked {
			tags = append(tags, "[LOCKED]")
		}
		if it.Stale {
			tags = append(tags, "[STALE]")
		}
		if showSlot {
			tags = append(tags, "("+it.Slot+")")
		}
		prefix := ""
		if len(tags) > 0 {
			prefix = strings.Join(tags, " ") + " "
		}
		var meta []string
		if it.FilePath != "" {
			meta = append(meta, fmt.Sprintf("file=`%s`", it.FilePath))
		}
		if it.RefSeq > 0 {
			meta = append(meta, fmt.Sprintf("[ref: seq %d]", it.RefSeq))
		}
		suffix := ""
		if len(meta) > 0 {
			suffix = " " + strings.Join(meta, " ")
		}
		return fmt.Sprintf("- %s%s%s\n", prefix, strings.TrimSpace(it.Content), suffix)
	}

	if len(staleItems) > 0 {
		sb.WriteString(fmt.Sprintf("## Stale Warnings (%d item(s) flagged `[STALE]` below — verify files before relying)\n", len(staleItems)))
		for _, it := range staleItems {
			loc := it.FilePath
			if loc == "" {
				loc = truncateRunes(strings.TrimSpace(it.Content), 60)
			}
			slotLabel := canonicalMemorySlot(it.Slot)
			if slotLabel == "" {
				slotLabel = it.Slot
			}
			if it.ID != "" {
				sb.WriteString(fmt.Sprintf("- `%s` [%s] `%s`\n", it.ID, slotLabel, loc))
			} else {
				sb.WriteString(fmt.Sprintf("- [%s] `%s`\n", slotLabel, loc))
			}
		}
		sb.WriteString("\n")
	}

	for _, sp := range slots {
		list := grouped[sp.key]
		sb.WriteString("## " + sp.title + "\n")
		if len(list) == 0 {
			sb.WriteString("- (none)\n\n")
			continue
		}
		for _, it := range list {
			sb.WriteString(formatItem(it, false))
		}
		sb.WriteString("\n")
	}

	if len(other) > 0 {
		sb.WriteString("## Other Memory Items\n")
		for _, it := range other {
			sb.WriteString(formatItem(it, true))
		}
		sb.WriteString("\n")
	}

	sb.WriteString(fmt.Sprintf("Use `musedesk_read_turn(threadId=%q, seq=N)` to hydrate exact verbatim turns for any `[ref: seq N]` citation.", threadID))
	return sb.String(), false
}

func (s *Server) toolListTargets(args map[string]any) (string, bool) {
	query := strArg(args, "query")
	includeGroups := boolArgDefault(args, "includeGroups", true)
	client := newA2AClient(s.a2aCfg)
	raw, err := client.listTargets(context.Background(), query, includeGroups)
	if err != nil {
		return fmt.Sprintf("musedesk_list_targets failed: %v", err), true
	}
	return raw, false
}

func (s *Server) toolSendMessage(args map[string]any) (string, bool) {
	targetThreadID := strArg(args, "targetThreadId")
	content := strArg(args, "content")
	mode := strArg(args, "mode")
	mentionAgentIDs := strSliceArg(args, "mentionAgentIds")
	artifactPaths := strSliceArg(args, "artifactPaths")
	if targetThreadID == "" {
		return "targetThreadId is required", true
	}
	if content == "" {
		return "content is required", true
	}
	client := newA2AClient(s.a2aCfg)
	raw, statusCode, err := client.sendMessage(context.Background(), targetThreadID, content, mode, mentionAgentIDs, artifactPaths)
	if err != nil {
		return fmt.Sprintf("musedesk_send_message failed: %v", err), true
	}
	if statusCode == http.StatusUnauthorized || statusCode >= 500 {
		return fmt.Sprintf("musedesk_send_message failed (HTTP %d): %s", statusCode, raw), true
	}
	// Return structured guardrail/delivery JSON directly with isError=false so the LLM
	// can read status (delivered | blocked_hop_limit | blocked_notify_terminal | blocked_rate_limit | rejected_by_user) cleanly.
	if statusCode >= 400 && !strings.HasPrefix(raw, "{") {
		return fmt.Sprintf("musedesk_send_message error (HTTP %d): %s", statusCode, raw), true
	}
	return raw, false
}

func (s *Server) toolWorkflowUpdate(args map[string]any) (string, bool) {
	action := strings.ToLower(strings.TrimSpace(strArg(args, "action")))
	summary := strings.TrimSpace(strArg(args, "summary"))
	deliverableTitle := strings.TrimSpace(strArg(args, "deliverableTitle"))
	deliverablePath := strings.TrimSpace(strArg(args, "deliverablePath"))
	reason := strings.TrimSpace(strArg(args, "reason"))
	if action != "complete" && action != "reject" && action != "block" {
		return "action must be 'complete', 'reject', or 'block'", true
	}
	client := newA2AClient(s.a2aCfg)
	raw, statusCode, err := client.workflowUpdate(context.Background(), action, summary, deliverableTitle, deliverablePath, reason)
	if err != nil {
		return fmt.Sprintf("musedesk_workflow_update failed: %v", err), true
	}
	if statusCode >= 400 {
		return fmt.Sprintf("musedesk_workflow_update rejected (HTTP %d): %s", statusCode, raw), true
	}
	return raw, false
}

func (s *Server) toolAdminListResources(args map[string]any) (string, bool) {
	scopes := strSliceArg(args, "scopes")
	query := strArg(args, "query")
	client := newA2AClient(s.a2aCfg)
	raw, statusCode, err := client.adminListResources(context.Background(), scopes, query)
	if err != nil {
		return fmt.Sprintf("musedesk_admin_list_resources failed: %v", err), true
	}
	if statusCode >= 400 {
		return raw, true
	}
	return raw, false
}

func (s *Server) toolAdminApplyPlan(rawArgs json.RawMessage) (string, bool) {
	client := newA2AClient(s.a2aCfg)
	raw, statusCode, err := client.adminApplyPlan(context.Background(), rawArgs)
	if err != nil {
		return fmt.Sprintf("musedesk_admin_apply_plan failed: %v", err), true
	}
	if statusCode >= 400 {
		return raw, true
	}
	var parsed struct {
		OK bool `json:"ok"`
	}
	if json.Unmarshal([]byte(raw), &parsed) == nil && !parsed.OK {
		return raw, true
	}
	return raw, false
}

func (s *Server) toolAdminGenesisCall(path string, rawArgs json.RawMessage) (string, bool) {
	client := newA2AClient(s.a2aCfg)
	raw, statusCode, err := client.adminGenesisCall(context.Background(), path, rawArgs)
	if err != nil {
		return fmt.Sprintf("admin genesis tool failed: %v", err), true
	}
	if statusCode >= 400 {
		return raw, true
	}
	var parsed struct {
		OK bool `json:"ok"`
	}
	if json.Unmarshal([]byte(raw), &parsed) == nil && !parsed.OK {
		return raw, true
	}
	return raw, false
}

func boolArgDefault(m map[string]any, k string, def bool) bool {
	if m == nil {
		return def
	}
	raw, exists := m[k]
	if !exists || raw == nil {
		return def
	}
	if v, ok := raw.(bool); ok {
		return v
	}
	return def
}

func strSliceArg(m map[string]any, k string) []string {
	if m == nil {
		return nil
	}
	raw, ok := m[k]
	if !ok || raw == nil {
		return nil
	}
	switch arr := raw.(type) {
	case []string:
		out := make([]string, 0, len(arr))
		for _, item := range arr {
			if s := strings.TrimSpace(item); s != "" {
				out = append(out, s)
			}
		}
		return out
	case []any:
		out := make([]string, 0, len(arr))
		for _, item := range arr {
			if s, ok := item.(string); ok {
				if trimmed := strings.TrimSpace(s); trimmed != "" {
					out = append(out, trimmed)
				}
			}
		}
		return out
	default:
		return nil
	}
}

func canonicalMemorySlot(slot string) string {
	switch storage.CanonicalMemorySlot(slot) {
	case "constraint", "decision", "dead_end", "working_set", "fact", "cursor":
		return storage.CanonicalMemorySlot(slot)
	default:
		return ""
	}
}

func intArgExact(m map[string]any, k string, def int) int {
	if m == nil {
		return def
	}
	raw, exists := m[k]
	if !exists || raw == nil {
		return def
	}
	switch v := raw.(type) {
	case float64:
		return int(v)
	case int:
		return v
	case int64:
		return int(v)
	default:
		return def
	}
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
