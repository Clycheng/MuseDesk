package driver

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

type CodexDriver struct {
	todayMessages atomic.Int64
	probeMu       sync.Mutex
	lastQuota     *protocol.EngineQuota
}

func NewCodexDriver() *CodexDriver { return &CodexDriver{} }

func (d *CodexDriver) ID() protocol.EngineID { return protocol.EngineCodex }

func findCodexBinary() string {
	return findCodexBinaryWithEnv(defaultCLILookupEnv())
}

func findCodexBinaryWithEnv(env cliLookupEnv) string {
	unixCands := []string{
		"/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
		"/usr/local/bin/codex",
		"/opt/homebrew/bin/codex",
	}
	if env.homeDir != "" {
		unixCands = append(unixCands, filepath.Join(env.homeDir, ".local", "bin", "codex"))
	}

	var winExtraDirs []string
	if localAppData := env.envVal("LOCALAPPDATA"); localAppData != "" {
		winExtraDirs = append(winExtraDirs,
			filepath.Join(localAppData, "Programs", "codex"),
			filepath.Join(localAppData, "Programs", "OpenAI"),
			filepath.Join(localAppData, "OpenAI", "Codex"),
		)
	}

	return findCLIBinaryWithEnv(env, "codex", unixCands, winExtraDirs, nil)
}

func hasLocalCodexAuth() bool {
	home, err := os.UserHomeDir()
	if err != nil {
		return false
	}
	st, err := os.Stat(filepath.Join(home, ".codex", "auth.json"))
	return err == nil && !st.IsDir() && st.Size() > 20
}

func (d *CodexDriver) Detect(ctx context.Context) (protocol.EngineStatus, error) {
	bin := findCodexBinary()
	st := protocol.EngineStatus{Engine: protocol.EngineCodex}
	if bin == "" {
		return st, nil
	}
	st.Installed = true
	st.BinPath = &bin
	if out, err := exec.CommandContext(ctx, bin, "--version").CombinedOutput(); err == nil {
		v := strings.TrimSpace(string(out))
		st.Version = &v
	}
	if q, err := d.Quota(ctx); err == nil && q != nil {
		st.LoggedIn = q.LoggedIn
		st.AccountLabel = q.AccountLabel
	} else if hasLocalCodexAuth() {
		st.LoggedIn = true
		lbl := "Codex 本地已登录"
		st.AccountLabel = &lbl
	}
	return st, nil
}

