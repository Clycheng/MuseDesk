package driver

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

type AntigravityDriver struct {
	todayMessages atomic.Int64
	probeMu       sync.Mutex
	lastQuota     *protocol.EngineQuota
}

func NewAntigravityDriver() *AntigravityDriver { return &AntigravityDriver{} }

func (d *AntigravityDriver) ID() protocol.EngineID { return protocol.EngineAntigravity }

func findAgyBinary() string {
	return findAgyBinaryWithEnv(defaultCLILookupEnv())
}

func findAgyBinaryWithEnv(env cliLookupEnv) string {
	var unixCands []string
	if env.homeDir != "" {
		unixCands = append(unixCands, filepath.Join(env.homeDir, ".local", "bin", "agy"))
	}
	unixCands = append(unixCands, "/usr/local/bin/agy", "/opt/homebrew/bin/agy")

	var winExtraDirs []string
	if localAppData := env.envVal("LOCALAPPDATA"); localAppData != "" {
		winExtraDirs = append(winExtraDirs,
			filepath.Join(localAppData, "Programs", "antigravity"),
			filepath.Join(localAppData, "Programs", "Google", "Antigravity"),
			filepath.Join(localAppData, "Antigravity"),
		)
	}

	return findCLIBinaryWithEnv(env, "agy", unixCands, winExtraDirs, nil)
}

func (d *AntigravityDriver) Detect(ctx context.Context) (protocol.EngineStatus, error) {
	bin := findAgyBinary()
	st := protocol.EngineStatus{Engine: protocol.EngineAntigravity}
	if bin == "" {
		return st, nil
	}
	st.Installed = true
	st.BinPath = &bin
	if out, err := exec.CommandContext(ctx, bin, "--version").CombinedOutput(); err == nil {
		v := strings.TrimSpace(string(out))
		st.Version = &v
	}
	if q, err := d.Quota(ctx); err == nil && q != nil && q.LoggedIn {
		st.LoggedIn = true
		st.AccountLabel = q.AccountLabel
	}
	return st, nil
}

func (d *AntigravityDriver) Quota(ctx context.Context) (*protocol.EngineQuota, error) {
	bin := findAgyBinary()
	if bin == "" {
		return &protocol.EngineQuota{Engine: protocol.EngineAntigravity, LoggedIn: false, Buckets: []protocol.QuotaBucket{}}, nil
	}
	d.probeMu.Lock()
	defer d.probeMu.Unlock()

	qctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	qcmd := exec.CommandContext(qctx, bin, "usage", "--json")
	qcmd.Env = BuildEngineEnv()
	out, err := qcmd.Output()
	if err != nil {
		if d.lastQuota != nil {
			cp := *d.lastQuota
			cp.TodayMessages = int(d.todayMessages.Load())
			return &cp, nil
		}
		return nil, err
	}
	var resp struct {
		Status  string `json:"status"`
		Command struct {
			Data struct {
				Groups []struct {
					Name    string `json:"name"`
					Buckets []struct {
						ID                string  `json:"id"`
						Window            string  `json:"window"`
						RemainingFraction float64 `json:"remaining_fraction"`
						ResetTime         string  `json:"reset_time"`
					} `json:"buckets"`
				} `json:"groups"`
			} `json:"data"`
		} `json:"command"`
	}
	if err := json.Unmarshal(out, &resp); err != nil {
		if d.lastQuota != nil {
			cp := *d.lastQuota
			cp.TodayMessages = int(d.todayMessages.Load())
			return &cp, nil
		}
		return nil, err
	}
	plan := "Google AI"
	q := &protocol.EngineQuota{
		Engine:        protocol.EngineAntigravity,
		LoggedIn:      resp.Status == "SUCCESS",
		PlanLabel:     &plan,
		TodayMessages: int(d.todayMessages.Load()),
		Buckets:       []protocol.QuotaBucket{},
	}
	for _, g := range resp.Command.Data.Groups {
		gLower := strings.ToLower(g.Name)
		groupPrefix := g.Name
		switch {
		case strings.Contains(gLower, "gemini"):
			groupPrefix = "Gemini"
		case strings.Contains(gLower, "claude") || strings.Contains(gLower, "gpt"):
			groupPrefix = "Claude/GPT"
		}
		for _, b := range g.Buckets {
			used := math.Round((1.0 - b.RemainingFraction) * 100)
			if used < 0 {
				used = 0
			}
			if used > 100 {
				used = 100
			}
			var rt *string
			if b.ResetTime != "" {
				s := b.ResetTime
				rt = &s
			}
			win := b.Window
			winCN := "周额度"
			if win == "5h" {
				winCN = "5h"
			} else if win == "daily" {
				winCN = "日额度"
			} else if win != "weekly" && win != "monthly" {
				win = "weekly"
			}
			q.Buckets = append(q.Buckets, protocol.QuotaBucket{
				Window:      win,
				Label:       groupPrefix + " " + winCN,
				UsedPercent: used,
				ResetsAt:    rt,
			})
		}
	}
	if q.LoggedIn {
		cp := *q
		d.lastQuota = &cp
	} else {
		d.lastQuota = nil
	}
	return q, nil
}

