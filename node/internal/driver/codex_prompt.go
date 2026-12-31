package driver

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

type codexTokenBreakdown struct {
	TotalTokens           int `json:"totalTokens"`
	InputTokens           int `json:"inputTokens"`
	CachedInputTokens     int `json:"cachedInputTokens"`
	OutputTokens          int `json:"outputTokens"`
	ReasoningOutputTokens int `json:"reasoningOutputTokens"`
}

func (s *codexSession) SendPrompt(ctx context.Context, text string, attachments ...PromptAttachment) error {
	if !s.usedBoot && (strings.TrimSpace(s.systemAppend) != "" || strings.TrimSpace(s.bootstrap) != "") {
		text = formatInitialPrompt(s.systemAppend, s.bootstrap, text)
		s.usedBoot = true
	}
	inputs := []map[string]any{{"type": "text", "text": text}}
	for _, att := range attachments {
		if att.Path != "" && strings.HasPrefix(strings.ToLower(att.MimeType), "image/") {
			inputs = append(inputs, map[string]any{"type": "localImage", "path": att.Path})
		}
	}
	s.driver.todayMessages.Add(1)
	raw, err := s.call(ctx, "turn/start", map[string]any{"threadId": s.threadID, "input": inputs})
	if err != nil {
		return err
	}
	var res struct {
		Turn struct {
			ID string `json:"id"`
		} `json:"turn"`
	}
	_ = json.Unmarshal(raw, &res)
	turnID := res.Turn.ID
	s.turnMu.Lock()
	s.activeTurn = turnID
	s.timedOutTurn = ""
	s.turnMu.Unlock()
	s.startTurnWatchdog(ctx, turnID)
	s.emit(protocol.AgentEvent{Kind: "turn.started", TurnID: turnID, Engine: protocol.EngineCodex})
	return nil
}

func (s *codexSession) startTurnWatchdog(ctx context.Context, turnID string) {
	s.watchdog.Start(ctx, s.watchdogCfg, func(reason string) {
		s.turnMu.Lock()
		stillActive := turnID != "" && s.activeTurn == turnID
		if stillActive {
			s.activeTurn = ""
			s.timedOutTurn = turnID
		}
		s.turnMu.Unlock()
		if !stillActive {
			return
		}
		s.emit(protocol.AgentEvent{Kind: "error", TurnID: turnID, Engine: protocol.EngineCodex, Code: "turn_watchdog_timeout", Message: watchdogTimeoutMessage(reason)})
		s.emit(protocol.AgentEvent{Kind: "turn.completed", TurnID: turnID, Engine: protocol.EngineCodex, Status: "failed"})
		go func(tid string) {
			ictx, icancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer icancel()
			_, _ = s.call(ictx, "turn/interrupt", map[string]any{"threadId": s.threadID, "turnId": tid})
		}(turnID)
	})
}

func (s *codexSession) AnswerPermission(_ context.Context, requestID string, allow bool) error {
	rawID, ok := s.pendingPerm.LoadAndDelete(requestID)
	if !ok {
		return fmt.Errorf("unknown permission request %s", requestID)
	}
	decision := "decline"
	if allow {
		decision = "accept"
	}
	return s.writeJSON(map[string]any{
		"jsonrpc": "2.0", "id": rawID.(json.RawMessage), "result": map[string]any{"decision": decision},
	})
}

func (s *codexSession) Interrupt(ctx context.Context) error {
	s.turnMu.Lock()
	tid := s.activeTurn
	s.turnMu.Unlock()
	if tid == "" {
		return nil
	}
	_, err := s.call(ctx, "turn/interrupt", map[string]any{"threadId": s.threadID, "turnId": tid})
	return err
}

func (s *codexSession) rememberCodexWindow(win int) int {
	if win > 0 {
		s.lastContextWindow.Store(int64(win))
		return win
	}
	if prev := int(s.lastContextWindow.Load()); prev > 0 {
		return prev
	}
	return 200000
}