func (d *CodexDriver) Quota(ctx context.Context) (*protocol.EngineQuota, error) {
	bin := findCodexBinary()
	if bin == "" {
		return &protocol.EngineQuota{Engine: protocol.EngineCodex, LoggedIn: false, Buckets: []protocol.QuotaBucket{}}, nil
	}
	// Serialize probes so concurrent sync/ticker calls never contend on ~/.codex/*.lock
	d.probeMu.Lock()
	defer d.probeMu.Unlock()

	qctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	sess, err := d.spawnAppServer(qctx, "", nil)
	if err != nil {
		// Transient failure/timeout: preserve last known good quota rather than flickering to unauthenticated
		if d.lastQuota != nil {
			cp := *d.lastQuota
			cp.TodayMessages = int(d.todayMessages.Load())
			return &cp, nil
		}
		if hasLocalCodexAuth() {
			plan := "Codex"
			lbl := "本地已登录（额度读取超时）"
			return &protocol.EngineQuota{
				Engine:        protocol.EngineCodex,
				LoggedIn:      true,
				AccountLabel:  &lbl,
				PlanLabel:     &plan,
				TodayMessages: int(d.todayMessages.Load()),
				Buckets:       []protocol.QuotaBucket{},
			}, nil
		}
		return nil, err
	}
	defer sess.Close()

	accRaw, err := sess.call(qctx, "account/read", map[string]any{})
	if err != nil {
		if d.lastQuota != nil {
			cp := *d.lastQuota
			cp.TodayMessages = int(d.todayMessages.Load())
			return &cp, nil
		}
		return nil, err
	}
	var acc struct {
		Account *struct {
			Email    string `json:"email"`
			PlanType string `json:"planType"`
		} `json:"account"`
	}
	_ = json.Unmarshal(accRaw, &acc)
	if acc.Account == nil {
		d.lastQuota = nil
		return &protocol.EngineQuota{Engine: protocol.EngineCodex, LoggedIn: false, Buckets: []protocol.QuotaBucket{}}, nil
	}
	email := acc.Account.Email
	plan := acc.Account.PlanType
	q := &protocol.EngineQuota{
		Engine:        protocol.EngineCodex,
		LoggedIn:      true,
		AccountLabel:  &email,
		PlanLabel:     &plan,
		TodayMessages: int(d.todayMessages.Load()),
		Buckets:       []protocol.QuotaBucket{},
	}

	rlRaw, err := sess.call(qctx, "account/rateLimits/read", map[string]any{})
	if err == nil {
		var rl struct {
			RateLimits struct {
				Primary *struct {
					UsedPercent        float64 `json:"usedPercent"`
					WindowDurationMins int     `json:"windowDurationMins"`
					ResetsAt           int64   `json:"resetsAt"`
				} `json:"primary"`
			} `json:"rateLimits"`
		}
		if json.Unmarshal(rlRaw, &rl) == nil && rl.RateLimits.Primary != nil {
			win := "weekly"
			lbl := "周额度"
			if rl.RateLimits.Primary.WindowDurationMins <= 360 {
				win = "5h"
				lbl = "5h 额度"
			} else if rl.RateLimits.Primary.WindowDurationMins <= 1440 {
				win = "daily"
				lbl = "日额度"
			}
			var rt *string
			if rl.RateLimits.Primary.ResetsAt > 0 {
				s := time.Unix(rl.RateLimits.Primary.ResetsAt, 0).UTC().Format(time.RFC3339)
				rt = &s
			}
			q.Buckets = append(q.Buckets, protocol.QuotaBucket{
				Window:      win,
				Label:       lbl,
				UsedPercent: rl.RateLimits.Primary.UsedPercent,
				ResetsAt:    rt,
			})
		}
	}
	cp := *q
	d.lastQuota = &cp
	return q, nil
}

func (d *CodexDriver) ProbeProfile(ctx context.Context, envOverrides map[string]string) (*protocol.EngineQuota, error) {
	if len(envOverrides) == 0 {
		return d.Quota(ctx)
	}
	bin := findCodexBinary()
	if bin == "" {
		return &protocol.EngineQuota{Engine: protocol.EngineCodex, LoggedIn: false, Buckets: []protocol.QuotaBucket{}}, nil
	}
	qctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	sess, err := d.spawnAppServer(qctx, "", envOverrides)
	if err != nil {
		// Check if isolated CODEX_HOME already has auth.json on disk
		if ch := envOverrides["CODEX_HOME"]; ch != "" {
			if st, serr := os.Stat(filepath.Join(ch, "auth.json")); serr == nil && !st.IsDir() && st.Size() > 20 {
				plan := "Codex"
				lbl := "本地已登录"
				return &protocol.EngineQuota{
					Engine:       protocol.EngineCodex,
					LoggedIn:     true,
					AccountLabel: &lbl,
					PlanLabel:    &plan,
					Buckets:      []protocol.QuotaBucket{},
				}, nil
			}
		}
		return &protocol.EngineQuota{Engine: protocol.EngineCodex, LoggedIn: false, Buckets: []protocol.QuotaBucket{}}, nil
	}
	defer sess.Close()

	accRaw, err := sess.call(qctx, "account/read", map[string]any{})
	if err != nil {
		return &protocol.EngineQuota{Engine: protocol.EngineCodex, LoggedIn: false, Buckets: []protocol.QuotaBucket{}}, nil
	}
	var acc struct {
		Account *struct {
			Email    string `json:"email"`
			PlanType string `json:"planType"`
		} `json:"account"`
	}
	_ = json.Unmarshal(accRaw, &acc)
	if acc.Account == nil {
		return &protocol.EngineQuota{Engine: protocol.EngineCodex, LoggedIn: false, Buckets: []protocol.QuotaBucket{}}, nil
	}
	email := acc.Account.Email
	plan := acc.Account.PlanType
	q := &protocol.EngineQuota{
		Engine:       protocol.EngineCodex,
		LoggedIn:     true,
		AccountLabel: &email,
		PlanLabel:    &plan,
		Buckets:      []protocol.QuotaBucket{},
	}
	if rlRaw, err := sess.call(qctx, "account/rateLimits/read", map[string]any{}); err == nil {
		var rl struct {
			RateLimits struct {
				Primary *struct {
					UsedPercent        float64 `json:"usedPercent"`
					WindowDurationMins int     `json:"windowDurationMins"`
					ResetsAt           int64   `json:"resetsAt"`
				} `json:"primary"`
			} `json:"rateLimits"`
		}
		if json.Unmarshal(rlRaw, &rl) == nil && rl.RateLimits.Primary != nil {
			win := "weekly"
			lbl := "周额度"
			if rl.RateLimits.Primary.WindowDurationMins <= 360 {
				win = "5h"
				lbl = "5h 额度"
			} else if rl.RateLimits.Primary.WindowDurationMins <= 1440 {
				win = "daily"
				lbl = "日额度"
			}
			var rt *string
			if rl.RateLimits.Primary.ResetsAt > 0 {
				s := time.Unix(rl.RateLimits.Primary.ResetsAt, 0).UTC().Format(time.RFC3339)
				rt = &s
			}
			q.Buckets = append(q.Buckets, protocol.QuotaBucket{
				Window:      win,
				Label:       lbl,
				UsedPercent: rl.RateLimits.Primary.UsedPercent,
				ResetsAt:    rt,
			})
		}
	}
	return q, nil
}

