package driver

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

type codexRPCMessage struct {
	ID     json.RawMessage `json:"id"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
}

type codexItemPayload struct {
	ID        string `json:"id"`
	Type      string `json:"type"`
	Kind      string `json:"kind"`
	Command   string `json:"command"`
	Tool      string `json:"tool"`
	Server    string `json:"server"`
	ImagePath string `json:"imagePath"`
	SavedPath string `json:"savedPath"`
	ImageURL  string `json:"imageUrl"`
	Result    string `json:"result"`
}

type codexTokenUsageEnvelope struct {
	Last               *codexTokenBreakdown `json:"last"`
	ModelContextWindow int                  `json:"modelContextWindow"`
}

func (s *codexSession) readLoop(r io.Reader) {
	defer func() {
		if rc, ok := r.(io.Closer); ok {
			_ = rc.Close()
		}
		s.closeEvents()
	}()
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 64*1024), 4*1024*1024)
	for sc.Scan() {
		s.watchdog.Beat()
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		var msg codexRPCMessage
		if json.Unmarshal([]byte(line), &msg) != nil {
			continue
		}
		if msg.Method == "" && len(msg.ID) > 0 {
			s.handleRPCResponse(msg.ID, line)
			continue
		}
		s.handleNotification(msg)
	}
}

func (s *codexSession) handleRPCResponse(rawID json.RawMessage, line string) {
	var numID int64
	if json.Unmarshal(rawID, &numID) != nil {
		return
	}
	if chAny, ok := s.pendingResp.Load(numID); ok {
		chAny.(chan json.RawMessage) <- json.RawMessage(line)
	}
}

func (s *codexSession) handleNotification(msg codexRPCMessage) {
	switch msg.Method {
	case "item/agentMessage/delta":
		var p struct {
			Delta string `json:"delta"`
		}
		if json.Unmarshal(msg.Params, &p) == nil && p.Delta != "" {
			s.emit(protocol.AgentEvent{Kind: "message.delta", Delta: p.Delta})
		}
	case "item/started":
		s.handleItemStarted(msg.Params)
	case "item/completed":
		s.handleItemCompleted(msg.Params)
	case "item/commandExecution/requestApproval", "item/fileChange/requestApproval":
		s.handleApprovalRequest(msg)
	case "account/rateLimits/updated":
		s.handleRateLimitsUpdated(msg.Params)
	case "thread/tokenUsage/updated":
		s.handleTokenUsageUpdated(msg.Params)
	case "turn/completed":
		s.handleTurnCompleted(msg.Params)
	default:
		if strings.Contains(strings.ToLower(msg.Method), "compact") {
			s.emit(protocol.AgentEvent{
				Kind: "context.compacted", Engine: protocol.EngineCodex,
				Compacted: true, Summary: "Codex triggered native compaction",
			})
		}
	}
}

func (s *codexSession) handleItemStarted(params json.RawMessage) {
	var p struct {
		Item codexItemPayload `json:"item"`
	}
	if json.Unmarshal(params, &p) != nil {
		return
	}
	if isCodexImageGenItem(p.Item.Type, p.Item.Kind) {
		s.watchdog.ToolStarted()
		s.emit(protocol.AgentEvent{Kind: "tool.started", CallID: p.Item.ID, Name: "image_gen", Summary: "生成图片"})
		return
	}
	if name, summary, ok := resolveCodexToolMeta(p.Item.Type, p.Item.Command, p.Item.Tool, p.Item.Server); ok {
		s.watchdog.ToolStarted()
		s.emit(protocol.AgentEvent{Kind: "tool.started", CallID: p.Item.ID, Name: name, Summary: summary})
	}
}

func (s *codexSession) handleItemCompleted(params json.RawMessage) {
	var p struct {
		ThreadID string           `json:"threadId"`
		Item     codexItemPayload `json:"item"`
	}
	if json.Unmarshal(params, &p) != nil {
		return
	}
	if isCodexImageGenItem(p.Item.Type, p.Item.Kind) {
		s.watchdog.ToolCompleted()
		ok := true
		s.emit(protocol.AgentEvent{Kind: "tool.completed", CallID: p.Item.ID, Name: "image_gen", OK: &ok, Summary: "生成图片"})
		tid := p.ThreadID
		if tid == "" {
			tid = s.threadID
		}
		if att := resolveCodexGeneratedImage(tid, p.Item.ID, p.Item.ImagePath, p.Item.SavedPath, p.Item.ImageURL, p.Item.Result); att != nil {
			s.emit(protocol.AgentEvent{Kind: "attachment.added", Attachments: []protocol.Attachment{*att}})
		}
		return
	}
	if name, summary, ok := resolveCodexToolMeta(p.Item.Type, p.Item.Command, p.Item.Tool, p.Item.Server); ok {
		s.watchdog.ToolCompleted()
		done := true
		s.emit(protocol.AgentEvent{Kind: "tool.completed", CallID: p.Item.ID, Name: name, OK: &done, Summary: summary})
	}
}

func (s *codexSession) handleApprovalRequest(msg codexRPCMessage) {
	reqKey := fmt.Sprintf("cdx_%d", time.Now().UnixNano())
	s.pendingPerm.Store(reqKey, msg.ID)
	var p struct {
		Command string `json:"command"`
		Reason  string `json:"reason"`
	}
	_ = json.Unmarshal(msg.Params, &p)
	action := "Codex 请求批准执行"
	if p.Reason != "" {
		action = p.Reason
	}
	var cmdPtr *string
	if p.Command != "" {
		cmdPtr = &p.Command
	}
	s.emit(protocol.AgentEvent{Kind: "permission.requested", RequestID: reqKey, Action: action, Command: cmdPtr, RiskLevel: "medium"})
}

func (s *codexSession) handleRateLimitsUpdated(params json.RawMessage) {
	var p struct {
		RateLimits struct {
			PlanType string `json:"planType"`
			Primary  *struct {
				UsedPercent        float64 `json:"usedPercent"`
				WindowDurationMins int     `json:"windowDurationMins"`
				ResetsAt           int64   `json:"resetsAt"`
			} `json:"primary"`
		} `json:"rateLimits"`
	}
	if json.Unmarshal(params, &p) != nil || p.RateLimits.Primary == nil {
		return
	}
	plan := p.RateLimits.PlanType
	rt := time.Unix(p.RateLimits.Primary.ResetsAt, 0).UTC().Format(time.RFC3339)
	s.emit(protocol.AgentEvent{
		Kind: "quota.updated",
		Quota: &protocol.EngineQuota{
			Engine: protocol.EngineCodex, LoggedIn: true, PlanLabel: &plan,
			TodayMessages: int(s.driver.todayMessages.Load()),
			Buckets:       []protocol.QuotaBucket{{Window: "weekly", UsedPercent: p.RateLimits.Primary.UsedPercent, ResetsAt: &rt}},
		},
	})
}

func (s *codexSession) handleTokenUsageUpdated(params json.RawMessage) {
	var p struct {
		TurnID             string                   `json:"turnId"`
		TokenUsage         *codexTokenUsageEnvelope `json:"tokenUsage"`
		Last               *codexTokenBreakdown     `json:"last"`
		ModelContextWindow int                      `json:"modelContextWindow"`
	}
	if json.Unmarshal(params, &p) != nil {
		return
	}
	last, win := p.Last, p.ModelContextWindow
	if p.TokenUsage != nil {
		if p.TokenUsage.Last != nil {
			last = p.TokenUsage.Last
		}
		if p.TokenUsage.ModelContextWindow > 0 {
			win = p.TokenUsage.ModelContextWindow
		}
	}
	s.emitCodexUsage(p.TurnID, last, win)
}

func (s *codexSession) handleTurnCompleted(params json.RawMessage) {
	s.watchdog.Stop(nil)
	var p struct {
		Turn struct {
			ID     string               `json:"id"`
			Status string               `json:"status"`
			Usage  *codexTokenBreakdown `json:"usage"`
			Error  *struct {
				Message string `json:"message"`
			} `json:"error"`
		} `json:"turn"`
		Usage              *codexTokenBreakdown     `json:"usage"`
		TokenUsage         *codexTokenUsageEnvelope `json:"tokenUsage"`
		ModelContextWindow int                      `json:"modelContextWindow"`
	}
	_ = json.Unmarshal(params, &p)
	s.turnMu.Lock()
	if p.Turn.ID != "" && s.timedOutTurn == p.Turn.ID {
		s.timedOutTurn = ""
		s.turnMu.Unlock()
		return
	}
	if p.Turn.ID == "" || s.activeTurn == p.Turn.ID {
		s.activeTurn = ""
	}
	s.turnMu.Unlock()

	var u *codexTokenBreakdown
	win := p.ModelContextWindow
	if p.TokenUsage != nil {
		u = p.TokenUsage.Last
		if p.TokenUsage.ModelContextWindow > 0 {
			win = p.TokenUsage.ModelContextWindow
		}
	}
	if u == nil {
		u = p.Turn.Usage
	}
	if u == nil {
		u = p.Usage
	}
	inTok, outTok, ctxTokens, resolvedWin := s.emitCodexUsage(p.Turn.ID, u, win)
	st := "completed"
	if p.Turn.Status == "failed" || p.Turn.Status == "interrupted" {
		st = p.Turn.Status
	}
	doneEv := protocol.AgentEvent{Kind: "turn.completed", TurnID: p.Turn.ID, Engine: protocol.EngineCodex, Status: st}
	if st == "failed" && p.Turn.Error != nil && strings.TrimSpace(p.Turn.Error.Message) != "" {
		doneEv.Message = strings.TrimSpace(p.Turn.Error.Message)
	}
	if ctxTokens > 0 {
		doneEv.InputTokens, doneEv.OutputTokens, doneEv.ContextTokens, doneEv.ContextWindow = inTok, outTok, ctxTokens, resolvedWin
	}
	s.emit(doneEv)
}
