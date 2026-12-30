package driver

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

const (
	apiMaxImageBytes        = 8 << 20 // 8 MiB
	apiMaxScannerTokenBytes = 4 << 20 // 4 MiB SSE line ceiling
	apiTestTimeout          = 15 * time.Second
)

// CapabilityProvider optionally exposes declared capabilities of a driver to the orchestrator.
type CapabilityProvider interface {
	Capabilities() protocol.EngineCapabilities
	DisplayName() string
}

type apiChatImage struct {
	MimeType   string
	DataBase64 string
}

type apiChatMessage struct {
	Role   string // "user" | "assistant"
	Text   string
	Images []apiChatImage
}

// APIEngineDriver implements EngineDriver for OpenAI-compatible and Anthropic-compatible HTTP APIs.
type APIEngineDriver struct {
	cfg config.CustomEngineConfig
}

// NewAPIEngineDriver constructs an EngineDriver backed by a local CustomEngineConfig.
func NewAPIEngineDriver(cfg config.CustomEngineConfig) *APIEngineDriver {
	return &APIEngineDriver{cfg: cfg}
}

func (d *APIEngineDriver) ID() protocol.EngineID {
	return protocol.EngineID(d.cfg.ID)
}

func (d *APIEngineDriver) DisplayName() string {
	if strings.TrimSpace(d.cfg.DisplayName) != "" {
		return d.cfg.DisplayName
	}
	return d.cfg.ID
}

func (d *APIEngineDriver) Capabilities() protocol.EngineCapabilities {
	return protocol.EngineCapabilities{
		SupportsQuota:    false,
		SupportsTools:    d.cfg.ToolsEnabled(),
		SupportsThinking: true,
		SupportsVision:   true,
	}
}

func (d *APIEngineDriver) isReady() (ready bool, accountLabel string) {
	secret, envVar, missing := config.ResolveAPIKey(d.cfg.APIKey)
	if missing {
		return false, "缺少环境变量 $" + envVar
	}
	if !d.cfg.Enabled {
		return false, d.cfg.Model
	}
	if secret == "" && !config.AllowsEmptyAPIKey(d.cfg.Provider, d.cfg.BaseURL) {
		return false, d.cfg.Model
	}
	return true, d.cfg.Model
}

func (d *APIEngineDriver) Detect(_ context.Context) (protocol.EngineStatus, error) {
	ready, label := d.isReady()
	enabled := d.cfg.Enabled
	caps := d.Capabilities()
	var accPtr *string
	if strings.TrimSpace(label) != "" {
		l := label
		accPtr = &l
	}
	return protocol.EngineStatus{
		Engine:        protocol.EngineID(d.cfg.ID),
		Installed:     true,
		LoggedIn:      ready,
		AccountLabel:  accPtr,
		DisplayName:   d.DisplayName(),
		Kind:          d.cfg.Kind,
		Provider:      d.cfg.Provider,
		Model:         d.cfg.Model,
		AccentColor:   d.cfg.AccentColor,
		ContextWindow: d.cfg.ContextWindow,
		Enabled:       &enabled,
		Capabilities:  &caps,
		Source:        d.cfg.Source,
	}, nil
}

func (d *APIEngineDriver) Quota(_ context.Context) (*protocol.EngineQuota, error) {
	ready, label := d.isReady()
	var accPtr *string
	if strings.TrimSpace(label) != "" {
		l := label
		accPtr = &l
	}
	plan := protocolDisplayLabel(d.cfg.Kind)
	return &protocol.EngineQuota{
		Engine:       protocol.EngineID(d.cfg.ID),
		LoggedIn:     ready,
		AccountLabel: accPtr,
		PlanLabel:    &plan,
		Buckets:      []protocol.QuotaBucket{},
	}, nil
}

func protocolDisplayLabel(kind protocol.EngineKind) string {
	if kind == protocol.EngineKindAPIAnthropic {
		return "Anthropic API"
	}
	return "OpenAI API"
}