type codexSession struct {
	driver            *CodexDriver
	cmd               *exec.Cmd
	stdin             io.WriteCloser
	stdinMu           sync.Mutex
	events            chan protocol.AgentEvent
	eventsMu          sync.RWMutex
	eventsClosed      bool
	nextID            atomic.Int64
	lastContextWindow atomic.Int64
	threadID          string
	turnMu            sync.Mutex
	activeTurn        string
	timedOutTurn      string
	systemAppend      string
	bootstrap         string
	usedBoot          bool
	stderrBuf         *boundedTailBuffer
	watchdogCfg       TurnWatchdogConfig
	watchdog          sessionWatchdogSlot
	pendingResp       sync.Map // int64 -> chan json.RawMessage
	pendingPerm       sync.Map // requestID -> json.RawMessage (rpc id)
	done              chan struct{}
	closed            sync.Once
}

func (d *CodexDriver) spawnAppServer(ctx context.Context, cwd string, envOverrides map[string]string, mcpServers ...MCPServerConfig) (*codexSession, error) {
	bin := findCodexBinary()
	if bin == "" {
		return nil, fmt.Errorf("codex binary not found")
	}
	args := []string{"app-server"}
	for _, m := range mcpServers {
		if m.Name == "" || m.Command == "" {
			continue
		}
		args = append(args, "-c", fmt.Sprintf("mcp_servers.%s.command=%q", m.Name, m.Command))
		if len(m.Args) > 0 {
			quoted := make([]string, len(m.Args))
			for i, a := range m.Args {
				quoted[i] = fmt.Sprintf("%q", a)
			}
			args = append(args, "-c", fmt.Sprintf("mcp_servers.%s.args=[%s]", m.Name, strings.Join(quoted, ",")))
		}
	}
	cmd := exec.Command(bin, args...)
	cmd.Env = BuildEngineEnvWithOverrides(envOverrides)
	if cwd != "" {
		cmd.Dir = cwd
	}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	stderrBuf := newBoundedTailBuffer(4096)
	s := &codexSession{
		driver:      d,
		cmd:         cmd,
		stdin:       stdin,
		events:      make(chan protocol.AgentEvent, 128),
		done:        make(chan struct{}),
		stderrBuf:   stderrBuf,
		watchdogCfg: DefaultTurnWatchdogConfig(),
	}
	cmd.Stderr = &heartbeatWriter{dst: stderrBuf, onBeat: s.watchdog.Beat}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	go s.readLoop(stdout)

	if _, err := s.call(ctx, "initialize", map[string]any{
		"clientInfo": map[string]any{"name": "musedesk-node", "version": "0.1.0"},
	}); err != nil {
		_ = s.Close()
		return nil, wrapStderrContext(fmt.Errorf("codex initialize: %w", err), stderrBuf)
	}
	_ = s.writeJSON(map[string]any{"jsonrpc": "2.0", "method": "initialized"})
	return s, nil
}

