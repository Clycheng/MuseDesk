package driver

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"time"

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
		if err = checkSessionRunCommand(s.opts); err == nil {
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