func (d *APIEngineDriver) OpenSession(_ context.Context, opts SessionOptions) (EngineSession, error) {
	if !d.cfg.Enabled {
		return nil, fmt.Errorf("引擎「%s」已停用，请先在模型与引擎管理中启用", d.DisplayName())
	}
	secret, envVar, missing := config.ResolveAPIKey(d.cfg.APIKey)
	if missing {
		return nil, fmt.Errorf("缺少本机环境变量 $%s，请配置后重试", envVar)
	}
	if secret == "" && !config.AllowsEmptyAPIKey(d.cfg.Provider, d.cfg.BaseURL) {
		return nil, fmt.Errorf("引擎「%s」未配置 API Key", d.DisplayName())
	}

	var sysParts []string
	if s := strings.TrimSpace(opts.SystemAppend); s != "" {
		sysParts = append(sysParts, s)
	}
	if b := strings.TrimSpace(opts.BootstrapCtx); b != "" {
		sysParts = append(sysParts, b)
	}
	if d.cfg.ToolsEnabled() {
		if toolHint := buildAPIToolsSystemInstruction(opts); toolHint != "" {
			sysParts = append(sysParts, toolHint)
		}
	}
	baseCtx, baseCancel := context.WithCancel(context.Background())
	return &apiSession{
		cfg:          d.cfg,
		opts:         opts,
		secret:       secret,
		systemPrompt: strings.Join(sysParts, "\n\n"),
		client:       newAPIHTTPClient(d.cfg.BaseURL, 0),
		events:       make(chan protocol.AgentEvent, 256),
		baseCtx:      baseCtx,
		baseCancel:   baseCancel,
		pendingPerms: map[string]chan bool{},
		alive:        true,
	}, nil
}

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

	go func() {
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

		var replyText string
		var inTok, outTok, totalTok int
		var err error

		replyText, inTok, outTok, totalTok, err = s.runTurnLoop(turnCtx, turnID, snapshot)

		if err != nil {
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
			return
		}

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
	}()
	return nil
}

const apiToolsDegradedNotice = "当前模型不支持工具调用，已自动切换为纯对话模式，对话将继续；你也可在引擎设置中关闭「本机工作区工具」。"