func (d *CodexDriver) OpenSession(ctx context.Context, opts SessionOptions) (EngineSession, error) {
	cwd := opts.WorkspacePath
	if cwd == "" {
		cwd, _ = os.Getwd()
	}
	s, err := d.spawnAppServer(ctx, cwd, opts.EnvOverrides, opts.MCPServers...)
	if err != nil && len(opts.MCPServers) > 0 {
		s, err = d.spawnAppServer(ctx, cwd, opts.EnvOverrides)
	}
	if err != nil {
		return nil, err
	}
	s.systemAppend = opts.SystemAppend
	s.bootstrap = opts.BootstrapCtx
	s.watchdogCfg = resolveWatchdogConfig(opts.TurnWatchdog)

	// Mount unified ~/.agents/skills natively via Codex app-server API
	if opts.SkillsDir != "" {
		_, _ = s.call(ctx, "skills/extraRoots/set", map[string]any{
			"extraRoots": []string{opts.SkillsDir},
		})
	}

	approval := "on-request"
	if opts.Permission == protocol.PermissionAuto {
		approval = "never"
	}
	// If resuming an existing Codex thread, try native thread/resume first
	if opts.ResumeID != "" {
		resumeParams := map[string]any{
			"threadId":       opts.ResumeID,
			"cwd":            cwd,
			"approvalPolicy": approval,
		}
		if raw, err := s.call(ctx, "thread/resume", resumeParams); err == nil {
			var res struct {
				Thread struct {
					ID string `json:"id"`
				} `json:"thread"`
			}
			_ = json.Unmarshal(raw, &res)
			if res.Thread.ID != "" {
				s.threadID = res.Thread.ID
			} else {
				s.threadID = opts.ResumeID
			}
			// Native resume already holds full Codex history; avoid duplicating bootstrap unless needed
			s.usedBoot = true
			return s, nil
		}
	}

	params := map[string]any{
		"cwd":            cwd,
		"approvalPolicy": approval,
	}
	if opts.Permission == protocol.PermissionReadOnly {
		params["sandbox"] = "read-only"
	}
	raw, err := s.call(ctx, "thread/start", params)
	if err != nil {
		_ = s.Close()
		return nil, wrapStderrContext(fmt.Errorf("codex thread/start: %w", err), s.stderrBuf)
	}
	var res struct {
		Thread struct {
			ID string `json:"id"`
		} `json:"thread"`
	}
	if err := json.Unmarshal(raw, &res); err != nil || res.Thread.ID == "" {
		_ = s.Close()
		return nil, fmt.Errorf("codex thread/start missing thread id")
	}
	s.threadID = res.Thread.ID
	return s, nil
}

func (s *codexSession) writeJSON(v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	s.stdinMu.Lock()
	defer s.stdinMu.Unlock()
	_, err = s.stdin.Write(append(b, '\n'))
	return err
}

func (s *codexSession) call(ctx context.Context, method string, params any) (json.RawMessage, error) {
	id := s.nextID.Add(1)
	ch := make(chan json.RawMessage, 1)
	s.pendingResp.Store(id, ch)
	defer s.pendingResp.Delete(id)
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
			return nil, fmt.Errorf("codex process closed before response")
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
			return nil, fmt.Errorf("codex rpc %d: %s", env.Error.Code, env.Error.Message)
		}
		return env.Result, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (s *codexSession) closeEvents() {
	s.eventsMu.Lock()
	if !s.eventsClosed {
		s.eventsClosed = true
		close(s.events)
	}
	s.eventsMu.Unlock()
	s.pendingResp.Range(func(k, v any) bool {
		s.pendingResp.Delete(k)
		if ch, ok := v.(chan json.RawMessage); ok {
			close(ch)
		}
		return true
	})
}

