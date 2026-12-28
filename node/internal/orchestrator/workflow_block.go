package orchestrator

import (
	"fmt"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func resolveWorkflowFallbackDecision(
	isReviewStep bool,
	trimmedReply string,
	stepTitle string,
	cap *workflowTurnCapture,
) (action string, effectiveReply string) {
	effectiveReply = trimmedReply
	dec, footerReason, cleaned := parseWorkflowReviewFooter(trimmedReply)
	if dec == "block" {
		if cleaned != "" {
			effectiveReply = cleaned
		} else if footerReason != "" {
			effectiveReply = footerReason
		}
		if footerReason != "" {
			cap.Reason = footerReason
		}
		return "block", effectiveReply
	}
	if isReviewStep {
		switch dec {
		case "reject":
			if cleaned != "" {
				effectiveReply = cleaned
			} else if footerReason != "" {
				effectiveReply = footerReason
			}
			if footerReason != "" {
				cap.Reason = footerReason
			}
			return "reject", effectiveReply
		case "complete":
			if cleaned != "" {
				effectiveReply = cleaned
			} else {
				effectiveReply = "审核通过，已确认定稿。"
			}
			cap.DeliverableTitle = stepTitle
			cap.Summary = compactWorkflowSummary(effectiveReply, 240)
			return "complete", effectiveReply
		}
	}
	cap.DeliverableTitle = stepTitle
	cap.Summary = compactWorkflowSummary(effectiveReply, 240)
	return "complete", effectiveReply
}

func (o *Orchestrator) applyWorkflowStepBlock(
	threadID string,
	runGen uint64,
	stepIdx int,
	cap workflowTurnCapture,
	replyText string,
) bool {
	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok || th == nil || th.Workflow == nil || o.workflowRunGen[threadID] != runGen {
		o.mu.Unlock()
		return false
	}
	wf := th.Workflow
	if stepIdx < 0 || stepIdx >= len(wf.Steps) {
		o.mu.Unlock()
		return false
	}
	step := &wf.Steps[stepIdx]

	reason := strings.TrimSpace(cap.Reason)
	if reason == "" {
		reason = strings.TrimSpace(cap.Summary)
	}
	if reason == "" {
		reason = compactWorkflowSummary(replyText, 240)
	}
	if reason == "" {
		reason = "当前步骤缺少必要前置输入或素材，已暂停流水线等待老板补充后继续。"
	}
	reason = truncateRunesWorkflow(reason, 400)

	step.Status = protocol.WorkflowStepBlocked
	wf.Status = protocol.WorkflowStatusBlocked
	wf.BlockedReason = reason
	wf.BlockedDraftSummary = ""
	wf.UpdatedAt = time.Now().UnixMilli()
	o.persistThreadLocked(th)
	snap := protocol.CloneWorkflowState(wf)
	o.mu.Unlock()

	o.MarkSyncDirty()
	o.broadcastWorkflowUpdated(threadID, snap, nil)
	return false
}

func appendWorkflowStepPromptRules(sb *strings.Builder, wf *protocol.WorkflowState, step protocol.WorkflowStep) {
	if step.IsReviewStep {
		fmt.Fprintf(sb, "\nReview Gate Rules (Bounce %d/%d):\n", step.BounceCount, wf.MaxBounces)
		sb.WriteString("- Be rigorous and objective—no empty praise. Inspect logic gaps, missing evidence, tone issues, or boundary defects.\n")
		sb.WriteString("- If a previous step lists \"File: <relPath>\", inspect, build on, or review that workspace-relative file directly, and pass a workspace-relative deliverablePath when reporting updated files.\n")
		sb.WriteString("- If the work meets the bar, deliver your final polished verdict and call `musedesk_workflow_update(action=\"complete\", summary=..., deliverableTitle=...)`.\n")
		sb.WriteString("- If material defects remain, clearly list concrete revision instructions and call `musedesk_workflow_update(action=\"reject\", summary=..., reason=...)`.\n")
		sb.WriteString("- If you are blocked by missing user input/files/credentials and cannot review yet, explain what is needed and call `musedesk_workflow_update(action=\"block\", summary=..., reason=...)` so the workflow pauses here.\n")
		sb.WriteString("- If the `musedesk_workflow_update` tool is unavailable in your environment, end your response with standalone final lines:\n")
		sb.WriteString("  WORKFLOW_DECISION: COMPLETE | REJECT | BLOCK\n")
		sb.WriteString("  WORKFLOW_REASON: <concrete revision or blocking reason when REJECT/BLOCK>\n")
		return
	}
	sb.WriteString("\nDelivery Instructions:\n")
	sb.WriteString("- Complete your step directly and output the full structured deliverable in your response.\n")
	sb.WriteString("- If a previous step lists \"File: <relPath>\", inspect, build on, or review that workspace-relative file directly, and pass a workspace-relative deliverablePath when reporting updated files.\n")
	sb.WriteString("- When finished, call `musedesk_workflow_update(action=\"complete\", summary=..., deliverableTitle=..., deliverablePath=...)` if available.\n")
	sb.WriteString("- CRITICAL: If you are blocked by missing required user input, files, links, or credentials and CANNOT produce this step's real deliverable, DO NOT fabricate output or mark complete. Clearly tell the user what to provide and call `musedesk_workflow_update(action=\"block\", summary=..., reason=...)` (or end your reply with standalone lines `WORKFLOW_DECISION: BLOCK` and `WORKFLOW_REASON: <what is missing>`) so the workflow pauses cleanly without wasting downstream steps.\n")
}
