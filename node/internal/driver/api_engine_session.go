package driver

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

type apiSession struct {
	mu             sync.Mutex
	turnMu         sync.Mutex
	permMu         sync.Mutex
	cfg            config.CustomEngineConfig
	opts           SessionOptions
	secret         string
	systemPrompt   string
	history        []apiChatMessage
	client         *http.Client
	events         chan protocol.AgentEvent
	baseCtx        context.Context
	baseCancel     context.CancelFunc
	turnCancel     context.CancelFunc
	pendingPerms   map[string]chan bool
	spillDir       string
	toolsDegraded  bool
	degradeNoticed bool
	alive          bool
	closed         bool
	wg             sync.WaitGroup
}

// NativeID returns empty string so restarts, interrupts, and engine switches
// always re-bootstrap fresh 3-layer Anti-Amnesia context without duplication.
func (s *apiSession) NativeID() string {
	return ""
}

func (s *apiSession) Alive() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.alive && !s.closed
}

func (s *apiSession) Events() <-chan protocol.AgentEvent {
	return s.events
}

func (s *apiSession) AnswerPermission(_ context.Context, requestID string, allow bool) error {
	s.permMu.Lock()
	ch, ok := s.pendingPerms[requestID]
	s.permMu.Unlock()
	if !ok {
		return fmt.Errorf("permission request %s not pending", requestID)
	}
	select {
	case ch <- allow:
	default:
	}
	return nil
}

func (s *apiSession) Interrupt(_ context.Context) error {
	s.mu.Lock()
	cancel := s.turnCancel
	s.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	return nil
}

func (s *apiSession) Close() error {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return nil
	}
	s.closed = true
	s.alive = false
	cancelTurn := s.turnCancel
	cancelBase := s.baseCancel
	s.mu.Unlock()

	if cancelTurn != nil {
		cancelTurn()
	}
	if cancelBase != nil {
		cancelBase()
	}
	s.wg.Wait()
	s.cleanupSpillDir()
	close(s.events)
	return nil
}

func (s *apiSession) emit(ev protocol.AgentEvent) {
	s.mu.Lock()
	closed := s.closed
	s.mu.Unlock()
	if closed {
		return
	}
	select {
	case s.events <- ev:
	case <-s.baseCtx.Done():
	}
}

func (s *apiSession) SendPrompt(_ context.Context, text string, attachments ...PromptAttachment) error {
	s.mu.Lock()
	if s.closed || !s.alive {
		s.mu.Unlock()
		return fmt.Errorf("api session closed")
	}
	s.wg.Add(1)
	s.mu.Unlock()

	userMsg := buildAPIUserMessage(text, attachments)
	turnID := fmt.Sprintf("api_%d", time.Now().UnixNano())
	go s.runPromptTurn(turnID, userMsg)
	return nil
}

func (s *apiSession) runPromptTurn(turnID string, userMsg apiChatMessage) {
	defer s.wg.Done()
	s.turnMu.Lock()
	defer s.turnMu.Unlock()

	turnCtx, cancel := context.WithCancel(s.baseCtx)
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		cancel()
		return
	}
	s.turnCancel = cancel
	candidate := make([]apiChatMessage, 0, len(s.history)+1)
	candidate = append(candidate, s.history...)
	candidate = append(candidate, userMsg)
	snapshot := trimAPIChatHistory(s.systemPrompt, candidate, s.historyBudget(), 1)
	s.mu.Unlock()

	defer func() {
		cancel()
		s.mu.Lock()
		s.turnCancel = nil
		s.mu.Unlock()
	}()

	s.emit(protocol.AgentEvent{
		Kind:   "turn.started",
		TurnID: turnID,
		Engine: protocol.EngineID(s.cfg.ID),
	})

	replyText, inTok, outTok, totalTok, err := s.runTurnLoop(turnCtx, turnID, snapshot)
	if err != nil {
		s.emitTurnError(turnCtx, turnID, err)
		return
	}
	s.emitTurnSuccess(turnID, userMsg, snapshot, replyText, inTok, outTok, totalTok)
}

func (s *apiSession) emitTurnError(turnCtx context.Context, turnID string, err error) {
	if turnCtx.Err() != nil {
		s.emit(protocol.AgentEvent{
			Kind:   "turn.completed",
			TurnID: turnID,
			Engine: protocol.EngineID(s.cfg.ID),
			Status: "interrupted",
		})
		return
	}
	safeMsg := config.SanitizeSecret(err.Error(), s.secret, s.cfg.APIKey)
	errCode := "api_error"
	if coded, ok := extractAPICodedError(err); ok {
		errCode = coded
	}
	s.emit(protocol.AgentEvent{
		Kind:    "error",
		TurnID:  turnID,
		Engine:  protocol.EngineID(s.cfg.ID),
		Code:    errCode,
		Message: safeMsg,
	})
	s.emit(protocol.AgentEvent{
		Kind:   "turn.completed",
		TurnID: turnID,
		Engine: protocol.EngineID(s.cfg.ID),
		Status: "failed",
	})
}

func (s *apiSession) emitTurnSuccess(turnID string, userMsg apiChatMessage, snapshot []apiChatMessage, replyText string, inTok, outTok, totalTok int) {
	if strings.TrimSpace(replyText) != "" {
		s.mu.Lock()
		s.history = append(s.history, userMsg, apiChatMessage{Role: "assistant", Text: replyText})
		s.trimHistoryLocked()
		s.mu.Unlock()
	}

	ctxTokens := totalTok
	if ctxTokens <= 0 {
		ctxTokens = inTok + outTok
	}
	if ctxTokens <= 0 {
		ctxTokens = estimateConversationTokens(s.systemPrompt, snapshot, replyText)
	}
	ctxWindow := s.cfg.ContextWindow
	if ctxWindow <= 0 {
		ctxWindow = config.DefaultContextWindowForProvider(s.cfg.Provider)
	}
	s.emit(protocol.AgentEvent{
		Kind:          "usage.updated",
		TurnID:        turnID,
		Engine:        protocol.EngineID(s.cfg.ID),
		InputTokens:   inTok,
		OutputTokens:  outTok,
		ContextTokens: ctxTokens,
		ContextWindow: ctxWindow,
	})
	s.emit(protocol.AgentEvent{
		Kind:         "turn.completed",
		TurnID:       turnID,
		Engine:       protocol.EngineID(s.cfg.ID),
		Status:       "completed",
		InputTokens:  inTok,
		OutputTokens: outTok,
	})
}
