package orchestrator

import (
	"path/filepath"
	"regexp"
	"strings"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

const (
	minWorkflowSteps             = 2
	maxWorkflowSteps             = 5
	workflowRestartBlockedReason = "本机服务已重启，流水线已安全暂停，点击「重试当前步骤」可从中断处继续。"
)

var (
	workflowSecretSKRe     = regexp.MustCompile(`sk-[A-Za-z0-9_-]{8,}`)
	workflowSecretBearerRe = regexp.MustCompile(`(?i)bearer\s+[A-Za-z0-9._-]{8,}`)
	workflowSecretKVRe     = regexp.MustCompile("(?i)(api[_-]?key|token|secret|password)\\s*([:=])\\s*[^\\s,;'\"]+")
	workflowDecisionLineRe = regexp.MustCompile("(?i)^(?:\\*{1,2}|__|`)?WORKFLOW_DECISION(?:\\*{1,2}|__|`)?\\s*[:：](?:\\*{1,2}|__|`)?\\s*(?:\\*{1,2}|__|`)?(REJECT|COMPLETE|BLOCK)(?:\\*{1,2}|__|`)?\\s*[.。!！]*$")
	workflowReasonLineRe   = regexp.MustCompile("(?i)^(?:\\*{1,2}|__|`)?WORKFLOW_REASON(?:\\*{1,2}|__|`)?\\s*[:：](?:\\*{1,2}|__|`)?\\s*(.+)$")
)

func healOrphanRunningWorkflow(wf *protocol.WorkflowState, now int64) bool {
	if wf == nil || wf.Status != protocol.WorkflowStatusRunning || len(wf.Steps) == 0 {
		return false
	}
	wf.Status = protocol.WorkflowStatusBlocked
	curIdx := max(0, min(wf.CurrentStepIndex, len(wf.Steps)-1))
	wf.CurrentStepIndex = curIdx
	for i := range wf.Steps {
		if i == curIdx || wf.Steps[i].Status == protocol.WorkflowStepRunning {
			wf.Steps[i].Status = protocol.WorkflowStepBlocked
		}
	}
	wf.BlockedReason = workflowRestartBlockedReason
	wf.UpdatedAt = now
	return true
}

func isWorkflowRestartOrExecErrorReason(reason string) bool {
	trimmed := strings.TrimSpace(reason)
	if trimmed == "" {
		return false
	}
	low := strings.ToLower(trimmed)
	if strings.HasPrefix(trimmed, "本机服务已重启") ||
		strings.HasPrefix(low, "local service restarted") ||
		strings.HasPrefix(low, "service restarted") {
		return true
	}
	return strings.HasPrefix(trimmed, "步骤执行出错：") || strings.HasPrefix(trimmed, "当前步骤未收到有效输出")
}

func isWorkflowReviewLimitBlocked(wf *protocol.WorkflowState, curStep *protocol.WorkflowStep) bool {
	if wf == nil || curStep == nil || isWorkflowRestartOrExecErrorReason(wf.BlockedReason) {
		return false
	}
	return curStep.IsReviewStep && wf.MaxBounces > 0 && curStep.BounceCount >= wf.MaxBounces
}

func workflowRejectSourceStepIndex(curStep *protocol.WorkflowStep, curIdx int) int {
	srcIdx := curIdx - 1
	if curStep != nil && curStep.RejectTargetStepIndex != nil && *curStep.RejectTargetStepIndex >= 0 && *curStep.RejectTargetStepIndex < curIdx {
		srcIdx = *curStep.RejectTargetStepIndex
	}
	return srcIdx
}

func sanitizeWorkflowErrorMessage(raw string) string {
	s := strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(raw, "\r\n", "\n"), "\r", "\n"))
	if s == "" {
		return ""
	}
	// Truncate common stack trace markers before collapsing whitespace.
	for _, marker := range []string{"\n\tat ", "\ngoroutine ", "\nTraceback"} {
		if idx := strings.Index(s, marker); idx >= 0 {
			s = s[:idx]
		}
	}
	// Keep the first meaningful line.
	firstLine := ""
	for _, line := range strings.Split(s, "\n") {
		if line = strings.TrimSpace(line); line != "" {
			firstLine = line
			break
		}
	}
	if firstLine == "" {
		return ""
	}
	firstLine = workflowSecretSKRe.ReplaceAllString(firstLine, "sk-***")
	firstLine = workflowSecretBearerRe.ReplaceAllString(firstLine, "Bearer ***")
	firstLine = workflowSecretKVRe.ReplaceAllString(firstLine, "$1=***")
	return truncateRunesWorkflow(strings.Join(strings.Fields(firstLine), " "), 320)
}

