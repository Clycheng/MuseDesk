package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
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
	workflowDecisionLineRe = regexp.MustCompile("(?i)^(?:\\*{1,2}|__|`)?WORKFLOW_DECISION(?:\\*{1,2}|__|`)?\\s*[:：](?:\\*{1,2}|__|`)?\\s*(?:\\*{1,2}|__|`)?(REJECT|COMPLETE)(?:\\*{1,2}|__|`)?\\s*[.。!！]*$")
	workflowReasonLineRe   = regexp.MustCompile("(?i)^(?:\\*{1,2}|__|`)?WORKFLOW_REASON(?:\\*{1,2}|__|`)?\\s*[:：](?:\\*{1,2}|__|`)?\\s*(.+)$")
)

func healOrphanRunningWorkflow(wf *protocol.WorkflowState, now int64) bool {
	if wf == nil || wf.Status != protocol.WorkflowStatusRunning || len(wf.Steps) == 0 {
		return false
	}
	wf.Status = protocol.WorkflowStatusBlocked
	curIdx := wf.CurrentStepIndex
	if curIdx < 0 {
		curIdx = 0
	}
	if curIdx >= len(wf.Steps) {
		curIdx = len(wf.Steps) - 1
	}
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
	if strings.HasPrefix(trimmed, "步骤执行出错：") || strings.HasPrefix(trimmed, "当前步骤未收到有效输出") {
		return true
	}
	return false
}

func isWorkflowReviewLimitBlocked(wf *protocol.WorkflowState, curStep *protocol.WorkflowStep) bool {
	if wf == nil || curStep == nil {
		return false
	}
	if isWorkflowRestartOrExecErrorReason(wf.BlockedReason) {
		return false
	}
	return curStep.IsReviewStep && wf.MaxBounces > 0 && curStep.BounceCount >= wf.MaxBounces
}

