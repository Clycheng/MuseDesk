package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func (o *Orchestrator) validateWorkflowUpdateCallerLocked(callerThreadID, callerAgentID, action, reason, summary string) (string, *workflowTurnCapture, int, *WorkflowUpdateResult) {
	th, ok := o.threads[callerThreadID]
	if !ok || th == nil || th.Type != "group" || th.Workflow == nil {
		return "", nil, http.StatusForbidden, &WorkflowUpdateResult{OK: false, Code: "workflow_unauthorized_caller", Message: "target thread is not an automated project group workflow"}
	}
	wf := th.Workflow
	if wf.Status != protocol.WorkflowStatusRunning || wf.CurrentStepIndex < 0 || wf.CurrentStepIndex >= len(wf.Steps) {
		return "", nil, http.StatusForbidden, &WorkflowUpdateResult{OK: false, Code: "workflow_not_running", Message: "workflow is not currently running"}
	}
	curStep := wf.Steps[wf.CurrentStepIndex]
	if curStep.AgentID != callerAgentID {
		return "", nil, http.StatusForbidden, &WorkflowUpdateResult{OK: false, Code: "workflow_unauthorized_caller", Message: "only the assigned owner of the active workflow step may update workflow status"}
	}
	if action == "reject" && !curStep.IsReviewStep {
		return "", nil, http.StatusBadRequest, &WorkflowUpdateResult{OK: false, Code: "workflow_not_review_step", Message: "action 'reject' is only permitted on a configured review step"}
	}
	if (action == "reject" || action == "block") && reason == "" && summary == "" {
		return "", nil, http.StatusBadRequest, &WorkflowUpdateResult{OK: false, Code: "missing_reason", Message: "reason or summary is required when rejecting or blocking a workflow step"}
	}
	wsPath := th.WorkspacePath
	if wsPath == "" {
		wsPath = o.defaultWorkspace
	}
	return wsPath, o.workflowTurnUpdates[callerThreadID], 0, nil
}

// ExecuteWorkflowUpdate validates strict caller authorization (active workflow thread & step owner),
// validates any deliverablePath through path_guard, and records the structured step update.
func (o *Orchestrator) ExecuteWorkflowUpdate(ctx context.Context, req WorkflowUpdateIPCRequest) (int, WorkflowUpdateResult) {
	callerThreadID := strings.TrimSpace(req.CallerThreadID)
	callerAgentID := strings.TrimSpace(req.CallerAgentID)
	action := strings.ToLower(strings.TrimSpace(req.Action))
	summary := strings.TrimSpace(req.Summary)
	title := strings.TrimSpace(req.DeliverableTitle)
	rawPath := strings.TrimSpace(req.DeliverablePath)
	reason := strings.TrimSpace(req.Reason)

	if callerThreadID == "" || callerAgentID == "" {
		return http.StatusForbidden, WorkflowUpdateResult{OK: false, Code: "workflow_unauthorized_caller", Message: "callerThreadId and callerAgentId are required"}
	}
	if action != "complete" && action != "reject" && action != "block" {
		return http.StatusBadRequest, WorkflowUpdateResult{OK: false, Code: "invalid_action", Message: "action must be 'complete', 'reject', or 'block'"}
	}

	o.mu.Lock()
	wsPath, cap, errStatus, errRes := o.validateWorkflowUpdateCallerLocked(callerThreadID, callerAgentID, action, reason, summary)
	o.mu.Unlock()
	if errRes != nil {
		return errStatus, *errRes
	}

	var safeFilePath, safeFileName string
	var safeFileSize int64
	if rawPath != "" {
		resolved, fname, fsize, verr := validateWorkflowDeliverablePath(wsPath, rawPath)
		if verr != nil {
			return http.StatusBadRequest, WorkflowUpdateResult{OK: false, Code: "invalid_deliverable_path", Message: verr.Error()}
		}
		safeFilePath, safeFileName, safeFileSize = resolved, fname, fsize
		o.RecordSelfWrite(safeFilePath)
	}

	o.mu.Lock()
	if cap == nil {
		cap = o.workflowTurnUpdates[callerThreadID]
	}
	if cap == nil || cap.AgentID != callerAgentID {
		o.mu.Unlock()
		return http.StatusForbidden, WorkflowUpdateResult{OK: false, Code: "workflow_unauthorized_caller", Message: "no active workflow turn matches this caller"}
	}
	cap.Received = true
	cap.Action = action
	cap.Summary = summary
	cap.DeliverableTitle = title
	cap.DeliverablePath = safeFilePath
	cap.DeliverableName = safeFileName
	cap.DeliverableSize = safeFileSize
	cap.Reason = reason
	o.mu.Unlock()

	switch action {
	case "block":
		return http.StatusOK, WorkflowUpdateResult{OK: true, Message: "已记录当前步骤阻塞原因，本轮回复结束后将原地暂停流水线并等待老板补充，不会继续空跑后续步骤。"}
	case "reject":
		return http.StatusOK, WorkflowUpdateResult{OK: true, Message: "已记录质检退回意见，将在本轮回复结束后自动交回上一步修改。"}
	default:
		return http.StatusOK, WorkflowUpdateResult{OK: true, Message: "已记录本步阶段成果，将在本轮回复结束后自动推进流水线。"}
	}
}

func (o *Orchestrator) apiWorkflowUpdate(threadID, agentID string) driver.WorkflowUpdateFunc {
	return func(ctx context.Context, req driver.WorkflowUpdateRequest) (string, error) {
		status, res := o.ExecuteWorkflowUpdate(ctx, WorkflowUpdateIPCRequest{
			CallerThreadID:   threadID,
			CallerAgentID:    agentID,
			Action:           req.Action,
			Summary:          req.Summary,
			DeliverableTitle: req.DeliverableTitle,
			DeliverablePath:  req.DeliverablePath,
			Reason:           req.Reason,
		})
		b, _ := json.Marshal(res)
		if status >= 400 {
			return string(b), fmt.Errorf("%s", res.Message)
		}
		return string(b), nil
	}
}

