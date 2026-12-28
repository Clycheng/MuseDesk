package orchestrator

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	EvalMaxParticipants          = 3
	EvalMaxRounds                = 2
	EvalMaxToolCallsPerLaneR1    = 2
	EvalMaxToolResultRunesR1     = 1500
	EvalMaxToolCallsPerLaneR2    = 0
	EvalMaxRound1OutputRunes     = 400
	EvalMaxRound2OutputRunes     = 300
	EvalHardTimeoutSec           = 600
	EvalMaxPendingDraftsPerSpace = 5
	DailyEvalLimitDefault        = 10
)

var (
	ErrDailyEvalLimitReached = errors.New("daily workspace evaluation limit reached")
	evalStanceLineRe         = regexp.MustCompile(`(?im)^\s*(?:STANCE|表态)\s*[:：]\s*(approve|conditional|reject|赞成|有条件赞成|反对)\b`)
)

// EvalLaneRequest describes one isolated read-only reviewer invocation.
type EvalLaneRequest struct {
	EvalRunID        string
	WorkspaceID      string
	WorkspacePath    string
	Topic            string
	Round            int
	Participant      protocol.EvalParticipant
	Prompt           string
	MaxToolCalls     int
	MaxToolRunes     int
	MaxOutputRunes   int
	PriorR1Opinions  []protocol.EvalOpinion
}

// EvalLaneResponse is the raw output from a single reviewer lane.
type EvalLaneResponse struct {
	Stance  string
	Content string
}

// EvalLaneInvoker executes one read-only evaluation lane (injectable in tests).
type EvalLaneInvoker func(ctx context.Context, req EvalLaneRequest) (EvalLaneResponse, error)

// EvalStartRequest starts a workspace-scoped parallel blind evaluation run.
type EvalStartRequest struct {
	WorkspaceID       string   `json:"workspaceId"`
	ThreadID          string   `json:"threadId,omitempty"`
	Topic             string   `json:"topic"`
	PreferredAgentIDs []string `json:"preferredAgentIds,omitempty"`
}

func (o *Orchestrator) SetEvalLaneInvoker(fn EvalLaneInvoker) {
	o.mu.Lock()
	o.auto.evalLaneInvoker = fn
	o.mu.Unlock()
}

func (o *Orchestrator) SetEvalHardTimeout(d time.Duration) {
	o.mu.Lock()
	o.auto.evalHardTimeout = d
	o.mu.Unlock()
}

func (o *Orchestrator) SetEvalDailyLimit(limit int) {
	o.mu.Lock()
	o.auto.evalDailyLimit = limit
	o.mu.Unlock()
}

func (o *Orchestrator) effectiveEvalHardTimeout() time.Duration {
	o.mu.Lock()
	d := o.auto.evalHardTimeout
	o.mu.Unlock()
	if d > 0 {
		return d
	}
	return time.Duration(EvalHardTimeoutSec) * time.Second
}

func (o *Orchestrator) effectiveDailyEvalLimit() int {
	o.mu.Lock()
	lim := o.auto.evalDailyLimit
	o.mu.Unlock()
	if lim > 0 {
		return lim
	}
	return DailyEvalLimitDefault
}

func (o *Orchestrator) resolveAgentWorkspaceScopeLocked(a *AgentRecord) string {
	if a == nil {
		return storage.GeneralWorkspaceID
	}
	if dm := o.threads["dm-"+a.ID]; dm != nil {
		return o.resolveThreadWorkspaceScopeLocked(dm)
	}
	return o.resolveWorkspacePathScope(a.WorkspacePath)
}

func ephemeralColdStartLenses() []protocol.EvalParticipant {
	return []protocol.EvalParticipant{
		{
			ParticipantID: "tmp_feasibility",
			RoleName:      "可行性与落地评审视角",
			Lens:          "只读审视目标清晰度、执行路径可行性、关键依赖与工程落地点",
			IsTemporary:   true,
		},
		{
			ParticipantID: "tmp_risk_boundary",
			RoleName:      "风险与边界评审视角",
			Lens:          "只读识别隐含前提、安全隔离边界、潜在返工风险与止损条件",
			IsTemporary:   true,
		},
		{
			ParticipantID: "tmp_scope_clarity",
			RoleName:      "范围与验收收敛视角",
			Lens:          "只读收敛首期范围、明确可量化验收标准与最小闭环交付物",
			IsTemporary:   true,
		},
	}
}

