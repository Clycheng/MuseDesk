package driver

import (
	"fmt"
	"strings"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func builtinAPIToolDefs(perm protocol.PermissionMode, hasRelay bool, hasWorkflow bool, hasPlatformAdmin bool) []apiToolDef {
	defs := []apiToolDef{
		{
			Name:        "fs_list",
			Description: "List files and directories inside the current workspace (max 200 entries). Automatically skips .git and sensitive files.",
			Parameters: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"path": map[string]any{
						"type":        "string",
						"description": "Optional relative directory path inside the workspace. Defaults to workspace root.",
					},
					"max_depth": map[string]any{
						"type":        "integer",
						"description": "Traversal depth from 1 to 5. Defaults to 2.",
					},
				},
			},
		},
		{
			Name:        "fs_read",
			Description: "Read a text file from the workspace or an attached file path with optional line pagination. Returns metadata for binary files.",
			Parameters: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"path": map[string]any{
						"type":        "string",
						"description": "Relative path inside the workspace or an explicit referenced local attachment path.",
					},
					"start_line": map[string]any{
						"type":        "integer",
						"description": "1-based starting line number (default 1).",
					},
					"end_line": map[string]any{
						"type":        "integer",
						"description": "1-based inclusive ending line number (max 500 lines per call).",
					},
				},
				"required": []string{"path"},
			},
		},
		{
			Name:        "fs_search",
			Description: "Search text content and filenames inside the workspace (up to 50 matches). Automatically skips .git, sensitive files, and binaries.",
			Parameters: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"query": map[string]any{
						"type":        "string",
						"description": "Search keyword or regex pattern.",
					},
					"path": map[string]any{
						"type":        "string",
						"description": "Optional subdirectory inside the workspace to narrow search.",
					},
					"is_regex": map[string]any{
						"type":        "boolean",
						"description": "Treat query as a regular expression when true.",
					},
				},
				"required": []string{"query"},
			},
		},
		{
			Name:        "skill_read",
			Description: "Read an installed MuseDesk skill's SKILL.md instructions on demand, or omit name to list available skills.",
			Parameters: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"name": map[string]any{
						"type":        "string",
						"description": "Optional skill directory name. Leave empty to list installed skills.",
					},
				},
			},
		},
		{
			Name:        "memory_search",
			Description: "Search local cross-engine historical sessions and shared documents in MuseDesk memory.",
			Parameters: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"query": map[string]any{
						"type":        "string",
						"description": "Search query for prior sessions or shared documents.",
					},
					"limit": map[string]any{
						"type":        "integer",
						"description": "Maximum number of results (1 to 20, default 6).",
					},
				},
				"required": []string{"query"},
			},
		},
	}

	if perm != protocol.PermissionReadOnly {
		defs = append(defs,
			apiToolDef{
				Name:        "fs_write",
				Description: "Create, overwrite, or replace text in a workspace file. Restricted strictly to the current workspace and subject to permission mode.",
				Parameters: map[string]any{
					"type": "object",
					"properties": map[string]any{
						"path": map[string]any{
							"type":        "string",
							"description": "Relative file path inside the workspace.",
						},
						"mode": map[string]any{
							"type":        "string",
							"enum":        []string{"overwrite", "replace"},
							"description": "Write mode: 'overwrite' (default) writes full content; 'replace' replaces a single exact match of old_text with new_text.",
						},
						"content": map[string]any{
							"type":        "string",
							"description": "Full file content when mode is 'overwrite'.",
						},
						"old_text": map[string]any{
							"type":        "string",
							"description": "Exact existing text to replace when mode is 'replace'.",
						},
						"new_text": map[string]any{
							"type":        "string",
							"description": "Replacement text when mode is 'replace'.",
						},
					},
					"required": []string{"path"},
				},
			},
			apiToolDef{
				Name:        "run_command",
				Description: "Run a local shell command inside the workspace directory with a hard timeout (max 60s). Subject to permission mode.",
				Parameters: map[string]any{
					"type": "object",
					"properties": map[string]any{
						"command": map[string]any{
							"type":        "string",
							"description": "Shell command to execute in the workspace directory.",
						},
						"timeout_seconds": map[string]any{
							"type":        "integer",
							"description": "Command timeout in seconds (1 to 60, default 60).",
						},
					},
					"required": []string{"command"},
				},
			},
		)
	}
	if hasRelay {
		defs = append(defs,
			apiToolDef{
				Name:        "musedesk_list_targets",
				Description: "List reachable MuseDesk DM assistants and group threads on this local host so you can notify or hand off work to another thread.",
				Parameters: map[string]any{
					"type": "object",
					"properties": map[string]any{
						"query": map[string]any{
							"type":        "string",
							"description": "Optional keyword filter across target name, role, capability summary, group members, or project name.",
						},
						"includeGroups": map[string]any{
							"type":        "boolean",
							"description": "Whether to include group threads (default true).",
						},
					},
				},
			},
			apiToolDef{
				Name:        "musedesk_send_message",
				Description: "Deliver a cross-thread notification (mode='notify', default) or formal task handoff (mode='handoff') to another MuseDesk DM or group thread. Server guardrails enforce hop limits, transparent relayed identity, handoff approval/trusted-partner policy, and per-turn rate limits.",
				Parameters: map[string]any{
					"type": "object",
					"properties": map[string]any{
						"targetThreadId": map[string]any{
							"type":        "string",
							"description": "Target DM or group thread ID returned by musedesk_list_targets.",
						},
						"content": map[string]any{
							"type":        "string",
							"description": "Concise summary or handoff instructions (non-empty, max 8000 characters).",
						},
						"mode": map[string]any{
							"type":        "string",
							"enum":        []string{"notify", "handoff"},
							"description": "'notify' (default) shares an update without further auto-propagation; 'handoff' delegates a formal task (may ask the user for approval unless target is a trusted partner and sender is not read-only).",
						},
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
					"required": []string{"targetThreadId", "content"},
				},
			},
		)
	}
	if hasWorkflow {
		defs = append(defs, apiToolDef{
			Name:        "musedesk_workflow_update",
			Description: "Submit the structured result for your active step in an automated project group workflow (action='complete' to deliver, action='block' to pause awaiting missing user input without running downstream steps, or action='reject' on a review step).",
			Parameters: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"action": map[string]any{
						"type":        "string",
						"enum":        []string{"complete", "reject", "block"},
						"description": "'complete' submits this step's deliverable; 'block' pauses at this step awaiting user input; 'reject' (review step only) sends revision notes back.",
					},
					"summary": map[string]any{
						"type":        "string",
						"description": "Concise summary of the deliverable, blocking issue, or review verdict (max 400 characters).",
					},
					"deliverableTitle": map[string]any{
						"type":        "string",
						"description": "Optional clear title for the deliverable card when action='complete'.",
					},
					"deliverablePath": map[string]any{
						"type":        "string",
						"description": "Optional relative or workspace-local file path generated for this milestone.",
					},
					"reason": map[string]any{
						"type":        "string",
						"description": "Required specific revision or blocking reason when action='reject' or action='block'.",
					},
				},
				"required": []string{"action", "summary"},
			},
		})
	}
	if hasPlatformAdmin {
		defs = append(defs,
			apiToolDef{
				Name:        "musedesk_admin_list_resources",
				Description: "Read-only platform inventory for the dedicated Platform Secretary. Lists sanitized workspaces, employees (agents), groups, official/private skills, ready engines, and local node summary before drafting a team setup plan.",
				Parameters: map[string]any{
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
			apiToolDef{
				Name:        "musedesk_admin_apply_plan",
				Description: "Submit one batched L2/L3 team-orchestration plan (create up to 20 employees, updateAgents name/role/grad, up to 5 project groups, updateGroups, or Option-B controlled deletion of same-workspace idle non-admin agents/groups). Pure updateAgents on direct user turn executes immediately.",
				Parameters: map[string]any{
					"type": "object",
					"properties": func() map[string]any {
						props := map[string]any{
							"summary": map[string]any{
								"type":        "string",
								"description": "One-sentence Owner-facing summary of this batch setup plan (1-200 chars).",
							},
							"createAgents": map[string]any{
								"type":        "array",
								"maxItems":    20,
								"description": "Up to 20 new employees to create in this batch.",
								"items": map[string]any{
									"type": "object",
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
														"type": "object",
														"properties": map[string]any{
															"id":     map[string]any{"type": "string"},
															"source": map[string]any{"type": "string", "enum": []string{"official", "private"}},
														},
														"required": []string{"id", "source"},
													},
												},
												"grad": map[string]any{"type": "integer", "minimum": 0, "maximum": 5},
											},
										},
									},
									"required": []string{"name", "role"},
								},
							},
							"createGroups": map[string]any{
								"type":        "array",
								"maxItems":    5,
								"description": "Up to 5 new standard or automated project groups to create in this batch.",
								"items": map[string]any{
									"type": "object",
									"properties": map[string]any{
										"name":          map[string]any{"type": "string", "description": "Group name (1-60 chars)."},
										"workspaceId":   map[string]any{"type": "string", "description": "Optional workspaceId or '__general__'."},
										"workspacePath": map[string]any{"type": "string", "description": "Optional existing safe directory path."},
										"memberRefs":    map[string]any{"type": "array", "minItems": 2, "maxItems": 20, "items": map[string]any{"type": "string"}, "description": "Existing agentIds or createAgents[].clientRef values (at least 2 unique members)."},
										"leadRef":       map[string]any{"type": "string", "description": "Optional lead memberRef (defaults to first member)."},
										"runMode":       map[string]any{"type": "string", "enum": []string{"discussion", "execution"}, "description": "Optional group run mode ('discussion' default for free groups; 'execution' default when workflow is attached)."},
										"workflow": map[string]any{
											"type": "object",
											"properties": map[string]any{
												"gateMode": map[string]any{"type": "string", "enum": []string{"checkpoint", "auto"}},
												"goal":     map[string]any{"type": "string"},
												"steps": map[string]any{
													"type":     "array",
													"minItems": 2,
													"maxItems": 5,
													"items": map[string]any{
														"type": "object",
														"properties": map[string]any{
															"title":                 map[string]any{"type": "string"},
															"agentRef":              map[string]any{"type": "string"},
															"isReviewStep":          map[string]any{"type": "boolean"},
															"rejectTargetStepIndex": map[string]any{"type": "integer", "minimum": 0},
														},
														"required": []string{"title", "agentRef"},
													},
												},
											},
											"required": []string{"steps"},
										},
									},
									"required": []string{"name", "memberRefs"},
								},
							},
						}
						appendAdminApplyPlanExtendedProps(props)
						return props
					}(),
					"required": []string{"summary"},
				},
			},
		)
	}
	return filterCloudSandboxTools(defs)
}