func validateWorkflowDeliverablePath(wsPath, rawPath string) (string, string, int64, error) {
	if err := config.ValidateUnsafeWindowsPath(rawPath); err != nil {
		return "", "", 0, fmt.Errorf("deliverablePath rejected: %w", err)
	}
	wsClean := strings.TrimSpace(wsPath)
	if wsClean == "" {
		return "", "", 0, fmt.Errorf("workspace root unavailable for deliverablePath")
	}
	wsAbs, err := filepath.Abs(wsClean)
	if err != nil {
		return "", "", 0, fmt.Errorf("invalid workspace root")
	}
	wsReal := wsAbs
	if r, err := filepath.EvalSymlinks(wsAbs); err == nil {
		wsReal = r
	}

	candidate := rawPath
	if !filepath.IsAbs(candidate) {
		candidate = filepath.Join(wsReal, filepath.FromSlash(strings.ReplaceAll(candidate, "\\", "/")))
	}
	absPath, err := filepath.Abs(filepath.Clean(candidate))
	if err != nil {
		return "", "", 0, fmt.Errorf("invalid deliverablePath")
	}
	realPath := absPath
	if r, err := filepath.EvalSymlinks(absPath); err == nil {
		realPath = r
	} else {
		parentReal, perr := filepath.EvalSymlinks(filepath.Dir(absPath))
		if perr == nil {
			realPath = filepath.Join(parentReal, filepath.Base(absPath))
		}
	}
	if !config.IsWithinRootCrossPlatform(realPath, wsReal) {
		return "", "", 0, fmt.Errorf("deliverablePath must stay inside the workspace root")
	}
	if config.IsSensitiveLocalPath(realPath) {
		return "", "", 0, fmt.Errorf("deliverablePath points to a restricted sensitive file")
	}
	info, err := os.Stat(realPath)
	if err != nil || info.IsDir() {
		return "", "", 0, fmt.Errorf("deliverablePath must point to an existing file inside the workspace")
	}
	return realPath, filepath.Base(realPath), info.Size(), nil
}

func buildWorkflowStepPrompt(wf *protocol.WorkflowState, stepIdx int, agentNames []string, wsPath string, extraNote string) string {
	step := wf.Steps[stepIdx]
	total := len(wf.Steps)
	var sb strings.Builder
	sb.WriteString("<workflow_step>\n")
	fmt.Fprintf(&sb, "Round: %d | Step: %d/%d — %s\n", wf.ActiveRound, stepIdx+1, total, step.Title)
	if strings.TrimSpace(wf.Goal) != "" {
		sb.WriteString("Goal: " + strings.TrimSpace(wf.Goal) + "\n")
	}
	if stepIdx+1 < total {
		fmt.Fprintf(&sb, "Next Step: Step %d/%d — %s (%s)\n", stepIdx+2, total, wf.Steps[stepIdx+1].Title, agentNames[stepIdx+1])
	} else {
		sb.WriteString("Final Step: This is the final step of the pipeline—deliver the complete, ready-to-use final output.\n")
	}

	// Include latest deliverables from preceding steps so handoffs are seamless without user copy-pasting.
	hasPrev := false
	for i := 0; i < stepIdx; i++ {
		prev := wf.Steps[i]
		if len(prev.Deliverables) == 0 {
			continue
		}
		if !hasPrev {
			sb.WriteString("\nPrevious Step Deliverables:\n")
			hasPrev = true
		}
		latest := prev.Deliverables[len(prev.Deliverables)-1]
		if rel := safeWorkflowDeliverableRelPath(wsPath, latest.FilePath); rel != "" {
			fmt.Fprintf(&sb, "- Step %d (%s · %s): %s | File: %s\n", i+1, prev.Title, agentNames[i], latest.Title, rel)
		} else if fname := strings.TrimSpace(latest.FileName); fname != "" {
			fmt.Fprintf(&sb, "- Step %d (%s · %s): %s | FileName: %s\n", i+1, prev.Title, agentNames[i], latest.Title, fname)
		} else {
			fmt.Fprintf(&sb, "- Step %d (%s · %s): %s\n", i+1, prev.Title, agentNames[i], latest.Title)
		}
		body := truncateRunesWorkflow(strings.TrimSpace(latest.Content), 3200)
		if body != "" {
			sb.WriteString(body + "\n")
		}
	}

	appendWorkflowStepPromptRules(&sb, wf, step)
	sb.WriteString("</workflow_step>\n\n")

	if strings.TrimSpace(extraNote) != "" {
		sb.WriteString(strings.TrimSpace(extraNote) + "\n\n")
	}
	fmt.Fprintf(&sb, "请开始执行第 %d/%d 步「%s」。", stepIdx+1, total, step.Title)
	return sb.String()
}

func compactWorkflowSummary(text string, maxRunes int) string {
	clean := strings.Join(strings.Fields(strings.TrimSpace(text)), " ")
	return truncateRunesWorkflow(clean, maxRunes)
}

func truncateRunesWorkflow(s string, maxRunes int) string {
	s = strings.TrimSpace(s)
	if maxRunes <= 0 || utf8.RuneCountInString(s) <= maxRunes {
		return s
	}
	runes := []rune(s)
	if len(runes) <= maxRunes {
		return s
	}
	return strings.TrimSpace(string(runes[:maxRunes])) + "…"
}