func (o *Orchestrator) emitGroupCreateFailed(code, message string) {
	msg := sanitizeWorkflowErrorMessage(message)
	if msg == "" {
		msg = "组建项目群失败，请检查提示后重试。"
	}
	o.sendEnv("group.create.failed", "", "", map[string]any{"code": code, "error": msg})
}

func unwrapBalancedMarkdownPair(s string) string {
	s = strings.TrimSpace(s)
	for {
		changed := false
		for _, pair := range []string{"**", "__", "`", "*"} {
			if len(s) > len(pair)*2 && strings.HasPrefix(s, pair) && strings.HasSuffix(s, pair) {
				if inner := s[len(pair) : len(s)-len(pair)]; !strings.Contains(inner, pair) {
					s = strings.TrimSpace(inner)
					changed = true
					break
				}
			}
		}
		if !changed {
			break
		}
	}
	return s
}

func normalizeWorkflowFooterLine(line string) string {
	s := strings.TrimSpace(line)
	for {
		changed := false
		if strings.HasPrefix(s, ">") {
			s = strings.TrimSpace(s[1:])
			changed = true
		} else if strings.HasPrefix(s, "- ") || strings.HasPrefix(s, "* ") {
			s = strings.TrimSpace(s[2:])
			changed = true
		}
		if !changed {
			break
		}
	}
	return unwrapBalancedMarkdownPair(s)
}

type workflowFooterReason struct {
	idx  int
	text string
}

func countLeadingByteRun(s string, ch byte) int {
	n := 0
	for n < len(s) && s[n] == ch {
		n++
	}
	return n
}

func computeMarkdownFenceMask(lines []string) []bool {
	inFence := make([]bool, len(lines))
	var fenceChar byte
	fenceLen := 0
	for i, line := range lines {
		left := strings.TrimLeft(line, " \t")
		if fenceChar == 0 {
			if len(left) >= 3 && (left[0] == '`' || left[0] == '~') {
				ch := left[0]
				n := countLeadingByteRun(left, ch)
				// CommonMark: backtick fence info string cannot contain backticks.
				if n >= 3 && (ch == '~' || !strings.ContainsRune(left[n:], '`')) {
					fenceChar, fenceLen, inFence[i] = ch, n, true
				}
			}
			continue
		}
		inFence[i] = true
		if len(left) >= fenceLen && left[0] == fenceChar {
			if n := countLeadingByteRun(left, fenceChar); n >= fenceLen && strings.TrimSpace(left[n:]) == "" {
				fenceChar, fenceLen = 0, 0
			}
		}
	}
	return inFence
}

func selectWorkflowFooterReason(reasons []workflowFooterReason, lastDecisionIdx int) string {
	for _, r := range reasons {
		if r.idx > lastDecisionIdx && r.text != "" {
			return r.text
		}
	}
	for i := len(reasons) - 1; i >= 0; i-- {
		if reasons[i].text != "" {
			return reasons[i].text
		}
	}
	return ""
}

func parseWorkflowReviewFooter(reply string) (decision string, reason string, cleanedBody string) {
	normalized := strings.ReplaceAll(strings.ReplaceAll(reply, "\r\n", "\n"), "\r", "\n")
	trimmed := strings.TrimSpace(normalized)
	if trimmed == "" {
		return "", "", ""
	}
	lines := strings.Split(normalized, "\n")
	inFence := computeMarkdownFenceMask(lines)
	tailIndices := make([]int, 0, 6)
	for i := len(lines) - 1; i >= 0 && len(tailIndices) < 6; i-- {
		if !inFence[i] && strings.TrimSpace(lines[i]) != "" {
			tailIndices = append(tailIndices, i)
		}
	}
	for i, j := 0, len(tailIndices)-1; i < j; i, j = i+1, j-1 {
		tailIndices[i], tailIndices[j] = tailIndices[j], tailIndices[i]
	}

	stripLine := make(map[int]bool, len(tailIndices))
	lastDecision, lastDecisionIdx := "", -1
	var reasons []workflowFooterReason
	for _, idx := range tailIndices {
		norm := normalizeWorkflowFooterLine(lines[idx])
		if m := workflowDecisionLineRe.FindStringSubmatch(norm); len(m) >= 2 {
			lastDecision = strings.ToLower(strings.TrimSpace(m[1]))
			lastDecisionIdx = idx
			stripLine[idx] = true
			continue
		}
		if m := workflowReasonLineRe.FindStringSubmatch(norm); len(m) >= 2 {
			reasons = append(reasons, workflowFooterReason{idx: idx, text: unwrapBalancedMarkdownPair(strings.TrimSpace(m[1]))})
			stripLine[idx] = true
		}
	}
	if lastDecision == "" {
		return "", "", trimmed
	}

	chosenReason := selectWorkflowFooterReason(reasons, lastDecisionIdx)
	kept := make([]string, 0, len(lines))
	for i, line := range lines {
		if !stripLine[i] {
			kept = append(kept, line)
		}
	}
	return lastDecision, chosenReason, strings.TrimSpace(strings.Join(kept, "\n"))
}