func sanitizeWorkflowErrorMessage(raw string) string {
	s := strings.ReplaceAll(strings.ReplaceAll(raw, "\r\n", "\n"), "\r", "\n")
	s = strings.TrimSpace(s)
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
		line = strings.TrimSpace(line)
		if line != "" {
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
	firstLine = strings.Join(strings.Fields(firstLine), " ")
	return truncateRunesWorkflow(firstLine, 320)
}

func (o *Orchestrator) emitGroupCreateFailed(code, message string) {
	msg := sanitizeWorkflowErrorMessage(message)
	if msg == "" {
		msg = "组建项目群失败，请检查提示后重试。"
	}
	o.sendEnv("group.create.failed", "", "", map[string]any{
		"code":  code,
		"error": msg,
	})
}

func unwrapBalancedMarkdownPair(s string) string {
	s = strings.TrimSpace(s)
	for {
		changed := false
		for _, pair := range []string{"**", "__", "`", "*"} {
			if len(s) > len(pair)*2 && strings.HasPrefix(s, pair) && strings.HasSuffix(s, pair) {
				inner := s[len(pair) : len(s)-len(pair)]
				if !strings.Contains(inner, pair) {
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

func parseWorkflowReviewFooter(reply string) (decision string, reason string, cleanedBody string) {
	normalized := strings.ReplaceAll(strings.ReplaceAll(reply, "\r\n", "\n"), "\r", "\n")
	trimmed := strings.TrimSpace(normalized)
	if trimmed == "" {
		return "", "", ""
	}
	lines := strings.Split(normalized, "\n")
	inFence := make([]bool, len(lines))
	var fenceChar byte
	fenceLen := 0

	for i, line := range lines {
		left := strings.TrimLeft(line, " \t")
		if fenceChar == 0 {
			if len(left) >= 3 && (left[0] == '`' || left[0] == '~') {
				ch := left[0]
				n := 0
				for n < len(left) && left[n] == ch {
					n++
				}
				if n >= 3 {
					rest := left[n:]
					// CommonMark: backtick fence info string cannot contain backticks.
					if ch == '~' || !strings.ContainsRune(rest, '`') {
						fenceChar = ch
						fenceLen = n
						inFence[i] = true
					}
				}
			}
		} else {
			inFence[i] = true
			if len(left) >= fenceLen && left[0] == fenceChar {
				n := 0
				for n < len(left) && left[n] == fenceChar {
					n++
				}
				if n >= fenceLen && strings.TrimSpace(left[n:]) == "" {
					fenceChar = 0
					fenceLen = 0
				}
			}
		}
	}

	tailIndices := make([]int, 0, 6)
	for i := len(lines) - 1; i >= 0 && len(tailIndices) < 6; i-- {
		if !inFence[i] && strings.TrimSpace(lines[i]) != "" {
			tailIndices = append(tailIndices, i)
		}
	}
	// Reverse to original document order.
	for i, j := 0, len(tailIndices)-1; i < j; i, j = i+1, j-1 {
		tailIndices[i], tailIndices[j] = tailIndices[j], tailIndices[i]
	}

	type reasonEntry struct {
		idx  int
		text string
	}
	stripLine := make(map[int]bool, len(tailIndices))
	lastDecision := ""
	lastDecisionIdx := -1
	var reasons []reasonEntry

	for _, idx := range tailIndices {
		norm := normalizeWorkflowFooterLine(lines[idx])
		if m := workflowDecisionLineRe.FindStringSubmatch(norm); len(m) >= 2 {
			lastDecision = strings.ToLower(strings.TrimSpace(m[1]))
			lastDecisionIdx = idx
			stripLine[idx] = true
			continue
		}
		if m := workflowReasonLineRe.FindStringSubmatch(norm); len(m) >= 2 {
			rText := unwrapBalancedMarkdownPair(strings.TrimSpace(m[1]))
			reasons = append(reasons, reasonEntry{idx: idx, text: rText})
			stripLine[idx] = true
		}
	}

	if lastDecision == "" {
		return "", "", trimmed
	}

	chosenReason := ""
	for _, r := range reasons {
		if r.idx > lastDecisionIdx && r.text != "" {
			chosenReason = r.text
			break
		}
	}
	if chosenReason == "" {
		for i := len(reasons) - 1; i >= 0; i-- {
			if reasons[i].text != "" {
				chosenReason = reasons[i].text
				break
			}
		}
	}

	kept := make([]string, 0, len(lines))
	for i, line := range lines {
		if stripLine[i] {
			continue
		}
		kept = append(kept, line)
	}
	return lastDecision, chosenReason, strings.TrimSpace(strings.Join(kept, "\n"))
}

func safeWorkflowDeliverableRelPath(wsPath, filePath string) string {
	wsClean := strings.TrimSpace(wsPath)
	fpClean := strings.TrimSpace(filePath)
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
	Action           string `json:"action"` // "complete" | "reject"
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
	From         string                       `json:"from"`
	TS           int64                        `json:"ts"`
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

// persistThreadLocked saves a ThreadRecord to SQLite while preserving WorkflowJSON.
// Caller must hold o.mu.
func (o *Orchestrator) persistThreadLocked(t *ThreadRecord) {
	if o.store == nil || t == nil {
		return
	}
	_ = o.store.SaveThread(storage.ThreadRow{
		ID:                  t.ID,
		Type:                t.Type,
		Name:                t.Name,
		AgentID:             t.AgentID,
		Members:             t.Members,
		LeadAgentID:         t.LeadAgentID,
		WorkspaceID:         t.WorkspaceID,
		WorkspacePath:       t.WorkspacePath,
		NativeRefs:          t.NativeRefs,
		SyncedCounts:        t.SyncedCounts,
		SourceSessionID:     t.SourceSessionID,
		WorkflowJSON:        protocol.MarshalWorkflowState(t.Workflow),
		RelayMaxTurns:       t.RelayMaxTurns,
		RelayCheckpointJSON: protocol.MarshalRelayCheckpoint(t.RelayCheckpoint),
	})
}

func (o *Orchestrator) isWorkflowThread(threadID string) bool {
	o.mu.Lock()
	defer o.mu.Unlock()
	th, ok := o.threads[threadID]
	return ok && th != nil && th.Type == "group" && th.Workflow != nil && len(th.Workflow.Steps) >= 2
}

func resetWorkflowToIdle(wf *protocol.WorkflowState) {
	if wf == nil {
		return
	}
	wf.Status = protocol.WorkflowStatusIdle
	wf.Goal = ""
	wf.CurrentStepIndex = 0
	wf.BlockedReason = ""
	wf.BlockedDraftSummary = ""
	for i := range wf.Steps {
		wf.Steps[i].Status = protocol.WorkflowStepPending
		wf.Steps[i].BounceCount = 0
		wf.Steps[i].LastRejectReason = ""
		wf.Steps[i].Deliverables = []protocol.WorkflowDeliverable{}
	}
	wf.UpdatedAt = time.Now().UnixMilli()
}

func (o *Orchestrator) handleCreateGroupWithWorkflow(body map[string]any, name string, members []string, leadID, wsPath string) {
	rawWf, err := json.Marshal(body["workflow"])
	if err != nil {
		o.emitGroupCreateFailed("invalid_workflow_steps", "自动化项目群步骤配置无效，请检查后重试。")
		return
	}
	var wfIn workflowCreateInput
	if err := json.Unmarshal(rawWf, &wfIn); err != nil || len(wfIn.Steps) < minWorkflowSteps {
		o.emitGroupCreateFailed("invalid_workflow_steps", "自动化项目群至少需要配置 2 个执行步骤。")
		return
	}
	var autoHires []workflowAutoHireInput
	if rawHires, ok := body["autoHirePresets"]; ok && rawHires != nil {
		if b, merr := json.Marshal(rawHires); merr == nil {
			_ = json.Unmarshal(b, &autoHires)
		}
	}
	o.CreateGroupWithWorkflow(name, members, leadID, wsPath, wfIn, autoHires)
}

// CreateGroupWithWorkflow atomically auto-hires any missing curated presets (idempotently)
// and creates an automated project group persisted with workflow_json.
func (o *Orchestrator) CreateGroupWithWorkflow(
	name string,
	members []string,
	leadID string,
	wsPath string,
	wfIn workflowCreateInput,
	autoHires []workflowAutoHireInput,
) *ThreadRecord {
	suppressFailEvent := strings.TrimSpace(wfIn.Source) == "platform_admin"
	if len(wfIn.Steps) < minWorkflowSteps {
		if !suppressFailEvent {
			o.emitGroupCreateFailed("invalid_workflow_steps", "自动化项目群至少需要配置 2 个执行步骤。")
		}
		return nil
	}
	if len(wfIn.Steps) > maxWorkflowSteps {
		if !suppressFailEvent {
			o.emitGroupCreateFailed("invalid_workflow_steps", "自动化项目群最多支持 5 个步骤，请精简后再试。")
		}
		return nil
	}

	presetToAgent := map[string]string{}
	findExistingForPreset := func(presetID, presetName string) string {
		o.mu.Lock()
		defer o.mu.Unlock()
		pid := strings.TrimSpace(presetID)
		pName := strings.ToLower(strings.TrimSpace(presetName))
		if pid != "" {
			for _, a := range o.agents {
				if a != nil && a.Profile != nil && strings.TrimSpace(a.Profile.PresetID) == pid {
					return a.ID
				}
			}
		}
		if pName != "" {
			for _, a := range o.agents {
				if a != nil && strings.ToLower(strings.TrimSpace(a.Name)) == pName {
					return a.ID
				}
			}
		}
		return ""
	}

	// Pre-check engine readiness if at least one curated preset needs to be auto-hired.
	needsAutoHire := false
	for _, hire := range autoHires {
		pid := strings.TrimSpace(hire.PresetID)
		if pid == "" {
			continue
		}
		if findExistingForPreset(pid, hire.Name) == "" {
			needsAutoHire = true
			break
		}
	}
	if needsAutoHire {
		o.mu.Lock()
		noReadyEngine := len(o.drivers) == 0 || (len(o.lastEngines) > 0 && o.pickBestReadyEngineLocked() == "")
		o.mu.Unlock()
		if noReadyEngine {
			o.emitGroupCreateFailed("no_ready_engine", "当前电脑没有就绪的 AI 模型引擎，请先配置引擎后再自动入职。")
			return nil
		}
	}

	// 1. Idempotently auto-hire any missing curated employees required by the template.
	autoHiredAny := false
	for _, hire := range autoHires {
		pid := strings.TrimSpace(hire.PresetID)
		if pid == "" {
			continue
		}
		if existingID := findExistingForPreset(pid, hire.Name); existingID != "" {
			presetToAgent[pid] = existingID
			continue
		}
		prof := protocol.NormalizeAgentProfile(hire.Profile)
		if prof == nil {
			prof = &protocol.AgentProfile{PresetID: pid}
		} else if prof.PresetID == "" {
			prof.PresetID = pid
		}
		created := o.CreateAgentWithOptions(CreateAgentOptions{
			Name:           strings.TrimSpace(hire.Name),
			Role:           strings.TrimSpace(hire.Role),
			WorkspacePath:  strings.TrimSpace(wsPath),
			Profile:        prof,
			Greeting:       strings.TrimSpace(hire.Greeting),
			SilentAutoHire: true,
		})
		if created == nil {
			if autoHiredAny {
				o.MarkSyncDirty()
			}
			o.emitGroupCreateFailed("auto_hire_failed", "自动入职精选员工失败，请检查引擎状态后重试。")
			return nil
		}
		autoHiredAny = true
		presetToAgent[pid] = created.ID
	}

	// 2. Bind steps to verified existing/newly-hired agent IDs and assemble deduplicated member list.
	o.mu.Lock()
	validMembers := make([]string, 0, len(wfIn.Steps)+len(members))
	seenMember := map[string]bool{}
	addMember := func(aid string) {
		aid = strings.TrimSpace(aid)
		if aid == "" || seenMember[aid] {
			return
		}
		if _, ok := o.agents[aid]; ok {
			seenMember[aid] = true
			validMembers = append(validMembers, aid)
		}
	}

	steps := make([]protocol.WorkflowStep, 0, len(wfIn.Steps))
	for i, st := range wfIn.Steps {
		aid := strings.TrimSpace(st.AgentID)
		if aid == "" && strings.TrimSpace(st.PresetID) != "" {
			aid = presetToAgent[strings.TrimSpace(st.PresetID)]
			if aid == "" {
				for _, a := range o.agents {
					if a != nil && a.Profile != nil && strings.TrimSpace(a.Profile.PresetID) == strings.TrimSpace(st.PresetID) {
						aid = a.ID
						break
					}
				}
			}
		}
		if _, exists := o.agents[aid]; !exists {
			o.mu.Unlock()
			if autoHiredAny {
				o.MarkSyncDirty()
			}
			if !suppressFailEvent {
				o.emitGroupCreateFailed("member_not_found", fmt.Sprintf("第 %d 步指定的成员不存在或已被移除，请重新选择。", i+1))
			}
			return nil
		}
		addMember(aid)
		stepID := strings.TrimSpace(st.StepID)
		if stepID == "" {
			stepID = fmt.Sprintf("step_%d", i+1)
		}
		title := strings.TrimSpace(st.Title)
		if title == "" {
			title = fmt.Sprintf("步骤 %d", i+1)
		}
		var rejectIdx *int
		if st.IsReviewStep && i > 0 {
			idx := i - 1
			if st.RejectTargetStepIndex != nil && *st.RejectTargetStepIndex >= 0 && *st.RejectTargetStepIndex < i {
				idx = *st.RejectTargetStepIndex
			}
			rejectIdx = &idx
		}
		steps = append(steps, protocol.WorkflowStep{
			StepID:                stepID,
			Title:                 truncateRunesWorkflow(title, 64),
			AgentID:               aid,
			PresetID:              strings.TrimSpace(st.PresetID),
			IsReviewStep:          st.IsReviewStep && i > 0,
			RejectTargetStepIndex: rejectIdx,
			Status:                protocol.WorkflowStepPending,
			BounceCount:           0,
			Deliverables:          []protocol.WorkflowDeliverable{},
		})
	}
	for _, mid := range members {
		addMember(mid)
	}
	if len(validMembers) < 2 || len(steps) < minWorkflowSteps {
		o.mu.Unlock()
		if autoHiredAny {
			o.MarkSyncDirty()
		}
		if !suppressFailEvent {
			o.emitGroupCreateFailed("insufficient_members", "自动化项目群至少需要 2 位不同的团队成员。")
		}
		return nil
	}

	if leadID == "" || !seenMember[leadID] {
		leadID = validMembers[0]
	}
	if strings.TrimSpace(name) == "" {
		names := make([]string, 0, len(validMembers))
		for _, mid := range validMembers {
			if a := o.agents[mid]; a != nil {
				names = append(names, a.Name)
			}
		}
		name = strings.Join(names, "、")
	}

	ws := o.defaultWorkspace
	if strings.TrimSpace(wsPath) != "" {
		ws = strings.TrimSpace(wsPath)
	} else if leadAgent, ok := o.agents[leadID]; ok && leadAgent.WorkspacePath != "" {
		ws = leadAgent.WorkspacePath
	}
	ws, _ = o.ensureValidWorkspacePath(ws)
	wsID := o.lookupWorkspaceID(ws)

	now := time.Now().UnixMilli()
	maxBounces := wfIn.MaxBounces
	if maxBounces < 1 {
		maxBounces = 2
	}
	if maxBounces > 5 {
		maxBounces = 5
	}
	wfState := protocol.NormalizeWorkflowState(&protocol.WorkflowState{
		TemplateID:       strings.TrimSpace(wfIn.TemplateID),
		GateMode:         protocol.NormalizeWorkflowGateMode(wfIn.GateMode),
		Status:           protocol.WorkflowStatusIdle,
		Goal:             truncateRunesWorkflow(strings.TrimSpace(wfIn.Goal), 300),
		CurrentStepIndex: 0,
		MaxBounces:       maxBounces,
		ActiveRound:      0,
		Steps:            steps,
		UpdatedAt:        now,
	})

	id := fmt.Sprintf("g_%d", time.Now().UnixNano())
	for _, exists := o.threads[id]; exists; _, exists = o.threads[id] {
		id = fmt.Sprintf("g_%d_%d", time.Now().UnixNano(), o.seq.Add(1))
	}
	t := &ThreadRecord{
		ID:            id,
		Type:          "group",
		Name:          strings.TrimSpace(name),
		Members:       validMembers,
		LeadAgentID:   leadID,
		WorkspaceID:   wsID,
		WorkspacePath: ws,
		NativeRefs:    map[string]string{},
		SyncedCounts:  map[string]int{},
		Workflow:      wfState,
		Messages:      []MessageRecord{},
	}
	o.threads[id] = t
	o.persistThreadLocked(t)
	threadSnap := *t
	threadSnap.Workflow = protocol.CloneWorkflowState(t.Workflow)
	isGit := isGitRepoDir(t.WorkspacePath)
	threadSnap.IsGitRepo = &isGit
	o.mu.Unlock()

	o.MarkSyncDirty()
	body := map[string]any{"thread": &threadSnap}
	if strings.TrimSpace(wfIn.Source) != "" {
		body["source"] = strings.TrimSpace(wfIn.Source)
	}
	o.sendEnv("group.created", t.ID, "", body)
	return t
}

func (o *Orchestrator) broadcastWorkflowUpdated(threadID string, wf *protocol.WorkflowState, metaUpdates []workflowMessageMetaUpdate) {
	body := map[string]any{"threadId": threadID, "workflow": protocol.CloneWorkflowState(wf)}
	if len(metaUpdates) > 0 {
		body["messageMetaUpdates"] = metaUpdates
	}
	o.sendEnv("workflow.updated", threadID, "", body)
	o.syncThreadRunFromWorkflow(threadID, wf)
}

func (o *Orchestrator) SetWorkflowGateMode(threadID string, mode protocol.WorkflowGateMode) {
	threadID = strings.TrimSpace(threadID)
	if threadID == "" {
		return
	}
	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok || th == nil || th.Workflow == nil {
		o.mu.Unlock()
		return
	}
	th.Workflow.GateMode = protocol.NormalizeWorkflowGateMode(mode)
	th.Workflow.UpdatedAt = time.Now().UnixMilli()
	o.persistThreadLocked(th)
	snap := protocol.CloneWorkflowState(th.Workflow)
	o.mu.Unlock()

	o.MarkSyncDirty()
	o.broadcastWorkflowUpdated(threadID, snap, nil)
}

type workflowLaunchSpec struct {
	runGen           uint64
	extraInstruction string
	atts             []driver.PromptAttachment
	cited            []string
}

func (o *Orchestrator) HandleWorkflowAction(ctx context.Context, threadID, action string) {
	threadID = strings.TrimSpace(threadID)
	action = strings.ToLower(strings.TrimSpace(action))
	if threadID == "" || action == "" {
		return
	}
	o.markStartupRecoveryHandled(threadID)
	if action != "cancel" && !o.isWorkflowRecoverySystem(threadID) {
		o.clearUserStoppedLatch(threadID)
	}
	launch := func() *workflowLaunchSpec {
		wfMu := o.workflowCmdLock(threadID)
		wfMu.Lock()
		defer wfMu.Unlock()

		switch action {
		case "approve":
			o.mu.Lock()
			th, ok := o.threads[threadID]
			if !ok || th == nil || th.Workflow == nil || th.Workflow.Status != protocol.WorkflowStatusWaitingApproval {
				o.mu.Unlock()
				return nil
			}
			wf := th.Workflow
			curIdx := wf.CurrentStepIndex
			if curIdx >= 0 && curIdx < len(wf.Steps) {
				wf.Steps[curIdx].Status = protocol.WorkflowStepDone
			}
			if curIdx+1 >= len(wf.Steps) {
				wf.Status = protocol.WorkflowStatusCompleted
				wf.UpdatedAt = time.Now().UnixMilli()
				o.persistThreadLocked(th)
				snap := protocol.CloneWorkflowState(wf)
				o.mu.Unlock()
				o.broadcastWorkflowUpdated(threadID, snap, nil)
				return nil
			}
			wf.CurrentStepIndex = curIdx + 1
			wf.Steps[wf.CurrentStepIndex].Status = protocol.WorkflowStepRunning
			wf.Status = protocol.WorkflowStatusRunning
			wf.UpdatedAt = time.Now().UnixMilli()
			o.workflowRunGen[threadID]++
			runGen := o.workflowRunGen[threadID]
			o.persistThreadLocked(th)
			snap := protocol.CloneWorkflowState(wf)
			o.mu.Unlock()
			o.broadcastWorkflowUpdated(threadID, snap, nil)
			return &workflowLaunchSpec{runGen: runGen}

		case "retry":
			o.mu.Lock()
			th, ok := o.threads[threadID]
			if !ok || th == nil || th.Workflow == nil || th.Workflow.Status != protocol.WorkflowStatusBlocked {
				o.mu.Unlock()
				return nil
			}
			wf := th.Workflow
			curIdx := wf.CurrentStepIndex
			if curIdx < 0 || curIdx >= len(wf.Steps) {
				curIdx = 0
			}
			wf.BlockedReason = ""
			wf.BlockedDraftSummary = ""
			wf.CurrentStepIndex = curIdx
			wf.Steps[curIdx].Status = protocol.WorkflowStepRunning
			wf.Status = protocol.WorkflowStatusRunning
			wf.UpdatedAt = time.Now().UnixMilli()
			o.workflowRunGen[threadID]++
			runGen := o.workflowRunGen[threadID]
			o.persistThreadLocked(th)
			snap := protocol.CloneWorkflowState(wf)
			o.mu.Unlock()
			o.broadcastWorkflowUpdated(threadID, snap, nil)
			return &workflowLaunchSpec{runGen: runGen}

		case "accept_blocked":
			o.mu.Lock()
			th, ok := o.threads[threadID]
			if !ok || th == nil || th.Workflow == nil || th.Workflow.Status != protocol.WorkflowStatusBlocked {
				o.mu.Unlock()
				return nil
			}
			wf := th.Workflow
			curIdx := wf.CurrentStepIndex
			// Guard: if the step paused due to execution error (not a review bounce limit) and has no usable
			// deliverable to accept, never mark a failed step as done; retry the current step instead.
			if curIdx >= 0 && curIdx < len(wf.Steps) {
				curStep := &wf.Steps[curIdx]
				isReviewLimitBlocked := isWorkflowReviewLimitBlocked(wf, curStep)
				hasPrevDeliverable := false
				if curIdx > 0 {
					srcIdx := curIdx - 1
					if curStep.RejectTargetStepIndex != nil && *curStep.RejectTargetStepIndex >= 0 && *curStep.RejectTargetStepIndex < curIdx {
						srcIdx = *curStep.RejectTargetStepIndex
					}
					if srcIdx >= 0 && srcIdx < len(wf.Steps) && len(wf.Steps[srcIdx].Deliverables) > 0 {
						hasPrevDeliverable = true
					}
				}
				if !isReviewLimitBlocked && len(curStep.Deliverables) == 0 && !hasPrevDeliverable {
					wf.BlockedReason = ""
					wf.BlockedDraftSummary = ""
					curStep.Status = protocol.WorkflowStepRunning
					wf.Status = protocol.WorkflowStatusRunning
					wf.UpdatedAt = time.Now().UnixMilli()
					o.workflowRunGen[threadID]++
					runGen := o.workflowRunGen[threadID]
					o.persistThreadLocked(th)
					snap := protocol.CloneWorkflowState(wf)
					o.mu.Unlock()
					o.broadcastWorkflowUpdated(threadID, snap, nil)
					return &workflowLaunchSpec{runGen: runGen}
				}
			}
			wf.BlockedReason = ""
			wf.BlockedDraftSummary = ""
			if curIdx >= 0 && curIdx < len(wf.Steps) {
				curStep := &wf.Steps[curIdx]
				curStep.Status = protocol.WorkflowStepDone
				// Promote the latest draft from the rework target step if this review step is the final step.
				if curIdx+1 >= len(wf.Steps) && len(curStep.Deliverables) == 0 {
					srcIdx := curIdx - 1
					if curStep.RejectTargetStepIndex != nil && *curStep.RejectTargetStepIndex >= 0 && *curStep.RejectTargetStepIndex < curIdx {
						srcIdx = *curStep.RejectTargetStepIndex
					}
					if srcIdx >= 0 && srcIdx < len(wf.Steps) && len(wf.Steps[srcIdx].Deliverables) > 0 {
						latest := wf.Steps[srcIdx].Deliverables[len(wf.Steps[srcIdx].Deliverables)-1]
						promoted := latest
						promoted.ID = fmt.Sprintf("deliv_%d", time.Now().UnixNano())
						promoted.StepID = curStep.StepID
						promoted.StepIndex = curIdx
						promoted.Title = latest.Title
						promoted.TS = time.Now().UnixMilli()
						curStep.Deliverables = append(curStep.Deliverables, promoted)
					}
				}
			}
			if curIdx+1 >= len(wf.Steps) {
				wf.Status = protocol.WorkflowStatusCompleted
				wf.UpdatedAt = time.Now().UnixMilli()
				o.persistThreadLocked(th)
				snap := protocol.CloneWorkflowState(wf)
				o.mu.Unlock()
				o.broadcastWorkflowUpdated(threadID, snap, nil)
				return nil
			}
			wf.CurrentStepIndex = curIdx + 1
			wf.Steps[wf.CurrentStepIndex].Status = protocol.WorkflowStepRunning
			wf.Status = protocol.WorkflowStatusRunning
			wf.UpdatedAt = time.Now().UnixMilli()
			o.workflowRunGen[threadID]++
			runGen := o.workflowRunGen[threadID]
			o.persistThreadLocked(th)
			snap := protocol.CloneWorkflowState(wf)
			o.mu.Unlock()
			o.broadcastWorkflowUpdated(threadID, snap, nil)
			return &workflowLaunchSpec{
				runGen:           runGen,
				extraInstruction: "老板已采纳上一阶段的当前版本，请直接基于最新稿件继续推进。",
			}

		case "cancel":
			o.mu.Lock()
			th, ok := o.threads[threadID]
			if !ok || th == nil || th.Workflow == nil {
				o.mu.Unlock()
				return nil
			}
			o.workflowRunGen[threadID]++
			delete(o.workflowTurnUpdates, threadID)
			o.mu.Unlock()

			o.InterruptThread(ctx, threadID)

			o.mu.Lock()
			th, ok = o.threads[threadID]
			if !ok || th == nil || th.Workflow == nil {
				o.mu.Unlock()
				return nil
			}
			th.Workflow.Status = protocol.WorkflowStatusCancelled
			th.Workflow.BlockedReason = ""
			for i := range th.Workflow.Steps {
				if th.Workflow.Steps[i].Status == protocol.WorkflowStepRunning ||
					th.Workflow.Steps[i].Status == protocol.WorkflowStepWaitingApproval ||
					th.Workflow.Steps[i].Status == protocol.WorkflowStepBlocked {
					th.Workflow.Steps[i].Status = protocol.WorkflowStepPending
				}
			}
			th.Workflow.UpdatedAt = time.Now().UnixMilli()
			o.persistThreadLocked(th)
			snap := protocol.CloneWorkflowState(th.Workflow)
			o.mu.Unlock()
			o.broadcastWorkflowUpdated(threadID, snap, nil)
			return nil
		case "skip":
			return o.handleWorkflowSkipAction(threadID)
		}
		return nil
	}()

	if launch != nil {
		o.runWorkflowLoop(ctx, threadID, launch.runGen, launch.extraInstruction, launch.atts, launch.cited)
	}
}

func (o *Orchestrator) handleWorkflowUserMessage(ctx context.Context, threadID, text string, opts SendOptions) {
	o.clearUserStoppedLatch(threadID)
	launch := func() *workflowLaunchSpec {
		wfMu := o.workflowCmdLock(threadID)
		wfMu.Lock()
		defer wfMu.Unlock()

		savedAtts, promptAtts := o.persistIncomingAttachments(opts.Attachments)
		displayText := strings.TrimSpace(text)
		if displayText == "" && len(savedAtts) > 0 {
			displayText = "请查看我发送的截图/附件并处理。"
		}
		clientMsgID := sanitizeClientMsgID(opts.ClientMsgID)
		userMsg := MessageRecord{
			From:        "user",
			Text:        displayText,
			Attachments: savedAtts,
			ClientMsgID: clientMsgID,
			TS:          time.Now().UnixMilli(),
		}
		o.appendMessage(threadID, userMsg)
		if clientMsgID != "" {
			o.sendEnv("thread.userMessages.committed", threadID, "", map[string]any{
				"threadId": threadID,
				"messages": []MessageRecord{userMsg},
			})
		}

		o.mu.Lock()
		th, ok := o.threads[threadID]
		if !ok || th == nil || th.Workflow == nil || len(th.Workflow.Steps) < 2 {
			o.mu.Unlock()
			return nil
		}
		wf := th.Workflow
		status := wf.Status
		o.mu.Unlock()

		switch status {
		case protocol.WorkflowStatusIdle, protocol.WorkflowStatusCompleted, protocol.WorkflowStatusCancelled:
			// Scenario A: Start a brand new workflow round.
			o.mu.Lock()
			th = o.threads[threadID]
			if th == nil || th.Workflow == nil {
				o.mu.Unlock()
				return nil
			}
			wf = th.Workflow
			wf.ActiveRound++
			wf.Goal = displayText
			wf.Status = protocol.WorkflowStatusRunning
			wf.CurrentStepIndex = 0
			wf.BlockedReason = ""
			wf.BlockedDraftSummary = ""
			for i := range wf.Steps {
				wf.Steps[i].Status = protocol.WorkflowStepPending
				wf.Steps[i].BounceCount = 0
				wf.Steps[i].LastRejectReason = ""
				wf.Steps[i].Deliverables = []protocol.WorkflowDeliverable{}
			}
			wf.Steps[0].Status = protocol.WorkflowStepRunning
			wf.UpdatedAt = time.Now().UnixMilli()
			o.workflowRunGen[threadID]++
			runGen := o.workflowRunGen[threadID]
			o.persistThreadLocked(th)
			snap := protocol.CloneWorkflowState(wf)
			o.mu.Unlock()

			o.broadcastWorkflowUpdated(threadID, snap, nil)
			return &workflowLaunchSpec{
				runGen: runGen,
				atts:   promptAtts,
				cited:  opts.CitedSessionIDs,
			}

		case protocol.WorkflowStatusRunning:
			// Scenario B: Boss interjects mid-run (WeChat-style steering).
			// Invalidate the previous loop generation FIRST so any exiting goroutine cannot overwrite state.
			o.mu.Lock()
			o.workflowRunGen[threadID]++
			runGen := o.workflowRunGen[threadID]
			delete(o.workflowTurnUpdates, threadID)
			o.mu.Unlock()

			o.InterruptThread(ctx, threadID)

			o.mu.Lock()
			th = o.threads[threadID]
			if th == nil || th.Workflow == nil {
				o.mu.Unlock()
				return nil
			}
			wf = th.Workflow
			targetStepIdx := wf.CurrentStepIndex
			// If boss explicitly @-mentioned a step owner in this workflow, route steering to that step.
			if strings.Contains(displayText, "@") {
				lowText := strings.ToLower(displayText)
				for i, st := range wf.Steps {
					if a := o.agents[st.AgentID]; a != nil && strings.TrimSpace(a.Name) != "" {
						if strings.Contains(lowText, "@"+strings.ToLower(strings.TrimSpace(a.Name))) {
							targetStepIdx = i
							break
						}
					}
				}
			}
			if targetStepIdx < 0 || targetStepIdx >= len(wf.Steps) {
				targetStepIdx = 0
			}
			wf.CurrentStepIndex = targetStepIdx
			wf.Status = protocol.WorkflowStatusRunning
			for i := range wf.Steps {
				if i == targetStepIdx {
					wf.Steps[i].Status = protocol.WorkflowStepRunning
				} else if i > targetStepIdx && wf.Steps[i].Status == protocol.WorkflowStepRunning {
					wf.Steps[i].Status = protocol.WorkflowStepPending
				}
			}
			wf.UpdatedAt = time.Now().UnixMilli()
			targetStep := wf.Steps[targetStepIdx]
			targetName := targetStep.AgentID
			if a, exists := o.agents[targetStep.AgentID]; exists && a != nil {
				targetName = a.Name
			}
			round := wf.ActiveRound
			if round < 1 {
				round = 1
			}
			o.persistThreadLocked(th)
			snap := protocol.CloneWorkflowState(wf)
			o.mu.Unlock()

			steerText := fmt.Sprintf("已收到你的插话指令，正由 %s 按新要求调整", targetName)
			steerMeta := &protocol.MessageWorkflowMeta{
				RunRound:        round,
				StepID:          targetStep.StepID,
				StepIndex:       targetStepIdx,
				StepTitle:       targetStep.Title,
				Kind:            "steer",
				TargetAgentName: targetName,
			}
			o.appendMessage(threadID, MessageRecord{
				From:         "system",
				Text:         steerText,
				WorkflowMeta: steerMeta,
				TS:           time.Now().UnixMilli(),
			})
			o.sendEnv("agent.event", threadID, "", map[string]any{
				"kind":         "system.notice",
				"message":      steerText,
				"workflowMeta": steerMeta,
			})
			o.broadcastWorkflowUpdated(threadID, snap, nil)
			return &workflowLaunchSpec{
				runGen:           runGen,
				extraInstruction: "【老板插话纠偏（最高优先级，请立即按此新要求调整当前步骤产出）】：\n" + displayText,
				atts:             promptAtts,
				cited:            opts.CitedSessionIDs,
			}

		case protocol.WorkflowStatusWaitingApproval:
			// Scenario C: Boss requests revisions on the step currently awaiting sign-off.
			o.mu.Lock()
			th = o.threads[threadID]
			if th == nil || th.Workflow == nil {
				o.mu.Unlock()
				return nil
			}
			wf = th.Workflow
			curIdx := wf.CurrentStepIndex
			if curIdx < 0 || curIdx >= len(wf.Steps) {
				curIdx = 0
			}
			curStep := &wf.Steps[curIdx]
			metaUpdates := o.markStepDeliverablesAsProcessLocked(th, wf.ActiveRound, curStep.StepID)
			curStep.Status = protocol.WorkflowStepRunning
			wf.Status = protocol.WorkflowStatusRunning
			wf.UpdatedAt = time.Now().UnixMilli()
			o.workflowRunGen[threadID]++
			runGen := o.workflowRunGen[threadID]
			o.persistThreadLocked(th)
			snap := protocol.CloneWorkflowState(wf)
			o.mu.Unlock()

			o.broadcastWorkflowUpdated(threadID, snap, metaUpdates)
			return &workflowLaunchSpec{
				runGen:           runGen,
				extraInstruction: "【老板对当前步骤提出的修改意见，请按此重新产出本步交付物】：\n" + displayText,
				atts:             promptAtts,
				cited:            opts.CitedSessionIDs,
			}

		case protocol.WorkflowStatusBlocked:
			// Scenario D: Boss provides supplemental instructions after bounce limit or execution error pause.
			o.mu.Lock()
			th = o.threads[threadID]
			if th == nil || th.Workflow == nil {
				o.mu.Unlock()
				return nil
			}
			wf = th.Workflow
			curIdx := wf.CurrentStepIndex
			if curIdx < 0 || curIdx >= len(wf.Steps) {
				curIdx = len(wf.Steps) - 1
			}
			curStep := &wf.Steps[curIdx]
			isReviewLimitBlocked := isWorkflowReviewLimitBlocked(wf, curStep)
			targetIdx := curIdx
			instructionPrefix := "【步骤暂停后老板补充的新说明，请按此重新完成当前步骤并交付】：\n"
			if isReviewLimitBlocked {
				curStep.BounceCount = 0
				curStep.Status = protocol.WorkflowStepPending
				targetIdx = curIdx - 1
				if curStep.RejectTargetStepIndex != nil && *curStep.RejectTargetStepIndex >= 0 && *curStep.RejectTargetStepIndex < curIdx {
					targetIdx = *curStep.RejectTargetStepIndex
				}
				if targetIdx < 0 {
					targetIdx = 0
				}
				instructionPrefix = "【质检超限后老板补充的新要求（打回次数已清零），请按老板指示修改并交付】：\n"
			}
			wf.BlockedReason = ""
			wf.BlockedDraftSummary = ""
			wf.CurrentStepIndex = targetIdx
			wf.Steps[targetIdx].Status = protocol.WorkflowStepRunning
			wf.Status = protocol.WorkflowStatusRunning
			wf.UpdatedAt = time.Now().UnixMilli()
			o.workflowRunGen[threadID]++
			runGen := o.workflowRunGen[threadID]
			o.persistThreadLocked(th)
			snap := protocol.CloneWorkflowState(wf)
			o.mu.Unlock()

			o.broadcastWorkflowUpdated(threadID, snap, nil)
			return &workflowLaunchSpec{
				runGen:           runGen,
				extraInstruction: instructionPrefix + displayText,
				atts:             promptAtts,
				cited:            opts.CitedSessionIDs,
			}
		}
		return nil
	}()

	if launch != nil {
		o.runWorkflowLoop(ctx, threadID, launch.runGen, launch.extraInstruction, launch.atts, launch.cited)
	}
}

func (o *Orchestrator) isWorkflowRunCurrent(threadID string, runGen uint64) bool {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.closed {
		return false
	}
	return o.workflowRunGen[threadID] == runGen
}

func (o *Orchestrator) runWorkflowLoop(
	parentCtx context.Context,
	threadID string,
	runGen uint64,
	extraInstruction string,
	initialAtts []driver.PromptAttachment,
	initialCited []string,
) {
	atts := initialAtts
	cited := initialCited
	pendingNote := strings.TrimSpace(extraInstruction)

	for {
		nextNote, shouldContinue := func() (string, bool) {
			turnMu := o.getThreadTurnMutex(threadID)
			turnMu.Lock()
			defer turnMu.Unlock()

			if !o.isWorkflowRunCurrent(threadID, runGen) || parentCtx.Err() != nil {
				return "", false
			}

			o.mu.Lock()
			if o.closed || o.workflowRunGen[threadID] != runGen || parentCtx.Err() != nil {
				o.mu.Unlock()
				return "", false
			}
			th, ok := o.threads[threadID]
			if !ok || th == nil || th.Workflow == nil || th.Workflow.Status != protocol.WorkflowStatusRunning {
				o.mu.Unlock()
				return "", false
			}
			wfSnap := protocol.CloneWorkflowState(th.Workflow)
			stepIdx := wfSnap.CurrentStepIndex
			if stepIdx < 0 || stepIdx >= len(wfSnap.Steps) {
				o.mu.Unlock()
				return "", false
			}
			step := wfSnap.Steps[stepIdx]
			agentRec := o.agents[step.AgentID]
			agentName := step.AgentID
			if agentRec != nil {
				agentName = agentRec.Name
			}
			agentNames := make([]string, len(wfSnap.Steps))
			for i, st := range wfSnap.Steps {
				if a := o.agents[st.AgentID]; a != nil {
					agentNames[i] = a.Name
				} else {
					agentNames[i] = st.AgentID
				}
			}
			capture := &workflowTurnCapture{
				RunGen:    runGen,
				StepIndex: stepIdx,
				AgentID:   step.AgentID,
			}
			if o.workflowTurnUpdates == nil {
				o.workflowTurnUpdates = map[string]*workflowTurnCapture{}
			}
			o.workflowTurnUpdates[threadID] = capture
			msgCountBefore := len(th.Messages)
			wsPath := th.WorkspacePath
			if strings.TrimSpace(wsPath) == "" {
				wsPath = o.defaultWorkspace
			}

			turnCtx, cancel := context.WithCancel(parentCtx)
			o.turnCancels[threadID] = cancel
			o.mu.Unlock()

			stepPrompt := buildWorkflowStepPrompt(wfSnap, stepIdx, agentNames, wsPath, pendingNote)
			pendingNote = ""

			replyText := o.runAgentTurnWithMeta(turnCtx, threadID, step.AgentID, stepPrompt, atts, cited, o.workflowTurnMeta(threadID))
			atts = nil
			cited = nil

			turnCanceled := turnCtx.Err() != nil
			cancel()
			o.mu.Lock()
			isCurrent := !o.closed && o.workflowRunGen[threadID] == runGen
			if isCurrent {
				delete(o.turnCancels, threadID)
			}
			if o.workflowTurnUpdates[threadID] == capture {
				delete(o.workflowTurnUpdates, threadID)
			}
			gotCapture := *capture
			o.mu.Unlock()

			if !isCurrent || turnCanceled || parentCtx.Err() != nil {
				return "", false
			}

			trimmedReply := strings.TrimSpace(replyText)
			lastErr := sanitizeWorkflowErrorMessage(gotCapture.LastError)
			if !gotCapture.Received && (lastErr != "" || trimmedReply == "") {
				// Engine failed (even with partial streamed text) or produced empty output;
				// pause safely in blocked state instead of marking a corrupted/empty output complete.
				o.mu.Lock()
				th = o.threads[threadID]
				if th != nil && th.Workflow != nil && o.workflowRunGen[threadID] == runGen {
					th.Workflow.Status = protocol.WorkflowStatusBlocked
					if stepIdx >= 0 && stepIdx < len(th.Workflow.Steps) {
						th.Workflow.Steps[stepIdx].Status = protocol.WorkflowStepBlocked
					}
					if lastErr != "" {
						th.Workflow.BlockedReason = fmt.Sprintf("步骤执行出错：%s", lastErr)
					} else {
						th.Workflow.BlockedReason = "当前步骤未收到有效输出，请确认模型引擎状态后重试或补充说明。"
					}
					th.Workflow.UpdatedAt = time.Now().UnixMilli()
					o.persistThreadLocked(th)
					snap := protocol.CloneWorkflowState(th.Workflow)
					o.mu.Unlock()
					o.broadcastWorkflowUpdated(threadID, snap, nil)
					return "", false
				}
				o.mu.Unlock()
				return "", false
			}

			// Weak-model / no-tool / plugin-CLI fallback:
			// - On review steps without an explicit tool call, honor structured footer WORKFLOW_DECISION: REJECT|COMPLETE.
			// - Strip machine footer lines from deliverables so end users never see raw control directives.
			action := strings.ToLower(strings.TrimSpace(gotCapture.Action))
			effectiveReply := trimmedReply
			if !gotCapture.Received {
				if step.IsReviewStep {
					dec, footerReason, cleaned := parseWorkflowReviewFooter(trimmedReply)
					switch dec {
					case "reject":
						action = "reject"
						if cleaned != "" {
							effectiveReply = cleaned
						} else if footerReason != "" {
							effectiveReply = footerReason
						}
						if footerReason != "" {
							gotCapture.Reason = footerReason
						}
					case "complete":
						action = "complete"
						if cleaned != "" {
							effectiveReply = cleaned
						} else {
							effectiveReply = "审核通过，已确认定稿。"
						}
						gotCapture.DeliverableTitle = step.Title
						gotCapture.Summary = compactWorkflowSummary(effectiveReply, 240)
					default:
						action = "complete"
						gotCapture.DeliverableTitle = step.Title
						gotCapture.Summary = compactWorkflowSummary(effectiveReply, 240)
					}
				} else {
					action = "complete"
					gotCapture.DeliverableTitle = step.Title
					gotCapture.Summary = compactWorkflowSummary(effectiveReply, 240)
				}
			}
			if action != "reject" {
				action = "complete"
			}

			if action == "reject" {
				return o.applyWorkflowStepReject(threadID, runGen, stepIdx, agentName, msgCountBefore, gotCapture, effectiveReply)
			}

			return "", o.applyWorkflowStepComplete(threadID, runGen, stepIdx, agentName, msgCountBefore, gotCapture, effectiveReply)
		}()
		if !shouldContinue {
			return
		}
		if nextNote != "" {
			pendingNote = nextNote
		}
	}
}

func (o *Orchestrator) applyWorkflowStepComplete(
	threadID string,
	runGen uint64,
	stepIdx int,
	agentName string,
	msgCountBefore int,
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
	now := time.Now().UnixMilli()

	title := strings.TrimSpace(cap.DeliverableTitle)
	if title == "" {
		title = step.Title
	}
	content := strings.TrimSpace(replyText)
	if content == "" {
		content = strings.TrimSpace(cap.Summary)
	}
	summary := strings.TrimSpace(cap.Summary)
	if summary == "" {
		summary = compactWorkflowSummary(content, 240)
	} else {
		summary = truncateRunesWorkflow(summary, 400)
	}

	attempt := len(step.Deliverables) + 1
	deliv := protocol.WorkflowDeliverable{
		ID:        fmt.Sprintf("deliv_%d", time.Now().UnixNano()),
		StepID:    step.StepID,
		StepIndex: stepIdx,
		AgentID:   step.AgentID,
		AgentName: agentName,
		Title:     truncateRunesWorkflow(title, 120),
		Summary:   summary,
		Content:   content,
		FilePath:  cap.DeliverablePath,
		FileName:  cap.DeliverableName,
		FileSize:  cap.DeliverableSize,
		Round:     attempt,
		TS:        now,
	}
	step.Deliverables = append(step.Deliverables, deliv)

	// Demote previous drafts of the same step in this round to "process" so simple mode collapses them.
	metaUpdates := o.markStepDeliverablesAsProcessLocked(th, wf.ActiveRound, step.StepID)

	// Tag the just-appended agent message (strictly within this turn's appended range) with deliverable workflowMeta.
	if upd := o.tagLatestAgentMessageLocked(th, step.AgentID, msgCountBefore, &protocol.MessageWorkflowMeta{
		RunRound:      wf.ActiveRound,
		StepID:        step.StepID,
		StepIndex:     stepIdx,
		StepTitle:     step.Title,
		Kind:          "deliverable",
		Attempt:       attempt,
		DeliverableID: deliv.ID,
	}); upd != nil {
		metaUpdates = append(metaUpdates, *upd)
	}

	shouldContinue := false
	if stepIdx >= len(wf.Steps)-1 {
		step.Status = protocol.WorkflowStepDone
		wf.Status = protocol.WorkflowStatusCompleted
	} else if wf.GateMode == protocol.WorkflowGateCheckpoint {
		step.Status = protocol.WorkflowStepWaitingApproval
		wf.Status = protocol.WorkflowStatusWaitingApproval
	} else {
		step.Status = protocol.WorkflowStepDone
		wf.CurrentStepIndex = stepIdx + 1
		wf.Steps[wf.CurrentStepIndex].Status = protocol.WorkflowStepRunning
		wf.Status = protocol.WorkflowStatusRunning
		shouldContinue = true
	}
	wf.UpdatedAt = now
	o.persistThreadLocked(th)
	snap := protocol.CloneWorkflowState(wf)
	o.mu.Unlock()

	o.MarkSyncDirty()
	o.broadcastWorkflowUpdated(threadID, snap, metaUpdates)
	return shouldContinue
}

func (o *Orchestrator) applyWorkflowStepReject(
	threadID string,
	runGen uint64,
	stepIdx int,
	reviewerName string,
	msgCountBefore int,
	cap workflowTurnCapture,
	replyText string,
) (string, bool) {
	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok || th == nil || th.Workflow == nil || o.workflowRunGen[threadID] != runGen {
		o.mu.Unlock()
		return "", false
	}
	wf := th.Workflow
	if stepIdx < 0 || stepIdx >= len(wf.Steps) {
		o.mu.Unlock()
		return "", false
	}
	reviewStep := &wf.Steps[stepIdx]
	targetIdx := stepIdx - 1
	if reviewStep.RejectTargetStepIndex != nil && *reviewStep.RejectTargetStepIndex >= 0 && *reviewStep.RejectTargetStepIndex < stepIdx {
		targetIdx = *reviewStep.RejectTargetStepIndex
	}
	if targetIdx < 0 {
		targetIdx = 0
	}
	targetStep := &wf.Steps[targetIdx]

	reason := strings.TrimSpace(cap.Reason)
	if reason == "" {
		reason = strings.TrimSpace(cap.Summary)
	}
	if reason == "" {
		reason = compactWorkflowSummary(replyText, 240)
	}
	reason = truncateRunesWorkflow(reason, 400)

	// Mark the target step's previous draft AND this review rejection message (strictly within this turn) for folding.
	metaUpdates := o.markStepDeliverablesAsProcessLocked(th, wf.ActiveRound, targetStep.StepID)
	if upd := o.tagLatestAgentMessageLocked(th, reviewStep.AgentID, msgCountBefore, &protocol.MessageWorkflowMeta{
		RunRound:  wf.ActiveRound,
		StepID:    reviewStep.StepID,
		StepIndex: stepIdx,
		StepTitle: reviewStep.Title,
		Kind:      "review_reject",
		Attempt:   reviewStep.BounceCount + 1,
	}); upd != nil {
		metaUpdates = append(metaUpdates, *upd)
	}

	now := time.Now().UnixMilli()
	reviewStep.LastRejectReason = reason

	// Circuit-breaker: if bounceCount has reached maxBounces, pause into blocked for boss 3-way decision.
	if reviewStep.BounceCount >= wf.MaxBounces {
		reviewStep.Status = protocol.WorkflowStepBlocked
		wf.Status = protocol.WorkflowStatusBlocked
		wf.BlockedReason = reason
		if len(targetStep.Deliverables) > 0 {
			wf.BlockedDraftSummary = targetStep.Deliverables[len(targetStep.Deliverables)-1].Summary
		} else {
			wf.BlockedDraftSummary = ""
		}
		wf.UpdatedAt = now
		o.persistThreadLocked(th)
		snap := protocol.CloneWorkflowState(wf)
		o.mu.Unlock()

		o.MarkSyncDirty()
		o.broadcastWorkflowUpdated(threadID, snap, metaUpdates)
		return "", false
	}

	reviewStep.BounceCount++
	reviewStep.Status = protocol.WorkflowStepPending
	wf.CurrentStepIndex = targetIdx
	targetStep.Status = protocol.WorkflowStepRunning
	wf.Status = protocol.WorkflowStatusRunning
	wf.UpdatedAt = now
	bounceNow := reviewStep.BounceCount
	maxBounces := wf.MaxBounces
	o.persistThreadLocked(th)
	snap := protocol.CloneWorkflowState(wf)
	o.mu.Unlock()

	o.MarkSyncDirty()
	o.broadcastWorkflowUpdated(threadID, snap, metaUpdates)
	note := fmt.Sprintf("【质检打回返工（第 %d/%d 次）· 来自 %s（%s）】：\n%s\n请逐条落实以上修改意见，输出改进后的完整新版本。",
		bounceNow, maxBounces, reviewerName, reviewStep.Title, reason)
	return note, true
}

func (o *Orchestrator) markStepDeliverablesAsProcessLocked(th *ThreadRecord, runRound int, stepID string) []workflowMessageMetaUpdate {
	if th == nil || stepID == "" {
		return nil
	}
	var updates []workflowMessageMetaUpdate
	for i := range th.Messages {
		m := &th.Messages[i]
		if m.WorkflowMeta == nil {
			continue
		}
		if m.WorkflowMeta.RunRound == runRound && m.WorkflowMeta.StepID == stepID && m.WorkflowMeta.Kind == "deliverable" {
			nextMeta := *m.WorkflowMeta
			nextMeta.Kind = "process"
			m.WorkflowMeta = &nextMeta
			if o.store != nil {
				_ = o.store.UpdateMessageWorkflowMeta(th.ID, m.From, m.TS, protocol.MarshalMessageWorkflowMeta(&nextMeta))
			}
			updates = append(updates, workflowMessageMetaUpdate{
				From:         m.From,
				TS:           m.TS,
				WorkflowMeta: &nextMeta,
			})
		}
	}
	return updates
}

func (o *Orchestrator) tagLatestAgentMessageLocked(th *ThreadRecord, agentID string, minIndex int, meta *protocol.MessageWorkflowMeta) *workflowMessageMetaUpdate {
	if th == nil || meta == nil {
		return nil
	}
	if minIndex < 0 {
		minIndex = 0
	}
	for i := len(th.Messages) - 1; i >= minIndex; i-- {
		m := &th.Messages[i]
		if m.From == agentID {
			cp := *meta
			m.WorkflowMeta = &cp
			if o.store != nil {
				_ = o.store.UpdateMessageWorkflowMeta(th.ID, m.From, m.TS, protocol.MarshalMessageWorkflowMeta(&cp))
			}
			return &workflowMessageMetaUpdate{
				From:         m.From,
				TS:           m.TS,
				WorkflowMeta: &cp,
			}
		}
	}
	return nil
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
		return http.StatusForbidden, WorkflowUpdateResult{
			OK:      false,
			Code:    "workflow_unauthorized_caller",
			Message: "callerThreadId and callerAgentId are required",
		}
	}
	if action != "complete" && action != "reject" {
		return http.StatusBadRequest, WorkflowUpdateResult{
			OK:      false,
			Code:    "invalid_action",
			Message: "action must be 'complete' or 'reject'",
		}
	}

	o.mu.Lock()
	th, ok := o.threads[callerThreadID]
	if !ok || th == nil || th.Type != "group" || th.Workflow == nil {
		o.mu.Unlock()
		return http.StatusForbidden, WorkflowUpdateResult{
			OK:      false,
			Code:    "workflow_unauthorized_caller",
			Message: "target thread is not an automated project group workflow",
		}
	}
	wf := th.Workflow
	if wf.Status != protocol.WorkflowStatusRunning || wf.CurrentStepIndex < 0 || wf.CurrentStepIndex >= len(wf.Steps) {
		o.mu.Unlock()
		return http.StatusForbidden, WorkflowUpdateResult{
			OK:      false,
			Code:    "workflow_not_running",
			Message: "workflow is not currently running",
		}
	}
	curStep := wf.Steps[wf.CurrentStepIndex]
	if curStep.AgentID != callerAgentID {
		o.mu.Unlock()
		return http.StatusForbidden, WorkflowUpdateResult{
			OK:      false,
			Code:    "workflow_unauthorized_caller",
			Message: "only the assigned owner of the active workflow step may update workflow status",
		}
	}
	if action == "reject" && !curStep.IsReviewStep {
		o.mu.Unlock()
		return http.StatusBadRequest, WorkflowUpdateResult{
			OK:      false,
			Code:    "workflow_not_review_step",
			Message: "action 'reject' is only permitted on a configured review step",
		}
	}
	if action == "reject" && reason == "" && summary == "" {
		o.mu.Unlock()
		return http.StatusBadRequest, WorkflowUpdateResult{
			OK:      false,
			Code:    "missing_reject_reason",
			Message: "reason is required when rejecting a review step",
		}
	}
	wsPath := th.WorkspacePath
	if wsPath == "" {
		wsPath = o.defaultWorkspace
	}
	cap := o.workflowTurnUpdates[callerThreadID]
	o.mu.Unlock()

	var safeFilePath, safeFileName string
	var safeFileSize int64
	if rawPath != "" {
		resolved, fname, fsize, verr := validateWorkflowDeliverablePath(wsPath, rawPath)
		if verr != nil {
			return http.StatusBadRequest, WorkflowUpdateResult{
				OK:      false,
				Code:    "invalid_deliverable_path",
				Message: verr.Error(),
			}
		}
		safeFilePath = resolved
		safeFileName = fname
		safeFileSize = fsize
	}

	o.mu.Lock()
	if cap == nil {
		cap = o.workflowTurnUpdates[callerThreadID]
	}
	if cap == nil || cap.AgentID != callerAgentID {
		o.mu.Unlock()
		return http.StatusForbidden, WorkflowUpdateResult{
			OK:      false,
			Code:    "workflow_unauthorized_caller",
			Message: "no active workflow turn matches this caller",
		}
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

	if action == "reject" {
		return http.StatusOK, WorkflowUpdateResult{
			OK:      true,
			Message: "已记录质检退回意见，将在本轮回复结束后自动交回上一步修改。",
		}
	}
	return http.StatusOK, WorkflowUpdateResult{
		OK:      true,
		Message: "已记录本步阶段成果，将在本轮回复结束后自动推进流水线。",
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
	sb.WriteString(fmt.Sprintf("Round: %d | Step: %d/%d — %s\n", wf.ActiveRound, stepIdx+1, total, step.Title))
	if strings.TrimSpace(wf.Goal) != "" {
		sb.WriteString("Goal: " + strings.TrimSpace(wf.Goal) + "\n")
	}
	if stepIdx+1 < total {
		sb.WriteString(fmt.Sprintf("Next Step: Step %d/%d — %s (%s)\n", stepIdx+2, total, wf.Steps[stepIdx+1].Title, agentNames[stepIdx+1]))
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
			sb.WriteString(fmt.Sprintf("- Step %d (%s · %s): %s | File: %s\n", i+1, prev.Title, agentNames[i], latest.Title, rel))
		} else if fname := strings.TrimSpace(latest.FileName); fname != "" {
			sb.WriteString(fmt.Sprintf("- Step %d (%s · %s): %s | FileName: %s\n", i+1, prev.Title, agentNames[i], latest.Title, fname))
		} else {
			sb.WriteString(fmt.Sprintf("- Step %d (%s · %s): %s\n", i+1, prev.Title, agentNames[i], latest.Title))
		}
		body := truncateRunesWorkflow(strings.TrimSpace(latest.Content), 3200)
		if body != "" {
			sb.WriteString(body + "\n")
		}
	}

	if step.IsReviewStep {
		sb.WriteString(fmt.Sprintf("\nReview Gate Rules (Bounce %d/%d):\n", step.BounceCount, wf.MaxBounces))
		sb.WriteString("- Be rigorous and objective—no empty praise. Inspect logic gaps, missing evidence, tone issues, or boundary defects.\n")
		sb.WriteString("- If a previous step lists \"File: <relPath>\", inspect, build on, or review that workspace-relative file directly, and pass a workspace-relative deliverablePath when reporting updated files.\n")
		sb.WriteString("- If the work meets the bar, deliver your final polished verdict and call `musedesk_workflow_update(action=\"complete\", summary=..., deliverableTitle=...)`.\n")
		sb.WriteString("- If material defects remain, clearly list concrete revision instructions and call `musedesk_workflow_update(action=\"reject\", summary=..., reason=...)`.\n")
		sb.WriteString("- If the `musedesk_workflow_update` tool is unavailable in your environment, end your response with standalone final lines:\n")
		sb.WriteString("  WORKFLOW_DECISION: COMPLETE\n")
		sb.WriteString("  or\n")
		sb.WriteString("  WORKFLOW_DECISION: REJECT\n")
		sb.WriteString("  WORKFLOW_REASON: <concrete revision instructions>\n")
	} else {
		sb.WriteString("\nDelivery Instructions:\n")
		sb.WriteString("- Complete your step directly and output the full structured deliverable in your response.\n")
		sb.WriteString("- If a previous step lists \"File: <relPath>\", inspect, build on, or review that workspace-relative file directly, and pass a workspace-relative deliverablePath when reporting updated files.\n")
		sb.WriteString("- When finished, call `musedesk_workflow_update(action=\"complete\", summary=..., deliverableTitle=..., deliverablePath=...)` if available.\n")
	}
	sb.WriteString("</workflow_step>\n\n")

	if strings.TrimSpace(extraNote) != "" {
		sb.WriteString(strings.TrimSpace(extraNote) + "\n\n")
	}
	sb.WriteString(fmt.Sprintf("请开始执行第 %d/%d 步「%s」。", stepIdx+1, total, step.Title))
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