func (s *apiSession) runTurnLoop(ctx context.Context, turnID string, snapshot []apiChatMessage) (string, int, int, int, error) {
	isAnthropic := s.cfg.Kind == protocol.EngineKindAPIAnthropic
	buildActiveTools := func() ([]map[string]any, []map[string]any) {
		s.mu.Lock()
		activeUseTools := s.cfg.ToolsEnabled() && !s.toolsDegraded
		s.mu.Unlock()
		if !activeUseTools {
			return nil, nil
		}
		perm := s.opts.Permission
		if perm == "" {
			perm = protocol.PermissionAuto
		}
		hasRelay := s.opts.RelayListTargets != nil && s.opts.RelaySendMessage != nil
		hasWorkflow := s.opts.WorkflowUpdate != nil
		hasAdmin := s.opts.AdminAuthorized != nil && s.opts.AdminAuthorized() && s.opts.AdminListResources != nil && s.opts.AdminApplyPlan != nil
		defs := filterSessionToolDefs(s.opts, builtinAPIToolDefs(perm, hasRelay, hasWorkflow, hasAdmin))
		if len(defs) == 0 {
			return nil, nil
		}
		if isAnthropic {
			return nil, anthropicToolsPayload(defs)
		}
		return openAIToolsPayload(defs), nil
	}

	var workingMsgs []map[string]any
	if isAnthropic {
		workingMsgs = buildAnthropicMessages(snapshot)
	} else {
		workingMsgs = buildOpenAIMessages(s.systemPrompt, snapshot)
	}

	var replyBuf strings.Builder
	var lastInTok, totalOutTok, lastTotalTok int
	toolSteps := 0
	finalWrapUp := false

	for {
		if ctx.Err() != nil {
			return replyBuf.String(), lastInTok, totalOutTok, lastTotalTok, ctx.Err()
		}

		var activeOpenAITools, activeAnthropicTools []map[string]any
		if !finalWrapUp {
			activeOpenAITools, activeAnthropicTools = buildActiveTools()
		}

		var step apiStepResult
		if isAnthropic {
			step = s.streamAnthropicStep(ctx, turnID, workingMsgs, activeAnthropicTools)
		} else {
			step = s.streamOpenAIStep(ctx, turnID, workingMsgs, activeOpenAITools)
		}

		// Automatic degradation on explicit HTTP 400/422 tools-unsupported responses.
		if step.Err != nil && (len(activeOpenAITools) > 0 || len(activeAnthropicTools) > 0) && isToolsUnsupportedError(step.HTTPStatus, step.RawErrBody) {
			shouldNotice := false
			s.mu.Lock()
			s.toolsDegraded = true
			if !s.degradeNoticed {
				s.degradeNoticed = true
				shouldNotice = true
			}
			s.mu.Unlock()
			if shouldNotice {
				s.emit(protocol.AgentEvent{
					Kind:    "system.notice",
					TurnID:  turnID,
					Engine:  protocol.EngineID(s.cfg.ID),
					Message: apiToolsDegradedNotice,
				})
			}
			continue
		}

		if step.Err != nil {
			if codedErr, ok := parseCloudQuotaHTTP402(step.HTTPStatus, step.RawErrBody); ok {
				return replyBuf.String(), lastInTok, totalOutTok, lastTotalTok, codedErr
			}
			return replyBuf.String(), lastInTok, totalOutTok, lastTotalTok, step.Err
		}

		if step.InputTokens > 0 {
			lastInTok = step.InputTokens
		}
		if step.OutputTokens > 0 {
			totalOutTok += step.OutputTokens
		}
		if step.TotalTokens > 0 {
			lastTotalTok = step.TotalTokens
		} else if step.InputTokens > 0 || step.OutputTokens > 0 {
			lastTotalTok = step.InputTokens + step.OutputTokens
		}
		if step.Text != "" {
			replyBuf.WriteString(step.Text)
		}

		if len(step.ToolCalls) == 0 || finalWrapUp {
			return replyBuf.String(), lastInTok, totalOutTok, lastTotalTok, nil
		}

		toolSteps++
		reachedStepLimit := toolSteps >= apiMaxToolSteps

		if isAnthropic {
			assistantBlocks := make([]map[string]any, 0, len(step.ToolCalls)+1)
			if strings.TrimSpace(step.Text) != "" {
				assistantBlocks = append(assistantBlocks, map[string]any{
					"type": "text",
					"text": step.Text,
				})
			}
			for _, tc := range step.ToolCalls {
				inputObj := map[string]any{}
				if err := json.Unmarshal([]byte(tc.Arguments), &inputObj); err != nil || inputObj == nil {
					inputObj = map[string]any{}
				}
				assistantBlocks = append(assistantBlocks, map[string]any{
					"type":  "tool_use",
					"id":    tc.ID,
					"name":  tc.Name,
					"input": inputObj,
				})
			}
			workingMsgs = append(workingMsgs, map[string]any{
				"role":    "assistant",
				"content": assistantBlocks,
			})

			// Anthropic requires ALL tool_result blocks for this assistant turn in a SINGLE user message.
			resultBlocks := make([]map[string]any, 0, len(step.ToolCalls)+1)
			for _, tc := range step.ToolCalls {
				if ctx.Err() != nil {
					return replyBuf.String(), lastInTok, totalOutTok, lastTotalTok, ctx.Err()
				}
				out, ok := s.executeToolCall(ctx, turnID, tc)
				if ctx.Err() != nil {
					return replyBuf.String(), lastInTok, totalOutTok, lastTotalTok, ctx.Err()
				}
				block := map[string]any{
					"type":        "tool_result",
					"tool_use_id": tc.ID,
					"content":     out,
				}
				if !ok {
					block["is_error"] = true
				}
				resultBlocks = append(resultBlocks, block)
			}
			if reachedStepLimit {
				resultBlocks = append(resultBlocks, map[string]any{
					"type": "text",
					"text": fmt.Sprintf("[System: Maximum tool calling limit (%d steps) reached. Summarize your findings and answer the user directly without calling any more tools.]", apiMaxToolSteps),
				})
				finalWrapUp = true
			}
			workingMsgs = append(workingMsgs, map[string]any{
				"role":    "user",
				"content": resultBlocks,
			})
		} else {
			tcPayload := make([]map[string]any, 0, len(step.ToolCalls))
			for _, tc := range step.ToolCalls {
				tcPayload = append(tcPayload, map[string]any{
					"id":   tc.ID,
					"type": "function",
					"function": map[string]any{
						"name":      tc.Name,
						"arguments": tc.Arguments,
					},
				})
			}
			assistantMsg := map[string]any{
				"role":       "assistant",
				"tool_calls": tcPayload,
			}
			if step.Text != "" {
				assistantMsg["content"] = step.Text
			} else {
				assistantMsg["content"] = nil
			}
			workingMsgs = append(workingMsgs, assistantMsg)

			for _, tc := range step.ToolCalls {
				if ctx.Err() != nil {
					return replyBuf.String(), lastInTok, totalOutTok, lastTotalTok, ctx.Err()
				}
				out, _ := s.executeToolCall(ctx, turnID, tc)
				if ctx.Err() != nil {
					return replyBuf.String(), lastInTok, totalOutTok, lastTotalTok, ctx.Err()
				}
				workingMsgs = append(workingMsgs, map[string]any{
					"role":         "tool",
					"tool_call_id": tc.ID,
					"name":         tc.Name,
					"content":      out,
				})
			}
			if reachedStepLimit {
				workingMsgs = append(workingMsgs, map[string]any{
					"role":    "user",
					"content": fmt.Sprintf("[System: Maximum tool calling limit (%d steps) reached. Summarize your findings and answer the user directly without calling any more tools.]", apiMaxToolSteps),
				})
				finalWrapUp = true
			}
		}
	}
}

