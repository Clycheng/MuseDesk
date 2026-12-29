package driver

import "strings"

func workflowUpdateToolSummary(rawAction string, completed bool) string {
	switch strings.ToLower(strings.TrimSpace(rawAction)) {
	case "reject":
		if completed {
			return "musedesk_workflow_update · 已退回修改"
		}
		return "musedesk_workflow_update · 退回修改"
	case "block":
		if completed {
			return "musedesk_workflow_update · 已暂停等待补充"
		}
		return "musedesk_workflow_update · 暂停等待补充"
	default:
		if completed {
			return "musedesk_workflow_update · 已提交阶段成果"
		}
		return "musedesk_workflow_update · 提交阶段成果"
	}
}

func appendAdminApplyPlanExtendedProps(props map[string]any) {
	props["updateAgents"] = map[string]any{
		"type":        "array",
		"maxItems":    20,
		"description": "Up to 20 existing same-workspace non-admin employees to update name/role/grad (pure updateAgents on direct user turn executes immediately without approval card).",
		"items": map[string]any{
			"type": "object",
			"properties": map[string]any{
				"agentId": map[string]any{"type": "string"},
				"name":    map[string]any{"type": "string"},
				"role":    map[string]any{"type": "string"},
				"grad":    map[string]any{"type": "integer", "minimum": 0, "maximum": 5},
			},
			"required": []string{"agentId"},
		},
	}
	props["updateGroups"] = map[string]any{
		"type":        "array",
		"maxItems":    5,
		"description": "Up to 5 existing same-workspace groups to adjust members or leadAgentId while preserving messages and workflows.",
		"items": map[string]any{
			"type": "object",
			"properties": map[string]any{
				"groupId":        map[string]any{"type": "string"},
				"addAgentIds":    map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
				"removeAgentIds": map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
				"leadAgentId":    map[string]any{"type": "string"},
			},
			"required": []string{"groupId"},
		},
	}
	props["deleteAgentIds"] = map[string]any{
		"type":        "array",
		"maxItems":    20,
		"items":       map[string]any{"type": "string"},
		"description": "Same-workspace non-admin idle agentIds to delete (<=30m direct user turn free-deletes; >30m/mixed/relayed requires confirmation).",
	}
	props["deleteGroupIds"] = map[string]any{
		"type":        "array",
		"maxItems":    5,
		"items":       map[string]any{"type": "string"},
		"description": "Same-workspace idle groupIds to delete (<=30m direct user turn free-deletes; >30m/mixed/relayed requires confirmation).",
	}
	props["upsertSchedules"] = map[string]any{
		"type":        "array",
		"maxItems":    5,
		"description": "Up to 5 same-workspace schedules (cron >=5m or once >now+30s; always requires Owner click confirmation; blocked on voice/member turns).",
		"items": map[string]any{
			"type":     "object",
			"required": []string{"name", "threadId", "prompt", "kind"},
			"properties": map[string]any{
				"id":                map[string]any{"type": "string"},
				"name":              map[string]any{"type": "string"},
				"threadId":          map[string]any{"type": "string"},
				"prompt":            map[string]any{"type": "string"},
				"kind":              map[string]any{"type": "string", "enum": []string{"cron", "once"}},
				"cronExpr":          map[string]any{"type": "string"},
				"runAtMs":           map[string]any{"type": "integer"},
				"enabled":           map[string]any{"type": "boolean"},
				"notifyChannels":    map[string]any{"type": "boolean"},
				"probeType":         map[string]any{"type": "string"},
				"overwriteExisting": map[string]any{"type": "boolean"},
			},
		},
	}
	props["toggleSchedules"] = map[string]any{
		"type":        "array",
		"maxItems":    5,
		"description": "Up to 5 same-workspace schedules to enable or disable (always requires Owner click confirmation; blocked on voice/member turns).",
		"items": map[string]any{
			"type":     "object",
			"required": []string{"scheduleId", "enabled"},
			"properties": map[string]any{
				"scheduleId": map[string]any{"type": "string"},
				"enabled":    map[string]any{"type": "boolean"},
			},
		},
	}
}
