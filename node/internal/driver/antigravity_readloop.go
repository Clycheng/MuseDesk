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

type agyRPCMessage struct {
	ID     json.RawMessage `json:"id"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
	Result json.RawMessage `json:"result"`
}

type agyPermissionOption struct {
	OptionID string `json:"optionId"`
	Name     string `json:"name"`
	Kind     string `json:"kind"`
}

type agySessionUpdateUsage struct {
	Used             int `json:"used"`
	Size             int `json:"size"`
	InputTokens      int `json:"inputTokens"`
	OutputTokens     int `json:"outputTokens"`
	CachedReadTokens int `json:"cachedReadTokens"`
	ContextWindow    int `json:"contextWindow"`
}

type agySessionUpdateBody struct {
	SessionUpdate string `json:"sessionUpdate"`
	Content       struct {
		Type     string `json:"type"`
		Text     string `json:"text"`
		Data     string `json:"data"`
		MimeType string `json:"mimeType"`
		URI      string `json:"uri"`
	} `json:"content"`
	ToolCallID string `json:"toolCallId"`
	Title      string `json:"title"`
	Status     string `json:"status"`
	agySessionUpdateUsage
	Usage *agySessionUpdateUsage `json:"usage"`
}

func (s *agySession) readLoop(r io.Reader) {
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
		var msg agyRPCMessage
		if json.Unmarshal([]byte(line), &msg) != nil {
			continue
		}
		if msg.Method == "" && len(msg.ID) > 0 {
			s.handleRPCResponse(msg, line)
			continue
		}
		switch msg.Method {
		case "session/request_permission":
			s.handlePermissionRequest(msg)
		case "session/update":
			s.handleSessionUpdate(msg.Params)
		}
	}
}

func (s *agySession) handleRPCResponse(msg agyRPCMessage, line string) {
	if len(msg.Result) > 0 {
		s.initContextWindowFromSessionResp(msg.Result)
	}
	var numID int64
	if json.Unmarshal(msg.ID, &numID) != nil {
		return
	}
	// Clear replay suppression synchronously before scanning the next stdout line.
	s.suppressReplayRPCID.CompareAndSwap(numID, 0)
	if chAny, ok := s.pendingResp.Load(numID); ok {
		chAny.(chan json.RawMessage) <- json.RawMessage(line)
	}
}

func selectPermissionOptionIDs(options []agyPermissionOption) (allowID, denyID string) {
	if len(options) == 0 {
		return "allow", "deny"
	}
	for _, opt := range options {
		kl := strings.ToLower(opt.Kind + " " + opt.OptionID)
		if allowID == "" && (strings.Contains(kl, "allow_once") || strings.Contains(kl, "allow")) {
			allowID = opt.OptionID
		}
		if denyID == "" && (strings.Contains(kl, "reject") || strings.Contains(kl, "deny")) {
			denyID = opt.OptionID
		}
	}
	if allowID == "" {
		allowID = options[0].OptionID
	}
	return allowID, denyID
}

func extractPermissionCommand(rawInput, args map[string]any) *string {
	for _, m := range []map[string]any{rawInput, args} {
		for _, k := range []string{"CommandLine", "command", "Path", "path"} {
			if m == nil {
				break
			}
			if v, ok := m[k].(string); ok && strings.TrimSpace(v) != "" {
				trimmed := strings.TrimSpace(v)
				return &trimmed
			}
		}
	}
	return nil
}

func (s *agySession) handlePermissionRequest(msg agyRPCMessage) {
	reqKey := fmt.Sprintf("agy_%d", time.Now().UnixNano())
	var p struct {
		ToolCall struct {
			Name     string         `json:"name"`
			Title    string         `json:"title"`
			Args     map[string]any `json:"args"`
			RawInput map[string]any `json:"rawInput"`
		} `json:"toolCall"`
		Options []agyPermissionOption `json:"options"`
	}
	_ = json.Unmarshal(msg.Params, &p)
	allowID, denyID := selectPermissionOptionIDs(p.Options)
	s.pendingPerm.Store(reqKey, agyPendingPerm{rpcID: msg.ID, allowID: allowID, denyID: denyID})
	action := p.ToolCall.Title
	if action == "" {
		action = p.ToolCall.Name
	}
	if action == "" {
		action = "Antigravity 请求执行操作"
	}
	s.emit(protocol.AgentEvent{
		Kind: "permission.requested", RequestID: reqKey, Action: action,
		Command: extractPermissionCommand(p.ToolCall.RawInput, p.ToolCall.Args), RiskLevel: "medium",
	})
}

func (s *agySession) handleSessionUpdate(params json.RawMessage) {
	var p struct {
		Update agySessionUpdateBody `json:"update"`
	}
	if json.Unmarshal(params, &p) != nil {
		return
	}
	if s.suppressReplayRPCID.Load() != 0 {
		s.handleSuppressedReplayUpdate(&p.Update)
		return
	}
	switch p.Update.SessionUpdate {
	case "agent_message_chunk":
		s.handleAgyMessageChunk(&p.Update)
	case "agent_thought_chunk":
		if p.Update.Content.Text != "" {
			s.emit(protocol.AgentEvent{Kind: "thought.delta", Delta: p.Update.Content.Text})
		}
	case "tool_call":
		s.watchdog.ToolStarted()
		s.emit(protocol.AgentEvent{Kind: "tool.started", CallID: p.Update.ToolCallID, Name: p.Update.Title, Summary: p.Update.Title})
	case "tool_call_update":
		if p.Update.Status == "completed" || p.Update.Status == "failed" {
			s.watchdog.ToolCompleted()
			ok := p.Update.Status == "completed"
			s.emit(protocol.AgentEvent{Kind: "tool.completed", CallID: p.Update.ToolCallID, OK: &ok, Summary: p.Update.Title})
		}
	case "usage_update":
		s.handleAgyUsageUpdate(&p.Update)
	default:
		if strings.Contains(strings.ToLower(p.Update.SessionUpdate), "compact") {
			s.emit(protocol.AgentEvent{Kind: "context.compacted", Engine: protocol.EngineAntigravity, Compacted: true, Summary: "Antigravity triggered native compaction"})
		}
	}
}

func (s *agySession) handleSuppressedReplayUpdate(u *agySessionUpdateBody) {
	if u.SessionUpdate != "usage_update" {
		return
	}
	ctxWindow := firstNonZeroInt(u.Size, u.ContextWindow)
	if ctxWindow == 0 && u.Usage != nil {
		ctxWindow = firstNonZeroInt(u.Usage.Size, u.Usage.ContextWindow)
	}
	if ctxWindow > 0 {
		s.lastContextWindow.Store(int64(ctxWindow))
	}
}

func (s *agySession) handleAgyMessageChunk(u *agySessionUpdateBody) {
	if u.Content.Type == "image" && u.Content.Data != "" {
		mime := u.Content.MimeType
		if mime == "" {
			mime = "image/png"
		}
		s.emit(protocol.AgentEvent{Kind: "attachment.added", Attachments: []protocol.Attachment{{Name: "generated.png", MimeType: mime, PreviewURL: "data:" + mime + ";base64," + u.Content.Data}}})
		return
	}
	if u.Content.Text != "" {
		s.emit(protocol.AgentEvent{Kind: "message.delta", Delta: u.Content.Text})
	}
}

func (s *agySession) handleAgyUsageUpdate(u *agySessionUpdateBody) {
	ctxTokens, ctxWindow := u.Used, firstNonZeroInt(u.Size, u.ContextWindow)
	inTok, outTok, cachedTok := u.InputTokens, u.OutputTokens, u.CachedReadTokens
	if u.Usage != nil {
		ctxTokens = firstNonZeroInt(ctxTokens, u.Usage.Used)
		ctxWindow = firstNonZeroInt(ctxWindow, u.Usage.Size, u.Usage.ContextWindow)
		inTok = firstNonZeroInt(inTok, u.Usage.InputTokens)
		outTok = firstNonZeroInt(outTok, u.Usage.OutputTokens)
		cachedTok = firstNonZeroInt(cachedTok, u.Usage.CachedReadTokens)
	}
	if ctxTokens == 0 {
		ctxTokens = inTok + cachedTok
	}
	if ctxWindow > 0 {
		s.lastContextWindow.Store(int64(ctxWindow))
	} else {
		ctxWindow = defaultAgyContextWindowForModel(s.currentModelID(), int(s.lastContextWindow.Load()))
	}
	if ctxTokens > 0 {
		s.emit(protocol.AgentEvent{
			Kind: "usage.updated", Engine: protocol.EngineAntigravity,
			InputTokens: inTok, OutputTokens: outTok, ContextTokens: ctxTokens, ContextWindow: ctxWindow,
		})
	}
}

func (s *agySession) emit(ev protocol.AgentEvent) {
	s.eventsMu.RLock()
	defer s.eventsMu.RUnlock()
	if s.eventsClosed {
		return
	}
	timeout := 5 * time.Second
	if ev.Kind == "thought.delta" {
		timeout = 100 * time.Millisecond
	}
	select {
	case s.events <- ev:
		return
	case <-s.done:
		return
	default:
	}
	t := time.NewTimer(timeout)
	defer t.Stop()
	select {
	case s.events <- ev:
	case <-s.done:
	case <-t.C:
	}
}