// selectEvalParticipantsLocked dynamically picks <= EvalMaxParticipants distinct-role employees
// strictly inside wsScope. When the workspace has only 0-1 real employees, it degrades to
// existing lead self-check + ephemeral read-only lenses without borrowing from other workspaces
// or persisting temporary employees.
func (o *Orchestrator) selectEvalParticipantsLocked(wsScope string, preferredAgentIDs []string) ([]protocol.EvalParticipant, bool) {
	prefOrder := make(map[string]int, len(preferredAgentIDs))
	for i, id := range preferredAgentIDs {
		id = strings.TrimSpace(id)
		if id != "" {
			prefOrder[id] = i + 1
		}
	}

	candidates := make([]*AgentRecord, 0)
	for _, ag := range o.agents {
		if ag == nil {
			continue
		}
		if o.resolveAgentWorkspaceScopeLocked(ag) != wsScope {
			continue
		}
		candidates = append(candidates, ag)
	}
	sort.Slice(candidates, func(i, j int) bool {
		pi, pj := prefOrder[candidates[i].ID], prefOrder[candidates[j].ID]
		if (pi > 0) != (pj > 0) {
			return pi > 0
		}
		if pi != pj {
			return pi < pj
		}
		return candidates[i].ID < candidates[j].ID
	})

	seenRole := map[string]bool{}
	selected := make([]protocol.EvalParticipant, 0, EvalMaxParticipants)
	for _, ag := range candidates {
		roleKey := strings.ToLower(strings.TrimSpace(ag.Role))
		if roleKey == "" {
			roleKey = ag.ID
		}
		if seenRole[roleKey] {
			continue
		}
		seenRole[roleKey] = true
		lens := strings.TrimSpace(ag.Role)
		if ag.Profile != nil && strings.TrimSpace(ag.Profile.Summary) != "" {
			lens = strings.TrimSpace(ag.Profile.Summary)
		}
		if lens == "" {
			lens = "结合自身岗位职责给出独立评审判断"
		}
		selected = append(selected, protocol.EvalParticipant{
			ParticipantID: ag.ID,
			AgentID:       ag.ID,
			RoleName:      firstNonEmpty(strings.TrimSpace(ag.Role), strings.TrimSpace(ag.Name), ag.ID),
			Lens:          lens,
			IsTemporary:   false,
		})
		if len(selected) >= EvalMaxParticipants {
			break
		}
	}

	if len(selected) >= 2 {
		return selected, false
	}

	// Cold-start graceful degradation: keep 0-1 real employee(s) + ephemeral read-only lenses (never cross-space).
	for _, ep := range ephemeralColdStartLenses() {
		if len(selected) >= EvalMaxParticipants {
			break
		}
		selected = append(selected, ep)
	}
	return selected, true
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}

func parseEvalStance(rawStance, content string) string {
	norm := func(s string) string {
		switch strings.ToLower(strings.TrimSpace(s)) {
		case "approve", "赞成", "同意":
			return storage.EvalStanceApprove
		case "conditional", "有条件赞成", "有条件同意":
			return storage.EvalStanceConditional
		case "reject", "反对", "否决":
			return storage.EvalStanceReject
		case "timeout":
			return storage.EvalStanceTimeout
		default:
			return ""
		}
	}
	if s := norm(rawStance); s != "" {
		return s
	}
	if m := evalStanceLineRe.FindStringSubmatch(content); len(m) >= 2 {
		if s := norm(m[1]); s != "" {
			return s
		}
	}
	low := strings.ToLower(content)
	switch {
	case strings.Contains(low, "有条件赞成") || strings.Contains(low, "conditional"):
		return storage.EvalStanceConditional
	case strings.Contains(low, "反对") || strings.Contains(low, "reject"):
		return storage.EvalStanceReject
	default:
		return storage.EvalStanceApprove
	}
}