func (s *apiSession) historyBudget() int {
	window := s.cfg.ContextWindow
	if window <= 0 {
		window = config.DefaultContextWindowForProvider(s.cfg.Provider)
	}
	budget := int(float64(window) * 0.85)
	if budget < 4096 {
		budget = 4096
	}
	return budget
}

func (s *apiSession) trimHistoryLocked() {
	s.history = trimAPIChatHistory(s.systemPrompt, s.history, s.historyBudget(), 2)
}

// trimAPIChatHistory trims oldest turns to stay within the token budget while
// preserving the strict user/assistant alternation and leading-user invariant
// required by Anthropic Messages API.
func trimAPIChatHistory(systemPrompt string, msgs []apiChatMessage, budget int, minKeep int) []apiChatMessage {
	if len(msgs) == 0 {
		return nil
	}
	out := make([]apiChatMessage, len(msgs))
	copy(out, msgs)
	if minKeep < 1 {
		minKeep = 1
	}
	for len(out) > minKeep && estimateConversationTokens(systemPrompt, out, "") > budget {
		if len(out) >= minKeep+2 && out[0].Role == "user" && out[1].Role == "assistant" {
			out = out[2:]
		} else {
			out = out[1:]
		}
	}
	for len(out) > 0 && out[0].Role != "user" {
		out = out[1:]
	}
	return out
}

func buildAPIUserMessage(text string, attachments []PromptAttachment) apiChatMessage {
	msg := apiChatMessage{Role: "user", Text: text}
	var nonImageNotes []string
	for _, att := range attachments {
		mime := strings.ToLower(strings.TrimSpace(att.MimeType))
		if strings.HasPrefix(mime, "image/") {
			b64 := strings.TrimSpace(att.DataBase64)
			if b64 == "" && strings.TrimSpace(att.Path) != "" {
				if raw, err := os.ReadFile(att.Path); err == nil && len(raw) > 0 && len(raw) <= apiMaxImageBytes {
					b64 = base64.StdEncoding.EncodeToString(raw)
				}
			}
			if b64 != "" {
				msg.Images = append(msg.Images, apiChatImage{
					MimeType:   mime,
					DataBase64: b64,
				})
				continue
			}
		}
		if strings.TrimSpace(att.Name) != "" {
			nonImageNotes = append(nonImageNotes, fmt.Sprintf("[Attachment: %s (%s)]", att.Name, att.Path))
		}
	}
	if len(nonImageNotes) > 0 {
		noteBlock := strings.Join(nonImageNotes, "\n")
		if strings.TrimSpace(msg.Text) != "" {
			msg.Text = msg.Text + "\n\n" + noteBlock
		} else {
			msg.Text = noteBlock
		}
	}
	return msg
}

func estimateTextTokens(s string) int {
	if s == "" {
		return 0
	}
	runes := utf8.RuneCountInString(s)
	// Conservative approximation for mixed Chinese/English text (~2.2 runes per token).
	tok := (runes*10 + 21) / 22
	if tok < 1 {
		tok = 1
	}
	return tok
}

func estimateConversationTokens(systemPrompt string, history []apiChatMessage, reply string) int {
	total := estimateTextTokens(systemPrompt) + estimateTextTokens(reply)
	for _, m := range history {
		total += 6 + estimateTextTokens(m.Text) + len(m.Images)*512
	}
	return total
}

