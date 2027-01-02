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

type agyPendingPerm struct {
	rpcID           json.RawMessage
	allowID, denyID string
}

type agySession struct {
	driver                                              *AntigravityDriver
	proc                                                *procguard.ManagedProc
	stdin                                               io.WriteCloser
	stdinMu                                             sync.Mutex
	events                                              chan protocol.AgentEvent
	eventsMu                                            sync.RWMutex
	eventsClosed                                        bool
	nextID, lastContextWindow, suppressReplayRPCID      atomic.Int64
	activeTurnSeq                                       atomic.Uint64
	modelID                                             atomic.Value // string
	sessionID, systemAppend, bootstrap, isolatedTempDir string
	usedBoot                                            bool
	stderrBuf                                           *boundedTailBuffer
	watchdogCfg                                         TurnWatchdogConfig
	watchdog                                            sessionWatchdogSlot
	pendingResp, pendingPerm                            sync.Map
	done                                                chan struct{}
	closed                                              sync.Once
}

var findAgyBinaryFn = findAgyBinary

func (d *AntigravityDriver) OpenSession(ctx context.Context, opts SessionOptions) (EngineSession, error) {
	bin := findAgyBinaryFn()
	if bin == "" {
		return nil, fmt.Errorf("agy binary not found")
	}
	workspaceDir := strings.TrimSpace(opts.WorkspacePath)
	var isolatedTempDir string
	if opts.IsolatedServer && workspaceDir == "" {
		tmpDir, err := os.MkdirTemp("", "musedesk-agy-iso-*")
		if err != nil {
			return nil, fmt.Errorf("create isolated agy temp dir: %w", err)
		}
		isolatedTempDir, workspaceDir = tmpDir, tmpDir
	}
	cmd := exec.Command(bin, buildAgyACPArgs(opts)...)
	cmd.Env = BuildEngineEnvWithOverrides(opts.EnvOverrides)
	if workspaceDir != "" {
		cmd.Dir = workspaceDir
	}
	stderrBuf := newBoundedTailBuffer(4096)
	s := &agySession{
		driver: d, events: make(chan protocol.AgentEvent, 1024),
		isolatedTempDir: isolatedTempDir, done: make(chan struct{}), systemAppend: opts.SystemAppend,
		bootstrap: opts.BootstrapCtx, stderrBuf: stderrBuf, watchdogCfg: resolveWatchdogConfig(opts.TurnWatchdog),
	}
	cmd.Stderr = &heartbeatWriter{dst: stderrBuf, onBeat: s.watchdog.Beat}
	proc, pipes, err := procguard.Start(cmd, procguard.StartOptions{WithStdin: true, WithStdout: true})
	if err != nil {
		_ = s.Close()
		return nil, err
	}
	s.proc, s.stdin = proc, pipes.Stdin
	go s.readLoop(pipes.Stdout)
	if err = s.initAgyACPSession(ctx, opts, workspaceDir); err != nil {
		_ = s.Close()
		return nil, err
	}
	return s, nil
}

func (s *agySession) initAgyACPSession(ctx context.Context, opts SessionOptions, workspaceDir string) error {
	if _, err := s.call(ctx, "initialize", map[string]any{
		"protocolVersion": 1, "clientCapabilities": map[string]any{},
		"clientInfo": map[string]any{"name": "musedesk-node", "version": "0.1.0"},
	}); err != nil {
		return wrapStderrContext(fmt.Errorf("acp initialize: %w", err), s.stderrBuf)
	}
	cwd := workspaceDir
	if cwd == "" {
		cwd, _ = os.Getwd()
	}
	mcpList := acpMCPServers(opts.MCPServers)
	if opts.ResumeID != "" {
		if err := s.loadSession(ctx, opts.ResumeID, cwd, mcpList); err == nil {
			return nil
		}
	}
	raw, err := s.call(ctx, "session/new", map[string]any{"cwd": cwd, "mcpServers": mcpList})
	if err != nil && len(mcpList) > 0 {
		raw, err = s.call(ctx, "session/new", map[string]any{"cwd": cwd, "mcpServers": []any{}})
	}
	if err != nil {
		return wrapStderrContext(fmt.Errorf("acp session/new: %w", err), s.stderrBuf)
	}
	var newRes struct {
		SessionID string `json:"sessionId"`
	}
	if err := json.Unmarshal(raw, &newRes); err != nil || newRes.SessionID == "" {
		return fmt.Errorf("acp session/new missing sessionId")
	}
	s.sessionID = newRes.SessionID
	s.initContextWindowFromSessionResp(raw)
	return nil
}

func (s *agySession) loadSession(ctx context.Context, resumeID, cwd string, mcpList []any) error {
	// ACP session/load replays historical updates before returning; s.call arms suppressReplayRPCID.
	loadRaw, err := s.call(ctx, "session/load", map[string]any{"sessionId": resumeID, "cwd": cwd, "mcpServers": mcpList})
	if err != nil && len(mcpList) > 0 {
		loadRaw, err = s.call(ctx, "session/load", map[string]any{"sessionId": resumeID, "cwd": cwd, "mcpServers": []any{}})
	}
	if err != nil {
		return err
	}
	s.sessionID, s.usedBoot = resumeID, true
	s.initContextWindowFromSessionResp(loadRaw)
	return nil
}

func (s *agySession) currentModelID() string {
	if s != nil {
		if v, ok := s.modelID.Load().(string); ok {
			return v
		}
	}
	return ""
}

func (s *agySession) initContextWindowFromSessionResp(raw json.RawMessage) {
	var res struct {
		Model  string `json:"model"`
		Models *struct {
			CurrentModelID  string            `json:"currentModelId"`
			AvailableModels []json.RawMessage `json:"availableModels"`
		} `json:"models"`
	}
	if json.Unmarshal(raw, &res) != nil {
		return
	}
	modelID := strings.TrimSpace(res.Model)
	var discovered []string
	if res.Models != nil {
		if modelID == "" {
			modelID = strings.TrimSpace(res.Models.CurrentModelID)
		}
		discovered = ParseAvailableModelItems(res.Models.AvailableModels)
	}
	if modelID != "" {
		s.modelID.Store(modelID)
		s.lastContextWindow.Store(int64(defaultAgyContextWindowForModel(modelID, int(s.lastContextWindow.Load()))))
	}
	if s.driver != nil && (modelID != "" || len(discovered) > 0) {
		s.driver.RecordDiscoveredModels(modelID, discovered)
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
	if err := s.writeJSON(map[string]any{"jsonrpc": "2.0", "id": id, "method": method, "params": params}); err != nil {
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
	defer s.eventsMu.RUnlock()
	return !s.eventsClosed
}

func (s *agySession) NativeID() string                   { return s.sessionID }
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
		if s.proc != nil {
			s.proc.Terminate()
		}
		if s.isolatedTempDir != "" {
			_ = os.RemoveAll(s.isolatedTempDir)
		}
	})
	return nil
}
