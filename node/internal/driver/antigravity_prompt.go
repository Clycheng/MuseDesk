package driver

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func buildAgyPromptBlocks(text string, attachments []PromptAttachment) []map[string]any {
	blocks := []map[string]any{{"type": "text", "text": text}}
	for _, att := range attachments {
		if !strings.HasPrefix(strings.ToLower(att.MimeType), "image/") {
			continue
		}
		b64 := att.DataBase64
		if b64 == "" && att.Path != "" {
			if raw, err := os.ReadFile(att.Path); err == nil {
				b64 = base64.StdEncoding.EncodeToString(raw)
			}
		}
		if b64 != "" {
			blocks = append(blocks, map[string]any{"type": "image", "data": b64, "mimeType": att.MimeType})
		}
	}
	return blocks
}

func (s *agySession) SendPrompt(ctx context.Context, text string, attachments ...PromptAttachment) error {
	if !s.usedBoot && (strings.TrimSpace(s.systemAppend) != "" || strings.TrimSpace(s.bootstrap) != "") {
		text = formatInitialPrompt(s.systemAppend, s.bootstrap, text)
		s.usedBoot = true
	}
	blocks := buildAgyPromptBlocks(text, attachments)
	mySeq := s.activeTurnSeq.Add(1)
	s.drainStaleEvents()
	turnID := fmt.Sprintf("turn_%d", time.Now().UnixNano())
	s.emit(protocol.AgentEvent{Kind: "turn.started", TurnID: turnID, Engine: protocol.EngineAntigravity})
	s.driver.todayMessages.Add(1)

	wd, turnCtx := s.watchdog.Start(ctx, s.watchdogCfg, nil)
	go s.runPromptTurn(ctx, turnCtx, wd, turnID, mySeq, blocks)
	return nil
}

func (s *agySession) runPromptTurn(ctx, turnCtx context.Context, wd *TurnWatchdog, turnID string, mySeq uint64, blocks []map[string]any) {
	defer s.watchdog.Stop(wd)
	raw, err := s.call(turnCtx, "session/prompt", map[string]any{"sessionId": s.sessionID, "prompt": blocks})
	if err != nil {
		if wdReason := wd.Reason(); wdReason != "" {
			_ = s.Interrupt(context.Background())
			if s.activeTurnSeq.Load() == mySeq {
				s.emit(protocol.AgentEvent{Kind: "error", TurnID: turnID, Engine: protocol.EngineAntigravity, Code: "turn_watchdog_timeout", Message: watchdogTimeoutMessage(wdReason)})
				s.emit(protocol.AgentEvent{Kind: "turn.completed", TurnID: turnID, Engine: protocol.EngineAntigravity, Status: "failed"})
			}
			return
		}
		if errors.Is(err, context.Canceled) || ctx.Err() == context.Canceled {
			_ = s.Interrupt(context.Background())
			if s.activeTurnSeq.Load() == mySeq {
				s.emit(protocol.AgentEvent{Kind: "turn.completed", TurnID: turnID, Engine: protocol.EngineAntigravity, Status: "interrupted"})
			}
			return
		}
		if s.activeTurnSeq.Load() == mySeq {
			s.emit(protocol.AgentEvent{Kind: "error", Code: "agy_prompt_error", Message: err.Error()})
			s.emit(protocol.AgentEvent{Kind: "turn.completed", TurnID: turnID, Engine: protocol.EngineAntigravity, Status: "failed"})
		}
		return
	}
	if s.activeTurnSeq.Load() != mySeq {
		return
	}
	inTok, outTok, ctxTokens, ctxWindow := parseAgyPromptUsageWithModel(raw, s.currentModelID(), int(s.lastContextWindow.Load()))
	if ctxWindow > 0 {
		s.lastContextWindow.Store(int64(ctxWindow))
	}
	if ctxTokens > 0 {
		s.emit(protocol.AgentEvent{
			Kind: "usage.updated", TurnID: turnID, Engine: protocol.EngineAntigravity,
			InputTokens: inTok, OutputTokens: outTok, ContextTokens: ctxTokens, ContextWindow: ctxWindow,
		})
	}
	s.emit(protocol.AgentEvent{
		Kind: "turn.completed", TurnID: turnID, Engine: protocol.EngineAntigravity, Status: "completed",
		InputTokens: inTok, OutputTokens: outTok, ContextTokens: ctxTokens, ContextWindow: ctxWindow,
	})
}

