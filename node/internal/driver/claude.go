package driver

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

type ClaudeDriver struct {
	todayMessages atomic.Int64
	probeMu       sync.Mutex
	lastStatus    *protocol.EngineStatus
}

func NewClaudeDriver() *ClaudeDriver { return &ClaudeDriver{} }

func (d *ClaudeDriver) ID() protocol.EngineID { return protocol.EngineClaude }

func findClaudeBinary() string {
	return findClaudeBinaryWithEnv(defaultCLILookupEnv())
}

func findClaudeBinaryWithEnv(env cliLookupEnv) string {
	var unixCands []string
	if env.homeDir != "" {
		unixCands = append(unixCands, filepath.Join(env.homeDir, ".local", "bin", "claude"))
	}
	unixCands = append(unixCands, "/usr/local/bin/claude", "/opt/homebrew/bin/claude")

	var winExtraDirs []string
	if localAppData := env.envVal("LOCALAPPDATA"); localAppData != "" {
		winExtraDirs = append(winExtraDirs,
			filepath.Join(localAppData, "Programs", "claude"),
			filepath.Join(localAppData, "AnthropicClaude"),
			filepath.Join(localAppData, "Claude"),
		)
	}

	return findCLIBinaryWithEnv(env, "claude", unixCands, winExtraDirs, func(e cliLookupEnv) string {
		if e.goos == "windows" {
			localAppData := e.envVal("LOCALAPPDATA")
			if localAppData == "" {
				return ""
			}
			return e.newestGlobFile(
				filepath.Join(localAppData, "AnthropicClaude", "app-*", "*", "claude.exe"),
				filepath.Join(localAppData, "AnthropicClaude", "app-*", "claude.exe"),
				filepath.Join(localAppData, "Claude", "claude-code", "*", "*", "claude.exe"),
			)
		}
		if e.homeDir == "" {
			return ""
		}
		// Auto-locate Claude Code bundled inside Claude Desktop on macOS
		base := filepath.Join(e.homeDir, "Library", "Application Support", "Claude", "claude-code")
		return e.newestGlobFile(filepath.Join(base, "*", "*", "claude.app", "Contents", "MacOS", "claude"))
	})
}

func (d *ClaudeDriver) Detect(ctx context.Context) (protocol.EngineStatus, error) {
	bin := findClaudeBinary()
	st := protocol.EngineStatus{Engine: protocol.EngineClaude}
	if bin == "" {
		return st, nil
	}
	d.probeMu.Lock()
	defer d.probeMu.Unlock()

	st.Installed = true
	st.BinPath = &bin
	pctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	if out, err := exec.CommandContext(pctx, bin, "--version").CombinedOutput(); err == nil {
		v := strings.TrimSpace(string(out))
		st.Version = &v
	}
	out, err := exec.CommandContext(pctx, bin, "auth", "status").Output()
	if err == nil {
		var authSt struct {
			LoggedIn   bool   `json:"loggedIn"`
			Email      string `json:"email"`
			AuthMethod string `json:"authMethod"`
		}
		if json.Unmarshal(out, &authSt) == nil {
			st.LoggedIn = authSt.LoggedIn
			if authSt.Email != "" {
				st.AccountLabel = &authSt.Email
			} else if authSt.LoggedIn && authSt.AuthMethod != "" {
				st.AccountLabel = &authSt.AuthMethod
			}
			cp := st
			d.lastStatus = &cp
			return st, nil
		}
	}
	if d.lastStatus != nil {
		return *d.lastStatus, nil
	}
	return st, nil
}

func (d *ClaudeDriver) Quota(ctx context.Context) (*protocol.EngineQuota, error) {
	st, _ := d.Detect(ctx)
	plan := "Claude"
	q := &protocol.EngineQuota{
		Engine:        protocol.EngineClaude,
		LoggedIn:      st.LoggedIn,
		AccountLabel:  st.AccountLabel,
		PlanLabel:     &plan,
		TodayMessages: int(d.todayMessages.Load()),
		Buckets:       []protocol.QuotaBucket{},
	}
	if st.LoggedIn {
		// Claude CLI does not expose remaining subscription percentage yet; mark estimated.
		est := float64(d.todayMessages.Load())
		if est > 95 {
			est = 95
		}
		q.Buckets = append(q.Buckets, protocol.QuotaBucket{
			Window:      "daily",
			UsedPercent: est,
			Estimated:   true,
		})
	}
	return q, nil
}