func (d *AntigravityDriver) ProbeProfile(ctx context.Context, envOverrides map[string]string) (*protocol.EngineQuota, error) {
	if len(envOverrides) == 0 {
		return d.Quota(ctx)
	}
	bin := findAgyBinary()
	if bin == "" {
		return &protocol.EngineQuota{Engine: protocol.EngineAntigravity, LoggedIn: false, Buckets: []protocol.QuotaBucket{}}, nil
	}
	qctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	qcmd := exec.CommandContext(qctx, bin, "--no-server", "usage", "--json")
	qcmd.Env = BuildEngineEnvWithOverrides(envOverrides)
	out, err := qcmd.Output()
	if err != nil {
		return &protocol.EngineQuota{Engine: protocol.EngineAntigravity, LoggedIn: false, Buckets: []protocol.QuotaBucket{}}, nil
	}
	var resp struct {
		Status  string `json:"status"`
		Command struct {
			Data struct {
				Groups []struct {
					Name    string `json:"name"`
					Buckets []struct {
						ID                string  `json:"id"`
						Window            string  `json:"window"`
						RemainingFraction float64 `json:"remaining_fraction"`
						ResetTime         string  `json:"reset_time"`
					} `json:"buckets"`
				} `json:"groups"`
			} `json:"data"`
		} `json:"command"`
	}
	if err := json.Unmarshal(out, &resp); err != nil {
		return &protocol.EngineQuota{Engine: protocol.EngineAntigravity, LoggedIn: false, Buckets: []protocol.QuotaBucket{}}, nil
	}
	plan := "Google AI"
	q := &protocol.EngineQuota{
		Engine:    protocol.EngineAntigravity,
		LoggedIn:  resp.Status == "SUCCESS",
		PlanLabel: &plan,
		Buckets:   []protocol.QuotaBucket{},
	}
	for _, g := range resp.Command.Data.Groups {
		gLower := strings.ToLower(g.Name)
		groupPrefix := g.Name
		switch {
		case strings.Contains(gLower, "gemini"):
			groupPrefix = "Gemini"
		case strings.Contains(gLower, "claude") || strings.Contains(gLower, "gpt"):
			groupPrefix = "Claude/GPT"
		}
		for _, b := range g.Buckets {
			used := math.Round((1.0 - b.RemainingFraction) * 100)
			if used < 0 {
				used = 0
			}
			if used > 100 {
				used = 100
			}
			var rt *string
			if b.ResetTime != "" {
				s := b.ResetTime
				rt = &s
			}
			win := b.Window
			winCN := "周额度"
			if win == "5h" {
				winCN = "5h"
			} else if win == "daily" {
				winCN = "日额度"
			} else if win != "weekly" && win != "monthly" {
				win = "weekly"
			}
			q.Buckets = append(q.Buckets, protocol.QuotaBucket{
				Window:      win,
				Label:       groupPrefix + " " + winCN,
				UsedPercent: used,
				ResetsAt:    rt,
			})
		}
	}
	return q, nil
}

type agyPendingPerm struct {
	rpcID   json.RawMessage
	allowID string
	denyID  string
}

