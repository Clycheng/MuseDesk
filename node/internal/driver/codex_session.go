package driver

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/musedesk/musedesk/node/internal/procguard"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

type codexSession struct {
	driver                    *CodexDriver
	proc                      *procguard.ManagedProc
	stdin                     io.WriteCloser
	stdinMu                   sync.Mutex
	events                    chan protocol.AgentEvent
	eventsMu                  sync.RWMutex
	eventsClosed              bool
	nextID, lastContextWindow atomic.Int64
	threadID                  string
	turnMu                    sync.Mutex
	activeTurn, timedOutTurn  string
	systemAppend, bootstrap   string
	usedBoot                  bool
	stderrBuf                 *boundedTailBuffer
	watchdogCfg               TurnWatchdogConfig
	watchdog                  sessionWatchdogSlot
	pendingResp, pendingPerm  sync.Map
	done                      chan struct{}
	closed                    sync.Once
}

func buildCodexAppServerArgs(mcpServers []MCPServerConfig) []string {
	return buildCodexAppServerArgsWithModel(mcpServers, "")
}

func buildCodexAppServerArgsWithModel(mcpServers []MCPServerConfig, model string) []string {
	args := []string{"app-server"}
	if m, err := ValidateModelName(model); err == nil && m != "" {
		args = append(args, "-c", fmt.Sprintf("model=%q", m))
	}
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
	return args
}

var findCodexBinaryFn = findCodexBinary

func (d *CodexDriver) spawnAppServer(ctx context.Context, cwd string, envOverrides map[string]string, mcpServers ...MCPServerConfig) (*codexSession, error) {
	return d.spawnAppServerWithModel(ctx, cwd, envOverrides, "", mcpServers...)
}

func (d *CodexDriver) spawnAppServerWithModel(ctx context.Context, cwd string, envOverrides map[string]string, model string, mcpServers ...MCPServerConfig) (*codexSession, error) {
	bin := findCodexBinaryFn()
	if bin == "" {
		return nil, fmt.Errorf("codex binary not found")
	}
	cmd := exec.Command(bin, buildCodexAppServerArgsWithModel(mcpServers, model)...)
	cmd.Env = BuildEngineEnvWithOverrides(envOverrides)
	if cwd != "" {
		cmd.Dir = cwd
	}
	stderrBuf := newBoundedTailBuffer(4096)
	s := &codexSession{
		driver: d, events: make(chan protocol.AgentEvent, 128),
		done: make(chan struct{}), stderrBuf: stderrBuf, watchdogCfg: DefaultTurnWatchdogConfig(),
	}
	cmd.Stderr = &heartbeatWriter{dst: stderrBuf, onBeat: s.watchdog.Beat}
	proc, pipes, err := procguard.Start(cmd, procguard.StartOptions{WithStdin: true, WithStdout: true})
	if err != nil {
		return nil, err
	}
	s.proc, s.stdin = proc, pipes.Stdin
	go s.readLoop(pipes.Stdout)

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
	s, err := d.spawnAppServerWithModel(ctx, cwd, opts.EnvOverrides, opts.Model, opts.MCPServers...)
	if err != nil && len(opts.MCPServers) > 0 {
		s, err = d.spawnAppServerWithModel(ctx, cwd, opts.EnvOverrides, opts.Model)
	}
	if err != nil {
		return nil, err
	}
	s.systemAppend = opts.SystemAppend
	s.bootstrap = opts.BootstrapCtx
	s.watchdogCfg = resolveWatchdogConfig(opts.TurnWatchdog)

	// Mount unified ~/.agents/skills natively via Codex app-server API
	if opts.SkillsDir != "" {
		_, _ = s.call(ctx, "skills/extraRoots/set", map[string]any{"extraRoots": []string{opts.SkillsDir}})
	}
	approval := "on-request"
	if opts.Permission == protocol.PermissionAuto {
		approval = "never"
	}
	if opts.ResumeID != "" && s.tryResumeCodexThread(ctx, opts.ResumeID, cwd, approval) {
		return s, nil
	}

	params := map[string]any{"cwd": cwd, "approvalPolicy": approval}
	if opts.Permission == protocol.PermissionReadOnly {
		params["sandbox"] = "read-only"
	}
	if m, err := ValidateModelName(opts.Model); err == nil && m != "" {
		params["model"] = m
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

func (s *codexSession) tryResumeCodexThread(ctx context.Context, resumeID, cwd, approval string) bool {
	raw, err := s.call(ctx, "thread/resume", map[string]any{
		"threadId": resumeID, "cwd": cwd, "approvalPolicy": approval,
	})
	if err != nil {
		return false
	}
	var res struct {
		Thread struct {
			ID string `json:"id"`
		} `json:"thread"`
	}
	_ = json.Unmarshal(raw, &res)
	if res.Thread.ID != "" {
		s.threadID = res.Thread.ID
	} else {
		s.threadID = resumeID
	}
	// Native resume already holds full Codex history; avoid duplicating bootstrap unless needed
	s.usedBoot = true
	return true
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
	if err := s.writeJSON(map[string]any{"jsonrpc": "2.0", "id": id, "method": method, "params": params}); err != nil {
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
	defer s.eventsMu.RUnlock()
	return !s.eventsClosed
}

func (s *codexSession) NativeID() string                   { return s.threadID }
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
		if s.proc != nil {
			s.proc.Terminate()
		}
	})
	return nil
}
