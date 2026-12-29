package driver

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/diagnostics"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

const (
	apiMaxToolSteps       = 12
	apiMaxToolOutputBytes = diagnostics.MaxInlineToolOutputBytes
	apiMaxWriteBytes      = 512 * 1024
	apiMaxCmdTimeout      = 60 * time.Second
	apiMaxCmdCaptureBytes = 64 * 1024
	apiMaxListEntries     = 200
	apiMaxSearchHits      = 50
	apiMaxSearchFileBytes = 2 << 20 // 2 MiB
	apiDefaultReadLines   = 200
	apiMaxReadLines       = 500
)

type apiToolDef struct {
	Name        string
	Description string
	Parameters  map[string]any
}

type apiToolCall struct {
	ID        string
	Name      string
	Arguments string
}

type apiStepResult struct {
	Text         string
	ToolCalls    []apiToolCall
	FinishReason string
	InputTokens  int
	OutputTokens int
	TotalTokens  int
	HTTPStatus   int
	RawErrBody   string
	Err          error
}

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
		sb.WriteString(fmt.Sprintf("- Workspace root: `%s`\n", opts.WorkspacePath))
	}
	if len(opts.AllowedRoots) > 0 {
		sb.WriteString(fmt.Sprintf("- Allowed workspace roots: `%s`\n", strings.Join(opts.AllowedRoots, "`, `")))
	}
	if strings.TrimSpace(opts.GitAuthorEmail) != "" {
		authorName := strings.TrimSpace(opts.GitAuthorName)
		if authorName == "" {
			authorName = "workspace-author"
		}
		sb.WriteString(fmt.Sprintf("- Workspace Git identity policy (STRICT): commits in this workspace MUST use `%s <%s>`.\n", authorName, strings.TrimSpace(opts.GitAuthorEmail)))
	}
	sb.WriteString(fmt.Sprintf("- Permission mode: `%s`\n", perm))
	sb.WriteString("- Use `fs_list`, `fs_read`, and `fs_search` to inspect workspace files (including user-referenced documents and spreadsheets).\n")
	sb.WriteString("- Use `skill_read` to load full `SKILL.md` instructions on demand whenever a task matches an installed skill.\n")
	sb.WriteString("- Use `memory_search` when the user refers to prior sessions or shared documents.\n")
	if perm == protocol.PermissionReadOnly {
		sb.WriteString("- Current mode is read-only: do not attempt to modify files or execute commands.\n")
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

func expandHomePath(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "~" || strings.HasPrefix(trimmed, "~/") || strings.HasPrefix(trimmed, `~\`) {
		if home, err := os.UserHomeDir(); err == nil && home != "" {
			if trimmed == "~" {
				return home
			}
			return filepath.Join(home, filepath.FromSlash(strings.ReplaceAll(trimmed[2:], "\\", "/")))
		}
	}
	return trimmed
}

func isWithinRoot(target, root string) bool {
	return config.IsWithinRootCrossPlatform(target, root)
}

func evalExistingPath(raw string) (string, error) {
	cleaned := filepath.Clean(expandHomePath(raw))
	abs, err := filepath.Abs(cleaned)
	if err != nil {
		return "", err
	}
	realPath, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return "", err
	}
	return filepath.Clean(realPath), nil
}

func resolveAttachmentsDir(opts SessionOptions) string {
	if strings.TrimSpace(opts.AttachmentsDir) != "" {
		return filepath.Clean(expandHomePath(opts.AttachmentsDir))
	}
	for _, d := range opts.ExtraDirs {
		clean := filepath.Clean(expandHomePath(d))
		if strings.EqualFold(filepath.Base(clean), "attachments") {
			return clean
		}
	}
	return ""
}

func hasSensitiveRelativeSegment(rel string) bool {
	slashed := "/" + strings.TrimPrefix(strings.ToLower(filepath.ToSlash(rel)), "/")
	return config.IsSensitiveDir(slashed)
}

func normalizeCandidateAgainstAllowedRoots(candidate string, opts SessionOptions, cleanWorkspace, realWorkspace string) string {
	if !filepath.IsAbs(candidate) {
		return candidate
	}
	if !isWithinRoot(candidate, realWorkspace) && isWithinRoot(candidate, cleanWorkspace) {
		if rel, rErr := filepath.Rel(cleanWorkspace, candidate); rErr == nil {
			return filepath.Clean(filepath.Join(realWorkspace, rel))
		}
	}
	for _, raw := range opts.AllowedRoots {
		cleanRoot, err := filepath.Abs(filepath.Clean(expandHomePath(raw)))
		if err != nil || cleanRoot == "" {
			continue
		}
		realRoot, err := evalExistingPath(raw)
		if err != nil || realRoot == "" {
			continue
		}
		if !isWithinRoot(candidate, realRoot) && isWithinRoot(candidate, cleanRoot) {
			if rel, rErr := filepath.Rel(cleanRoot, candidate); rErr == nil {
				return filepath.Clean(filepath.Join(realRoot, rel))
			}
		}
	}
	return candidate
}

func resolveAllowedWorkspaceRoots(opts SessionOptions, realWorkspace string) []string {
	roots := []string{realWorkspace}
	seen := map[string]bool{realWorkspace: true}
	for _, raw := range opts.AllowedRoots {
		r, err := evalExistingPath(raw)
		if err != nil || r == "" || seen[r] {
			continue
		}
		if config.IsSensitiveDir(r) || config.IsSensitiveLocalPath(r) {
			continue
		}
		seen[r] = true
		roots = append(roots, r)
	}
	return filterCloudSandboxAllowedRoots(roots)
}

func matchingAllowedRoot(target string, roots []string) (string, bool) {
	for _, root := range roots {
		if isWithinRoot(target, root) {
			return root, true
		}
	}
	return "", false
}

func resolveWorkspaceReadPath(opts SessionOptions, rawPath string, allowEmptyRoot bool, allowAttachments bool) (string, string, error) {
	wsRaw := strings.TrimSpace(opts.WorkspacePath)
	if wsRaw == "" {
		return "", "", fmt.Errorf("workspace path is not configured")
	}
	realWorkspace, err := evalExistingPath(wsRaw)
	if err != nil {
		return "", "", fmt.Errorf("workspace directory unavailable: %w", err)
	}
	cleanWorkspace, err := filepath.Abs(filepath.Clean(expandHomePath(wsRaw)))
	if err != nil {
		return "", "", fmt.Errorf("workspace path invalid: %w", err)
	}
	allowedRoots := resolveAllowedWorkspaceRoots(opts, realWorkspace)

	expanded := expandHomePath(rawPath)
	if expanded == "" {
		return resolveEmptyWorkspaceRoot(realWorkspace, allowEmptyRoot, allowedRoots)
	}
	if err := config.ValidateUnsafeWindowsPath(expanded); err != nil {
		return "", "", fmt.Errorf("access denied: unsafe path format is blocked by security policy")
	}

	var candidate string
	if filepath.IsAbs(expanded) {
		candidate = filepath.Clean(expanded)
	} else {
		candidate = filepath.Clean(filepath.Join(realWorkspace, expanded))
	}

	// Check attachment directory allowlist first only for explicit absolute paths on fs_read.
	attDirRaw := ""
	if allowAttachments && filepath.IsAbs(expanded) {
		attDirRaw = resolveSandboxSafeAttachmentsDir(opts)
	}

	inAttachmentsCandidate := false
	realAttDir := ""
	if attDirRaw != "" {
		if rAtt, aErr := evalExistingPath(attDirRaw); aErr == nil {
			realAttDir = rAtt
			if isWithinRoot(candidate, realAttDir) || isWithinRoot(candidate, filepath.Clean(attDirRaw)) {
				inAttachmentsCandidate = true
			}
		}
	}

	if inAttachmentsCandidate {
		if config.IsSensitiveFilename(filepath.Base(candidate)) {
			return "", "", fmt.Errorf("access denied: sensitive file is blocked by security policy")
		}
		realTarget, err := filepath.EvalSymlinks(candidate)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				return "", "", fmt.Errorf("file not found: %s", filepath.Base(candidate))
			}
			return "", "", fmt.Errorf("failed to resolve path: %w", err)
		}
		realTarget = filepath.Clean(realTarget)
		if !isWithinRoot(realTarget, realAttDir) {
			return "", "", fmt.Errorf("access denied: path escapes allowed attachments directory")
		}
		if config.IsSensitiveFilename(filepath.Base(realTarget)) {
			return "", "", fmt.Errorf("access denied: sensitive file is blocked by security policy")
		}
		if relAtt, rErr := filepath.Rel(realAttDir, realTarget); rErr != nil || hasSensitiveRelativeSegment(relAtt) {
			return "", "", fmt.Errorf("access denied: sensitive path is blocked by security policy")
		}
		return realTarget, filepath.Base(realTarget), nil
	}

	// Normalize absolute paths passed under a symlinked workspace or allowed root (e.g. macOS /var -> /private/var)
	// before running all workspace boundary and security checks.
	if filepath.IsAbs(expanded) {
		candidate = normalizeCandidateAgainstAllowedRoots(candidate, opts, cleanWorkspace, realWorkspace)
	}

	// Regular workspace check: block sensitive paths and out-of-workspace targets before touching disk.
	if config.IsSensitiveLocalPath(candidate) {
		return "", "", fmt.Errorf("access denied: sensitive path is blocked by security policy")
	}
	matchedRoot, okRoot := matchingAllowedRoot(candidate, allowedRoots)
	if !okRoot {
		return "", "", fmt.Errorf("access denied: path is outside workspace boundary")
	}

	realTarget, err := filepath.EvalSymlinks(candidate)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			rel, _ := filepath.Rel(matchedRoot, candidate)
			return "", "", fmt.Errorf("path not found: %s", filepath.ToSlash(rel))
		}
		return "", "", fmt.Errorf("failed to resolve path: %w", err)
	}
	realTarget = filepath.Clean(realTarget)
	finalRoot, okFinal := matchingAllowedRoot(realTarget, allowedRoots)
	if !okFinal {
		return "", "", fmt.Errorf("access denied: symlink escapes workspace boundary")
	}
	if config.IsSensitiveLocalPath(realTarget) {
		return "", "", fmt.Errorf("access denied: sensitive path is blocked by security policy")
	}

	rel, err := filepath.Rel(finalRoot, realTarget)
	if err != nil || rel == "" {
		rel = "."
	}
	return realTarget, filepath.ToSlash(rel), nil
}

func resolveWorkspaceWritePath(opts SessionOptions, rawPath string) (string, string, error) {
	wsRaw := strings.TrimSpace(opts.WorkspacePath)
	if wsRaw == "" {
		return "", "", fmt.Errorf("workspace path is not configured")
	}
	realWorkspace, err := evalExistingPath(wsRaw)
	if err != nil {
		return "", "", fmt.Errorf("workspace directory unavailable: %w", err)
	}
	cleanWorkspace, err := filepath.Abs(filepath.Clean(expandHomePath(wsRaw)))
	if err != nil {
		return "", "", fmt.Errorf("workspace path invalid: %w", err)
	}
	allowedRoots := resolveAllowedWorkspaceRoots(opts, realWorkspace)

	expanded := expandHomePath(rawPath)
	if expanded == "" {
		return "", "", fmt.Errorf("path is required")
	}
	if err := config.ValidateUnsafeWindowsPath(expanded); err != nil {
		return "", "", fmt.Errorf("access denied: unsafe path format is blocked by security policy")
	}
	var candidate string
	if filepath.IsAbs(expanded) {
		candidate = normalizeCandidateAgainstAllowedRoots(filepath.Clean(expanded), opts, cleanWorkspace, realWorkspace)
	} else {
		candidate = filepath.Clean(filepath.Join(realWorkspace, expanded))
	}

	if config.IsSensitiveLocalPath(candidate) || config.IsSensitiveDir(candidate) {
		return "", "", fmt.Errorf("write denied: sensitive path is blocked by security policy")
	}
	matchedWriteRoot, okWriteRoot := matchingAllowedRoot(candidate, allowedRoots)
	if !okWriteRoot {
		return "", "", fmt.Errorf("write denied: path is outside workspace boundary")
	}
	if candidate == matchedWriteRoot {
		return "", "", fmt.Errorf("write denied: cannot overwrite workspace root directory")
	}

	// Walk up to the nearest existing ancestor to block symlinked parent escape on newly created files.
	ancestor := candidate
	for {
		_, lerr := os.Lstat(ancestor)
		if lerr == nil {
			break
		}
		if !errors.Is(lerr, os.ErrNotExist) {
			return "", "", fmt.Errorf("write denied: cannot inspect target path: %w", lerr)
		}
		parent := filepath.Dir(ancestor)
		if parent == ancestor {
			return "", "", fmt.Errorf("write denied: no valid ancestor inside workspace")
		}
		ancestor = parent
	}

	// If the target itself already exists, inspect it directly (including symlinks).
	if ancestor == candidate {
		st, err := os.Lstat(candidate)
		if err != nil {
			return "", "", fmt.Errorf("write denied: cannot stat target: %w", err)
		}
		if st.IsDir() {
			return "", "", fmt.Errorf("write denied: target path is a directory")
		}
		realTarget, err := filepath.EvalSymlinks(candidate)
		if err != nil {
			return "", "", fmt.Errorf("write denied: broken or unsafe symlink target")
		}
		realTarget = filepath.Clean(realTarget)
		finalWriteRoot, okFinalWrite := matchingAllowedRoot(realTarget, allowedRoots)
		if !okFinalWrite {
			return "", "", fmt.Errorf("write denied: symlink target escapes workspace boundary")
		}
		if config.IsSensitiveLocalPath(realTarget) || config.IsSensitiveDir(realTarget) {
			return "", "", fmt.Errorf("write denied: symlink targets sensitive path")
		}
		rel, _ := filepath.Rel(finalWriteRoot, realTarget)
		return realTarget, filepath.ToSlash(rel), nil
	}

	realAncestor, err := filepath.EvalSymlinks(ancestor)
	if err != nil {
		return "", "", fmt.Errorf("write denied: cannot resolve parent directory: %w", err)
	}
	realAncestor = filepath.Clean(realAncestor)
	if _, okAnc := matchingAllowedRoot(realAncestor, allowedRoots); !okAnc {
		return "", "", fmt.Errorf("write denied: parent symlink escapes workspace boundary")
	}
	if config.IsSensitiveLocalPath(realAncestor) || config.IsSensitiveDir(realAncestor) {
		return "", "", fmt.Errorf("write denied: parent directory is sensitive")
	}

	relTail, err := filepath.Rel(ancestor, candidate)
	if err != nil {
		return "", "", fmt.Errorf("write denied: invalid relative target path")
	}
	finalPath := filepath.Clean(filepath.Join(realAncestor, relTail))
	finalRoot, okFinalPath := matchingAllowedRoot(finalPath, allowedRoots)
	if !okFinalPath {
		return "", "", fmt.Errorf("write denied: resolved target escapes workspace boundary")
	}
	if config.IsSensitiveLocalPath(finalPath) || config.IsSensitiveDir(finalPath) {
		return "", "", fmt.Errorf("write denied: resolved target is sensitive")
	}
	rel, _ := filepath.Rel(finalRoot, finalPath)
	return finalPath, filepath.ToSlash(rel), nil
}

func resolveSkillFile(skillsDir, name string) (string, error) {
	if strings.TrimSpace(skillsDir) == "" {
		return "", fmt.Errorf("skills directory is not configured")
	}
	cleanName := strings.TrimSpace(name)
	if cleanName == "" {
		return "", fmt.Errorf("skill name is required")
	}
	if strings.ContainsAny(cleanName, "/\\\x00") || strings.Contains(cleanName, "..") || cleanName == "." {
		return "", fmt.Errorf("invalid skill name %q", name)
	}
	realRoot, err := evalExistingPath(skillsDir)
	if err != nil {
		return "", fmt.Errorf("skills directory unavailable: %w", err)
	}
	target := filepath.Join(realRoot, cleanName, "SKILL.md")
	realTarget, err := filepath.EvalSymlinks(target)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return "", fmt.Errorf("skill %q not found", cleanName)
		}
		return "", fmt.Errorf("failed to resolve skill %q: %w", cleanName, err)
	}
	realTarget = filepath.Clean(realTarget)
	if !isWithinRoot(realTarget, realRoot) {
		return "", fmt.Errorf("access denied: skill symlink escapes skills directory")
	}
	return realTarget, nil
}

func isBinarySample(data []byte) bool {
	if len(data) == 0 {
		return false
	}
	sample := data
	if len(sample) > 8192 {
		sample = sample[:8192]
	}
	if bytes.IndexByte(sample, 0) >= 0 {
		return true
	}
	invalidBytes := 0
	for i := 0; i < len(sample); {
		r, size := utf8.DecodeRune(sample[i:])
		if r == utf8.RuneError && size == 1 {
			invalidBytes++
		}
		i += size
	}
	return float64(invalidBytes)/float64(len(sample)) > 0.10
}

func sanitizeAndTruncateToolOutput(raw string, secrets ...string) string {
	clean := config.SanitizeSecret(raw, secrets...)
	return diagnostics.SpillLargeToolOutput("api_tool", clean, !strings.HasPrefix(clean, "Error: "), "")
}

func compactToolSummary(s string, maxRunes int) string {
	s = strings.Join(strings.Fields(strings.TrimSpace(s)), " ")
	runes := []rune(s)
	if len(runes) <= maxRunes {
		return s
	}
	return string(runes[:maxRunes]) + "…"
}

func humanBytes(n int) string {
	switch {
	case n >= 1024*1024:
		return fmt.Sprintf("%.1f MB", float64(n)/(1024*1024))
	case n >= 1024:
		return fmt.Sprintf("%.1f KB", float64(n)/1024)
	default:
		return fmt.Sprintf("%d B", n)
	}
}

func filteredEnvWithoutSecrets(env []string, secrets ...string) []string {
	secretSet := map[string]bool{}
	for _, sec := range secrets {
		s := strings.TrimSpace(sec)
		if s != "" && len(s) >= 6 {
			secretSet[s] = true
		}
	}
	if len(secretSet) == 0 {
		return env
	}
	out := make([]string, 0, len(env))
	for _, kv := range env {
		idx := strings.IndexByte(kv, '=')
		if idx > 0 {
			val := strings.TrimSpace(kv[idx+1:])
			if secretSet[val] {
				continue
			}
		}
		out = append(out, kv)
	}
	return out
}

type boundedBuffer struct {
	mu        sync.Mutex
	buf       bytes.Buffer
	limit     int
	truncated bool
}

func (b *boundedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	rem := b.limit - b.buf.Len()
	if rem <= 0 {
		b.truncated = true
		return len(p), nil
	}
	if len(p) > rem {
		b.buf.Write(p[:rem])
		b.truncated = true
		return len(p), nil
	}
	b.buf.Write(p)
	return len(p), nil
}

func (b *boundedBuffer) StringAndTruncated() (string, bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String(), b.truncated
}

func parseToolArgs(raw string) map[string]any {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return map[string]any{}
	}
	var m map[string]any
	if err := json.Unmarshal([]byte(trimmed), &m); err != nil || m == nil {
		return map[string]any{}
	}
	return m
}

func argString(m map[string]any, key string) string {
	v, _ := m[key].(string)
	return v
}

func argInt(m map[string]any, key string, def int) int {
	switch v := m[key].(type) {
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

func argBool(m map[string]any, key string) bool {
	v, _ := m[key].(bool)
	return v
}

func formatToolEventSummary(name string, args map[string]any) string {
	switch name {
	case "fs_list":
		p := strings.TrimSpace(argString(args, "path"))
		if p == "" {
			p = "."
		}
		return "fs_list · " + compactToolSummary(p, 100)
	case "fs_read":
		p := strings.TrimSpace(argString(args, "path"))
		if p == "" {
			p = "(empty)"
		}
		start := argInt(args, "start_line", 0)
		end := argInt(args, "end_line", 0)
		if start > 0 && end > 0 {
			return fmt.Sprintf("fs_read · %s (%d-%d)", compactToolSummary(p, 90), start, end)
		}
		if start > 0 {
			return fmt.Sprintf("fs_read · %s (%d+)", compactToolSummary(p, 90), start)
		}
		return "fs_read · " + compactToolSummary(p, 100)
	case "fs_search":
		q := strings.TrimSpace(argString(args, "query"))
		return fmt.Sprintf(`fs_search · "%s"`, compactToolSummary(q, 80))
	case "skill_read":
		n := strings.TrimSpace(argString(args, "name"))
		if n == "" {
			return "skill_read · list"
		}
		return "skill_read · " + compactToolSummary(n, 80)
	case "memory_search":
		q := strings.TrimSpace(argString(args, "query"))
		return fmt.Sprintf(`memory_search · "%s"`, compactToolSummary(q, 80))
	case "fs_write":
		p := strings.TrimSpace(argString(args, "path"))
		return "fs_write · " + compactToolSummary(p, 100)
	case "run_command":
		c := strings.TrimSpace(argString(args, "command"))
		return "run_command · " + compactToolSummary(c, 100)
	case "musedesk_list_targets":
		q := strings.TrimSpace(argString(args, "query"))
		if q != "" {
			return fmt.Sprintf(`musedesk_list_targets · "%s"`, compactToolSummary(q, 80))
		}
		return "musedesk_list_targets · 查询本机协作通讯录"
	case "musedesk_send_message":
		mode := strings.ToLower(strings.TrimSpace(argString(args, "mode")))
		tid := strings.TrimSpace(argString(args, "targetThreadId"))
		verb := "通知"
		if mode == "handoff" {
			verb = "转交"
		}
		if tid != "" {
			return fmt.Sprintf("musedesk_send_message · %s %s", verb, compactToolSummary(tid, 60))
		}
		return "musedesk_send_message · " + verb
	case "musedesk_workflow_update":
		return workflowUpdateToolSummary(argString(args, "action"), false)
	case "musedesk_admin_list_resources":
		q := strings.TrimSpace(argString(args, "query"))
		if q != "" {
			return fmt.Sprintf(`musedesk_admin_list_resources · "%s"`, compactToolSummary(q, 80))
		}
		return "musedesk_admin_list_resources · 查看当前团队与能力配置"
	case "musedesk_admin_apply_plan":
		sum := strings.TrimSpace(argString(args, "summary"))
		if sum != "" {
			return "musedesk_admin_apply_plan · " + compactToolSummary(sum, 80)
		}
		return "musedesk_admin_apply_plan · 准备团队组建方案"
	default:
		return name
	}
}

func (s *apiSession) executeToolCall(ctx context.Context, turnID string, call apiToolCall) (string, bool) {
	args := parseToolArgs(call.Arguments)
	summary := formatToolEventSummary(call.Name, args)
	callID := call.ID
	if strings.TrimSpace(callID) == "" {
		callID = fmt.Sprintf("tc_%d", time.Now().UnixNano())
	}

	s.emit(protocol.AgentEvent{
		Kind:    "tool.started",
		TurnID:  turnID,
		Engine:  protocol.EngineID(s.cfg.ID),
		CallID:  callID,
		Name:    call.Name,
		Summary: summary,
	})

	var out string
	var err error
	switch call.Name {
	case "fs_list":
		out, err = s.toolFSList(args)
	case "fs_read":
		out, err = s.toolFSRead(args)
	case "fs_search":
		out, err = s.toolFSSearch(ctx, args)
	case "skill_read":
		out, err = s.toolSkillRead(args)
	case "memory_search":
		out, err = s.toolMemorySearch(ctx, args)
	case "fs_write":
		out, err = s.toolFSWrite(ctx, turnID, args)
	case "run_command":
		if err = checkCloudSandboxRunCommand(); err == nil {
			out, err = s.toolRunCommand(ctx, turnID, args)
		}
	case "musedesk_list_targets":
		out, err = s.toolRelayListTargets(ctx, args)
	case "musedesk_send_message":
		out, err = s.toolRelaySendMessage(ctx, args)
	case "musedesk_workflow_update":
		out, err = s.toolWorkflowUpdate(ctx, args)
	case "musedesk_admin_list_resources":
		out, err = s.toolAdminListResources(ctx, args)
	case "musedesk_admin_apply_plan":
		out, err = s.toolAdminApplyPlan(ctx, call.Arguments)
	default:
		err = fmt.Errorf("unknown tool %q", call.Name)
	}

	ok := err == nil
	completedSummary := summary
	if err != nil {
		out = "Error: " + err.Error()
	} else if call.Name == "musedesk_send_message" {
		if refined, resOK, matched := refineRelaySendToolSummary(out, args); matched {
			completedSummary = refined
			if !resOK {
				ok = false
			}
		}
	} else if call.Name == "musedesk_admin_list_resources" || call.Name == "musedesk_admin_apply_plan" {
		if refined, resOK, matched := refineAdminToolSummary(call.Name, out); matched {
			completedSummary = refined
			if !resOK {
				ok = false
			}
		}
	} else if call.Name == "musedesk_workflow_update" {
		completedSummary = workflowUpdateToolSummary(argString(args, "action"), true)
	}
	safeOut := s.formatToolOutput(call.Name, out, ok)

	okFlag := ok
	s.emit(protocol.AgentEvent{
		Kind:    "tool.completed",
		TurnID:  turnID,
		Engine:  protocol.EngineID(s.cfg.ID),
		CallID:  callID,
		Name:    call.Name,
		Summary: completedSummary,
		OK:      &okFlag,
	})
	return safeOut, ok
}

func (s *apiSession) requestToolPermission(ctx context.Context, turnID, action, command, riskLevel string) (bool, error) {
	reqID := fmt.Sprintf("perm_api_%d", time.Now().UnixNano())
	ch := make(chan bool, 1)

	s.permMu.Lock()
	if s.pendingPerms == nil {
		s.pendingPerms = map[string]chan bool{}
	}
	s.pendingPerms[reqID] = ch
	s.permMu.Unlock()

	defer func() {
		s.permMu.Lock()
		delete(s.pendingPerms, reqID)
		s.permMu.Unlock()
	}()

	cmdCopy := command
	s.emit(protocol.AgentEvent{
		Kind:      "permission.requested",
		TurnID:    turnID,
		Engine:    protocol.EngineID(s.cfg.ID),
		RequestID: reqID,
		Action:    action,
		Command:   &cmdCopy,
		RiskLevel: riskLevel,
	})

	select {
	case allow := <-ch:
		return allow, nil
	case <-ctx.Done():
		return false, ctx.Err()
	}
}

func formatWorkspaceDisplayPath(target, realWorkspace string) string {
	clean := filepath.Clean(target)
	if realWorkspace != "" && isWithinRoot(clean, realWorkspace) {
		if rel, err := filepath.Rel(realWorkspace, clean); err == nil && rel != "" {
			return filepath.ToSlash(rel)
		}
	}
	return filepath.ToSlash(clean)
}

func (s *apiSession) toolFSList(args map[string]any) (string, error) {
	targetDir, displayRel, err := resolveWorkspaceReadPath(s.opts, argString(args, "path"), true, false)
	if err != nil {
		return "", err
	}
	st, err := os.Stat(targetDir)
	if err != nil {
		return "", err
	}
	if !st.IsDir() {
		return "", fmt.Errorf("%s is a file, not a directory", displayRel)
	}
	maxDepth := argInt(args, "max_depth", 2)
	if maxDepth < 1 {
		maxDepth = 1
	}
	if maxDepth > 5 {
		maxDepth = 5
	}

	realWorkspace, _ := evalExistingPath(s.opts.WorkspacePath)
	allowedRoots := resolveAllowedWorkspaceRoots(s.opts, realWorkspace)
	type entry struct {
		rel   string
		isDir bool
		size  int64
	}
	var entries []entry
	truncated := false

	walkErr := filepath.WalkDir(targetDir, func(p string, d fs.DirEntry, wErr error) error {
		if wErr != nil {
			return nil
		}
		if p == targetDir {
			return nil
		}
		if config.IsSensitiveLocalPath(p) {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		relToStart, err := filepath.Rel(targetDir, p)
		if err != nil {
			return nil
		}
		depth := strings.Count(filepath.ToSlash(relToStart), "/") + 1
		if depth > maxDepth {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		// Skip symlinks pointing outside allowed workspace roots or to sensitive paths.
		if d.Type()&os.ModeSymlink != 0 {
			resolved, rerr := filepath.EvalSymlinks(p)
			if rerr != nil || config.IsSensitiveLocalPath(resolved) {
				if d.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
			if _, okRoot := matchingAllowedRoot(filepath.Clean(resolved), allowedRoots); !okRoot {
				if d.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
		}
		if len(entries) >= apiMaxListEntries {
			truncated = true
			return fs.SkipAll
		}
		relDisp := formatWorkspaceDisplayPath(p, realWorkspace)
		var sz int64
		if !d.IsDir() {
			if info, ierr := d.Info(); ierr == nil {
				sz = info.Size()
			}
		}
		entries = append(entries, entry{
			rel:   relDisp,
			isDir: d.IsDir(),
			size:  sz,
		})
		if d.IsDir() && depth == maxDepth {
			return filepath.SkipDir
		}
		return nil
	})
	if walkErr != nil && !errors.Is(walkErr, fs.SkipAll) {
		return "", walkErr
	}

	sort.Slice(entries, func(i, j int) bool {
		return entries[i].rel < entries[j].rel
	})
	var sb strings.Builder
	sb.WriteString(fmt.Sprintf("Directory: %s (%d entries)\n", displayRel, len(entries)))
	for _, e := range entries {
		if e.isDir {
			sb.WriteString(fmt.Sprintf("[DIR]  %s/\n", e.rel))
		} else {
			sb.WriteString(fmt.Sprintf("[FILE] %s (%s)\n", e.rel, humanBytes(int(e.size))))
		}
	}
	if truncated {
		sb.WriteString(fmt.Sprintf("\n[truncated at %d entries; narrow with path or max_depth]\n", apiMaxListEntries))
	}
	return sb.String(), nil
}

func (s *apiSession) toolFSRead(args map[string]any) (string, error) {
	rawPath := strings.TrimSpace(argString(args, "path"))
	targetPath, displayRel, matchedSpill, err := s.resolveSessionSpillReadPath(rawPath)
	if !matchedSpill {
		targetPath, displayRel, err = resolveWorkspaceReadPath(s.opts, rawPath, false, true)
	}
	if err != nil {
		return "", err
	}
	info, err := os.Stat(targetPath)
	if err != nil {
		return "", err
	}
	if info.IsDir() {
		return "", fmt.Errorf("%s is a directory; use fs_list instead", displayRel)
	}

	// Read up to 2 MiB + 1 byte to inspect binary/text safely without unbounded allocation.
	f, err := os.Open(targetPath)
	if err != nil {
		return "", err
	}
	defer f.Close()

	head := make([]byte, 8192)
	nHead, _ := f.Read(head)
	head = head[:nHead]
	if isBinarySample(head) {
		meta := map[string]any{
			"isBinary":  true,
			"path":      displayRel,
			"ext":       strings.ToLower(filepath.Ext(targetPath)),
			"sizeBytes": info.Size(),
			"note":      "Binary file detected; raw bytes are omitted to avoid garbled output.",
		}
		b, _ := json.MarshalIndent(meta, "", "  ")
		return string(b), nil
	}

	if info.Size() > apiMaxSearchFileBytes {
		return "", fmt.Errorf("file %s is too large (%s > 2 MB) for direct text read", displayRel, humanBytes(int(info.Size())))
	}
	raw, err := os.ReadFile(targetPath)
	if err != nil {
		return "", err
	}
	text := strings.TrimPrefix(string(raw), "\uFEFF")
	text = strings.ReplaceAll(text, "\r\n", "\n")
	lines := strings.Split(text, "\n")
	totalLines := len(lines)

	startLine := argInt(args, "start_line", 1)
	if startLine < 1 {
		startLine = 1
	}
	endLine := argInt(args, "end_line", startLine+apiDefaultReadLines-1)
	if endLine < startLine {
		endLine = startLine
	}
	if endLine-startLine+1 > apiMaxReadLines {
		endLine = startLine + apiMaxReadLines - 1
	}
	if startLine > totalLines {
		return fmt.Sprintf("File: %s (totalLines=%d)\nRequested start_line %d exceeds file length.", displayRel, totalLines, startLine), nil
	}
	if endLine > totalLines {
		endLine = totalLines
	}

	var sb strings.Builder
	sb.WriteString(fmt.Sprintf("File: %s (lines %d-%d of %d)\n", displayRel, startLine, endLine, totalLines))
	for i := startLine; i <= endLine; i++ {
		sb.WriteString(fmt.Sprintf("%4d | %s\n", i, lines[i-1]))
	}
	if endLine < totalLines {
		sb.WriteString(fmt.Sprintf("\n[more lines available: pass start_line=%d to continue reading]\n", endLine+1))
	}
	return sb.String(), nil
}

func (s *apiSession) toolFSSearch(ctx context.Context, args map[string]any) (string, error) {
	query := strings.TrimSpace(argString(args, "query"))
	if query == "" {
		return "", fmt.Errorf("query is required")
	}
	isRegex := argBool(args, "is_regex")
	var re *regexp.Regexp
	var lowQuery string
	if isRegex {
		var err error
		re, err = regexp.Compile(query)
		if err != nil {
			return "", fmt.Errorf("invalid regex pattern: %w", err)
		}
	} else {
		lowQuery = strings.ToLower(query)
	}

	rootDir, displayRel, err := resolveWorkspaceReadPath(s.opts, argString(args, "path"), true, false)
	if err != nil {
		return "", err
	}
	realWorkspace, _ := evalExistingPath(s.opts.WorkspacePath)
	allowedRoots := resolveAllowedWorkspaceRoots(s.opts, realWorkspace)

	var hits []string
	truncated := false

	walkErr := filepath.WalkDir(rootDir, func(p string, d fs.DirEntry, wErr error) error {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if wErr != nil {
			return nil
		}
		if config.IsSensitiveLocalPath(p) {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 {
			resolved, rerr := filepath.EvalSymlinks(p)
			if rerr != nil || config.IsSensitiveLocalPath(resolved) {
				if d.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
			if _, okRoot := matchingAllowedRoot(filepath.Clean(resolved), allowedRoots); !okRoot {
				if d.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
		}
		if d.IsDir() {
			return nil
		}

		relSlash := formatWorkspaceDisplayPath(p, realWorkspace)

		// Filename match
		nameMatched := false
		if isRegex {
			nameMatched = re.MatchString(relSlash)
		} else {
			nameMatched = strings.Contains(strings.ToLower(relSlash), lowQuery)
		}
		if nameMatched {
			hits = append(hits, fmt.Sprintf("[FILE] %s", relSlash))
			if len(hits) >= apiMaxSearchHits {
				truncated = true
				return fs.SkipAll
			}
		}

		info, err := os.Stat(p)
		if err != nil || info.IsDir() || info.Size() <= 0 || info.Size() > apiMaxSearchFileBytes {
			return nil
		}
		raw, err := os.ReadFile(p)
		if err != nil || isBinarySample(raw) {
			return nil
		}
		lines := strings.Split(strings.ReplaceAll(string(raw), "\r\n", "\n"), "\n")
		for idx, line := range lines {
			matched := false
			if isRegex {
				matched = re.MatchString(line)
			} else {
				matched = strings.Contains(strings.ToLower(line), lowQuery)
			}
			if matched {
				hits = append(hits, fmt.Sprintf("%s:%d: %s", relSlash, idx+1, compactToolSummary(line, 220)))
				if len(hits) >= apiMaxSearchHits {
					truncated = true
					return fs.SkipAll
				}
			}
		}
		return nil
	})
	if walkErr != nil && !errors.Is(walkErr, fs.SkipAll) {
		return "", walkErr
	}

	if len(hits) == 0 {
		return fmt.Sprintf("No matches found for %q in %s.", query, displayRel), nil
	}
	var sb strings.Builder
	sb.WriteString(fmt.Sprintf("Found %d match(es) for %q in %s:\n", len(hits), query, displayRel))
	for _, h := range hits {
		sb.WriteString(h)
		sb.WriteByte('\n')
	}
	if truncated {
		sb.WriteString(fmt.Sprintf("\n[truncated at %d matches; narrow query or path]\n", apiMaxSearchHits))
	}
	return sb.String(), nil
}

func (s *apiSession) toolSkillRead(args map[string]any) (string, error) {
	name := strings.TrimSpace(argString(args, "name"))
	if name == "" && s.opts.SkillList != nil {
		return s.opts.SkillList(), nil
	}
	if name != "" && s.opts.SkillRead != nil {
		return s.opts.SkillRead(name)
	}
	skillsDir := strings.TrimSpace(s.opts.SkillsDir)
	if skillsDir == "" {
		return "", fmt.Errorf("skills directory is not configured")
	}
	if name == "" {
		realRoot, err := evalExistingPath(skillsDir)
		if err != nil {
			return "No installed skills directory found.", nil
		}
		entries, err := os.ReadDir(realRoot)
		if err != nil {
			return "", err
		}
		var lines []string
		for _, e := range entries {
			if !e.IsDir() || strings.HasPrefix(e.Name(), ".") {
				continue
			}
			skillMD, rErr := resolveSkillFile(realRoot, e.Name())
			if rErr != nil {
				continue
			}
			desc := extractSkillDescription(skillMD)
			if desc != "" {
				lines = append(lines, fmt.Sprintf("- %s: %s", e.Name(), desc))
			} else {
				lines = append(lines, fmt.Sprintf("- %s", e.Name()))
			}
		}
		sort.Strings(lines)
		if len(lines) == 0 {
			return "No installed skills found.", nil
		}
		return fmt.Sprintf("Installed skills (%d):\n%s", len(lines), strings.Join(lines, "\n")), nil
	}

	skillPath, err := resolveSkillFile(skillsDir, name)
	if err != nil {
		return "", err
	}
	raw, err := os.ReadFile(skillPath)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("# Skill: %s\n\n%s", name, string(raw)), nil
}

func extractSkillDescription(skillMDPath string) string {
	raw, err := os.ReadFile(skillMDPath)
	if err != nil {
		return ""
	}
	lines := strings.Split(strings.ReplaceAll(string(raw), "\r\n", "\n"), "\n")
	for _, line := range lines {
		trim := strings.TrimSpace(line)
		if strings.HasPrefix(strings.ToLower(trim), "description:") {
			val := strings.TrimSpace(trim[len("description:"):])
			val = strings.Trim(val, `"'`)
			return compactToolSummary(val, 140)
		}
	}
	for _, line := range lines {
		trim := strings.TrimSpace(line)
		if trim == "" || trim == "---" || strings.HasPrefix(trim, "#") {
			continue
		}
		return compactToolSummary(trim, 140)
	}
	return ""
}