func buildEvalRound1Prompt(topic string, p protocol.EvalParticipant) string {
	var sb strings.Builder
	sb.WriteString("【独立盲评 · 第 1 轮（只读模式）】\n")
	fmt.Fprintf(&sb, "你的评审角色：%s\n", p.RoleName)
	fmt.Fprintf(&sb, "评审视角：%s\n", p.Lens)
	fmt.Fprintf(&sb, "待评估议题：%s\n\n", strings.TrimSpace(topic))
	fmt.Fprintf(&sb, "要求：严格只读，最多调用 %d 次只读检索（每次返回截断至 %d 字）；先指明关键风险/漏洞，再给结论，正文不超过 %d 字。\n",
		EvalMaxToolCallsPerLaneR1, EvalMaxToolResultRunesR1, EvalMaxRound1OutputRunes)
	sb.WriteString("第一行必须给出明确表态：STANCE: approve | conditional | reject")
	return sb.String()
}

func buildEvalRound2Prompt(topic string, p protocol.EvalParticipant, r1 []protocol.EvalOpinion) string {
	var sb strings.Builder
	sb.WriteString("【交叉补刀 · 第 2 轮（严禁调用任何工具）】\n")
	fmt.Fprintf(&sb, "你的评审角色：%s\n", p.RoleName)
	fmt.Fprintf(&sb, "议题：%s\n\n第 1 轮各方只读原始结论：\n", strings.TrimSpace(topic))
	for _, op := range r1 {
		fmt.Fprintf(&sb, "- [%s | %s]: %s\n", op.RoleName, op.Stance, truncateRunes(op.Content, EvalMaxRound1OutputRunes))
	}
	fmt.Fprintf(&sb, "\n要求：不调用任何工具，针对分歧点补充关键反驳或收敛条件，不超过 %d 字。\n", EvalMaxRound2OutputRunes)
	sb.WriteString("第一行必须给出更新后表态：STANCE: approve | conditional | reject")
	return sb.String()
}

func synthesizeEvalSummary(topic string, roundCount int, r1, r2 []protocol.EvalOpinion) string {
	var sb strings.Builder
	fmt.Fprintf(&sb, "议题「%s」已完成 %d 轮动态盲评：", truncateRunes(strings.TrimSpace(topic), 60), roundCount)
	counts := map[string]int{}
	latest := r1
	if len(r2) > 0 {
		latest = r2
	}
	for _, op := range latest {
		counts[op.Stance]++
	}
	fmt.Fprintf(&sb, "赞成 %d / 有条件赞成 %d / 反对 %d / 超时 %d。",
		counts[storage.EvalStanceApprove],
		counts[storage.EvalStanceConditional],
		counts[storage.EvalStanceReject],
		counts[storage.EvalStanceTimeout],
	)
	return sb.String()
}

