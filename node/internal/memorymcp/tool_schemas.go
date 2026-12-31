package memorymcp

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
