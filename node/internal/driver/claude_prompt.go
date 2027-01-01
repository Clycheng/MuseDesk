package driver

import (
	"context"
	"encoding/base64"
	"fmt"
	"os"
	"path"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func buildClaudeUserContent(text string, attachments []PromptAttachment) any {
	var blocks []map[string]any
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
			blocks = append(blocks, map[string]any{
				"type": "image",
				"source": map[string]any{
					"type":       "base64",
					"media_type": att.MimeType,
					"data":       b64,
				},
			})
		}
	}
	if len(blocks) == 0 {
		return text
	}
	blocks = append(blocks, map[string]any{"type": "text", "text": text})
	return blocks
}

func (s *claudeSession) startClaudeTurnWatchdog(ctx context.Context, turnID string) {
	s.watchdog.Start(ctx, s.watchdogCfg, func(reason string) {
		s.turnMu.Lock()
		stillActive := s.activeTurnID == turnID
		if stillActive {
			s.activeTurnID = ""
		}
		s.turnMu.Unlock()
		if !stillActive {
			return
		}
		_ = s.Interrupt(context.Background())
		s.emit(protocol.AgentEvent{
			Kind: "error", TurnID: turnID, Engine: s.effectiveEngineID(),
			Code: "turn_watchdog_timeout", Message: watchdogTimeoutMessage(reason),
		})
		s.emit(protocol.AgentEvent{
			Kind: "turn.completed", TurnID: turnID, Engine: s.effectiveEngineID(), Status: "failed",
		})
	})
}

func (s *claudeSession) SendPrompt(ctx context.Context, text string, attachments ...PromptAttachment) error {
	s.resetTurnAssistantUsage()
	if s.bootstrap != "" && !s.usedBoot {
		text = "<shared_context>\n" + s.bootstrap + "\n</shared_context>\n\n" + text
		s.usedBoot = true
	}
	turnID := fmt.Sprintf("turn_%d", time.Now().UnixNano())
	s.turnMu.Lock()
	s.activeTurnID = turnID
	s.turnMu.Unlock()
	s.startClaudeTurnWatchdog(ctx, turnID)
	s.emit(protocol.AgentEvent{Kind: "turn.started", TurnID: turnID, Engine: s.effectiveEngineID()})
	if s.driver != nil && s.effectiveEngineID() == protocol.EngineClaude {
		s.driver.todayMessages.Add(1)
	}
	if err := s.writeJSON(map[string]any{
		"type": "user",
		"message": map[string]any{
			"role":    "user",
			"content": buildClaudeUserContent(text, attachments),
		},
	}); err != nil {
		s.watchdog.Stop(nil)
		s.turnMu.Lock()
		if s.activeTurnID == turnID {
			s.activeTurnID = ""
		}
		s.turnMu.Unlock()
		return err
	}
	return nil
}

func (s *claudeSession) AnswerPermission(_ context.Context, requestID string, allow bool) error {
	behavior := "deny"
	if allow {
		behavior = "allow"
	}
	return s.writeJSON(map[string]any{
		"type": "control_response",
		"response": map[string]any{
			"subtype":    "success",
			"request_id": requestID,
			"response": map[string]any{
				"behavior": behavior,
			},
		},
	})
}

func (s *claudeSession) Interrupt(_ context.Context) error {
	if s.proc != nil && s.proc.Cmd() != nil && s.proc.Cmd().Process != nil {
		return s.proc.Cmd().Process.Signal(os.Interrupt)
	}
	return nil
}

func truncateRunes(s string, max int) string {
	if max <= 0 || utf8.RuneCountInString(s) <= max {
		return s
	}
	rs := []rune(s)
	if max == 1 {
		return string(rs[:1])
	}
	return string(rs[:max-1]) + "…"
}

func firstNonEmptyString(input map[string]any, keys ...string) string {
	for _, k := range keys {
		if raw, ok := input[k]; ok {
			if v, ok := raw.(string); ok && strings.TrimSpace(v) != "" {
				return strings.TrimSpace(v)
			}
		}
	}
	return ""
}

func formatClaudeToolSummary(name string, input map[string]any) string {
	cleanName := strings.TrimSpace(name)
	if cleanName == "" {
		cleanName = "Tool"
	}
	if len(input) == 0 {
		return cleanName
	}
	switch cleanName {
	case "Bash":
		if norm := strings.Join(strings.Fields(firstNonEmptyString(input, "command")), " "); norm != "" {
			return cleanName + ": " + truncateRunes(norm, 80)
		}
	case "Read", "Edit", "Write":
		if fp := firstNonEmptyString(input, "file_path", "path"); fp != "" {
			base := path.Base(strings.ReplaceAll(fp, "\\", "/"))
			if base != "" && base != "." && base != "/" {
				return cleanName + ": " + truncateRunes(base, 60)
			}
		}
	case "Glob", "Grep":
		if pat := firstNonEmptyString(input, "pattern"); pat != "" {
			return cleanName + ": " + truncateRunes(strings.Join(strings.Fields(pat), " "), 60)
		}
	case "WebFetch":
		if u := firstNonEmptyString(input, "url"); u != "" {
			return cleanName + ": " + truncateRunes(u, 60)
		}
	case "WebSearch":
		if q := firstNonEmptyString(input, "query"); q != "" {
			return cleanName + ": " + truncateRunes(strings.Join(strings.Fields(q), " "), 60)
		}
	}
	return cleanName
}
