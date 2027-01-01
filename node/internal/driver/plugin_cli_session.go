package driver

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/procguard"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

type pluginCLISession struct {
	mu, turnMu                      sync.Mutex
	cfg                             config.CustomEngineConfig
	resolvedPath, tmpDir, systemCtx string
	nativeID                        string
	resolvedEnv                     map[string]string
	secrets                         []string
	opts                            SessionOptions
	statelessDone, closed           bool
	interrupted                     bool
	events                          chan protocol.AgentEvent
	baseCtx                         context.Context
	baseCancel, turnCancel          context.CancelFunc
	wg                              sync.WaitGroup
}

func (s *pluginCLISession) NativeID() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.nativeID
}

func (s *pluginCLISession) Alive() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return !s.closed && !s.statelessDone
}

func (s *pluginCLISession) Events() <-chan protocol.AgentEvent                         { return s.events }
func (s *pluginCLISession) AnswerPermission(_ context.Context, _ string, _ bool) error { return nil }

func (s *pluginCLISession) Interrupt(_ context.Context) error {
	s.mu.Lock()
	s.interrupted = true
	cancel := s.turnCancel
	s.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	return nil
}

func (s *pluginCLISession) Close() error {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return nil
	}
	s.closed, s.interrupted = true, true
	cancelTurn, cancelBase := s.turnCancel, s.baseCancel
	s.mu.Unlock()
	if cancelTurn != nil {
		cancelTurn()
	}
	if cancelBase != nil {
		cancelBase()
	}
	s.wg.Wait()
	close(s.events)
	return nil
}

func (s *pluginCLISession) emit(ev protocol.AgentEvent) {
	select {
	case s.events <- ev:
	case <-s.baseCtx.Done():
	}
}

func (s *pluginCLISession) emitTurnError(turnID string, engineID protocol.EngineID, code, msg string) {
	s.emit(protocol.AgentEvent{Kind: "error", TurnID: turnID, Engine: engineID, Code: code, Message: msg})
	s.emit(protocol.AgentEvent{Kind: "turn.completed", TurnID: turnID, Engine: engineID, Status: "failed"})
}

func (s *pluginCLISession) SendPrompt(ctx context.Context, text string, attachments ...PromptAttachment) error {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return fmt.Errorf("plugin CLI session is closed")
	}
	// Hold s.mu while incrementing s.wg so Close() cannot pass s.wg.Wait() and close(s.events)
	// concurrently with launching runTurn (prevents WaitGroup misuse and send-on-closed-channel panic).
	s.wg.Add(1)
	s.mu.Unlock()
	attCopy := append([]PromptAttachment(nil), attachments...)
	go func() {
		defer s.wg.Done()
		s.runTurn(ctx, text, attCopy)
	}()
	return nil
}

func formatPromptWithAttachments(text string, attachments []PromptAttachment, systemCtx string, isResume bool) string {
	userBody := text
	if len(attachments) > 0 {
		var sb strings.Builder
		sb.WriteString(userBody)
		sb.WriteString("\n\n[Attachments]")
		for _, att := range attachments {
			if strings.TrimSpace(att.Path) != "" {
				fmt.Fprintf(&sb, "\n- %s: %s", att.Name, att.Path)
			}
		}
		userBody = sb.String()
	}
	if !isResume && systemCtx != "" {
		return systemCtx + "\n\n" + userBody
	}
	return userBody
}

func (s *pluginCLISession) writePluginTempPromptFile(fullPrompt string) (string, error) {
	if err := os.MkdirAll(s.tmpDir, 0o700); err != nil {
		return "", fmt.Errorf("创建临时 Prompt 目录失败：%v", err)
	}
	tmpFile, err := os.CreateTemp(s.tmpDir, "prompt-*.txt")
	if err != nil {
		return "", fmt.Errorf("创建临时 Prompt 文件失败：%v", err)
	}
	path := tmpFile.Name()
	_ = tmpFile.Chmod(0o600)
	if _, err := tmpFile.WriteString(fullPrompt); err != nil {
		_ = tmpFile.Close()
		_ = os.Remove(path)
		return "", fmt.Errorf("写入临时 Prompt 文件失败：%v", err)
	}
	_ = tmpFile.Sync()
	_ = tmpFile.Close()
	return path, nil
}