func (s *apiSession) toolMemorySearch(ctx context.Context, args map[string]any) (string, error) {
	query := strings.TrimSpace(argString(args, "query"))
	if query == "" {
		return "", fmt.Errorf("query is required")
	}
	limit := argInt(args, "limit", 6)
	if limit < 1 {
		limit = 1
	}
	if limit > 20 {
		limit = 20
	}
	if s.opts.MemorySearch == nil {
		return "Local memory search index is unavailable in this session.", nil
	}
	res, err := s.opts.MemorySearch(ctx, query, limit)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(res) == "" {
		return fmt.Sprintf("No matching historical sessions or shared docs found for %q.", query), nil
	}
	return res, nil
}

func argBoolDefault(m map[string]any, key string, def bool) bool {
	if m == nil {
		return def
	}
	raw, exists := m[key]
	if !exists || raw == nil {
		return def
	}
	if v, ok := raw.(bool); ok {
		return v
	}
	return def
}

func argStringSlice(m map[string]any, key string) []string {
	if m == nil {
		return nil
	}
	raw, exists := m[key]
	if !exists || raw == nil {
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

func refineRelaySendToolSummary(rawOut string, args map[string]any) (string, bool, bool) {
	var parsed struct {
		OK         bool   `json:"ok"`
		Status     string `json:"status"`
		TargetName string `json:"targetName"`
		Mode       string `json:"mode"`
	}
	if err := json.Unmarshal([]byte(strings.TrimSpace(rawOut)), &parsed); err != nil {
		return "", true, false
	}
	mode := strings.ToLower(strings.TrimSpace(parsed.Mode))
	if mode == "" {
		mode = strings.ToLower(strings.TrimSpace(argString(args, "mode")))
	}
	verb := "通知"
	if mode == "handoff" {
		verb = "转交"
	}
	if parsed.OK {
		if name := strings.TrimSpace(parsed.TargetName); name != "" {
			return fmt.Sprintf("musedesk_send_message · %s %s", verb, compactToolSummary(name, 60)), true, true
		}
		return "musedesk_send_message · 已" + verb, true, true
	}
	switch parsed.Status {
	case "blocked_hop_limit":
		return "musedesk_send_message · 已拦截（达到跳数上限 2/2）", false, true
	case "blocked_notify_terminal":
		return "musedesk_send_message · 已拦截（同步通知终点禁止继续外发）", false, true
	case "blocked_rate_limit":
		return "musedesk_send_message · 已拦截（达到单轮 3 次上限）", false, true
	case "rejected_by_user":
		return "musedesk_send_message · 用户已暂不转交", false, true
	default:
		return "musedesk_send_message · 发送未完成", false, true
	}
}

func (s *apiSession) toolRelayListTargets(ctx context.Context, args map[string]any) (string, error) {
	if s.opts.RelayListTargets == nil {
		return "", fmt.Errorf("cross-thread collaboration is unavailable in this session")
	}
	query := strings.TrimSpace(argString(args, "query"))
	includeGroups := argBoolDefault(args, "includeGroups", true)
	return s.opts.RelayListTargets(ctx, query, includeGroups)
}

func (s *apiSession) toolRelaySendMessage(ctx context.Context, args map[string]any) (string, error) {
	if s.opts.RelaySendMessage == nil {
		return "", fmt.Errorf("cross-thread collaboration is unavailable in this session")
	}
	req := RelaySendRequest{
		TargetThreadID:  strings.TrimSpace(argString(args, "targetThreadId")),
		Content:         argString(args, "content"),
		Mode:            strings.TrimSpace(argString(args, "mode")),
		MentionAgentIDs: argStringSlice(args, "mentionAgentIds"),
		ArtifactPaths:   argStringSlice(args, "artifactPaths"),
	}
	if req.TargetThreadID == "" {
		return "", fmt.Errorf("targetThreadId is required")
	}
	if strings.TrimSpace(req.Content) == "" {
		return "", fmt.Errorf("content is required")
	}
	return s.opts.RelaySendMessage(ctx, req)
}

func (s *apiSession) toolWorkflowUpdate(ctx context.Context, args map[string]any) (string, error) {
	if s.opts.WorkflowUpdate == nil {
		return "", fmt.Errorf("workflow update is only available inside an active automated project group")
	}
	req := WorkflowUpdateRequest{
		Action:           strings.ToLower(strings.TrimSpace(argString(args, "action"))),
		Summary:          strings.TrimSpace(argString(args, "summary")),
		DeliverableTitle: strings.TrimSpace(argString(args, "deliverableTitle")),
		DeliverablePath:  strings.TrimSpace(argString(args, "deliverablePath")),
		Reason:           strings.TrimSpace(argString(args, "reason")),
	}
	if req.Action != "complete" && req.Action != "reject" && req.Action != "block" {
		return "", fmt.Errorf("action must be 'complete', 'reject', or 'block'")
	}
	return s.opts.WorkflowUpdate(ctx, req)
}

func refineAdminToolSummary(toolName, rawOut string) (string, bool, bool) {
	var parsed struct {
		OK     bool   `json:"ok"`
		Status string `json:"status"`
	}
	if err := json.Unmarshal([]byte(strings.TrimSpace(rawOut)), &parsed); err != nil {
		return "", true, false
	}
	if toolName == "musedesk_admin_list_resources" {
		if parsed.OK {
			return "musedesk_admin_list_resources · 已获取当前团队与能力配置", true, true
		}
		return "musedesk_admin_list_resources · 已拦截（" + parsed.Status + "）", false, true
	}
	if parsed.OK {
		return "musedesk_admin_apply_plan · 已完成团队组建", true, true
	}
	switch parsed.Status {
	case "rejected_by_user":
		return "musedesk_admin_apply_plan · 用户已取消执行", false, true
	case "partial_failed":
		return "musedesk_admin_apply_plan · 部分已完成", false, true
	default:
		return "musedesk_admin_apply_plan · 已拦截（" + parsed.Status + "）", false, true
	}
}

func (s *apiSession) toolAdminListResources(ctx context.Context, args map[string]any) (string, error) {
	if s.opts.AdminAuthorized == nil || !s.opts.AdminAuthorized() || s.opts.AdminListResources == nil {
		return `{"ok":false,"status":"blocked_not_admin","message":"platform secretary privileges are not enabled for this agent"}`, nil
	}
	scopes := argStringSlice(args, "scopes")
	query := strings.TrimSpace(argString(args, "query"))
	return s.opts.AdminListResources(ctx, scopes, query)
}

func (s *apiSession) toolAdminApplyPlan(ctx context.Context, rawArgs string) (string, error) {
	if s.opts.AdminAuthorized == nil || !s.opts.AdminAuthorized() || s.opts.AdminApplyPlan == nil {
		return `{"ok":false,"status":"blocked_not_admin","message":"platform secretary privileges are not enabled for this agent"}`, nil
	}
	raw := strings.TrimSpace(rawArgs)
	if raw == "" {
		raw = "{}"
	}
	return s.opts.AdminApplyPlan(ctx, []byte(raw))
}

func (s *apiSession) toolFSWrite(ctx context.Context, turnID string, args map[string]any) (string, error) {
	rawPath := strings.TrimSpace(argString(args, "path"))
	mode := strings.ToLower(strings.TrimSpace(argString(args, "mode")))
	if mode == "" {
		mode = "overwrite"
	}
	if mode != "overwrite" && mode != "replace" {
		return "", fmt.Errorf("invalid mode %q: expected 'overwrite' or 'replace'", mode)
	}

	// Security path validation ALWAYS runs before permission prompts so blocked paths never prompt.
	targetPath, displayRel, err := resolveWorkspaceWritePath(s.opts, rawPath)
	if err != nil {
		return "", err
	}

	var finalContent string
	switch mode {
	case "overwrite":
		finalContent = argString(args, "content")
		if len(finalContent) > apiMaxWriteBytes {
			return "", fmt.Errorf("write denied: content exceeds %s limit", humanBytes(apiMaxWriteBytes))
		}
	case "replace":
		oldText := argString(args, "old_text")
		newText := argString(args, "new_text")
		if oldText == "" {
			return "", fmt.Errorf("old_text is required for replace mode")
		}
		existingRaw, err := os.ReadFile(targetPath)
		if err != nil {
			return "", fmt.Errorf("failed to read %s for replace: %w", displayRel, err)
		}
		existing := string(existingRaw)
		count := strings.Count(existing, oldText)
		if count == 0 {
			return "", fmt.Errorf("old_text not found in %s", displayRel)
		}
		if count > 1 {
			return "", fmt.Errorf("old_text matched %d times in %s; provide more surrounding context", count, displayRel)
		}
		finalContent = strings.Replace(existing, oldText, newText, 1)
		if len(finalContent) > apiMaxWriteBytes {
			return "", fmt.Errorf("write denied: resulting file exceeds %s limit", humanBytes(apiMaxWriteBytes))
		}
	}

	perm := s.opts.Permission
	if perm == "" {
		perm = protocol.PermissionAuto
	}
	if perm == protocol.PermissionReadOnly {
		return "", fmt.Errorf("permission denied: agent is in read-only mode (cannot write %s)", displayRel)
	}
	if perm == protocol.PermissionAsk {
		cmdLabel := fmt.Sprintf("fs_write · %s (约 %s)", displayRel, humanBytes(len(finalContent)))
		allow, err := s.requestToolPermission(ctx, turnID, "写入工作区文件", cmdLabel, "medium")
		if err != nil {
			return "", err
		}
		if !allow {
			return "用户拒绝了本次文件写入操作，未修改任何文件。请根据用户意愿调整方案。", nil
		}
	}

	// Re-verify parent & target safety immediately before writing.
	targetPath, displayRel, err = resolveWorkspaceWritePath(s.opts, rawPath)
	if err != nil {
		return "", err
	}
	parentDir := filepath.Dir(targetPath)
	if err := os.MkdirAll(parentDir, 0o755); err != nil {
		return "", fmt.Errorf("failed to create parent directory: %w", err)
	}
	tmp, err := os.CreateTemp(parentDir, ".musedesk-write-*.tmp")
	if err != nil {
		return "", fmt.Errorf("failed to stage write: %w", err)
	}
	tmpName := tmp.Name()
	cleanup := func() {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
	}
	if _, err := tmp.WriteString(finalContent); err != nil {
		cleanup()
		return "", fmt.Errorf("failed to write content: %w", err)
	}
	if err := tmp.Sync(); err != nil {
		cleanup()
		return "", fmt.Errorf("failed to sync file: %w", err)
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return "", fmt.Errorf("failed to close staged file: %w", err)
	}
	if err := os.Rename(tmpName, targetPath); err != nil {
		_ = os.Remove(tmpName)
		return "", fmt.Errorf("failed to commit file write: %w", err)
	}
	return fmt.Sprintf("Successfully wrote %s (%s, mode=%s).", displayRel, humanBytes(len(finalContent)), mode), nil
}

// buildWindowsToolCmdLine builds the raw Win32 command line for SysProcAttr.CmdLine.
// Using SysProcAttr.CmdLine prevents Go's syscall.EscapeArg from turning inner double
// quotes into \" or doubling trailing backslashes, which cmd.exe /d /s /c does not unescape.
func buildWindowsToolCmdLine(command string) string {
	return `cmd.exe /d /s /c "chcp 65001 >nul 2>&1 & ` + command + `"`
}

func buildToolShellCommand(goos, command string) (string, []string) {
	if goos == "windows" {
		// Args are intentionally nil on Windows: prepareToolCmdProcessGroup sets
		// SysProcAttr.CmdLine via buildWindowsToolCmdLine.
		return "cmd.exe", nil
	}
	return "/bin/sh", []string{"-c", command}
}

func appendUTF8CommandEnv(goos string, baseEnv []string) []string {
	if goos != "windows" {
		return baseEnv
	}
	out := make([]string, 0, len(baseEnv)+2)
	hasPyUTF8 := false
	hasPyIO := false
	for _, kv := range baseEnv {
		upper := strings.ToUpper(kv)
		if strings.HasPrefix(upper, "PYTHONUTF8=") {
			hasPyUTF8 = true
			out = append(out, "PYTHONUTF8=1")
			continue
		}
		if strings.HasPrefix(upper, "PYTHONIOENCODING=") {
			hasPyIO = true
			out = append(out, "PYTHONIOENCODING=utf-8")
			continue
		}
		out = append(out, kv)
	}
	if !hasPyUTF8 {
		out = append(out, "PYTHONUTF8=1")
	}
	if !hasPyIO {
		out = append(out, "PYTHONIOENCODING=utf-8")
	}
	return out
}

func (s *apiSession) toolRunCommand(ctx context.Context, turnID string, args map[string]any) (string, error) {
	command := strings.TrimSpace(argString(args, "command"))
	if command == "" {
		return "", fmt.Errorf("command is required")
	}
	wsRaw := strings.TrimSpace(s.opts.WorkspacePath)
	if wsRaw == "" {
		return "", fmt.Errorf("workspace path is not configured")
	}
	realWorkspace, err := evalExistingPath(wsRaw)
	if err != nil {
		return "", fmt.Errorf("workspace directory unavailable: %w", err)
	}

	perm := s.opts.Permission
	if perm == "" {
		perm = protocol.PermissionAuto
	}
	if perm == protocol.PermissionReadOnly {
		return "", fmt.Errorf("permission denied: agent is in read-only mode (cannot execute commands)")
	}
	if perm == protocol.PermissionAsk {
		cmdLabel := "run_command · " + compactToolSummary(command, 180)
		allow, err := s.requestToolPermission(ctx, turnID, "执行本机命令", cmdLabel, "high")
		if err != nil {
			return "", err
		}
		if !allow {
			return "用户拒绝了本次命令执行。请调整方案或向用户说明下一步建议。", nil
		}
	}

	timeoutSec := argInt(args, "timeout_seconds", int(apiMaxCmdTimeout.Seconds()))
	if timeoutSec <= 0 {
		timeoutSec = int(apiMaxCmdTimeout.Seconds())
	}
	if timeoutSec > int(apiMaxCmdTimeout.Seconds()) {
		timeoutSec = int(apiMaxCmdTimeout.Seconds())
	}
	cmdCtx, cancel := context.WithTimeout(ctx, time.Duration(timeoutSec)*time.Second)
	defer cancel()

	shellName, shellArgs := buildToolShellCommand(runtime.GOOS, command)
	cmd := exec.Command(shellName, shellArgs...)
	cmd.Dir = realWorkspace
	cmdEnv := appendUTF8CommandEnv(runtime.GOOS, filteredEnvWithoutSecrets(os.Environ(), s.secret, s.cfg.APIKey))
	if name := strings.TrimSpace(s.opts.GitAuthorName); name != "" {
		cmdEnv = append(cmdEnv, "GIT_AUTHOR_NAME="+name, "GIT_COMMITTER_NAME="+name)
	}
	if email := strings.TrimSpace(s.opts.GitAuthorEmail); email != "" {
		cmdEnv = append(cmdEnv, "GIT_AUTHOR_EMAIL="+email, "GIT_COMMITTER_EMAIL="+email)
	}
	cmd.Env = cmdEnv
	prepareToolCmdProcessGroup(cmd, command)

	outBuf := &boundedBuffer{limit: apiMaxCmdCaptureBytes}
	cmd.Stdout = outBuf
	cmd.Stderr = outBuf

	if err := cmd.Start(); err != nil {
		return "", fmt.Errorf("failed to start command: %w", err)
	}

	doneCh := make(chan error, 1)
	go func() {
		doneCh <- cmd.Wait()
	}()

	var waitErr error
	timedOut := false
	interrupted := false
	select {
	case waitErr = <-doneCh:
	case <-cmdCtx.Done():
		killToolCmdProcessGroup(cmd)
		waitErr = <-doneCh
		if errors.Is(cmdCtx.Err(), context.DeadlineExceeded) {
			timedOut = true
		} else {
			interrupted = true
		}
	}

	output, bufTruncated := outBuf.StringAndTruncated()
	var sb strings.Builder
	if interrupted {
		return "", context.Canceled
	}
	if timedOut {
		sb.WriteString(fmt.Sprintf("Command timed out after %ds and its process group was terminated.\n", timeoutSec))
	} else if waitErr != nil {
		var exitErr *exec.ExitError
		if errors.As(waitErr, &exitErr) {
			sb.WriteString(fmt.Sprintf("Exit code: %d\n", exitErr.ExitCode()))
		} else {
			sb.WriteString(fmt.Sprintf("Command failed: %v\n", waitErr))
		}
	} else {
		sb.WriteString("Exit code: 0\n")
	}
	if strings.TrimSpace(output) != "" {
		sb.WriteString(output)
		if !strings.HasSuffix(output, "\n") {
			sb.WriteByte('\n')
		}
	} else {
		sb.WriteString("(no output)\n")
	}
	if bufTruncated {
		sb.WriteString("[command output truncated at 64 KiB capture buffer]\n")
	}
	return sb.String(), nil
}

// isToolsUnsupportedError returns true ONLY for HTTP 400/422 errors explicitly
// indicating that the target model or proxy does not support tool/function calling.
func isToolsUnsupportedError(statusCode int, rawBody string) bool {
	if statusCode != 400 && statusCode != 422 {
		return false
	}
	low := strings.ToLower(rawBody)
	mentionsTool := strings.Contains(low, "tool") || strings.Contains(low, "function")
	if !mentionsTool {
		return false
	}
	for _, kw := range []string{
		"not support",
		"unsupported",
		"does not support",
		"not allowed",
		"unknown field",
		"unknown parameter",
		"unrecognized",
		"extra_forbidden",
		"invalid parameter",
		"not implemented",
	} {
		if strings.Contains(low, kw) {
			return true
		}
	}
	return false
}