type agySession struct {
	driver       *AntigravityDriver
	cmd          *exec.Cmd
	stdin        io.WriteCloser
	stdinMu      sync.Mutex
	events       chan protocol.AgentEvent
	eventsMu     sync.RWMutex
	eventsClosed bool
	nextID              atomic.Int64
	lastContextWindow   atomic.Int64
	modelID             atomic.Value // string
	suppressReplayRPCID atomic.Int64
	activeTurnSeq       atomic.Uint64
	sessionID           string
	systemAppend        string
	bootstrap           string
	usedBoot            bool
	stderrBuf           *boundedTailBuffer
	watchdogCfg         TurnWatchdogConfig
	watchdog            sessionWatchdogSlot
	pendingResp         sync.Map // int64 -> chan json.RawMessage
	pendingPerm         sync.Map // requestID string -> agyPendingPerm
	isolatedTempDir     string
	done                chan struct{}
	closed              sync.Once
}

func buildAgyACPArgs(opts SessionOptions) []string {
	var args []string
	if opts.IsolatedServer {
		args = append(args, "--no-server")
	}
	args = append(args, "acp", "--disable-telemetry")
	if opts.IsolatedServer {
		args = append(args, "--include-default-customizations=false")
	}
	if opts.Permission == protocol.PermissionAuto {
		args = append(args, "--dangerously-skip-permissions")
	}
	for _, dir := range opts.ExtraDirs {
		if strings.TrimSpace(dir) != "" {
			args = append(args, "--add-dir", dir)
		}
	}
	return args
}

func (d *AntigravityDriver) OpenSession(ctx context.Context, opts SessionOptions) (EngineSession, error) {
	bin := findAgyBinary()
	if bin == "" {
		return nil, fmt.Errorf("agy binary not found")
	}
	args := buildAgyACPArgs(opts)
	workspaceDir := strings.TrimSpace(opts.WorkspacePath)
	var isolatedTempDir string
	if opts.IsolatedServer && workspaceDir == "" {
		tmpDir, err := os.MkdirTemp("", "musedesk-agy-iso-*")
		if err != nil {
			return nil, fmt.Errorf("create isolated agy temp dir: %w", err)
		}
		isolatedTempDir = tmpDir
		workspaceDir = tmpDir
	}
	cleanupTempDir := func() {
		if isolatedTempDir != "" {
			_ = os.RemoveAll(isolatedTempDir)
		}
	}
	cmd := exec.Command(bin, args...)
	cmd.Env = BuildEngineEnvWithOverrides(opts.EnvOverrides)
	if workspaceDir != "" {
		cmd.Dir = workspaceDir
	}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		cleanupTempDir()
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		cleanupTempDir()
		return nil, err
	}
	stderrBuf := newBoundedTailBuffer(4096)
	s := &agySession{
		driver:          d,
		cmd:             cmd,
		stdin:           stdin,
		events:          make(chan protocol.AgentEvent, 1024),
		isolatedTempDir: isolatedTempDir,
		done:            make(chan struct{}),
		systemAppend:    opts.SystemAppend,
		bootstrap:       opts.BootstrapCtx,
		stderrBuf:       stderrBuf,
		watchdogCfg:     resolveWatchdogConfig(opts.TurnWatchdog),
	}
	cmd.Stderr = &heartbeatWriter{dst: stderrBuf, onBeat: s.watchdog.Beat}
	if err := cmd.Start(); err != nil {
		_ = s.Close()
		return nil, err
	}
	go s.readLoop(stdout)

	// 1. initialize
	if _, err := s.call(ctx, "initialize", map[string]any{
		"protocolVersion":    1,
		"clientCapabilities": map[string]any{},
		"clientInfo":         map[string]any{"name": "musedesk-node", "version": "0.1.0"},
	}); err != nil {
		_ = s.Close()
		return nil, wrapStderrContext(fmt.Errorf("acp initialize: %w", err), stderrBuf)
	}

	// 2. session/load if resuming an existing native session, else session/new
	cwd := workspaceDir
	if cwd == "" {
		cwd, _ = os.Getwd()
	}
	mcpList := acpMCPServers(opts.MCPServers)
	if opts.ResumeID != "" {
		if err := s.loadSession(ctx, opts.ResumeID, cwd, mcpList); err == nil {
			return s, nil
		}
	}
	raw, err := s.call(ctx, "session/new", map[string]any{
		"cwd":        cwd,
		"mcpServers": mcpList,
	})
	if err != nil && len(mcpList) > 0 {
		raw, err = s.call(ctx, "session/new", map[string]any{
			"cwd":        cwd,
			"mcpServers": []any{},
		})
	}
	if err != nil {
		_ = s.Close()
		return nil, wrapStderrContext(fmt.Errorf("acp session/new: %w", err), stderrBuf)
	}
	var newRes struct {
		SessionID string `json:"sessionId"`
	}
	if err := json.Unmarshal(raw, &newRes); err != nil || newRes.SessionID == "" {
		_ = s.Close()
		return nil, fmt.Errorf("acp session/new missing sessionId")
	}
	s.sessionID = newRes.SessionID
	s.initContextWindowFromSessionResp(raw)
	return s, nil
}