func (s *pluginCLISession) finalizePluginTurnResult(
	turnID string, engineID protocol.EngineID, isResume bool, emittedText *atomic.Bool,
	wd *TurnWatchdog, turnCtx context.Context, timeoutSec int, waitErr error,
	stderrBuf *limitedBuffer, jsonlErrMu *sync.Mutex, jsonlErrMsg *string,
) {
	s.mu.Lock()
	wasInterrupted := s.interrupted || s.closed
	s.mu.Unlock()
	if wasInterrupted {
		s.emit(protocol.AgentEvent{Kind: "turn.completed", TurnID: turnID, Engine: engineID, Status: "canceled"})
		return
	}
	if wdReason := wd.Reason(); wdReason != "" {
		s.emitTurnError(turnID, engineID, "turn_watchdog_timeout", watchdogTimeoutMessage(wdReason))
		return
	}
	if errors.Is(turnCtx.Err(), context.DeadlineExceeded) {
		s.emitTurnError(turnID, engineID, "timeout", fmt.Sprintf("插件 CLI 执行超过 %d 秒已终止进程树", timeoutSec))
		return
	}
	if waitErr != nil {
		if isResume && !emittedText.Load() {
			s.mu.Lock()
			s.nativeID, s.statelessDone = "", true
			s.mu.Unlock()
		}
		jsonlErrMu.Lock()
		jErr := *jsonlErrMsg
		jsonlErrMu.Unlock()
		msg := firstNonEmptyLine(config.SanitizeSecret(stderrBuf.String(), s.secrets...), 300)
		if msg == "" && jErr != "" {
			msg = config.SanitizeSecret(jErr, s.secrets...)
		}
		if msg == "" {
			msg = config.SanitizeSecret(waitErr.Error(), s.secrets...)
		}
		s.emitTurnError(turnID, engineID, "plugin_cli_exit", fmt.Sprintf("插件 CLI 执行失败：%s", msg))
		return
	}
	s.mu.Lock()
	if len(s.cfg.ResumeArgs) == 0 || s.nativeID == "" {
		s.statelessDone = true
	}
	s.mu.Unlock()
	s.emit(protocol.AgentEvent{Kind: "turn.completed", TurnID: turnID, Engine: engineID, Status: "completed"})
}

func (s *pluginCLISession) prepareTurnContext(callCtx context.Context, timeoutSec int) (*TurnWatchdog, context.Context, func()) {
	parentCtx, cleanupParent := s.baseCtx, func() {}
	if callCtx != nil {
		var mergeCancel context.CancelFunc
		parentCtx, mergeCancel = context.WithCancel(s.baseCtx)
		stopWatch := context.AfterFunc(callCtx, mergeCancel)
		cleanupParent = func() { stopWatch(); mergeCancel() }
	}
	baseTurnCtx, baseTurnCancel := context.WithTimeout(parentCtx, time.Duration(timeoutSec)*time.Second)
	wd, turnCtx := NewTurnWatchdog(baseTurnCtx, resolveWatchdogConfig(s.opts.TurnWatchdog), nil)
	turnCancel := func() { wd.Stop(); baseTurnCancel() }
	s.mu.Lock()
	s.turnCancel = turnCancel
	s.mu.Unlock()
	return wd, turnCtx, func() {
		turnCancel()
		s.mu.Lock()
		s.turnCancel = nil
		s.mu.Unlock()
		cleanupParent()
	}
}

func startPluginCommand(cmd *exec.Cmd) (*procguard.ManagedProc, io.ReadCloser, io.ReadCloser, error) {
	proc, pipes, err := procguard.Start(cmd, procguard.StartOptions{WithStdout: true, WithStderr: true})
	if err != nil {
		return nil, nil, nil, fmt.Errorf("启动插件 CLI 失败：%v", err)
	}
	return proc, pipes.Stdout, pipes.Stderr, nil
}