// resolveCodexContextTokens computes single-turn context occupancy without double-counting
// cachedInputTokens when OpenAI's inputTokens already includes cached prompt tokens.
func resolveCodexContextTokens(u *codexTokenBreakdown) int {
	if u == nil {
		return 0
	}
	if u.InputTokens > 0 {
		if u.CachedInputTokens > 0 {
			if u.TotalTokens > 0 && u.InputTokens+u.CachedInputTokens > u.TotalTokens {
				return u.InputTokens
			}
			return u.InputTokens + u.CachedInputTokens
		}
		return u.InputTokens
	}
	if u.TotalTokens > 0 {
		return u.TotalTokens
	}
	return u.CachedInputTokens
}

func resolveCodexToolMeta(itemType, command, tool, server string) (name, summary string, ok bool) {
	if itemType != "commandExecution" && itemType != "fileChange" && itemType != "mcpToolCall" {
		return "", "", false
	}
	name, summary = itemType, command
	if itemType == "mcpToolCall" {
		name = tool
		if server != "" && tool != "" {
			summary = server + "." + tool
		} else if tool != "" {
			summary = tool
		}
	}
	if summary == "" {
		summary = name
	}
	return name, summary, true
}

func isCodexImageGenItem(itemType, itemKind string) bool {
	t := strings.ToLower(strings.TrimSpace(itemType))
	k := strings.ToLower(strings.TrimSpace(itemKind))
	return t == "imagegeneration" || t == "image_generation_call" || strings.Contains(k, "image_gen")
}

func resolveCodexGeneratedImage(threadID, itemID, imagePath, savedPath, imageURL, result string) *protocol.Attachment {
	for _, cand := range []string{imagePath, savedPath} {
		cand = strings.TrimSpace(cand)
		if cand != "" {
			if st, err := os.Stat(cand); err == nil && !st.IsDir() && st.Size() > 0 {
				return &protocol.Attachment{Name: filepath.Base(cand), Path: cand, Size: st.Size()}
			}
		}
	}
	if threadID != "" && itemID != "" {
		if home, err := os.UserHomeDir(); err == nil {
			base := filepath.Join(home, ".codex", "generated_images", threadID, itemID)
			for _, ext := range []string{".png", ".jpg", ".jpeg", ".webp"} {
				p := base + ext
				if st, err := os.Stat(p); err == nil && !st.IsDir() && st.Size() > 0 {
					return &protocol.Attachment{Name: filepath.Base(p), Path: p, Size: st.Size()}
				}
			}
		}
	}
	for _, raw := range []string{imageURL, result} {
		raw = strings.TrimSpace(raw)
		if strings.HasPrefix(raw, "data:image/") {
			return &protocol.Attachment{Name: "generated.png", MimeType: "image/png", PreviewURL: raw}
		}
	}
	return nil
}

func (s *codexSession) emitCodexUsage(turnID string, u *codexTokenBreakdown, win int) (inTok, outTok, ctxTokens, resolvedWin int) {
	resolvedWin = s.rememberCodexWindow(win)
	if u == nil {
		return 0, 0, 0, resolvedWin
	}
	inTok, outTok, ctxTokens = u.InputTokens, u.OutputTokens, resolveCodexContextTokens(u)
	if ctxTokens > 0 {
		s.emit(protocol.AgentEvent{
			Kind: "usage.updated", TurnID: turnID, Engine: protocol.EngineCodex,
			InputTokens: inTok, OutputTokens: outTok, ContextTokens: ctxTokens, ContextWindow: resolvedWin,
		})
	}
	return inTok, outTok, ctxTokens, resolvedWin
}

func (s *codexSession) emit(ev protocol.AgentEvent) {
	s.eventsMu.RLock()
	defer s.eventsMu.RUnlock()
	if s.eventsClosed {
		return
	}
	switch ev.Kind {
	case "context.compacted", "usage.updated", "turn.completed", "permission.requested", "error":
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
