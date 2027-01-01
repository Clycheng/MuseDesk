package driver

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

type claudeUsage struct {
	InputTokens              int `json:"input_tokens"`
	OutputTokens             int `json:"output_tokens"`
	CacheReadInputTokens     int `json:"cache_read_input_tokens"`
	CacheCreationInputTokens int `json:"cache_creation_input_tokens"`
}

type claudeModelUsage struct {
	InputTokens              int `json:"inputTokens"`
	OutputTokens             int `json:"outputTokens"`
	CacheReadInputTokens     int `json:"cacheReadInputTokens"`
	CacheCreationInputTokens int `json:"cacheCreationInputTokens"`
	ContextWindow            int `json:"contextWindow"`
	ContextWindowSnake       int `json:"context_window"`
}

type claudeStreamEvent struct {
	Type       string                      `json:"type"`
	Subtype    string                      `json:"subtype"`
	SessionID  string                      `json:"session_id"`
	IsError    bool                        `json:"is_error"`
	Result     string                      `json:"result"`
	RequestID  string                      `json:"request_id"`
	Usage      *claudeUsage                `json:"usage"`
	ModelUsage map[string]claudeModelUsage `json:"modelUsage"`
	Message    *struct {
		Usage   *claudeUsage `json:"usage"`
		Content []struct {
			Type      string         `json:"type"`
			Text      string         `json:"text"`
			ID        string         `json:"id"`
			Name      string         `json:"name"`
			ToolUseID string         `json:"tool_use_id"`
			Input     map[string]any `json:"input"`
			IsError   bool           `json:"is_error"`
			Source    *struct {
				MediaType string `json:"media_type"`
				Data      string `json:"data"`
			} `json:"source"`
		} `json:"content"`
	} `json:"message"`
	Request *struct {
		Subtype  string         `json:"subtype"`
		ToolName string         `json:"tool_name"`
		Input    map[string]any `json:"input"`
	} `json:"request"`
}

func resolveClaudeContextWindow(modelUsage map[string]claudeModelUsage) int {
	win := 0
	for _, mu := range modelUsage {
		if w := max(mu.ContextWindow, mu.ContextWindowSnake); w > win {
			win = w
		}
	}
	return win
}

func (s *claudeSession) rememberContextWindow(modelUsage map[string]claudeModelUsage) int {
	if w := resolveClaudeContextWindow(modelUsage); w > 0 {
		s.lastContextWindow.Store(int64(w))
		return w
	}
	if prev := int(s.lastContextWindow.Load()); prev > 0 {
		return prev
	}
	return 200000
}

func (s *claudeSession) resetTurnAssistantUsage() {
	s.lastAssistantContextTokens.Store(0)
	s.lastAssistantInputTokens.Store(0)
	s.lastAssistantOutputTokens.Store(0)
}

func (s *claudeSession) readLoop(r io.Reader) {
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
		if line := strings.TrimSpace(sc.Text()); line != "" {
			var ev claudeStreamEvent
			if json.Unmarshal([]byte(line), &ev) == nil {
				s.handleClaudeEvent(&ev)
			}
		}
	}
	s.emitClaudeProcessExitError()
}

func (s *claudeSession) handleClaudeEvent(ev *claudeStreamEvent) {
	if ev.SessionID != "" {
		s.turnMu.Lock()
		s.sessionID = ev.SessionID
		s.turnMu.Unlock()
	}
	switch ev.Type {
	case "system":
		if strings.Contains(strings.ToLower(ev.Subtype), "compact") {
			s.emit(protocol.AgentEvent{Kind: "context.compacted", Engine: s.effectiveEngineID(), Compacted: true, Summary: "Claude Code triggered native compaction"})
		}
	case "assistant":
		s.handleClaudeAssistantEvent(ev)
	case "user":
		s.handleClaudeUserEvent(ev)
	case "control_request":
		s.handleClaudeControlRequest(ev)
	case "result":
		s.handleClaudeResultEvent(ev)
	}
}

func (s *claudeSession) handleClaudeAssistantEvent(ev *claudeStreamEvent) {
	if ev.Message != nil {
		for _, blk := range ev.Message.Content {
			switch blk.Type {
			case "text":
				if blk.Text != "" {
					s.emit(protocol.AgentEvent{Kind: "message.delta", Delta: blk.Text})
				}
			case "tool_use":
				s.watchdog.ToolStarted()
				s.emit(protocol.AgentEvent{Kind: "tool.started", CallID: blk.ID, Name: blk.Name, Summary: formatClaudeToolSummary(blk.Name, blk.Input)})
			case "image":
				if blk.Source != nil && blk.Source.Data != "" {
					mime := blk.Source.MediaType
					if mime == "" {
						mime = "image/png"
					}
					s.emit(protocol.AgentEvent{Kind: "attachment.added", Attachments: []protocol.Attachment{{Name: "generated.png", MimeType: mime, PreviewURL: "data:" + mime + ";base64," + blk.Source.Data}}})
				}
			}
		}
	}
	u := ev.Usage
	if ev.Message != nil && ev.Message.Usage != nil {
		u = ev.Message.Usage
	}
	if u != nil {
		if ctxTokens := u.InputTokens + u.CacheReadInputTokens + u.CacheCreationInputTokens; ctxTokens > 0 {
			s.lastAssistantContextTokens.Store(int64(ctxTokens))
			s.lastAssistantInputTokens.Store(int64(u.InputTokens))
			s.lastAssistantOutputTokens.Store(int64(u.OutputTokens))
			s.emit(protocol.AgentEvent{Kind: "usage.updated", Engine: s.effectiveEngineID(), InputTokens: u.InputTokens, OutputTokens: u.OutputTokens, ContextTokens: ctxTokens, ContextWindow: s.rememberContextWindow(ev.ModelUsage)})
		}
	}
}