func (s *agySession) loadSession(ctx context.Context, resumeID, cwd string, mcpList []any) error {
	// ACP session/load replays all historical session/update notifications
	// before returning the RPC response. s.call arms suppressReplayRPCID for
	// "session/load" and readLoop clears it synchronously upon receiving the
	// matching RPC response so replayed history never leaks and live events
	// immediately following the response are never dropped.
	loadRaw, err := s.call(ctx, "session/load", map[string]any{
		"sessionId":  resumeID,
		"cwd":        cwd,
		"mcpServers": mcpList,
	})
	if err != nil && len(mcpList) > 0 {
		loadRaw, err = s.call(ctx, "session/load", map[string]any{
			"sessionId":  resumeID,
			"cwd":        cwd,
			"mcpServers": []any{},
		})
	}
	if err != nil {
		return err
	}
	s.sessionID = resumeID
	s.usedBoot = true
	s.initContextWindowFromSessionResp(loadRaw)
	return nil
}

func defaultAgyContextWindowForModel(modelID string, fallbackWindow int) int {
	low := strings.ToLower(strings.TrimSpace(modelID))
	switch {
	case strings.Contains(low, "gemini"):
		return 1000000
	case strings.Contains(low, "claude"),
		strings.Contains(low, "gpt"),
		strings.Contains(low, "deepseek"),
		strings.Contains(low, "o1"),
		strings.Contains(low, "o3"),
		strings.Contains(low, "o4"):
		return 200000
	}
	if fallbackWindow > 0 {
		return fallbackWindow
	}
	return 200000
}

func (s *agySession) currentModelID() string {
	if s == nil {
		return ""
	}
	if v, ok := s.modelID.Load().(string); ok {
		return v
	}
	return ""
}

func (s *agySession) initContextWindowFromSessionResp(raw json.RawMessage) {
	var res struct {
		Model  string `json:"model"`
		Models *struct {
			CurrentModelID string `json:"currentModelId"`
		} `json:"models"`
	}
	if json.Unmarshal(raw, &res) != nil {
		return
	}
	modelID := strings.TrimSpace(res.Model)
	if modelID == "" && res.Models != nil {
		modelID = strings.TrimSpace(res.Models.CurrentModelID)
	}
	if modelID != "" {
		s.modelID.Store(modelID)
		s.lastContextWindow.Store(int64(defaultAgyContextWindowForModel(modelID, int(s.lastContextWindow.Load()))))
	}
}

func (s *agySession) writeJSON(v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	s.stdinMu.Lock()
	defer s.stdinMu.Unlock()
	_, err = s.stdin.Write(append(b, '\n'))
	return err
}

