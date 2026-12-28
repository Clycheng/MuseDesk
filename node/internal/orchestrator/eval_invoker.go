package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync/atomic"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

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
	if wsScope == storage.GeneralWorkspaceID {
		return wsScope, o.generalWorkspacePath()
	}
	if strings.HasPrefix(wsScope, "path:") {
		if p := strings.TrimSpace(strings.TrimPrefix(wsScope, "path:")); p != "" {
			wsPath = p
		}
	} else if o.store != nil {
		if w, err := o.store.GetWorkspace(wsScope); err == nil && w != nil && strings.TrimSpace(w.RootPath) != "" {
			wsPath = w.RootPath
		}
	}
	return wsScope, wsPath
}

// defaultEvalLaneInvoker runs a strictly read-only ephemeral session on an available engine driver
// with atomic tool-call limiting, IsolatedServer for zero-tool rounds, and immediate auto-deny on
// any unexpected permission.requested event to prevent deadlocks.
func (o *Orchestrator) defaultEvalLaneInvoker(ctx context.Context, req EvalLaneRequest) (EvalLaneResponse, error) {
	drv := o.pickEvalDriver(req.Participant.AgentID)
	if drv == nil {
		return EvalLaneResponse{}, fmt.Errorf("no engine driver available for eval lane")
	}

	var memSearch driver.MemorySearchFunc
	if req.MaxToolCalls > 0 && o.store != nil {
		var calls atomic.Int32
		maxCalls := int32(req.MaxToolCalls)
		wsScope := req.WorkspaceID
		memSearch = func(_ context.Context, query string, _ int) (string, error) {
			if calls.Add(1) > maxCalls {
				return "tool call limit reached for this evaluation round", nil
			}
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
		WorkspacePath:  req.WorkspacePath,
		Permission:     protocol.PermissionReadOnly,
		IsolatedServer: req.MaxToolCalls == 0,
		SystemAppend:   fmt.Sprintf("You are an isolated read-only evaluator (%s). Lens: %s.", req.Participant.RoleName, req.Participant.Lens),
		MemorySearch:   memSearch,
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
			case "permission.requested":
				_ = sess.AnswerPermission(ctx, ev.RequestID, false)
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
			ID: r.ID, EvalRunID: r.EvalRunID, WorkspaceID: r.WorkspaceID,
			Round: r.Round, ParticipantID: r.ParticipantID, RoleName: r.RoleName,
			Lens: r.Lens, Stance: r.Stance, Content: r.Content, CreatedAt: r.CreatedAt,
		})
	}
	return &protocol.EvalRun{
		ID: row.ID, WorkspaceID: row.WorkspaceID, ThreadID: row.ThreadID,
		Topic: row.Topic, Status: row.Status, RoundCount: row.RoundCount,
		Participants: parts, Opinions: ops, Summary: row.Summary,
		CreatedAt: row.CreatedAt, UpdatedAt: row.UpdatedAt,
	}, nil
}
