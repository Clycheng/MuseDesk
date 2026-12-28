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
	ErrDailyEvalLimitReached = storage.ErrDailyEvalLimitReached
	evalStanceLineRe         = regexp.MustCompile(`(?im)^\s*(?:STANCE|表态)\s*[:：]\s*(approve|conditional|reject|赞成|有条件赞成|反对)\b`)
)

// EvalLaneRequest describes one isolated read-only reviewer invocation.
type EvalLaneRequest struct {
	EvalRunID       string
	WorkspaceID     string
	WorkspacePath   string
	Topic           string
	Round           int
	Participant     protocol.EvalParticipant
	Prompt          string
	MaxToolCalls    int
	MaxToolRunes    int
	MaxOutputRunes  int
	PriorR1Opinions []protocol.EvalOpinion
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
		if ag == nil || o.resolveAgentWorkspaceScopeLocked(ag) != wsScope {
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

// parseEvalStance strictly extracts an explicit STANCE/表态 verdict and fails safely to
// "conditional" when no explicit stance is provided (avoiding substring false positives).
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
	return storage.EvalStanceConditional
}

// StartEvalRun executes a workspace-scoped parallel blind evaluation (Round 1 + conditional Round 2),
// enforcing the daily limit atomically and writing immutable per-lane opinions directly to SQLite.
func (o *Orchestrator) StartEvalRun(ctx context.Context, req EvalStartRequest) (*protocol.EvalRun, error) {
	if o.store == nil {
		return nil, fmt.Errorf("store unavailable")
	}
	topic := strings.TrimSpace(req.Topic)
	if topic == "" {
		return nil, fmt.Errorf("topic is required")
	}

	wsScope, wsPath := o.resolveEvalWorkspace(req.WorkspaceID, req.ThreadID)
	o.mu.Lock()
	participants, _ := o.selectEvalParticipantsLocked(wsScope, req.PreferredAgentIDs)
	invoker := o.auto.evalLaneInvoker
	o.mu.Unlock()
	if invoker == nil {
		invoker = o.defaultEvalLaneInvoker
	}

	partJSONBytes, _ := json.Marshal(participants)
	now := time.Now().UnixMilli()
	dayStart := time.Now().Truncate(24 * time.Hour).UnixMilli()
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
	if err := o.store.CreateEvalRunAtomic(row, dayStart, o.effectiveDailyEvalLimit()); err != nil {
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
			prompt := buildEvalRound1Prompt(topic, part)
			if round >= 2 {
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
			op := protocol.EvalOpinion{
				ID:            fmt.Sprintf("evop_%d_%d", opNow, o.seq.Add(1)),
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
				ID: op.ID, EvalRunID: op.EvalRunID, WorkspaceID: op.WorkspaceID,
				Round: op.Round, ParticipantID: op.ParticipantID, RoleName: op.RoleName,
				Lens: op.Lens, Stance: op.Stance, Content: op.Content, CreatedAt: op.CreatedAt,
			})
			results[i] = op
		}(idx, p)
	}
	wg.Wait()
	return results
}