func (s *codexSession) Alive() bool {
	s.eventsMu.RLock()
	alive := !s.eventsClosed
	s.eventsMu.RUnlock()
	return alive
}

func (s *codexSession) readLoop(r io.Reader) {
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
		}
		if json.Unmarshal([]byte(line), &msg) != nil {
			continue
		}
		if msg.Method == "" && len(msg.ID) > 0 {
			var numID int64
			if json.Unmarshal(msg.ID, &numID) == nil {
				if chAny, ok := s.pendingResp.Load(numID); ok {
					chAny.(chan json.RawMessage) <- json.RawMessage(line)
				}
			}
			continue
		}
		switch msg.Method {
		case "item/agentMessage/delta":
			var p struct {
				Delta string `json:"delta"`
			}
			if json.Unmarshal(msg.Params, &p) == nil && p.Delta != "" {
				s.emit(protocol.AgentEvent{Kind: "message.delta", Delta: p.Delta})
			}
		case "item/started":
			var p struct {
				Item struct {
					ID      string `json:"id"`
					Type    string `json:"type"`
					Kind    string `json:"kind"`
					Command string `json:"command"`
					Tool    string `json:"tool"`
					Server  string `json:"server"`
				} `json:"item"`
			}
			if json.Unmarshal(msg.Params, &p) == nil {
				if isCodexImageGenItem(p.Item.Type, p.Item.Kind) {
					s.watchdog.ToolStarted()
					s.emit(protocol.AgentEvent{Kind: "tool.started", CallID: p.Item.ID, Name: "image_gen", Summary: "生成图片"})
				} else if p.Item.Type == "commandExecution" || p.Item.Type == "fileChange" || p.Item.Type == "mcpToolCall" {
					s.watchdog.ToolStarted()
					name := p.Item.Type
					summary := p.Item.Command
					if p.Item.Type == "mcpToolCall" {
						name = p.Item.Tool
						if p.Item.Server != "" && p.Item.Tool != "" {
							summary = p.Item.Server + "." + p.Item.Tool
						} else if p.Item.Tool != "" {
							summary = p.Item.Tool
						}
					}
					if summary == "" {
						summary = name
					}
					s.emit(protocol.AgentEvent{Kind: "tool.started", CallID: p.Item.ID, Name: name, Summary: summary})
				}
			}
		case "item/completed":
			var p struct {
				ThreadID string `json:"threadId"`
				Item     struct {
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
				} `json:"item"`
			}
			if json.Unmarshal(msg.Params, &p) == nil {
				if isCodexImageGenItem(p.Item.Type, p.Item.Kind) {
					s.watchdog.ToolCompleted()
					ok := true
					s.emit(protocol.AgentEvent{Kind: "tool.completed", CallID: p.Item.ID, Name: "image_gen", OK: &ok, Summary: "生成图片"})
					tid := p.ThreadID
					if tid == "" {
						tid = s.threadID
					}
					if att := resolveCodexGeneratedImage(tid, p.Item.ID, p.Item.ImagePath, p.Item.SavedPath, p.Item.ImageURL, p.Item.Result); att != nil {
						s.emit(protocol.AgentEvent{
							Kind:        "attachment.added",
							Attachments: []protocol.Attachment{*att},
						})
					}
				} else if p.Item.Type == "commandExecution" || p.Item.Type == "fileChange" || p.Item.Type == "mcpToolCall" {
					s.watchdog.ToolCompleted()
					ok := true
					name := p.Item.Type
					summary := p.Item.Command
					if p.Item.Type == "mcpToolCall" {
						name = p.Item.Tool
						if p.Item.Server != "" && p.Item.Tool != "" {
							summary = p.Item.Server + "." + p.Item.Tool
						} else if p.Item.Tool != "" {
							summary = p.Item.Tool
						}
					}
					if summary == "" {
						summary = name
					}
					s.emit(protocol.AgentEvent{Kind: "tool.completed", CallID: p.Item.ID, Name: name, OK: &ok, Summary: summary})
				}
			}
		case "item/commandExecution/requestApproval", "item/fileChange/requestApproval":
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
			s.emit(protocol.AgentEvent{
				Kind:      "permission.requested",
				RequestID: reqKey,
				Action:    action,
				Command:   cmdPtr,
				RiskLevel: "medium",
			})
		case "account/rateLimits/updated":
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
			if json.Unmarshal(msg.Params, &p) == nil && p.RateLimits.Primary != nil {
				plan := p.RateLimits.PlanType
				rt := time.Unix(p.RateLimits.Primary.ResetsAt, 0).UTC().Format(time.RFC3339)
				s.emit(protocol.AgentEvent{
					Kind: "quota.updated",
					Quota: &protocol.EngineQuota{
						Engine:        protocol.EngineCodex,
						LoggedIn:      true,
						PlanLabel:     &plan,
						TodayMessages: int(s.driver.todayMessages.Load()),
						Buckets: []protocol.QuotaBucket{{
							Window:      "weekly",
							UsedPercent: p.RateLimits.Primary.UsedPercent,
							ResetsAt:    &rt,
						}},
					},
				})
			}
		case "thread/tokenUsage/updated":
			var p struct {
				ThreadID   string `json:"threadId"`
				TurnID     string `json:"turnId"`
				TokenUsage *struct {
					Last               *codexTokenBreakdown `json:"last"`
					Total              *codexTokenBreakdown `json:"total"`
					ModelContextWindow int                  `json:"modelContextWindow"`
				} `json:"tokenUsage"`
				Last               *codexTokenBreakdown `json:"last"`
				Total              *codexTokenBreakdown `json:"total"`
				ModelContextWindow int                  `json:"modelContextWindow"`
			}
			if json.Unmarshal(msg.Params, &p) == nil {
				var last *codexTokenBreakdown
				win := p.ModelContextWindow
				if p.TokenUsage != nil {
					last = p.TokenUsage.Last
					if p.TokenUsage.ModelContextWindow > 0 {
						win = p.TokenUsage.ModelContextWindow
					}
				}
				if last == nil {
					last = p.Last
				}
				win = s.rememberCodexWindow(win)
				if last != nil {
					ctxTokens := resolveCodexContextTokens(last)
					if ctxTokens > 0 {
						s.emit(protocol.AgentEvent{
							Kind:          "usage.updated",
							TurnID:        p.TurnID,
							Engine:        protocol.EngineCodex,
							InputTokens:   last.InputTokens,
							OutputTokens:  last.OutputTokens,
							ContextTokens: ctxTokens,
							ContextWindow: win,
						})
					}
				}
			}
		case "turn/completed":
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
				Usage      *codexTokenBreakdown `json:"usage"`
				TokenUsage *struct {
					Last               *codexTokenBreakdown `json:"last"`
					ModelContextWindow int                  `json:"modelContextWindow"`
				} `json:"tokenUsage"`
				ModelContextWindow int `json:"modelContextWindow"`
			}
			_ = json.Unmarshal(msg.Params, &p)
			s.turnMu.Lock()
			if p.Turn.ID != "" && s.timedOutTurn == p.Turn.ID {
				s.timedOutTurn = ""
				s.turnMu.Unlock()
				continue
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
			if u == nil && p.Turn.Usage != nil {
				u = p.Turn.Usage
			}
			if u == nil {
				u = p.Usage
			}
			win = s.rememberCodexWindow(win)
			var inTok, outTok, ctxTokens int
			if u != nil {
				inTok = u.InputTokens
				outTok = u.OutputTokens
				ctxTokens = resolveCodexContextTokens(u)
			}
			if ctxTokens > 0 {
				s.emit(protocol.AgentEvent{
					Kind:          "usage.updated",
					TurnID:        p.Turn.ID,
					Engine:        protocol.EngineCodex,
					InputTokens:   inTok,
					OutputTokens:  outTok,
					ContextTokens: ctxTokens,
					ContextWindow: win,
				})
			}
			st := "completed"
			if p.Turn.Status == "failed" {
				st = "failed"
			} else if p.Turn.Status == "interrupted" {
				st = "interrupted"
			}
			doneEv := protocol.AgentEvent{
				Kind:   "turn.completed",
				TurnID: p.Turn.ID,
				Engine: protocol.EngineCodex,
				Status: st,
			}
			if st == "failed" && p.Turn.Error != nil && strings.TrimSpace(p.Turn.Error.Message) != "" {
				doneEv.Message = strings.TrimSpace(p.Turn.Error.Message)
			}
			if ctxTokens > 0 {
				doneEv.InputTokens = inTok
				doneEv.OutputTokens = outTok
				doneEv.ContextTokens = ctxTokens
				doneEv.ContextWindow = win
			}
			s.emit(doneEv)
		default:
			if strings.Contains(strings.ToLower(msg.Method), "compact") {
				s.emit(protocol.AgentEvent{
					Kind:      "context.compacted",
					Engine:    protocol.EngineCodex,
					Compacted: true,
					Summary:   "Codex triggered native compaction",
				})
			}
		}
	}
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