func (d *ClaudeDriver) ProbeProfile(ctx context.Context, envOverrides map[string]string) (*protocol.EngineQuota, error) {
	if len(envOverrides) == 0 {
		return d.Quota(ctx)
	}
	bin := findClaudeBinary()
	plan := "Claude"
	q := &protocol.EngineQuota{
		Engine:    protocol.EngineClaude,
		LoggedIn:  false,
		PlanLabel: &plan,
		Buckets:   []protocol.QuotaBucket{},
	}
	if bin == "" {
		return q, nil
	}
	pctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(pctx, bin, "auth", "status")
	cmd.Env = BuildEngineEnvWithOverrides(envOverrides)
	out, err := cmd.Output()
	if err != nil {
		return q, nil
	}
	var authSt struct {
		LoggedIn   bool   `json:"loggedIn"`
		Email      string `json:"email"`
		AuthMethod string `json:"authMethod"`
	}
	if json.Unmarshal(out, &authSt) == nil && authSt.LoggedIn {
		q.LoggedIn = true
		if authSt.Email != "" {
			q.AccountLabel = &authSt.Email
		} else if authSt.AuthMethod != "" {
			q.AccountLabel = &authSt.AuthMethod
		}
		q.Buckets = append(q.Buckets, protocol.QuotaBucket{
			Window:      "daily",
			UsedPercent: 0,
			Estimated:   true,
		})
	}
	return q, nil
}

type claudeSession struct {
	driver                     *ClaudeDriver
	engineID                   protocol.EngineID
	redactSecrets              []string
	cmd                        *exec.Cmd
	stdin                      io.WriteCloser
	stdinMu                    sync.Mutex
	events                     chan protocol.AgentEvent
	eventsMu                   sync.RWMutex
	eventsClosed               bool
	turnMu                     sync.Mutex
	activeTurnID               string
	sessionID                  string
	bootstrap                  string
	usedBoot                   bool
	stderrBuf                  *boundedTailBuffer
	mcpConfigPath              string
	watchdogCfg                TurnWatchdogConfig
	watchdog                   sessionWatchdogSlot
	lastContextWindow          atomic.Int64
	lastAssistantContextTokens atomic.Int64
	lastAssistantInputTokens   atomic.Int64
	lastAssistantOutputTokens  atomic.Int64
	done                       chan struct{}
	closed                     sync.Once
}

func (d *ClaudeDriver) OpenSession(_ context.Context, opts SessionOptions) (EngineSession, error) {
	bin := findClaudeBinary()
	if bin == "" {
		return nil, fmt.Errorf("claude binary not found")
	}
	args := []string{
		"--print",
		"--verbose",
		"--input-format", "stream-json",
		"--output-format", "stream-json",
	}
	switch opts.Permission {
	case protocol.PermissionAuto:
		args = append(args, "--permission-mode", "bypassPermissions")
	case protocol.PermissionReadOnly:
		args = append(args, "--permission-mode", "plan")
	default:
		args = append(args, "--permission-mode", "default")
	}
	if opts.IsolatedServer {
		// Isolated one-shot genesis/synthesis sessions must never execute tools,
		// spawn external MCP servers, or pollute the user's Claude session history.
		args = append(args, "--tools", "", "--no-session-persistence")
		if len(opts.MCPServers) == 0 {
			args = append(args, "--strict-mcp-config")
		}
	}
	if opts.ResumeID != "" {
		args = append(args, "--resume", opts.ResumeID)
	}
	if strings.TrimSpace(opts.SystemAppend) != "" {
		args = append(args, "--append-system-prompt", opts.SystemAppend)
	}
	for _, dir := range opts.ExtraDirs {
		if strings.TrimSpace(dir) != "" {
			args = append(args, "--add-dir", dir)
		}
	}
	mcpCfgPath := writeClaudeMCPConfig(opts.MCPServers)
	if mcpCfgPath != "" {
		args = append(args, "--mcp-config", mcpCfgPath)
	}
	cleanupMCP := func() {
		if mcpCfgPath != "" {
			_ = os.Remove(mcpCfgPath)
		}
	}
	cmd := exec.Command(bin, args...)
	cmd.Env = BuildEngineEnvWithOverrides(opts.EnvOverrides)
	if opts.WorkspacePath != "" {
		cmd.Dir = opts.WorkspacePath
	}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		cleanupMCP()
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		cleanupMCP()
		return nil, err
	}
	stderrBuf := newBoundedTailBuffer(4096)
	engineID := opts.EngineIDOverride
	if engineID == "" {
		engineID = protocol.EngineClaude
	}
	s := &claudeSession{
		driver:        d,
		engineID:      engineID,
		redactSecrets: append([]string(nil), opts.RedactSecrets...),
		cmd:           cmd,
		stdin:         stdin,
		events:        make(chan protocol.AgentEvent, 128),
		done:          make(chan struct{}),
		sessionID:     opts.ResumeID,
		bootstrap:     opts.BootstrapCtx,
		usedBoot:      opts.ResumeID != "",
		stderrBuf:     stderrBuf,
		mcpConfigPath: mcpCfgPath,
		watchdogCfg:   resolveWatchdogConfig(opts.TurnWatchdog),
	}
	cmd.Stderr = &heartbeatWriter{dst: stderrBuf, onBeat: s.watchdog.Beat}
	if err := cmd.Start(); err != nil {
		cleanupMCP()
		return nil, err
	}
	go s.readLoop(stdout)
	return s, nil
}