// StartEvalRun executes a workspace-scoped parallel blind evaluation (Round 1 + conditional Round 2),
// writing immutable per-lane opinions directly to SQLite.
func (o *Orchestrator) StartEvalRun(ctx context.Context, req EvalStartRequest) (*protocol.EvalRun, error) {
	if o.store == nil {
		return nil, fmt.Errorf("store unavailable")
	}
	topic := strings.TrimSpace(req.Topic)
	if topic == "" {
		return nil, fmt.Errorf("topic is required")
	}

	wsScope, wsPath := o.resolveEvalWorkspace(req.WorkspaceID, req.ThreadID)
	dayStart := time.Now().Truncate(24 * time.Hour).UnixMilli()
	todayCount, err := o.store.CountTodayEvalRuns(wsScope, dayStart)
	if err != nil {
		return nil, err
	}
	if todayCount >= o.effectiveDailyEvalLimit() {
		return nil, ErrDailyEvalLimitReached
	}

	o.mu.Lock()
	participants, _ := o.selectEvalParticipantsLocked(wsScope, req.PreferredAgentIDs)
	invoker := o.auto.evalLaneInvoker
	o.mu.Unlock()
	if invoker == nil {
		invoker = o.defaultEvalLaneInvoker
	}

	partJSONBytes, _ := json.Marshal(participants)
	now := time.Now().UnixMilli()
	runID := fmt.Sprintf("eval_%d_%d", now, o.seq.Add(1))
	row := storage.EvalRunRow{
		ID:               runID,
		WorkspaceID:      wsScope,
		ThreadID:         strings.TrimSpace(req.ThreadID),
		Topic:            topic,
		Status:           storage.EvalStatusRunning,
		RoundCount:       1,
		ParticipantsJSON: string(partJSONBytes),
		CreatedAt:        now,
		UpdatedAt:        now,
	}
	if err := o.store.CreateEvalRun(row); err != nil {
		return nil, err
	}
	o.sendEnv("eval.started", row.ThreadID, "", map[string]any{
		"evalRunId":    runID,
		"workspaceId":  wsScope,
		"topic":        topic,
		"participants": participants,
	})

	runCtx, cancel := context.WithTimeout(ctx, o.effectiveEvalHardTimeout())
	defer cancel()

	// Round 1: Parallel blind review (max 2 read-only tool calls per lane, <= 400 runes output).
	r1Opinions := o.runEvalRound(runCtx, runID, wsScope, wsPath, topic, 1, participants, nil, invoker)

	needRound2 := false
	allTimedOut := len(r1Opinions) > 0
	for _, op := range r1Opinions {
		if op.Stance != storage.EvalStanceTimeout {
			allTimedOut = false
		}
		if op.Stance == storage.EvalStanceConditional || op.Stance == storage.EvalStanceReject {
			needRound2 = true
		}
	}

	roundCount := 1
	var r2Opinions []protocol.EvalOpinion
	if needRound2 && EvalMaxRounds >= 2 && runCtx.Err() == nil {
		roundCount = 2
		r2Opinions = o.runEvalRound(runCtx, runID, wsScope, wsPath, topic, 2, participants, r1Opinions, invoker)
	}

	finalStatus := storage.EvalStatusDone
	if allTimedOut {
		finalStatus = storage.EvalStatusTimedOut
	}
	summary := synthesizeEvalSummary(topic, roundCount, r1Opinions, r2Opinions)
	if err := o.store.UpdateEvalRun(runID, wsScope, finalStatus, roundCount, string(partJSONBytes), summary); err != nil {
		return nil, err
	}

	allOpinions := make([]protocol.EvalOpinion, 0, len(r1Opinions)+len(r2Opinions))
	allOpinions = append(allOpinions, r1Opinions...)
	allOpinions = append(allOpinions, r2Opinions...)

	result := &protocol.EvalRun{
		ID:           runID,
		WorkspaceID:  wsScope,
		ThreadID:     row.ThreadID,
		Topic:        topic,
		Status:       finalStatus,
		RoundCount:   roundCount,
		Participants: participants,
		Opinions:     allOpinions,
		Summary:      summary,
		CreatedAt:    row.CreatedAt,
		UpdatedAt:    time.Now().UnixMilli(),
	}
	o.sendEnv("eval.completed", row.ThreadID, "", map[string]any{
		"evalRun": result,
	})
	return result, nil
}

