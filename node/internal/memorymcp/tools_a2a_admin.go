package memorymcp

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"github.com/musedesk/musedesk/node/internal/storage"
)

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
