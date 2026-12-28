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