func (s *agySession) call(ctx context.Context, method string, params any) (json.RawMessage, error) {
	id := s.nextID.Add(1)
	ch := make(chan json.RawMessage, 1)
	s.pendingResp.Store(id, ch)
	defer s.pendingResp.Delete(id)
	if method == "session/load" {
		s.suppressReplayRPCID.Store(id)
		defer s.suppressReplayRPCID.CompareAndSwap(id, 0)
	}
	if err := s.writeJSON(map[string]any{
		"jsonrpc": "2.0",
		"id":      id,
		"method":  method,
		"params":  params,
	}); err != nil {
		return nil, err
	}
	select {
	case raw, ok := <-ch:
		if !ok || len(raw) == 0 {
			return nil, fmt.Errorf("acp process closed before response")
		}
		var env struct {
			Result json.RawMessage `json:"result"`
			Error  *struct {
				Code    int    `json:"code"`
				Message string `json:"message"`
			} `json:"error"`
		}
		if err := json.Unmarshal(raw, &env); err != nil {
			return nil, err
		}
		if env.Error != nil {
			return nil, fmt.Errorf("rpc %d: %s", env.Error.Code, env.Error.Message)
		}
		return env.Result, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (s *agySession) closeEvents() {
	s.eventsMu.Lock()
	if !s.eventsClosed {
		s.eventsClosed = true
		close(s.events)
	}
	s.eventsMu.Unlock()
	// Unblock any in-flight RPC call waiters immediately when subprocess exits.
	s.pendingResp.Range(func(k, v any) bool {
		s.pendingResp.Delete(k)
		if ch, ok := v.(chan json.RawMessage); ok {
			close(ch)
		}
		return true
	})
}

func (s *agySession) Alive() bool {
	s.eventsMu.RLock()
	alive := !s.eventsClosed
	s.eventsMu.RUnlock()
	return alive
}

func (s *agySession) readLoop(r io.Reader) {
	defer s.closeEvents()
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 64*1024), 4*1024*1024)
	for sc.Scan() {
		s.watchdog.Beat()
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		var msg struct {
			ID     json.RawMessage `json:"id"`
			Method string          `json:"method"`
			Params json.RawMessage `json:"params"`
			Result json.RawMessage `json:"result"`
		}
		if json.Unmarshal([]byte(line), &msg) != nil {
			continue
		}
		// Response to our RPC request
		if msg.Method == "" && len(msg.ID) > 0 {
			if len(msg.Result) > 0 {
				s.initContextWindowFromSessionResp(msg.Result)
			}
			var numID int64
			if json.Unmarshal(msg.ID, &numID) == nil {
				// Clear replay suppression synchronously in readLoop before
				// scanning the next stdout line so live events immediately
				// following a session/load RPC response are never dropped.
				s.suppressReplayRPCID.CompareAndSwap(numID, 0)
				if chAny, ok := s.pendingResp.Load(numID); ok {
					chAny.(chan json.RawMessage) <- json.RawMessage(line)
				}
			}
			continue
		}
		// Incoming permission callback from ACP server
		if msg.Method == "session/request_permission" {
			reqKey := fmt.Sprintf("agy_%d", time.Now().UnixNano())
			var p struct {
				ToolCall struct {
					Name     string         `json:"name"`
					Title    string         `json:"title"`
					Args     map[string]any `json:"args"`
					RawInput map[string]any `json:"rawInput"`
				} `json:"toolCall"`
				Options []struct {
					OptionID string `json:"optionId"`
					Name     string `json:"name"`
					Kind     string `json:"kind"`
				} `json:"options"`
			}
			_ = json.Unmarshal(msg.Params, &p)

			allowID, denyID := "allow", "deny"
			if len(p.Options) > 0 {
				allowID, denyID = "", ""
				for _, opt := range p.Options {
					kl := strings.ToLower(opt.Kind + " " + opt.OptionID)
					if allowID == "" && (strings.Contains(kl, "allow_once") || strings.Contains(kl, "allow")) {
						allowID = opt.OptionID
					}
					if denyID == "" && (strings.Contains(kl, "reject") || strings.Contains(kl, "deny")) {
						denyID = opt.OptionID
					}
				}
				if allowID == "" {
					allowID = p.Options[0].OptionID
				}
			}
			s.pendingPerm.Store(reqKey, agyPendingPerm{
				rpcID:   msg.ID,
				allowID: allowID,
				denyID:  denyID,
			})

			action := p.ToolCall.Title
			if action == "" {
				action = p.ToolCall.Name
			}
			if action == "" {
				action = "Antigravity 请求执行操作"
			}
			var cmdPtr *string
			for _, m := range []map[string]any{p.ToolCall.RawInput, p.ToolCall.Args} {
				if m == nil {
					continue
				}
				for _, k := range []string{"CommandLine", "command", "Path", "path"} {
					if v, ok := m[k].(string); ok && strings.TrimSpace(v) != "" {
						trimmed := strings.TrimSpace(v)
						cmdPtr = &trimmed
						break
					}
				}
				if cmdPtr != nil {
					break
				}
			}
			s.emit(protocol.AgentEvent{
				Kind:      "permission.requested",
				RequestID: reqKey,
				Action:    action,
				Command:   cmdPtr,
				RiskLevel: "medium",
			})
			continue
		}
		if msg.Method == "session/update" {
			var p struct {
				Update struct {
					SessionUpdate string `json:"sessionUpdate"`
					Content       struct {
						Type     string `json:"type"`
						Text     string `json:"text"`
						Data     string `json:"data"`
						MimeType string `json:"mimeType"`
						URI      string `json:"uri"`
					} `json:"content"`
					ToolCallID       string `json:"toolCallId"`
					Title            string `json:"title"`
					Status           string `json:"status"`
					Used             int    `json:"used"`
					Size             int    `json:"size"`
					InputTokens      int    `json:"inputTokens"`
					OutputTokens     int    `json:"outputTokens"`
					CachedReadTokens int    `json:"cachedReadTokens"`
					ContextWindow    int    `json:"contextWindow"`
					Usage            *struct {
						Used             int `json:"used"`
						Size             int `json:"size"`
						InputTokens      int `json:"inputTokens"`
						OutputTokens     int `json:"outputTokens"`
						CachedReadTokens int `json:"cachedReadTokens"`
						ContextWindow    int `json:"contextWindow"`
					} `json:"usage"`
				} `json:"update"`
			}
			if json.Unmarshal(msg.Params, &p) != nil {
				continue
			}
			if s.suppressReplayRPCID.Load() != 0 {
				if p.Update.SessionUpdate == "usage_update" {
					ctxWindow := p.Update.Size
					if ctxWindow == 0 {
						ctxWindow = p.Update.ContextWindow
					}
					if p.Update.Usage != nil {
						if ctxWindow == 0 {
							ctxWindow = p.Update.Usage.Size
						}
						if ctxWindow == 0 {
							ctxWindow = p.Update.Usage.ContextWindow
						}
					}
					if ctxWindow > 0 {
						s.lastContextWindow.Store(int64(ctxWindow))
					}
				}
				continue
			}
			switch p.Update.SessionUpdate {
			case "agent_message_chunk":
				if p.Update.Content.Type == "image" && p.Update.Content.Data != "" {
					mime := p.Update.Content.MimeType
					if mime == "" {
						mime = "image/png"
					}
					s.emit(protocol.AgentEvent{
						Kind: "attachment.added",
						Attachments: []protocol.Attachment{{
							Name:       "generated.png",
							MimeType:   mime,
							PreviewURL: "data:" + mime + ";base64," + p.Update.Content.Data,
						}},
					})
				} else if p.Update.Content.Text != "" {
					s.emit(protocol.AgentEvent{Kind: "message.delta", Delta: p.Update.Content.Text})
				}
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
				ctxTokens := p.Update.Used
				ctxWindow := p.Update.Size
				inTok := p.Update.InputTokens
				outTok := p.Update.OutputTokens
				cachedTok := p.Update.CachedReadTokens
				if ctxWindow == 0 {
					ctxWindow = p.Update.ContextWindow
				}
				if p.Update.Usage != nil {
					if ctxTokens == 0 {
						ctxTokens = p.Update.Usage.Used
					}
					if ctxWindow == 0 {
						ctxWindow = p.Update.Usage.Size
					}
					if ctxWindow == 0 {
						ctxWindow = p.Update.Usage.ContextWindow
					}
					if inTok == 0 {
						inTok = p.Update.Usage.InputTokens
					}
					if outTok == 0 {
						outTok = p.Update.Usage.OutputTokens
					}
					if cachedTok == 0 {
						cachedTok = p.Update.Usage.CachedReadTokens
					}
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
						Kind:          "usage.updated",
						Engine:        protocol.EngineAntigravity,
						InputTokens:   inTok,
						OutputTokens:  outTok,
						ContextTokens: ctxTokens,
						ContextWindow: ctxWindow,
					})
				}
			default:
				if strings.Contains(strings.ToLower(p.Update.SessionUpdate), "compact") {
					s.emit(protocol.AgentEvent{
						Kind:      "context.compacted",
						Engine:    protocol.EngineAntigravity,
						Compacted: true,
						Summary:   "Antigravity triggered native compaction",
					})
				}
			}
		}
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