func (o *Orchestrator) runEvalRound(
	ctx context.Context,
	runID, wsScope, wsPath, topic string,
	round int,
	participants []protocol.EvalParticipant,
	r1Opinions []protocol.EvalOpinion,
	invoker EvalLaneInvoker,
) []protocol.EvalOpinion {
	maxTools := EvalMaxToolCallsPerLaneR1
	maxOutput := EvalMaxRound1OutputRunes
	if round >= 2 {
		maxTools = EvalMaxToolCallsPerLaneR2
		maxOutput = EvalMaxRound2OutputRunes
	}

	results := make([]protocol.EvalOpinion, len(participants))
	var wg sync.WaitGroup
	for idx, p := range participants {
		wg.Add(1)
		go func(i int, part protocol.EvalParticipant) {
			defer wg.Done()
			var prompt string
			if round == 1 {
				prompt = buildEvalRound1Prompt(topic, part)
			} else {
				prompt = buildEvalRound2Prompt(topic, part, r1Opinions)
			}
			resp, err := invoker(ctx, EvalLaneRequest{
				EvalRunID:       runID,
				WorkspaceID:     wsScope,
				WorkspacePath:   wsPath,
				Topic:           topic,
				Round:           round,
				Participant:     part,
				Prompt:          prompt,
				MaxToolCalls:    maxTools,
				MaxToolRunes:    EvalMaxToolResultRunesR1,
				MaxOutputRunes:  maxOutput,
				PriorR1Opinions: append([]protocol.EvalOpinion(nil), r1Opinions...),
			})
			stance := storage.EvalStanceTimeout
			content := "超时未回（已跳过，不阻塞出卡）"
			if err == nil {
				stance = parseEvalStance(resp.Stance, resp.Content)
				content = truncateRunes(strings.TrimSpace(resp.Content), maxOutput)
				if content == "" {
					content = "未返回具体说明"
				}
			} else if !errors.Is(err, context.DeadlineExceeded) && !errors.Is(err, context.Canceled) {
				stance = storage.EvalStanceTimeout
				content = truncateRunes("评审执行异常（已降级记录）："+err.Error(), maxOutput)
			}

			opNow := time.Now().UnixMilli()
			opID := fmt.Sprintf("evop_%d_%d", opNow, o.seq.Add(1))
			op := protocol.EvalOpinion{
				ID:            opID,
				EvalRunID:     runID,
				WorkspaceID:   wsScope,
				Round:         round,
				ParticipantID: part.ParticipantID,
				RoleName:      part.RoleName,
				Lens:          part.Lens,
				Stance:        stance,
				Content:       content,
				CreatedAt:     opNow,
			}
			_ = o.store.InsertEvalOpinion(storage.EvalOpinionRow{
				ID:            op.ID,
				EvalRunID:     op.EvalRunID,
				WorkspaceID:   op.WorkspaceID,
				Round:         op.Round,
				ParticipantID: op.ParticipantID,
				RoleName:      op.RoleName,
				Lens:          op.Lens,
				Stance:        op.Stance,
				Content:       op.Content,
				CreatedAt:     op.CreatedAt,
			})
			results[i] = op
		}(idx, p)
	}
	wg.Wait()
	return results
}

func (o *Orchestrator) resolveEvalWorkspace(wsID, threadID string) (string, string) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if strings.TrimSpace(threadID) != "" {
		if th, ok := o.threads[strings.TrimSpace(threadID)]; ok && th != nil {
			return o.resolveThreadWorkspaceScopeLocked(th), th.WorkspacePath
		}
	}
	wsScope := storage.NormalizeWorkspaceScope(wsID)
	wsPath := o.defaultWorkspace
	if strings.HasPrefix(wsScope, "path:") {
		if p := strings.TrimSpace(strings.TrimPrefix(wsScope, "path:")); p != "" {
			wsPath = p
		}
	} else if wsScope != storage.GeneralWorkspaceID && o.store != nil {
		if w, err := o.store.GetWorkspace(wsScope); err == nil && w != nil && strings.TrimSpace(w.RootPath) != "" {
			wsPath = w.RootPath
		}
	}
	return wsScope, wsPath
}