func (s *claudeSession) handleClaudeUserEvent(ev *claudeStreamEvent) {
	if ev.Message != nil {
		for _, blk := range ev.Message.Content {
			if blk.Type == "tool_result" && blk.ToolUseID != "" {
				s.watchdog.ToolCompleted()
				ok := !blk.IsError
				s.emit(protocol.AgentEvent{Kind: "tool.completed", CallID: blk.ToolUseID, OK: &ok})
			}
		}
	}
}

func (s *claudeSession) handleClaudeControlRequest(ev *claudeStreamEvent) {
	if ev.Request != nil && ev.Request.Subtype == "can_use_tool" {
		var cmdPtr *string
		if rawCmd, ok := ev.Request.Input["command"].(string); ok && rawCmd != "" {
			cmdPtr = &rawCmd
		}
		s.emit(protocol.AgentEvent{Kind: "permission.requested", RequestID: ev.RequestID, Action: "Claude 请求使用工具：" + ev.Request.ToolName, Command: cmdPtr, RiskLevel: "medium"})
	}
}

func (s *claudeSession) handleClaudeResultEvent(ev *claudeStreamEvent) {
	// Prefer latest single-call assistant.message.usage for ContextTokens because result.usage is cumulative.
	ctxWindow := s.rememberContextWindow(ev.ModelUsage)
	ctxTokens, inTok, outTok := int(s.lastAssistantContextTokens.Swap(0)), int(s.lastAssistantInputTokens.Swap(0)), int(s.lastAssistantOutputTokens.Swap(0))
	if ctxTokens == 0 {
		u := ev.Usage
		if u == nil && ev.Message != nil {
			u = ev.Message.Usage
		}
		if u != nil {
			inTok, outTok, ctxTokens = u.InputTokens, u.OutputTokens, u.InputTokens+u.CacheReadInputTokens+u.CacheCreationInputTokens
		} else {
			for _, mu := range ev.ModelUsage {
				inTok, outTok = inTok+mu.InputTokens, outTok+mu.OutputTokens
				ctxTokens += mu.InputTokens + mu.CacheReadInputTokens + mu.CacheCreationInputTokens
			}
		}
	}
	if ctxTokens > 0 {
		s.emit(protocol.AgentEvent{Kind: "usage.updated", Engine: s.effectiveEngineID(), InputTokens: inTok, OutputTokens: outTok, ContextTokens: ctxTokens, ContextWindow: ctxWindow})
	}
	st := "completed"
	if ev.IsError {
		st = "failed"
		s.emit(protocol.AgentEvent{Kind: "error", Engine: s.effectiveEngineID(), Code: "claude_error", Message: config.SanitizeSecret(ev.Result, s.redactSecrets...)})
	}
	s.watchdog.Stop(nil)
	s.turnMu.Lock()
	turnID := s.activeTurnID
	s.activeTurnID = ""
	s.turnMu.Unlock()
	if turnID == "" {
		turnID = fmt.Sprintf("turn_%d", time.Now().UnixNano())
	}
	doneEv := protocol.AgentEvent{Kind: "turn.completed", TurnID: turnID, Engine: s.effectiveEngineID(), Status: st}
	if ctxTokens > 0 {
		doneEv.InputTokens, doneEv.OutputTokens, doneEv.ContextTokens, doneEv.ContextWindow = inTok, outTok, ctxTokens, ctxWindow
	}
	s.emit(doneEv)
}

func (s *claudeSession) emitClaudeProcessExitError() {
	select {
	case <-s.done:
		return
	default:
	}
	s.turnMu.Lock()
	pendingTurn := s.activeTurnID
	s.activeTurnID = ""
	s.turnMu.Unlock()
	if pendingTurn != "" && s.stderrBuf != nil {
		if tail := s.stderrBuf.TailSummary(240); tail != "" {
			s.emit(protocol.AgentEvent{Kind: "error", TurnID: pendingTurn, Engine: s.effectiveEngineID(), Code: "claude_process_exit", Message: config.SanitizeSecret(tail, s.redactSecrets...)})
		}
	}
}

func (s *claudeSession) emit(ev protocol.AgentEvent) {
	s.eventsMu.RLock()
	defer s.eventsMu.RUnlock()
	if s.eventsClosed {
		return
	}
	switch ev.Kind {
	case "context.compacted", "usage.updated", "turn.started", "turn.completed", "tool.started", "tool.completed", "permission.requested", "error":
		t := time.NewTimer(200 * time.Millisecond)
		defer t.Stop()
		select {
		case s.events <- ev:
		case <-s.done:
		case <-t.C:
		}
	default:
		select {
		case s.events <- ev:
		default:
		}
	}
}
