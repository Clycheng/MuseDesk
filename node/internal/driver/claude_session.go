package driver

import (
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

	"github.com/musedesk/musedesk/node/internal/procguard"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

type claudeSession struct {
	driver                                                                                             *ClaudeDriver
	engineID                                                                                           protocol.EngineID
	redactSecrets                                                                                      []string
	proc                                                                                               *procguard.ManagedProc
	stdin                                                                                              io.WriteCloser
	stdinMu, turnMu                                                                                    sync.Mutex
	events                                                                                             chan protocol.AgentEvent
	eventsMu                                                                                           sync.RWMutex
	eventsClosed, usedBoot                                                                             bool
	activeTurnID, sessionID, bootstrap, mcpConfigPath                                                  string
	stderrBuf                                                                                          *boundedTailBuffer
	watchdogCfg                                                                                        TurnWatchdogConfig
	watchdog                                                                                           sessionWatchdogSlot
	lastContextWindow, lastAssistantContextTokens, lastAssistantInputTokens, lastAssistantOutputTokens atomic.Int64
	done                                                                                               chan struct{}
	closed                                                                                             sync.Once
}

func newClaudeSession(d *ClaudeDriver, stdin io.WriteCloser, opts SessionOptions) *claudeSession {
	engineID := opts.EngineIDOverride
	if engineID == "" {
		engineID = protocol.EngineClaude
	}
	return &claudeSession{
		driver:        d,
		engineID:      engineID,
		redactSecrets: append([]string(nil), opts.RedactSecrets...),
		stdin:         stdin,
		events:        make(chan protocol.AgentEvent, 128),
		done:          make(chan struct{}),
		sessionID:     opts.ResumeID,
		bootstrap:     opts.BootstrapCtx,
		usedBoot:      opts.ResumeID != "",
		watchdogCfg:   resolveWatchdogConfig(opts.TurnWatchdog),
	}
}

func buildClaudeSessionArgs(opts SessionOptions, mcpCfgPath string) []string {
	args := []string{"--print", "--verbose", "--input-format", "stream-json", "--output-format", "stream-json"}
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
	if mcpCfgPath != "" {
		args = append(args, "--mcp-config", mcpCfgPath)
	}
	if model, err := ValidateModelName(opts.Model); err == nil && model != "" {
		args = append(args, "--model", model)
	}
	return args
}

var findClaudeBinaryFn = findClaudeBinary

func (d *ClaudeDriver) OpenSession(_ context.Context, opts SessionOptions) (EngineSession, error) {
	bin := findClaudeBinaryFn()
	if bin == "" {
		return nil, fmt.Errorf("claude binary not found")
	}
	mcpCfgPath := writeClaudeMCPConfig(opts.MCPServers)
	cleanupMCP := func() {
		if mcpCfgPath != "" {
			_ = os.Remove(mcpCfgPath)
		}
	}
	cmd := exec.Command(bin, buildClaudeSessionArgs(opts, mcpCfgPath)...)
	cmd.Env = BuildEngineEnvWithOverrides(opts.EnvOverrides)
	if opts.WorkspacePath != "" {
		cmd.Dir = opts.WorkspacePath
	}
	stderrBuf := newBoundedTailBuffer(4096)
	s := newClaudeSession(d, nil, opts)
	s.stderrBuf, s.mcpConfigPath = stderrBuf, mcpCfgPath
	cmd.Stderr = &heartbeatWriter{dst: stderrBuf, onBeat: s.watchdog.Beat}
	proc, pipes, err := procguard.Start(cmd, procguard.StartOptions{WithStdin: true, WithStdout: true})
	if err != nil {
		cleanupMCP()
		return nil, err
	}
	s.proc, s.stdin = proc, pipes.Stdin
	go s.readLoop(pipes.Stdout)
	return s, nil
}

// NewClaudePipeSession creates a claudeSession backed by caller-provided pipes.
func NewClaudePipeSession(d *ClaudeDriver, stdin io.WriteCloser, stdout io.Reader, opts SessionOptions) EngineSession {
	if d == nil {
		d = NewClaudeDriver()
	}
	s := newClaudeSession(d, stdin, opts)
	go s.readLoop(stdout)
	return s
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
		entry := map[string]any{"command": c.Command, "args": c.Args}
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
	p, ok := f.Name(), false
	defer func() {
		if !ok {
			_ = f.Close()
			_ = os.Remove(p)
		}
	}()
	for _, step := range []func() error{
		func() error { return f.Chmod(0o600) },
		func() error { _, err := f.Write(raw); return err },
		f.Close,
	} {
		if err := step(); err != nil {
			return ""
		}
	}
	ok = true
	return p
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

func (s *claudeSession) effectiveEngineID() protocol.EngineID {
	if s.engineID != "" {
		return s.engineID
	}
	return protocol.EngineClaude
}

func (s *claudeSession) NativeID() string {
	s.turnMu.Lock()
	defer s.turnMu.Unlock()
	return s.sessionID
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
		if s.proc != nil {
			s.proc.Terminate()
		}
		if s.mcpConfigPath != "" {
			_ = os.Remove(s.mcpConfigPath)
		}
	})
	return nil
}