func (s *agySession) drainStaleEvents() {
	for {
		select {
		case <-s.events:
		default:
			return
		}
	}
}

func (s *agySession) NativeID() string { return s.sessionID }

func acpMCPServers(cfgs []MCPServerConfig) []any {
	out := make([]any, 0, len(cfgs))
	for _, c := range cfgs {
		if c.Command == "" {
			continue
		}
		envList := make([]map[string]string, 0, len(c.Env))
		for k, v := range c.Env {
			envList = append(envList, map[string]string{"name": k, "value": v})
		}
		out = append(out, map[string]any{
			"name":    c.Name,
			"command": c.Command,
			"args":    c.Args,
			"env":     envList,
		})
	}
	return out
}

func (s *agySession) SendPrompt(ctx context.Context, text string, attachments ...PromptAttachment) error {
	if !s.usedBoot && (strings.TrimSpace(s.systemAppend) != "" || strings.TrimSpace(s.bootstrap) != "") {
		text = formatInitialPrompt(s.systemAppend, s.bootstrap, text)
		s.usedBoot = true
	}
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
			blocks = append(blocks, map[string]any{
				"type":     "image",
				"data":     b64,
				"mimeType": att.MimeType,
			})
		}
	}
	mySeq := s.activeTurnSeq.Add(1)
	s.drainStaleEvents()
	turnID := fmt.Sprintf("turn_%d", time.Now().UnixNano())
	s.emit(protocol.AgentEvent{Kind: "turn.started", TurnID: turnID, Engine: protocol.EngineAntigravity})
	s.driver.todayMessages.Add(1)

	wd, turnCtx := s.watchdog.Start(ctx, s.watchdogCfg, nil)
	go func() {
		defer s.watchdog.Stop(wd)
		raw, err := s.call(turnCtx, "session/prompt", map[string]any{
			"sessionId": s.sessionID,
			"prompt":    blocks,
		})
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
				Kind:          "usage.updated",
				TurnID:        turnID,
				Engine:        protocol.EngineAntigravity,
				InputTokens:   inTok,
				OutputTokens:  outTok,
				ContextTokens: ctxTokens,
				ContextWindow: ctxWindow,
			})
		}
		s.emit(protocol.AgentEvent{
			Kind:          "turn.completed",
			TurnID:        turnID,
			Engine:        protocol.EngineAntigravity,
			Status:        "completed",
			InputTokens:   inTok,
			OutputTokens:  outTok,
			ContextTokens: ctxTokens,
			ContextWindow: ctxWindow,
		})
	}()
	return nil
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
	ctxWindow = res.Usage.Size
	if ctxWindow == 0 {
		ctxWindow = res.Usage.ContextWindow
	}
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
		"jsonrpc": "2.0",
		"id":      entry.rpcID,
		"result": map[string]any{
			"outcome": outcome,
		},
	})
}

func (s *agySession) Interrupt(_ context.Context) error {
	return s.writeJSON(map[string]any{
		"jsonrpc": "2.0",
		"method":  "session/cancel",
		"params":  map[string]any{"sessionId": s.sessionID},
	})
}

func (s *agySession) Events() <-chan protocol.AgentEvent { return s.events }

func (s *agySession) Close() error {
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
		if s.isolatedTempDir != "" {
			_ = os.RemoveAll(s.isolatedTempDir)
		}
	})
	return nil
}