func parseAgyPromptUsage(raw json.RawMessage, fallbackWindow int) (inTok, outTok, ctxTokens, ctxWindow int) {
	return parseAgyPromptUsageWithModel(raw, "", fallbackWindow)
}

func parseAgyPromptUsageWithModel(raw json.RawMessage, modelID string, fallbackWindow int) (inTok, outTok, ctxTokens, ctxWindow int) {
	var res struct {
		Model  string `json:"model"`
		Models *struct {
			CurrentModelID string `json:"currentModelId"`
		} `json:"models"`
		Usage struct {
			InputTokens      int `json:"inputTokens"`
			OutputTokens     int `json:"outputTokens"`
			CachedReadTokens int `json:"cachedReadTokens"`
			ContextWindow    int `json:"contextWindow"`
			Used             int `json:"used"`
			Size             int `json:"size"`
		} `json:"usage"`
	}
	_ = json.Unmarshal(raw, &res)
	if strings.TrimSpace(res.Model) != "" {
		modelID = strings.TrimSpace(res.Model)
	} else if res.Models != nil && strings.TrimSpace(res.Models.CurrentModelID) != "" {
		modelID = strings.TrimSpace(res.Models.CurrentModelID)
	}
	inTok = res.Usage.InputTokens
	outTok = res.Usage.OutputTokens
	// P0-1: Only trust explicit real context occupancy (Used > 0). Never fabricate
	// context occupancy from cumulative multi-step billing (InputTokens + CachedReadTokens).
	if res.Usage.Used > 0 {
		ctxTokens = res.Usage.Used
	}
	ctxWindow = firstNonZeroInt(res.Usage.Size, res.Usage.ContextWindow)
	if ctxWindow == 0 {
		ctxWindow = defaultAgyContextWindowForModel(modelID, fallbackWindow)
	}
	return inTok, outTok, ctxTokens, ctxWindow
}

func (s *agySession) AnswerPermission(_ context.Context, requestID string, allow bool) error {
	val, ok := s.pendingPerm.LoadAndDelete(requestID)
	if !ok {
		return fmt.Errorf("unknown permission request %s", requestID)
	}
	entry := val.(agyPendingPerm)
	outcome := map[string]any{"outcome": "cancelled"}
	if allow {
		opt := entry.allowID
		if opt == "" {
			opt = "allow"
		}
		outcome = map[string]any{"outcome": "selected", "optionId": opt}
	} else if entry.denyID != "" {
		outcome = map[string]any{"outcome": "selected", "optionId": entry.denyID}
	}
	return s.writeJSON(map[string]any{
		"jsonrpc": "2.0", "id": entry.rpcID, "result": map[string]any{"outcome": outcome},
	})
}

func (s *agySession) Interrupt(_ context.Context) error {
	return s.writeJSON(map[string]any{
		"jsonrpc": "2.0", "method": "session/cancel", "params": map[string]any{"sessionId": s.sessionID},
	})
}

func (s *agySession) drainStaleEvents() {
	for {
		select {
		case <-s.events:
		default:
			return
		}
	}
}

func firstNonZeroInt(vals ...int) int {
	for _, v := range vals {
		if v != 0 {
			return v
		}
	}
	return 0
}

func defaultAgyContextWindowForModel(modelID string, fallbackWindow int) int {
	low := strings.ToLower(strings.TrimSpace(modelID))
	switch {
	case strings.Contains(low, "gemini"):
		return 1000000
	case strings.Contains(low, "claude"), strings.Contains(low, "gpt"), strings.Contains(low, "deepseek"),
		strings.Contains(low, "o1"), strings.Contains(low, "o3"), strings.Contains(low, "o4"):
		return 200000
	}
	if fallbackWindow > 0 {
		return fallbackWindow
	}
	return 200000
}