type codexTokenBreakdown struct {
	TotalTokens           int `json:"totalTokens"`
	InputTokens           int `json:"inputTokens"`
	CachedInputTokens     int `json:"cachedInputTokens"`
	OutputTokens          int `json:"outputTokens"`
	ReasoningOutputTokens int `json:"reasoningOutputTokens"`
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

func (s *codexSession) NativeID() string { return s.threadID }

func (s *codexSession) SendPrompt(ctx context.Context, text string, attachments ...PromptAttachment) error {
	if !s.usedBoot && (strings.TrimSpace(s.systemAppend) != "" || strings.TrimSpace(s.bootstrap) != "") {
		text = formatInitialPrompt(s.systemAppend, s.bootstrap, text)
		s.usedBoot = true
	}
	inputs := []map[string]any{{"type": "text", "text": text}}
	for _, att := range attachments {
		if att.Path != "" && strings.HasPrefix(strings.ToLower(att.MimeType), "image/") {
			inputs = append(inputs, map[string]any{
				"type": "localImage",
				"path": att.Path,
			})
		}
	}
	s.driver.todayMessages.Add(1)
	raw, err := s.call(ctx, "turn/start", map[string]any{
		"threadId": s.threadID,
		"input":    inputs,
	})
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
			_, _ = s.call(ictx, "turn/interrupt", map[string]any{
				"threadId": s.threadID,
				"turnId":   tid,
			})
		}(turnID)
	})
	s.emit(protocol.AgentEvent{Kind: "turn.started", TurnID: turnID, Engine: protocol.EngineCodex})
	return nil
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
		"jsonrpc": "2.0",
		"id":      rawID.(json.RawMessage),
		"result":  map[string]any{"decision": decision},
	})
}