func openAIToolsPayload(defs []apiToolDef) []map[string]any {
	if len(defs) == 0 {
		return nil
	}
	out := make([]map[string]any, 0, len(defs))
	for _, d := range defs {
		out = append(out, map[string]any{
			"type": "function",
			"function": map[string]any{
				"name":        d.Name,
				"description": d.Description,
				"parameters":  d.Parameters,
			},
		})
	}
	return out
}

func anthropicToolsPayload(defs []apiToolDef) []map[string]any {
	if len(defs) == 0 {
		return nil
	}
	out := make([]map[string]any, 0, len(defs))
	for _, d := range defs {
		out = append(out, map[string]any{
			"name":         d.Name,
			"description":  d.Description,
			"input_schema": d.Parameters,
		})
	}
	return out
}

func buildAPIToolsSystemInstruction(opts SessionOptions) string {
	perm := opts.Permission
	if perm == "" {
		perm = protocol.PermissionAuto
	}
	var sb strings.Builder
	sb.WriteString("## Local Workspace Tools\n")
	if strings.TrimSpace(opts.WorkspacePath) != "" {
		fmt.Fprintf(&sb, "- Workspace root: `%s`\n", opts.WorkspacePath)
	}
	if len(opts.AllowedRoots) > 0 {
		fmt.Fprintf(&sb, "- Allowed workspace roots: `%s`\n", strings.Join(opts.AllowedRoots, "`, `"))
	}
	if strings.TrimSpace(opts.GitAuthorEmail) != "" {
		authorName := strings.TrimSpace(opts.GitAuthorName)
		if authorName == "" {
			authorName = "workspace-author"
		}
		fmt.Fprintf(&sb, "- Workspace Git identity policy (STRICT): commits in this workspace MUST use `%s <%s>`.\n", authorName, strings.TrimSpace(opts.GitAuthorEmail))
	}
	fmt.Fprintf(&sb, "- Permission mode: `%s`\n", perm)
	sb.WriteString("- Use `fs_list`, `fs_read`, and `fs_search` to inspect workspace files (including user-referenced documents and spreadsheets).\n")
	sb.WriteString("- Use `skill_read` to load full `SKILL.md` instructions on demand whenever a task matches an installed skill.\n")
	sb.WriteString("- Use `memory_search` when the user refers to prior sessions or shared documents.\n")
	if perm == protocol.PermissionReadOnly {
		sb.WriteString("- Current mode is read-only: do not attempt to modify files or execute commands.\n")
	} else if isSessionShellDisabled(opts) {
		sb.WriteString("- Use `fs_write` to save reports, notes, or code edits inside the workspace (shell commands are disabled in this isolated sandbox).\n")
	} else {
		sb.WriteString("- Use `fs_write` to save reports, notes, or code edits inside the workspace, and `run_command` for bounded workspace commands.\n")
	}
	if opts.RelayListTargets != nil && opts.RelaySendMessage != nil {
		sb.WriteString("- Use `musedesk_list_targets` and `musedesk_send_message` when the user asks you to notify or hand off work to another assistant or group on this machine. Default to `mode: \"notify\"`; use `mode: \"handoff\"` only for formal task delegation, and never auto-reply back and forth on sync notices.\n")
	}
	if opts.WorkflowUpdate != nil {
		sb.WriteString("- When working on an automated project group step (`<workflow_step>`), call `musedesk_workflow_update` after finishing (`action: \"complete\"`), if blocked awaiting missing user input/files (`action: \"block\"` with `reason`), or on a review step (`action: \"reject\"`).\n")
	}
	if opts.AdminAuthorized != nil && opts.AdminAuthorized() && opts.AdminListResources != nil && opts.AdminApplyPlan != nil {
		sb.WriteString("- Platform Secretary Control Plane: Call `musedesk_admin_list_resources` first to inspect existing workspaces, employees, groups, skills, and ready engines, then batch creations, `updateAgents` (rename/role/grad on same-workspace non-admin employees), `updateGroups`, or Option-B same-workspace controlled deletions (`deleteAgentIds`/`deleteGroupIds`, <=30m free-delete, older requires approval) into a single `musedesk_admin_apply_plan` call. Never attempt privilege escalation, cross-workspace modification/deletion, or cross-account access.\n")
	}
	return strings.TrimSpace(sb.String())
}