// defaultEvalLaneInvoker runs a strictly read-only ephemeral session on an available engine driver
// with zero write tools, zero MCP write escalation, and strict tool call / rune truncation bounds.
func (o *Orchestrator) defaultEvalLaneInvoker(ctx context.Context, req EvalLaneRequest) (EvalLaneResponse, error) {
	drv := o.pickEvalDriver(req.Participant.AgentID)
	if drv == nil {
		return EvalLaneResponse{}, fmt.Errorf("no engine driver available for eval lane")
	}

	var memSearch driver.MemorySearchFunc
	if req.MaxToolCalls > 0 && o.store != nil {
		var calls int
		wsScope := req.WorkspaceID
		memSearch = func(_ context.Context, query string, limit int) (string, error) {
			if calls >= req.MaxToolCalls {
				return "tool call limit reached for this evaluation round", nil
			}
			calls++
			hits, _ := o.store.SearchGlobalSessionsScoped(wsScope, strings.TrimSpace(query), "", "all", 4)
			var sb strings.Builder
			for _, h := range hits {
				fmt.Fprintf(&sb, "- %s: %s\n", truncateRunes(h.Title, 60), truncateRunes(h.Preview, 180))
			}
			out := strings.TrimSpace(sb.String())
			if out == "" {
				return "no matching workspace records", nil
			}
			return truncateRunes(out, req.MaxToolRunes), nil
		}
	}

	opts := driver.SessionOptions{
		WorkspacePath: req.WorkspacePath,
		Permission:    protocol.PermissionReadOnly,
		SystemAppend:  fmt.Sprintf("You are an isolated read-only evaluator (%s). Lens: %s.", req.Participant.RoleName, req.Participant.Lens),
		MemorySearch:  memSearch,
	}
	sess, err := drv.OpenSession(ctx, opts)
	if err != nil {
		return EvalLaneResponse{}, err
	}
	defer func() { _ = sess.Close() }()

	if err := sess.SendPrompt(ctx, req.Prompt); err != nil {
		return EvalLaneResponse{}, err
	}

	var reply strings.Builder
	for {
		select {
		case <-ctx.Done():
			_ = sess.Interrupt(context.Background())
			return EvalLaneResponse{}, ctx.Err()
		case ev, ok := <-sess.Events():
			if !ok {
				txt := strings.TrimSpace(reply.String())
				if txt == "" {
					return EvalLaneResponse{}, fmt.Errorf("empty eval lane response")
				}
				return EvalLaneResponse{Content: txt}, nil
			}
			switch ev.Kind {
			case "message.delta":
				reply.WriteString(ev.Delta)
			case "turn.completed":
				txt := strings.TrimSpace(reply.String())
				if txt == "" {
					return EvalLaneResponse{}, fmt.Errorf("empty eval lane response")
				}
				return EvalLaneResponse{Content: txt}, nil
			case "error":
				return EvalLaneResponse{}, fmt.Errorf("%s", ev.Message)
			}
		}
	}
}

func (o *Orchestrator) pickEvalDriver(agentID string) driver.EngineDriver {
	o.mu.Lock()
	defer o.mu.Unlock()
	if agentID != "" {
		if a, ok := o.agents[agentID]; ok && a != nil {
			if d, dok := o.drivers[a.Engine]; dok && d != nil {
				return d
			}
		}
	}
	for _, eid := range o.deterministicDriverOrderLocked() {
		if d, ok := o.drivers[eid]; ok && d != nil {
			return d
		}
	}
	return nil
}

// GetEvalRunWithOpinions returns a workspace-scoped eval run with its immutable opinions.
func (o *Orchestrator) GetEvalRunWithOpinions(evalRunID, workspaceID string) (*protocol.EvalRun, error) {
	if o.store == nil {
		return nil, fmt.Errorf("store unavailable")
	}
	ws := storage.NormalizeWorkspaceScope(workspaceID)
	row, err := o.store.GetEvalRun(evalRunID, ws)
	if err != nil || row == nil {
		return nil, err
	}
	var parts []protocol.EvalParticipant
	_ = json.Unmarshal([]byte(row.ParticipantsJSON), &parts)
	opRows, err := o.store.ListEvalOpinions(evalRunID, ws)
	if err != nil {
		return nil, err
	}
	ops := make([]protocol.EvalOpinion, 0, len(opRows))
	for _, r := range opRows {
		ops = append(ops, protocol.EvalOpinion{
			ID:            r.ID,
			EvalRunID:     r.EvalRunID,
			WorkspaceID:   r.WorkspaceID,
			Round:         r.Round,
			ParticipantID: r.ParticipantID,
			RoleName:      r.RoleName,
			Lens:          r.Lens,
			Stance:        r.Stance,
			Content:       r.Content,
			CreatedAt:     r.CreatedAt,
		})
	}
	return &protocol.EvalRun{
		ID:           row.ID,
		WorkspaceID:  row.WorkspaceID,
		ThreadID:     row.ThreadID,
		Topic:        row.Topic,
		Status:       row.Status,
		RoundCount:   row.RoundCount,
		Participants: parts,
		Opinions:     ops,
		Summary:      row.Summary,
		CreatedAt:    row.CreatedAt,
		UpdatedAt:    row.UpdatedAt,
	}, nil
}
