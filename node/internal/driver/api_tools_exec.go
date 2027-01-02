package driver

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
)

func argBoolDefault(m map[string]any, key string, def bool) bool {
	if m == nil {
		return def
	}
	if v, ok := m[key].(bool); ok {
		return v
	}
	return def
}

func argStringSlice(m map[string]any, key string) []string {
	if m == nil || m[key] == nil {
		return nil
	}
	switch arr := m[key].(type) {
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