func (s *codexSession) Interrupt(ctx context.Context) error {
	s.turnMu.Lock()
	tid := s.activeTurn
	s.turnMu.Unlock()
	if tid == "" {
		return nil
	}
	_, err := s.call(ctx, "turn/interrupt", map[string]any{
		"threadId": s.threadID,
		"turnId":   tid,
	})
	return err
}

func (s *codexSession) Events() <-chan protocol.AgentEvent { return s.events }

func (s *codexSession) Close() error {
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
	})
	return nil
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
				return &protocol.Attachment{
					Name: filepath.Base(cand),
					Path: cand,
					Size: st.Size(),
				}
			}
		}
	}
	if threadID != "" && itemID != "" {
		if home, err := os.UserHomeDir(); err == nil {
			base := filepath.Join(home, ".codex", "generated_images", threadID, itemID)
			for _, ext := range []string{".png", ".jpg", ".jpeg", ".webp"} {
				p := base + ext
				if st, err := os.Stat(p); err == nil && !st.IsDir() && st.Size() > 0 {
					return &protocol.Attachment{
						Name: filepath.Base(p),
						Path: p,
						Size: st.Size(),
					}
				}
			}
		}
	}
	for _, raw := range []string{imageURL, result} {
		raw = strings.TrimSpace(raw)
		if strings.HasPrefix(raw, "data:image/") {
			return &protocol.Attachment{
				Name:       "generated.png",
				MimeType:   "image/png",
				PreviewURL: raw,
			}
		}
	}
	return nil
}