func (s *pluginCLISession) runTurn(callCtx context.Context, text string, attachments []PromptAttachment) {
	s.turnMu.Lock()
	defer s.turnMu.Unlock()

	engineID := protocol.EngineID(s.cfg.ID)
	turnID := fmt.Sprintf("pcli_%d_%d", time.Now().UnixNano(), pluginTurnSeq.Add(1))
	s.emit(protocol.AgentEvent{Kind: "turn.started", TurnID: turnID, Engine: engineID})

	s.mu.Lock()
	curNativeID := s.nativeID
	s.interrupted = false
	s.mu.Unlock()

	isResume := len(s.cfg.ResumeArgs) > 0 && curNativeID != ""
	templateArgs := s.cfg.Args
	if isResume {
		templateArgs = s.cfg.ResumeArgs
	}
	fullPrompt := formatPromptWithAttachments(text, attachments, s.systemCtx, isResume)

	var promptFilePath string
	if s.cfg.PromptMode == config.PluginPromptModeTempFile {
		path, err := s.writePluginTempPromptFile(fullPrompt)
		if err != nil {
			s.emitTurnError(turnID, engineID, "plugin_cli_temp_file", config.SanitizeSecret(err.Error(), s.secrets...))
			return
		}
		promptFilePath = path
		defer func() { _ = os.Remove(promptFilePath) }()
	}

	finalArgs := buildPluginArgs(templateArgs, s.cfg.PromptMode, fullPrompt, promptFilePath, s.opts.WorkspacePath, curNativeID)
	timeoutSec := s.cfg.TimeoutSec
	if timeoutSec <= 0 {
		timeoutSec = config.DefaultPluginTimeoutSec
	}
	wd, turnCtx, cleanupCtx := s.prepareTurnContext(callCtx, timeoutSec)
	defer cleanupCtx()

	// SECURITY: Discrete OS argv only; never invoke via sh -c or cmd /c.
	cmd := exec.CommandContext(turnCtx, s.resolvedPath, finalArgs...)
	preparePluginCmdProcessGroup(cmd)
	if ws := strings.TrimSpace(s.opts.WorkspacePath); ws != "" {
		cmd.Dir = ws
	}
	cmd.Env = buildPluginCmdEnv(s.resolvedEnv, s.opts.EnvOverrides)
	if s.cfg.PromptMode == config.PluginPromptModeStdin {
		cmd.Stdin = strings.NewReader(fullPrompt)
	}

	proc, stdoutPipe, stderrPipe, err := startPluginCommand(cmd)
	if err != nil {
		s.emitTurnError(turnID, engineID, "plugin_cli_start", config.SanitizeSecret(err.Error(), s.secrets...))
		return
	}

	var emittedText atomic.Bool
	var jsonlErrMu sync.Mutex
	var jsonlErrMsg string
	stderrBuf := &limitedBuffer{limit: pluginStderrMaxBytes}
	var ioWG sync.WaitGroup
	ioWG.Add(2)
	go func() {
		defer ioWG.Done()
		defer func() { _ = stdoutPipe.Close() }()
		hb := &heartbeatReader{src: stdoutPipe, onBeat: wd.Beat}
		if s.cfg.OutputMode == config.PluginOutputModeJSONL {
			s.streamJSONLStdout(hb, turnID, engineID, &emittedText, &jsonlErrMu, &jsonlErrMsg)
		} else {
			s.streamPlainStdout(hb, turnID, engineID, &emittedText)
		}
	}()
	go func() {
		defer ioWG.Done()
		defer func() { _ = stderrPipe.Close() }()
		_, _ = io.Copy(&heartbeatWriter{dst: stderrBuf, onBeat: wd.Beat}, stderrPipe)
	}()

	waitDone, killDone := make(chan struct{}), make(chan struct{})
	var waitErr error
	go func() {
		ioWG.Wait()
		waitErr = proc.Wait()
		close(waitDone)
	}()
	go func() {
		defer close(killDone)
		select {
		case <-waitDone:
		case <-turnCtx.Done():
			select {
			case <-waitDone:
			default:
				terminatePluginCmdProcessGroupFn(proc.Cmd(), proc.Done())
			}
		}
	}()
	// Wait for both process reaping AND kill watcher exit BEFORE defer cleanupCtx() runs.
	<-waitDone
	<-killDone
	s.finalizePluginTurnResult(turnID, engineID, isResume, &emittedText, wd, turnCtx, timeoutSec, waitErr, stderrBuf, &jsonlErrMu, &jsonlErrMsg)
}

func buildPluginArgs(templateArgs []string, promptMode, fullPrompt, promptFilePath, workspacePath, sessionID string) []string {
	out := make([]string, 0, len(templateArgs)+1)
	sawPrompt, sawPromptFile := false, false
	// Single-pass replacer prevents placeholders inside user prompt text from being re-scanned.
	pairs := make([]string, 0, 6)
	if promptMode == config.PluginPromptModeArg {
		pairs = append(pairs, "{{prompt}}", fullPrompt)
	}
	if promptMode == config.PluginPromptModeTempFile {
		pairs = append(pairs, "{{prompt_file}}", promptFilePath)
	}
	pairs = append(pairs, "{{workspace}}", workspacePath, "{{session_id}}", sessionID)
	replacer := strings.NewReplacer(pairs...)

	for _, raw := range templateArgs {
		sawPrompt = sawPrompt || strings.Contains(raw, "{{prompt}}")
		sawPromptFile = sawPromptFile || strings.Contains(raw, "{{prompt_file}}")
		out = append(out, replacer.Replace(raw))
	}
	if promptMode == config.PluginPromptModeArg && !sawPrompt {
		out = append(out, fullPrompt)
	}
	if promptMode == config.PluginPromptModeTempFile && !sawPromptFile && promptFilePath != "" {
		out = append(out, promptFilePath)
	}
	return out
}