// NewClaudePipeSession creates a claudeSession backed by caller-provided pipes.
// Used by offline unit and orchestrator queue regression tests without invoking the claude binary.
func NewClaudePipeSession(d *ClaudeDriver, stdin io.WriteCloser, stdout io.Reader, opts SessionOptions) EngineSession {
	if d == nil {
		d = NewClaudeDriver()
	}
	engineID := opts.EngineIDOverride
	if engineID == "" {
		engineID = protocol.EngineClaude
	}
	s := &claudeSession{
		driver:        d,
		engineID:      engineID,
		redactSecrets: append([]string(nil), opts.RedactSecrets...),
		stdin:         stdin,
		events:      make(chan protocol.AgentEvent, 128),
		done:        make(chan struct{}),
		sessionID:   opts.ResumeID,
		bootstrap:   opts.BootstrapCtx,
		usedBoot:    opts.ResumeID != "",
		watchdogCfg: resolveWatchdogConfig(opts.TurnWatchdog),
	}
	go s.readLoop(stdout)
	return s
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

func formatClaudeToolSummary(name string, input map[string]any) string {
	cleanName := strings.TrimSpace(name)
	if cleanName == "" {
		cleanName = "Tool"
	}
	if len(input) == 0 {
		return cleanName
	}
	strVal := func(keys ...string) string {
		for _, k := range keys {
			if raw, ok := input[k]; ok {
				if v, ok := raw.(string); ok && strings.TrimSpace(v) != "" {
					return strings.TrimSpace(v)
				}
			}
		}
		return ""
	}
	switch cleanName {
	case "Bash":
		if cmd := strVal("command"); cmd != "" {
			norm := strings.Join(strings.Fields(cmd), " ")
			if norm != "" {
				return cleanName + ": " + truncateRunes(norm, 80)
			}
		}
	case "Read", "Edit", "Write":
		if fp := strVal("file_path", "path"); fp != "" {
			base := path.Base(strings.ReplaceAll(fp, "\\", "/"))
			if base != "" && base != "." && base != "/" {
				return cleanName + ": " + truncateRunes(base, 60)
			}
		}
	case "Glob", "Grep":
		if pat := strVal("pattern"); pat != "" {
			return cleanName + ": " + truncateRunes(strings.Join(strings.Fields(pat), " "), 60)
		}
	case "WebFetch":
		if u := strVal("url"); u != "" {
			return cleanName + ": " + truncateRunes(u, 60)
		}
	case "WebSearch":
		if q := strVal("query"); q != "" {
			return cleanName + ": " + truncateRunes(strings.Join(strings.Fields(q), " "), 60)
		}
	}
	return cleanName
}

func (s *claudeSession) writeJSON(v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	s.stdinMu.Lock()
	defer s.stdinMu.Unlock()
	_, err = s.stdin.Write(append(b, '\n'))
	return err
}

func (s *claudeSession) closeEvents() {
	s.eventsMu.Lock()
	if !s.eventsClosed {
		s.eventsClosed = true
		close(s.events)
	}
	s.eventsMu.Unlock()
}

func (s *claudeSession) Alive() bool {
	s.eventsMu.RLock()
	alive := !s.eventsClosed
	s.eventsMu.RUnlock()
	return alive
}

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

func resolveClaudeContextWindow(modelUsage map[string]claudeModelUsage) int {
	win := 0
	for _, mu := range modelUsage {
		w := mu.ContextWindow
		if w == 0 {
			w = mu.ContextWindowSnake
		}
		if w > win {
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
	defer s.closeEvents()
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 64*1024), 4*1024*1024)
	for sc.Scan() {
		s.watchdog.Beat()
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		var ev struct {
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
					Input     map[string]any `json:"input"`
					ToolUseID string         `json:"tool_use_id"`
					IsError   bool           `json:"is_error"`
					Source    *struct {
						Type      string `json:"type"`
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
		if json.Unmarshal([]byte(line), &ev) != nil {
			continue
		}
		if ev.SessionID != "" {
			s.turnMu.Lock()
			s.sessionID = ev.SessionID
			s.turnMu.Unlock()
		}
		switch ev.Type {
		case "system":
			if strings.Contains(strings.ToLower(ev.Subtype), "compact") {
				s.emit(protocol.AgentEvent{
					Kind:      "context.compacted",
					Engine:    s.effectiveEngineID(),
					Compacted: true,
					Summary:   "Claude Code triggered native compaction",
				})
			}
		case "assistant":
			if ev.Message != nil {
				for _, blk := range ev.Message.Content {
					switch blk.Type {
					case "text":
						if blk.Text != "" {
							s.emit(protocol.AgentEvent{Kind: "message.delta", Delta: blk.Text})
						}
					case "tool_use":
						s.watchdog.ToolStarted()
						s.emit(protocol.AgentEvent{
							Kind:    "tool.started",
							CallID:  blk.ID,
							Name:    blk.Name,
							Summary: formatClaudeToolSummary(blk.Name, blk.Input),
						})
					case "image":
						if blk.Source != nil && blk.Source.Data != "" {
							mime := blk.Source.MediaType
							if mime == "" {
								mime = "image/png"
							}
							s.emit(protocol.AgentEvent{
								Kind: "attachment.added",
								Attachments: []protocol.Attachment{{
									Name:       "generated.png",
									MimeType:   mime,
									PreviewURL: "data:" + mime + ";base64," + blk.Source.Data,
								}},
							})
						}
					}
				}
			}
			var u *claudeUsage
			if ev.Message != nil && ev.Message.Usage != nil {
				u = ev.Message.Usage
			} else if ev.Usage != nil {
				u = ev.Usage
			}
			if u != nil {
				ctxTokens := u.InputTokens + u.CacheReadInputTokens + u.CacheCreationInputTokens
				if ctxTokens > 0 {
					s.lastAssistantContextTokens.Store(int64(ctxTokens))
					s.lastAssistantInputTokens.Store(int64(u.InputTokens))
					s.lastAssistantOutputTokens.Store(int64(u.OutputTokens))
					s.emit(protocol.AgentEvent{
						Kind:          "usage.updated",
						Engine:        s.effectiveEngineID(),
						InputTokens:   u.InputTokens,
						OutputTokens:  u.OutputTokens,
						ContextTokens: ctxTokens,
						ContextWindow: s.rememberContextWindow(ev.ModelUsage),
					})
				}
			}
		case "user":
			if ev.Message != nil {
				for _, blk := range ev.Message.Content {
					if blk.Type == "tool_result" && blk.ToolUseID != "" {
						s.watchdog.ToolCompleted()
						ok := !blk.IsError
						s.emit(protocol.AgentEvent{
							Kind:   "tool.completed",
							CallID: blk.ToolUseID,
							OK:     &ok,
						})
					}
				}
			}
		case "control_request":
			if ev.Request != nil && ev.Request.Subtype == "can_use_tool" {
				var cmdPtr *string
				if rawCmd, ok := ev.Request.Input["command"].(string); ok && rawCmd != "" {
					cmdPtr = &rawCmd
				}
				s.emit(protocol.AgentEvent{
					Kind:      "permission.requested",
					RequestID: ev.RequestID,
					Action:    "Claude 请求使用工具：" + ev.Request.ToolName,
					Command:   cmdPtr,
					RiskLevel: "medium",
				})
			}
		case "result":
			// Update cached context window from result.modelUsage, but prefer the latest
			// single-call assistant.message.usage for ContextTokens because result.usage is
			// cumulative across all tool calls in a multi-tool turn.
			ctxWindow := s.rememberContextWindow(ev.ModelUsage)
			ctxTokens := int(s.lastAssistantContextTokens.Swap(0))
			inTok := int(s.lastAssistantInputTokens.Swap(0))
			outTok := int(s.lastAssistantOutputTokens.Swap(0))
			if ctxTokens == 0 {
				var u *claudeUsage
				if ev.Usage != nil {
					u = ev.Usage
				} else if ev.Message != nil && ev.Message.Usage != nil {
					u = ev.Message.Usage
				}
				if u != nil {
					inTok = u.InputTokens
					outTok = u.OutputTokens
					ctxTokens = u.InputTokens + u.CacheReadInputTokens + u.CacheCreationInputTokens
				} else if len(ev.ModelUsage) > 0 {
					for _, mu := range ev.ModelUsage {
						inTok += mu.InputTokens
						outTok += mu.OutputTokens
						ctxTokens += mu.InputTokens + mu.CacheReadInputTokens + mu.CacheCreationInputTokens
					}
				}
			}
			if ctxTokens > 0 {
				s.emit(protocol.AgentEvent{
					Kind:          "usage.updated",
					Engine:        s.effectiveEngineID(),
					InputTokens:   inTok,
					OutputTokens:  outTok,
					ContextTokens: ctxTokens,
					ContextWindow: ctxWindow,
				})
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
			doneEv := protocol.AgentEvent{
				Kind:   "turn.completed",
				TurnID: turnID,
				Engine: s.effectiveEngineID(),
				Status: st,
			}
			if ctxTokens > 0 {
				doneEv.InputTokens = inTok
				doneEv.OutputTokens = outTok
				doneEv.ContextTokens = ctxTokens
				doneEv.ContextWindow = ctxWindow
			}
			s.emit(doneEv)
		}
	}
	select {
	case <-s.done:
	default:
		s.turnMu.Lock()
		pendingTurn := s.activeTurnID
		s.activeTurnID = ""
		s.turnMu.Unlock()
		if pendingTurn != "" && s.stderrBuf != nil {
			if tail := s.stderrBuf.TailSummary(240); tail != "" {
				s.emit(protocol.AgentEvent{
					Kind:    "error",
					TurnID:  pendingTurn,
					Engine:  s.effectiveEngineID(),
					Code:    "claude_process_exit",
					Message: config.SanitizeSecret(tail, s.redactSecrets...),
				})
			}
		}
	}
}

func (s *claudeSession) effectiveEngineID() protocol.EngineID {
	if s.engineID != "" {
		return s.engineID
	}
	return protocol.EngineClaude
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

func (s *claudeSession) NativeID() string {
	s.turnMu.Lock()
	defer s.turnMu.Unlock()
	return s.sessionID
}

func writeClaudeMCPConfig(cfgs []MCPServerConfig) string {
	if len(cfgs) == 0 {
		return ""
	}
	servers := map[string]any{}
	for _, c := range cfgs {
		if c.Name == "" || c.Command == "" {
			continue
		}
		entry := map[string]any{
			"command": c.Command,
			"args":    c.Args,
		}
		if len(c.Env) > 0 {
			entry["env"] = c.Env
		}
		servers[c.Name] = entry
	}
	if len(servers) == 0 {
		return ""
	}
	raw, err := json.MarshalIndent(map[string]any{"mcpServers": servers}, "", "  ")
	if err != nil {
		return ""
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	dir := filepath.Join(home, ".musedesk", "data")
	_ = os.MkdirAll(dir, 0o700)
	f, err := os.CreateTemp(dir, "claude-mcp-*.json")
	if err != nil {
		return ""
	}
	p := f.Name()
	if err := f.Chmod(0o600); err != nil {
		_ = f.Close()
		_ = os.Remove(p)
		return ""
	}
	if _, err := f.Write(raw); err != nil {
		_ = f.Close()
		_ = os.Remove(p)
		return ""
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(p)
		return ""
	}
	return p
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
		s.emit(protocol.AgentEvent{Kind: "error", TurnID: turnID, Engine: s.effectiveEngineID(), Code: "turn_watchdog_timeout", Message: watchdogTimeoutMessage(reason)})
		s.emit(protocol.AgentEvent{Kind: "turn.completed", TurnID: turnID, Engine: s.effectiveEngineID(), Status: "failed"})
	})
	s.emit(protocol.AgentEvent{Kind: "turn.started", TurnID: turnID, Engine: s.effectiveEngineID()})
	if s.driver != nil && s.effectiveEngineID() == protocol.EngineClaude {
		s.driver.todayMessages.Add(1)
	}

	var content any = text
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
	if len(blocks) > 0 {
		blocks = append(blocks, map[string]any{"type": "text", "text": text})
		content = blocks
	}
	if err := s.writeJSON(map[string]any{
		"type": "user",
		"message": map[string]any{
			"role":    "user",
			"content": content,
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
	if s.cmd != nil && s.cmd.Process != nil {
		return s.cmd.Process.Signal(os.Interrupt)
	}
	return nil
}

func (s *claudeSession) Events() <-chan protocol.AgentEvent { return s.events }

func (s *claudeSession) Close() error {
	s.closed.Do(func() {
		s.watchdog.Stop(nil)
		if s.done != nil {
			close(s.done)
		}
		if s.stdin != nil {
			_ = s.stdin.Close()
		}
		if s.cmd != nil && s.cmd.Process != nil {
			_ = s.cmd.Process.Kill()
		}
		if s.mcpConfigPath != "" {
			_ = os.Remove(s.mcpConfigPath)
		}
	})
	return nil
}