func safeWorkflowDeliverableRelPath(wsPath, filePath string) string {
	wsClean, fpClean := strings.TrimSpace(wsPath), strings.TrimSpace(filePath)
	if wsClean == "" || fpClean == "" {
		return ""
	}
	wsAbs, err := filepath.Abs(wsClean)
	if err != nil {
		return ""
	}
	wsReal := wsAbs
	if r, rerr := filepath.EvalSymlinks(wsAbs); rerr == nil {
		wsReal = r
	}
	fpAbs, err := filepath.Abs(fpClean)
	if err != nil {
		return ""
	}
	fpReal := fpAbs
	if r, rerr := filepath.EvalSymlinks(fpAbs); rerr == nil {
		fpReal = r
	} else if parentReal, perr := filepath.EvalSymlinks(filepath.Dir(fpAbs)); perr == nil {
		fpReal = filepath.Join(parentReal, filepath.Base(fpAbs))
	}
	if !config.IsWithinRootCrossPlatform(fpReal, wsReal) || config.IsSensitiveLocalPath(fpReal) {
		return ""
	}
	rel, err := filepath.Rel(wsReal, fpReal)
	if err != nil {
		return ""
	}
	rel = filepath.Clean(rel)
	if rel == "" || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.IsAbs(rel) {
		return ""
	}
	return filepath.ToSlash(rel)
}

// WorkflowUpdateIPCRequest is the authenticated payload sent over local 0600 IPC
// from memorymcp or in-process API tools.
type WorkflowUpdateIPCRequest struct {
	CallerThreadID   string `json:"callerThreadId"`
	CallerAgentID    string `json:"callerAgentId"`
	Action           string `json:"action"` // "complete" | "reject" | "block"
	Summary          string `json:"summary"`
	DeliverableTitle string `json:"deliverableTitle,omitempty"`
	DeliverablePath  string `json:"deliverablePath,omitempty"`
	Reason           string `json:"reason,omitempty"`
}

// WorkflowUpdateResult is returned to the calling LLM tool.
type WorkflowUpdateResult struct {
	OK      bool   `json:"ok"`
	Code    string `json:"code,omitempty"`
	Message string `json:"message"`
}

type workflowTurnCapture struct {
	RunGen           uint64
	StepIndex        int
	AgentID          string
	Received         bool
	Action           string
	Summary          string
	DeliverableTitle string
	DeliverablePath  string
	DeliverableName  string
	DeliverableSize  int64
	Reason           string
	LastError        string
}

func (o *Orchestrator) recordWorkflowTurnError(threadID, errMsg string) {
	errMsg = strings.TrimSpace(errMsg)
	if threadID == "" || errMsg == "" {
		return
	}
	o.mu.Lock()
	if cap := o.workflowTurnUpdates[threadID]; cap != nil {
		cap.LastError = errMsg
	}
	o.mu.Unlock()
}

type workflowMessageMetaUpdate struct {
	From         string                        `json:"from"`
	TS           int64                         `json:"ts"`
	WorkflowMeta *protocol.MessageWorkflowMeta `json:"workflowMeta"`
}

type workflowAutoHireInput struct {
	PresetID string                 `json:"presetId"`
	Name     string                 `json:"name"`
	Role     string                 `json:"role"`
	Greeting string                 `json:"greeting"`
	Profile  *protocol.AgentProfile `json:"profile"`
}

type workflowStepCreateInput struct {
	StepID                string `json:"stepId"`
	Title                 string `json:"title"`
	AgentID               string `json:"agentId"`
	PresetID              string `json:"presetId"`
	IsReviewStep          bool   `json:"isReviewStep"`
	RejectTargetStepIndex *int   `json:"rejectTargetStepIndex"`
}

type workflowCreateInput struct {
	TemplateID string                    `json:"templateId"`
	GateMode   protocol.WorkflowGateMode `json:"gateMode"`
	MaxBounces int                       `json:"maxBounces"`
	Goal       string                    `json:"goal,omitempty"`
	Source     string                    `json:"source,omitempty"`
	Steps      []workflowStepCreateInput `json:"steps"`
}

type workflowLaunchSpec struct {
	runGen           uint64
	extraInstruction string
	atts             []driver.PromptAttachment
	cited            []string
}