// TestAPIEngine performs a lightweight real request (15s timeout) to verify key & model reachability.
func TestAPIEngine(ctx context.Context, cfg config.CustomEngineConfig) (int64, error) {
	if err := config.ValidateCustomEngineConfig(&cfg); err != nil {
		return 0, err
	}
	secret, envVar, missing := config.ResolveAPIKey(cfg.APIKey)
	if missing {
		return 0, fmt.Errorf("本机环境变量 $%s 未设置", envVar)
	}
	testCtx, cancel := context.WithTimeout(ctx, apiTestTimeout)
	defer cancel()

	client := newAPIHTTPClient(cfg.BaseURL, apiTestTimeout)
	start := time.Now()
	var err error
	switch cfg.Kind {
	case protocol.EngineKindAPIAnthropic:
		err = testAnthropicEngine(testCtx, client, cfg, secret)
	default:
		err = testOpenAIEngine(testCtx, client, cfg, secret)
	}
	latencyMs := time.Since(start).Milliseconds()
	if err != nil {
		return latencyMs, fmt.Errorf("%s", config.SanitizeSecret(err.Error(), secret, cfg.APIKey))
	}
	return latencyMs, nil
}

// newAPIHTTPClient builds an HTTP client that honors macOS system proxies for remote endpoints
// while explicitly bypassing proxies for localhost / 127.0.0.1 / ::1 (protecting Ollama).
func newAPIHTTPClient(targetURL string, totalTimeout time.Duration) *http.Client {
	dialer := &net.Dialer{
		Timeout:   15 * time.Second,
		KeepAlive: 30 * time.Second,
	}
	tr := &http.Transport{
		DialContext:           dialer.DialContext,
		TLSHandshakeTimeout:   15 * time.Second,
		ResponseHeaderTimeout: 60 * time.Second,
		IdleConnTimeout:       90 * time.Second,
	}
	if config.IsLocalhostURL(targetURL) {
		tr.Proxy = nil
	} else {
		tr.Proxy = resolveAPIProxyFunc()
	}
	if totalTimeout > 0 && totalTimeout < tr.ResponseHeaderTimeout {
		tr.ResponseHeaderTimeout = totalTimeout
	}
	return &http.Client{
		Transport: tr,
		Timeout:   totalTimeout,
	}
}

func resolveAPIProxyFunc() func(*http.Request) (*url.URL, error) {
	if hasProxyEnv(os.Environ()) || runtime.GOOS != "darwin" {
		return http.ProxyFromEnvironment
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "scutil", "--proxy").Output()
	if err != nil || len(out) == 0 {
		return http.ProxyFromEnvironment
	}
	extra := parseMacOSProxy(string(out))
	var httpProxy, httpsProxy *url.URL
	for _, kv := range extra {
		if strings.HasPrefix(kv, "HTTP_PROXY=") {
			httpProxy, _ = url.Parse(strings.TrimPrefix(kv, "HTTP_PROXY="))
		} else if strings.HasPrefix(kv, "HTTPS_PROXY=") {
			httpsProxy, _ = url.Parse(strings.TrimPrefix(kv, "HTTPS_PROXY="))
		}
	}
	if httpProxy == nil && httpsProxy == nil {
		return http.ProxyFromEnvironment
	}
	return func(req *http.Request) (*url.URL, error) {
		if req != nil && req.URL != nil && config.IsLocalhostURL(req.URL.String()) {
			return nil, nil
		}
		if req != nil && req.URL != nil && req.URL.Scheme == "http" && httpProxy != nil {
			return httpProxy, nil
		}
		if httpsProxy != nil {
			return httpsProxy, nil
		}
		return httpProxy, nil
	}
}

func formatAPIHTTPError(status int, bodySnippet string, secrets ...string) error {
	clean := strings.TrimSpace(config.SanitizeSecret(bodySnippet, secrets...))
	if len(clean) > 220 {
		clean = clean[:220] + "…"
	}
	switch status {
	case http.StatusUnauthorized, http.StatusForbidden:
		if clean != "" {
			return fmt.Errorf("鉴权失败（HTTP %d，请检查 API Key）：%s", status, clean)
		}
		return fmt.Errorf("鉴权失败（HTTP %d，请检查 API Key 是否有效）", status)
	case http.StatusNotFound:
		if clean != "" {
			return fmt.Errorf("接口地址或模型不存在（HTTP 404）：%s", clean)
		}
		return fmt.Errorf("接口地址或模型不存在（HTTP 404），请检查 Base URL 与模型名")
	case http.StatusTooManyRequests:
		if clean != "" {
			return fmt.Errorf("请求频率受限或额度不足（HTTP 429）：%s", clean)
		}
		return fmt.Errorf("请求频率受限或额度不足（HTTP 429）")
	default:
		if clean != "" {
			return fmt.Errorf("接口返回 HTTP %d：%s", status, clean)
		}
		return fmt.Errorf("接口返回 HTTP %d", status)
	}
}
