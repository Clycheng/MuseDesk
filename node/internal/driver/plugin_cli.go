package driver

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

const (
	pluginProbeTimeout     = 10 * time.Second
	pluginDetectProbeLimit = 3 * time.Second
	pluginProbeCacheTTL    = 30 * time.Second
	pluginProbeMaxBytes    = 16 << 10 // 16 KiB
	pluginStderrMaxBytes   = 8 << 10  // 8 KiB
	pluginJSONLMaxLine     = 4 << 20  // 4 MiB
	pluginMaxVersionRunes  = 80
)

var (
	pluginTurnSeq                    atomic.Uint64
	ansiEscapeRe                     = regexp.MustCompile(`\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)`)
	terminatePluginCmdProcessGroupFn = terminatePluginCmdProcessGroup
)

// PluginCLITestResult holds the sanitized result of probing a plugin CLI executable.
type PluginCLITestResult struct {
	LatencyMs    int64
	Version      string
	ResolvedPath string
}

// PluginCLIDriver executes any local CLI agent declaratively using discrete OS argv
// (never via sh -c or cmd /c) with cross-platform process-tree teardown.
type PluginCLIDriver struct {
	cfg    config.CustomEngineConfig
	tmpDir string

	probeMu      sync.Mutex
	probePath    string
	probeVersion string
	probeAt      time.Time
}

// NewPluginCLIDriver constructs a declarative local CLI EngineDriver.
func NewPluginCLIDriver(cfg config.CustomEngineConfig, tmpDir string) *PluginCLIDriver {
	return &PluginCLIDriver{
		cfg:    cfg,
		tmpDir: strings.TrimSpace(tmpDir),
	}
}

func (d *PluginCLIDriver) ID() protocol.EngineID {
	return protocol.EngineID(d.cfg.ID)
}

func (d *PluginCLIDriver) DisplayName() string {
	if strings.TrimSpace(d.cfg.DisplayName) != "" {
		return d.cfg.DisplayName
	}
	return d.cfg.ID
}

func (d *PluginCLIDriver) Capabilities() protocol.EngineCapabilities {
	return protocol.EngineCapabilities{
		SupportsQuota:    false,
		SupportsTools:    true,
		SupportsThinking: false,
		SupportsVision:   false,
	}
}

// InvalidateProbeCache clears cached version probe output so the next Detect re-probes.
func (d *PluginCLIDriver) InvalidateProbeCache() {
	d.probeMu.Lock()
	d.probePath = ""
	d.probeVersion = ""
	d.probeAt = time.Time{}
	d.probeMu.Unlock()
}

// QuickReady checks whether this plugin CLI is enabled, its executable resolves on disk,
// and none of its $HOST_VAR references are missing — purely in-process without spawning
// a subprocess, safe to call when a caller cannot afford subprocess latency.
func (d *PluginCLIDriver) QuickReady() bool {
	if !d.cfg.Enabled {
		return false
	}
	if _, err := resolvePluginBinary(d.cfg.Command); err != nil {
		return false
	}
	_, missingVars := config.ResolveEnvMap(d.cfg.Env)
	return len(missingVars) == 0
}

// CleanupStalePluginTempFiles removes abandoned prompt-*.txt temp files older than maxAge.
func CleanupStalePluginTempFiles(tmpDir string, maxAge time.Duration) {
	dir := strings.TrimSpace(tmpDir)
	if dir == "" {
		return
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	cutoff := time.Now().Add(-maxAge)
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if !strings.HasPrefix(name, "prompt-") || !strings.HasSuffix(name, ".txt") {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		if info.ModTime().Before(cutoff) {
			_ = os.Remove(filepath.Join(dir, name))
		}
	}
}

func resolvePluginBinary(command string) (string, error) {
	if strings.ContainsAny(command, "\r\n\x00") {
		return "", fmt.Errorf("命令包含非法控制字符")
	}
	cmd := strings.TrimSpace(command)
	if cmd == "" {
		return "", fmt.Errorf("可执行命令不能为空")
	}

	isPathLike := filepath.IsAbs(cmd) ||
		strings.ContainsRune(cmd, '/') ||
		strings.ContainsRune(cmd, '\\') ||
		strings.HasPrefix(cmd, "~")

	if isPathLike {
		expanded := cmd
		if expanded == "~" || strings.HasPrefix(expanded, "~/") || strings.HasPrefix(expanded, `~\`) {
			if home, err := os.UserHomeDir(); err == nil && home != "" {
				if expanded == "~" {
					expanded = home
				} else {
					expanded = filepath.Join(home, expanded[2:])
				}
			}
		}
		cleaned := filepath.Clean(expanded)
		info, err := os.Stat(cleaned)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				return "", fmt.Errorf("未找到指定路径的可执行文件：%s", cleaned)
			}
			return "", fmt.Errorf("无法访问可执行文件 %s：%v", cleaned, err)
		}
		if info.IsDir() {
			return "", fmt.Errorf("指定路径是目录而非可执行文件：%s", cleaned)
		}
		if runtime.GOOS != "windows" && info.Mode()&0o111 == 0 {
			return "", fmt.Errorf("文件不可执行（缺少 +x 权限）：%s", cleaned)
		}
		return cleaned, nil
	}

	home, _ := os.UserHomeDir()
	var unixCandidates []string
	if home != "" {
		unixCandidates = append(unixCandidates,
			filepath.Join(home, ".local", "bin", cmd),
			filepath.Join(home, ".cargo", "bin", cmd),
			filepath.Join(home, ".npm-global", "bin", cmd),
		)
	}
	unixCandidates = append(unixCandidates,
		filepath.Join("/opt/homebrew/bin", cmd),
		filepath.Join("/usr/local/bin", cmd),
		filepath.Join("/usr/bin", cmd),
	)

	found := findCLIBinaryWithEnv(defaultCLILookupEnv(), cmd, unixCandidates, nil, nil)
	if found == "" {
		return "", fmt.Errorf("未在本机 PATH 或常见目录中找到可执行命令 %q", cmd)
	}
	if runtime.GOOS != "windows" {
		if info, err := os.Stat(found); err == nil && !info.IsDir() && info.Mode()&0o111 == 0 {
			return "", fmt.Errorf("文件不可执行（缺少 +x 权限）：%s", found)
		}
	}
	return found, nil
}

func buildPluginCmdEnv(extraEnv map[string]string, sessionOverrides map[string]string) []string {
	overrides := map[string]string{
		"PYTHONUTF8":       "1",
		"PYTHONIOENCODING": "utf-8",
		"NO_COLOR":         "1",
		"TERM":             "dumb",
	}
	for k, v := range sessionOverrides {
		if strings.TrimSpace(k) != "" {
			overrides[k] = v
		}
	}
	for k, v := range extraEnv {
		if strings.TrimSpace(k) != "" {
			overrides[k] = v
		}
	}

	overrideKeySet := make(map[string]bool, len(overrides))
	for k := range overrides {
		if runtime.GOOS == "windows" {
			overrideKeySet[strings.ToUpper(k)] = true
		} else {
			overrideKeySet[k] = true
		}
	}

	base := os.Environ()
	out := make([]string, 0, len(base)+len(overrides))
	for _, entry := range base {
		k, _, ok := strings.Cut(entry, "=")
		if !ok {
			continue
		}
		lookup := k
		if runtime.GOOS == "windows" {
			lookup = strings.ToUpper(k)
		}
		if overrideKeySet[lookup] {
			continue
		}
		out = append(out, entry)
	}
	for k, v := range overrides {
		out = append(out, k+"="+v)
	}
	return out
}

func stripANSI(s string) string {
	return ansiEscapeRe.ReplaceAllString(s, "")
}

func firstNonEmptyLine(s string, maxRunes int) string {
	clean := stripANSI(s)
	clean = strings.ReplaceAll(clean, "\r\n", "\n")
	clean = strings.ReplaceAll(clean, "\r", "\n")
	for _, line := range strings.Split(clean, "\n") {
		t := strings.TrimSpace(line)
		if t == "" {
			continue
		}
		if maxRunes > 0 && utf8.RuneCountInString(t) > maxRunes {
			runes := []rune(t)
			return string(runes[:maxRunes])
		}
		return t
	}
	return ""
}

type limitedBuffer struct {
	mu    sync.Mutex
	limit int
	buf   bytes.Buffer
}

func (lb *limitedBuffer) Write(p []byte) (int, error) {
	lb.mu.Lock()
	defer lb.mu.Unlock()
	if lb.limit <= 0 {
		return len(p), nil
	}
	rem := lb.limit - lb.buf.Len()
	if rem > 0 {
		if len(p) > rem {
			_, _ = lb.buf.Write(p[:rem])
		} else {
			_, _ = lb.buf.Write(p)
		}
	}
	return len(p), nil
}

func (lb *limitedBuffer) String() string {
	lb.mu.Lock()
	defer lb.mu.Unlock()
	return lb.buf.String()
}

func runVersionProbe(ctx context.Context, resolvedPath string, versionArgs []string, resolvedEnv map[string]string, secrets []string, timeout time.Duration) (string, error) {
	if len(versionArgs) == 0 {
		return "", nil
	}
	probeCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	cmd := exec.CommandContext(probeCtx, resolvedPath, versionArgs...)
	preparePluginCmdProcessGroup(cmd)
	cmd.Env = buildPluginCmdEnv(resolvedEnv, nil)
	stdoutBuf := &limitedBuffer{limit: pluginProbeMaxBytes}
	stderrBuf := &limitedBuffer{limit: pluginProbeMaxBytes}
	cmd.Stdout = stdoutBuf
	cmd.Stderr = stderrBuf

	if err := cmd.Start(); err != nil {
		return "", fmt.Errorf("无法启动命令：%s", config.SanitizeSecret(err.Error(), secrets...))
	}

	waitDone := make(chan struct{})
	var waitErr error
	go func() {
		waitErr = cmd.Wait()
		close(waitDone)
	}()

	select {
	case <-waitDone:
	case <-probeCtx.Done():
		select {
		case <-waitDone:
		default:
			terminatePluginCmdProcessGroupFn(cmd, waitDone)
			<-waitDone
			return "", fmt.Errorf("版本探活超过 %d 秒无响应（可在高级设置调整版本探活参数）", int(timeout.Seconds()))
		}
	}

	outStr := config.SanitizeSecret(stdoutBuf.String(), secrets...)
	errStr := config.SanitizeSecret(stderrBuf.String(), secrets...)
	if waitErr != nil {
		detail := firstNonEmptyLine(errStr, 160)
		if detail == "" {
			detail = firstNonEmptyLine(outStr, 160)
		}
		if detail == "" {
			detail = config.SanitizeSecret(waitErr.Error(), secrets...)
		}
		return "", fmt.Errorf("版本探活退出异常：%s（可在高级设置调整版本探活参数）", detail)
	}

	ver := firstNonEmptyLine(outStr, pluginMaxVersionRunes)
	if ver == "" {
		ver = firstNonEmptyLine(errStr, pluginMaxVersionRunes)
	}
	return config.SanitizeSecret(ver, secrets...), nil
}

// TestPluginCLIEngine validates config, resolves the executable, and runs versionArgs (non-billable).
func TestPluginCLIEngine(ctx context.Context, cfg config.CustomEngineConfig) (*PluginCLITestResult, error) {
	started := time.Now()
	cfg.Kind = protocol.EngineKindPluginCLI
	if err := config.ValidateCustomEngineConfig(&cfg); err != nil {
		return nil, err
	}
	secrets := config.CollectEnvSecrets(cfg.Env)

	resolvedEnv, missingVars := config.ResolveEnvMap(cfg.Env)
	if len(missingVars) > 0 {
		refs := make([]string, len(missingVars))
		for i, name := range missingVars {
			refs[i] = "$" + name
		}
		return nil, fmt.Errorf("缺少本机环境变量 %s", strings.Join(refs, ", "))
	}

	resolvedPath, err := resolvePluginBinary(cfg.Command)
	if err != nil {
		return nil, fmt.Errorf("%s", config.SanitizeSecret(err.Error(), secrets...))
	}

	ver, err := runVersionProbe(ctx, resolvedPath, cfg.VersionArgs, resolvedEnv, secrets, pluginProbeTimeout)
	if err != nil {
		return nil, err
	}
	return &PluginCLITestResult{
		LatencyMs:    time.Since(started).Milliseconds(),
		Version:      ver,
		ResolvedPath: resolvedPath,
	}, nil
}

func (d *PluginCLIDriver) Detect(ctx context.Context) (protocol.EngineStatus, error) {
	enabled := d.cfg.Enabled
	caps := d.Capabilities()
	st := protocol.EngineStatus{
		Engine:        d.ID(),
		DisplayName:   d.DisplayName(),
		Kind:          protocol.EngineKindPluginCLI,
		Provider:      d.cfg.Provider,
		Command:       d.cfg.Command,
		AccentColor:   d.cfg.AccentColor,
		ContextWindow: d.cfg.ContextWindow,
		Enabled:       &enabled,
		Capabilities:  &caps,
		Source:        d.cfg.Source,
	}

	resolvedPath, err := resolvePluginBinary(d.cfg.Command)
	if err != nil {
		lbl := "未找到命令"
		st.Installed = false
		st.LoggedIn = false
		st.AccountLabel = &lbl
		return st, nil
	}
	st.Installed = true
	st.BinPath = &resolvedPath

	resolvedEnv, missingVars := config.ResolveEnvMap(d.cfg.Env)
	if len(missingVars) > 0 {
		lbl := "缺少环境变量 $" + missingVars[0]
		st.LoggedIn = false
		st.AccountLabel = &lbl
		return st, nil
	}

	if !d.cfg.Enabled {
		lbl := d.cfg.Command
		st.LoggedIn = false
		st.AccountLabel = &lbl
		return st, nil
	}

	st.LoggedIn = true
	lbl := d.cfg.Command
	st.AccountLabel = &lbl

	// Cached lightweight version probe (never blocks readiness if CLI ignores --version).
	d.probeMu.Lock()
	cachedValid := d.probePath == resolvedPath && !d.probeAt.IsZero() && time.Since(d.probeAt) < pluginProbeCacheTTL
	cachedVer := d.probeVersion
	d.probeMu.Unlock()

	if cachedValid {
		if cachedVer != "" {
			v := cachedVer
			st.Version = &v
		}
		return st, nil
	}

	if len(d.cfg.VersionArgs) > 0 {
		secrets := config.CollectEnvSecrets(d.cfg.Env)
		ver, probeErr := runVersionProbe(ctx, resolvedPath, d.cfg.VersionArgs, resolvedEnv, secrets, pluginDetectProbeLimit)
		if probeErr != nil {
			ver = ""
		}
		d.probeMu.Lock()
		d.probePath = resolvedPath
		d.probeVersion = ver
		d.probeAt = time.Now()
		d.probeMu.Unlock()
		if ver != "" {
			v := ver
			st.Version = &v
		}
	}
	return st, nil
}

func (d *PluginCLIDriver) Quota(ctx context.Context) (*protocol.EngineQuota, error) {
	st, _ := d.Detect(ctx)
	plan := "Plugin CLI"
	return &protocol.EngineQuota{
		Engine:       d.ID(),
		LoggedIn:     st.LoggedIn,
		AccountLabel: st.AccountLabel,
		PlanLabel:    &plan,
		Buckets:      []protocol.QuotaBucket{},
	}, nil
}

func (d *PluginCLIDriver) OpenSession(_ context.Context, opts SessionOptions) (EngineSession, error) {
	if !d.cfg.Enabled {
		return nil, fmt.Errorf("插件 CLI 引擎 %q 当前已停用", d.DisplayName())
	}
	resolvedEnv, missingVars := config.ResolveEnvMap(d.cfg.Env)
	if len(missingVars) > 0 {
		return nil, fmt.Errorf("插件 CLI 引擎 %q 缺少环境变量 $%s", d.DisplayName(), missingVars[0])
	}
	resolvedPath, err := resolvePluginBinary(d.cfg.Command)
	if err != nil {
		return nil, err
	}

	var sysParts []string
	if s := strings.TrimSpace(opts.SystemAppend); s != "" {
		sysParts = append(sysParts, s)
	}
	if b := strings.TrimSpace(opts.BootstrapCtx); b != "" {
		sysParts = append(sysParts, b)
	}

	tmpDir := d.tmpDir
	if tmpDir == "" {
		if baseDir, err := config.BaseDir(); err == nil && baseDir != "" {
			tmpDir = filepath.Join(baseDir, "tmp", "plugin-cli")
		} else {
			tmpDir = filepath.Join(os.TempDir(), "musedesk-plugin-cli")
		}
	}

	baseCtx, baseCancel := context.WithCancel(context.Background())
	return &pluginCLISession{
		cfg:          d.cfg,
		resolvedPath: resolvedPath,
		resolvedEnv:  resolvedEnv,
		secrets:      config.CollectEnvSecrets(d.cfg.Env),
		tmpDir:       tmpDir,
		opts:         opts,
		systemCtx:    strings.Join(sysParts, "\n\n"),
		nativeID:     strings.TrimSpace(opts.ResumeID),
		events:       make(chan protocol.AgentEvent, 256),
		baseCtx:      baseCtx,
		baseCancel:   baseCancel,
	}, nil
}

type pluginCLISession struct {
	mu            sync.Mutex
	turnMu        sync.Mutex
	cfg           config.CustomEngineConfig
	resolvedPath  string
	resolvedEnv   map[string]string
	secrets       []string
	tmpDir        string
	opts          SessionOptions
	systemCtx     string
	nativeID      string
	statelessDone bool
	closed        bool
	events        chan protocol.AgentEvent
	baseCtx       context.Context
	baseCancel    context.CancelFunc
	turnCancel    context.CancelFunc
	interrupted   bool
	wg            sync.WaitGroup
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

func (s *pluginCLISession) Events() <-chan protocol.AgentEvent {
	return s.events
}

func (s *pluginCLISession) AnswerPermission(_ context.Context, _ string, _ bool) error {
	return nil
}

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
	s.closed = true
	s.interrupted = true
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
	close(s.events)
	return nil
}

func (s *pluginCLISession) emit(ev protocol.AgentEvent) {
	select {
	case s.events <- ev:
	case <-s.baseCtx.Done():
	}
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

func (s *pluginCLISession) runTurn(callCtx context.Context, text string, attachments []PromptAttachment) {
	s.turnMu.Lock()
	defer s.turnMu.Unlock()

	engineID := protocol.EngineID(s.cfg.ID)
	turnID := fmt.Sprintf("pcli_%d_%d", time.Now().UnixNano(), pluginTurnSeq.Add(1))
	s.emit(protocol.AgentEvent{
		Kind:   "turn.started",
		TurnID: turnID,
		Engine: engineID,
	})

	s.mu.Lock()
	curNativeID := s.nativeID
	s.interrupted = false
	s.mu.Unlock()

	isResume := len(s.cfg.ResumeArgs) > 0 && curNativeID != ""
	templateArgs := s.cfg.Args
	if isResume {
		templateArgs = s.cfg.ResumeArgs
	}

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

	fullPrompt := userBody
	if !isResume && s.systemCtx != "" {
		fullPrompt = s.systemCtx + "\n\n" + userBody
	}

	var promptFilePath string
	if s.cfg.PromptMode == config.PluginPromptModeTempFile {
		if err := os.MkdirAll(s.tmpDir, 0o700); err != nil {
			s.emit(protocol.AgentEvent{
				Kind:    "error",
				TurnID:  turnID,
				Engine:  engineID,
				Code:    "plugin_cli_temp_file",
				Message: config.SanitizeSecret(fmt.Sprintf("创建临时 Prompt 目录失败：%v", err), s.secrets...),
			})
			s.emit(protocol.AgentEvent{Kind: "turn.completed", TurnID: turnID, Engine: engineID, Status: "failed"})
			return
		}
		tmpFile, err := os.CreateTemp(s.tmpDir, "prompt-*.txt")
		if err != nil {
			s.emit(protocol.AgentEvent{
				Kind:    "error",
				TurnID:  turnID,
				Engine:  engineID,
				Code:    "plugin_cli_temp_file",
				Message: config.SanitizeSecret(fmt.Sprintf("创建临时 Prompt 文件失败：%v", err), s.secrets...),
			})
			s.emit(protocol.AgentEvent{Kind: "turn.completed", TurnID: turnID, Engine: engineID, Status: "failed"})
			return
		}
		promptFilePath = tmpFile.Name()
		defer func() {
			_ = os.Remove(promptFilePath)
		}()
		_ = tmpFile.Chmod(0o600)
		if _, err := tmpFile.WriteString(fullPrompt); err != nil {
			_ = tmpFile.Close()
			s.emit(protocol.AgentEvent{
				Kind:    "error",
				TurnID:  turnID,
				Engine:  engineID,
				Code:    "plugin_cli_temp_file",
				Message: config.SanitizeSecret(fmt.Sprintf("写入临时 Prompt 文件失败：%v", err), s.secrets...),
			})
			s.emit(protocol.AgentEvent{Kind: "turn.completed", TurnID: turnID, Engine: engineID, Status: "failed"})
			return
		}
		_ = tmpFile.Sync()
		_ = tmpFile.Close()
	}

	finalArgs := buildPluginArgs(templateArgs, s.cfg.PromptMode, fullPrompt, promptFilePath, s.opts.WorkspacePath, curNativeID)

	timeoutSec := s.cfg.TimeoutSec
	if timeoutSec <= 0 {
		timeoutSec = config.DefaultPluginTimeoutSec
	}
	parentCtx := s.baseCtx
	if callCtx != nil {
		// Merge caller cancellation with session base context.
		var mergeCancel context.CancelFunc
		parentCtx, mergeCancel = context.WithCancel(s.baseCtx)
		stopWatch := context.AfterFunc(callCtx, mergeCancel)
		defer func() {
			stopWatch()
			mergeCancel()
		}()
	}
	baseTurnCtx, baseTurnCancel := context.WithTimeout(parentCtx, time.Duration(timeoutSec)*time.Second)
	wd, turnCtx := NewTurnWatchdog(baseTurnCtx, resolveWatchdogConfig(s.opts.TurnWatchdog), nil)
	turnCancel := func() {
		wd.Stop()
		baseTurnCancel()
	}
	s.mu.Lock()
	s.turnCancel = turnCancel
	s.mu.Unlock()
	defer func() {
		turnCancel()
		s.mu.Lock()
		s.turnCancel = nil
		s.mu.Unlock()
	}()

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

	stdoutPipe, err := cmd.StdoutPipe()
	if err != nil {
		s.emit(protocol.AgentEvent{
			Kind:    "error",
			TurnID:  turnID,
			Engine:  engineID,
			Code:    "plugin_cli_start",
			Message: config.SanitizeSecret(fmt.Sprintf("创建 stdout 管道失败：%v", err), s.secrets...),
		})
		s.emit(protocol.AgentEvent{Kind: "turn.completed", TurnID: turnID, Engine: engineID, Status: "failed"})
		return
	}
	stderrPipe, err := cmd.StderrPipe()
	if err != nil {
		s.emit(protocol.AgentEvent{
			Kind:    "error",
			TurnID:  turnID,
			Engine:  engineID,
			Code:    "plugin_cli_start",
			Message: config.SanitizeSecret(fmt.Sprintf("创建 stderr 管道失败：%v", err), s.secrets...),
		})
		s.emit(protocol.AgentEvent{Kind: "turn.completed", TurnID: turnID, Engine: engineID, Status: "failed"})
		return
	}

	if err := cmd.Start(); err != nil {
		s.emit(protocol.AgentEvent{
			Kind:    "error",
			TurnID:  turnID,
			Engine:  engineID,
			Code:    "plugin_cli_start",
			Message: config.SanitizeSecret(fmt.Sprintf("启动插件 CLI 失败：%v", err), s.secrets...),
		})
		s.emit(protocol.AgentEvent{Kind: "turn.completed", TurnID: turnID, Engine: engineID, Status: "failed"})
		return
	}

	var emittedText atomic.Bool
	var jsonlErrMu sync.Mutex
	var jsonlErrMsg string
	stderrBuf := &limitedBuffer{limit: pluginStderrMaxBytes}

	var ioWG sync.WaitGroup
	ioWG.Add(2)

	// Read stdout (plain_stream or jsonl), beating the watchdog on every chunk.
	go func() {
		defer ioWG.Done()
		hbStdout := &heartbeatReader{src: stdoutPipe, onBeat: wd.Beat}
		if s.cfg.OutputMode == config.PluginOutputModeJSONL {
			s.streamJSONLStdout(hbStdout, turnID, engineID, &emittedText, &jsonlErrMu, &jsonlErrMsg)
		} else {
			s.streamPlainStdout(hbStdout, turnID, engineID, &emittedText)
		}
	}()

	// Capture stderr without polluting assistant message stream, while beating the watchdog.
	go func() {
		defer ioWG.Done()
		_, _ = io.Copy(&heartbeatWriter{dst: stderrBuf, onBeat: wd.Beat}, stderrPipe)
	}()

	waitDone := make(chan struct{})
	var waitErr error
	go func() {
		ioWG.Wait()
		waitErr = cmd.Wait()
		close(waitDone)
	}()

	// Watch context cancellation / timeout and kill the entire process tree.
	killDone := make(chan struct{})
	go func() {
		defer close(killDone)
		select {
		case <-waitDone:
			return
		case <-turnCtx.Done():
			select {
			case <-waitDone:
				return
			default:
			}
			terminatePluginCmdProcessGroupFn(cmd, waitDone)
		}
	}()

	// Wait for both process reaping AND the kill watcher exit BEFORE cancelling turnCtx
	// (via defer turnCancel), ensuring a normal exit never races into terminatePluginCmdProcessGroup
	// with a reaped PID.
	<-waitDone
	<-killDone

	s.mu.Lock()
	wasInterrupted := s.interrupted || s.closed
	s.mu.Unlock()

	if wasInterrupted {
		s.emit(protocol.AgentEvent{
			Kind:   "turn.completed",
			TurnID: turnID,
			Engine: engineID,
			Status: "canceled",
		})
		return
	}

	if wdReason := wd.Reason(); wdReason != "" {
		s.emit(protocol.AgentEvent{
			Kind:    "error",
			TurnID:  turnID,
			Engine:  engineID,
			Code:    "turn_watchdog_timeout",
			Message: watchdogTimeoutMessage(wdReason),
		})
		s.emit(protocol.AgentEvent{
			Kind:   "turn.completed",
			TurnID: turnID,
			Engine: engineID,
			Status: "failed",
		})
		return
	}

	if errors.Is(turnCtx.Err(), context.DeadlineExceeded) {
		s.emit(protocol.AgentEvent{
			Kind:    "error",
			TurnID:  turnID,
			Engine:  engineID,
			Code:    "timeout",
			Message: fmt.Sprintf("插件 CLI 执行超过 %d 秒已终止进程树", timeoutSec),
		})
		s.emit(protocol.AgentEvent{
			Kind:   "turn.completed",
			TurnID: turnID,
			Engine: engineID,
			Status: "failed",
		})
		return
	}

	if waitErr != nil {
		if isResume && !emittedText.Load() {
			// Clear stale native session ID so the next turn falls back to fresh 3-layer memory.
			s.mu.Lock()
			s.nativeID = ""
			s.statelessDone = true
			s.mu.Unlock()
		}
		stderrClean := firstNonEmptyLine(config.SanitizeSecret(stderrBuf.String(), s.secrets...), 300)
		jsonlErrMu.Lock()
		jErr := jsonlErrMsg
		jsonlErrMu.Unlock()
		msg := stderrClean
		if msg == "" && jErr != "" {
			msg = config.SanitizeSecret(jErr, s.secrets...)
		}
		if msg == "" {
			msg = config.SanitizeSecret(waitErr.Error(), s.secrets...)
		}
		s.emit(protocol.AgentEvent{
			Kind:    "error",
			TurnID:  turnID,
			Engine:  engineID,
			Code:    "plugin_cli_exit",
			Message: fmt.Sprintf("插件 CLI 执行失败：%s", msg),
		})
		s.emit(protocol.AgentEvent{
			Kind:   "turn.completed",
			TurnID: turnID,
			Engine: engineID,
			Status: "failed",
		})
		return
	}

	s.mu.Lock()
	if len(s.cfg.ResumeArgs) == 0 || s.nativeID == "" {
		s.statelessDone = true
	}
	s.mu.Unlock()

	s.emit(protocol.AgentEvent{
		Kind:   "turn.completed",
		TurnID: turnID,
		Engine: engineID,
		Status: "completed",
	})
}

func buildPluginArgs(templateArgs []string, promptMode, fullPrompt, promptFilePath, workspacePath, sessionID string) []string {
	out := make([]string, 0, len(templateArgs)+1)
	sawPrompt := false
	sawPromptFile := false

	// Single-pass replacer prevents placeholders inside user prompt text (e.g. literal
	// "{{workspace}}" or "{{session_id}}") from being re-scanned and expanded.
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
		if strings.Contains(raw, "{{prompt}}") {
			sawPrompt = true
		}
		if strings.Contains(raw, "{{prompt_file}}") {
			sawPromptFile = true
		}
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

func (s *pluginCLISession) streamPlainStdout(r io.Reader, turnID string, engineID protocol.EngineID, emitted *atomic.Bool) {
	buf := make([]byte, 4096)
	var pending []byte
	flushChunk := func(rawBytes []byte) {
		if len(rawBytes) == 0 {
			return
		}
		chunk := stripANSI(string(rawBytes))
		chunk = config.SanitizeSecret(chunk, s.secrets...)
		if chunk == "" {
			return
		}
		emitted.Store(true)
		s.emit(protocol.AgentEvent{
			Kind:   "message.delta",
			TurnID: turnID,
			Engine: engineID,
			Delta:  chunk,
		})
	}

	for {
		n, err := r.Read(buf)
		if n > 0 {
			pending = append(pending, buf[:n]...)
			safeLen := safePlainStreamPrefixLen(pending)
			if safeLen > 0 {
				flushChunk(pending[:safeLen])
				pending = append(pending[:0], pending[safeLen:]...)
			}
		}
		if err != nil {
			if len(pending) > 0 {
				flushChunk(pending)
			}
			return
		}
	}
}

// safePlainStreamPrefixLen finds the longest safe prefix ending on a complete UTF-8 rune
// boundary and NOT inside a partial ANSI escape sequence (CSI/OSC) split across reads.
func safePlainStreamPrefixLen(b []byte) int {
	limit := validUTF8PrefixLen(b)
	if limit == 0 {
		return 0
	}
	const maxIncompleteANSI = 64
	searchStart := limit - maxIncompleteANSI
	if searchStart < 0 {
		searchStart = 0
	}
	escIdx := bytes.LastIndexByte(b[searchStart:limit], 0x1b)
	if escIdx < 0 {
		return limit
	}
	absEsc := searchStart + escIdx
	tail := b[absEsc:limit]
	if isIncompleteANSISequence(tail) {
		return absEsc
	}
	return limit
}

func isIncompleteANSISequence(tail []byte) bool {
	if len(tail) == 0 || tail[0] != 0x1b {
		return false
	}
	if len(tail) == 1 {
		return true
	}
	switch tail[1] {
	case '[':
		// CSI sequence ends with a byte in 0x40..0x7E.
		for i := 2; i < len(tail); i++ {
			c := tail[i]
			if c >= 0x40 && c <= 0x7e {
				return false
			}
		}
		return true
	case ']':
		// OSC sequence ends with BEL (0x07) or ST (ESC \).
		for i := 2; i < len(tail); i++ {
			if tail[i] == 0x07 {
				return false
			}
			if tail[i] == 0x1b && i+1 < len(tail) && tail[i+1] == '\\' {
				return false
			}
		}
		return true
	default:
		return false
	}
}

// validUTF8PrefixLen returns the longest prefix length ending on a complete UTF-8 rune boundary.
// Trailing incomplete multi-byte sequences (up to 3 bytes) are held back for the next read.
func validUTF8PrefixLen(b []byte) int {
	n := len(b)
	if n == 0 {
		return 0
	}
	// Inspect up to the last 3 bytes to see if there is a trailing incomplete rune start.
	checkStart := n - 3
	if checkStart < 0 {
		checkStart = 0
	}
	for i := n - 1; i >= checkStart; i-- {
		if utf8.RuneStart(b[i]) {
			if utf8.FullRune(b[i:]) {
				return n
			}
			return i
		}
	}
	return n
}

func (s *pluginCLISession) streamJSONLStdout(r io.Reader, turnID string, engineID protocol.EngineID, emitted *atomic.Bool, errMu *sync.Mutex, errMsg *string) {
	br := bufio.NewReaderSize(r, 64*1024)
	for {
		line, err := readLineBounded(br, pluginJSONLMaxLine)
		if len(line) > 0 {
			s.handleJSONLLine(line, turnID, engineID, emitted, errMu, errMsg)
		}
		if err != nil {
			return
		}
	}
}

func readLineBounded(br *bufio.Reader, maxBytes int) (string, error) {
	var out bytes.Buffer
	for {
		frag, isPrefix, err := br.ReadLine()
		if len(frag) > 0 && out.Len() < maxBytes {
			rem := maxBytes - out.Len()
			if len(frag) > rem {
				_, _ = out.Write(frag[:rem])
			} else {
				_, _ = out.Write(frag)
			}
		}
		if err != nil {
			return out.String(), err
		}
		if !isPrefix {
			return out.String(), nil
		}
	}
}

func (s *pluginCLISession) handleJSONLLine(line string, turnID string, engineID protocol.EngineID, emitted *atomic.Bool, errMu *sync.Mutex, errMsg *string) {
	trimmed := strings.TrimSpace(line)
	if trimmed == "" {
		return
	}

	var obj map[string]any
	if err := json.Unmarshal([]byte(trimmed), &obj); err != nil || obj == nil {
		// Fallback for non-JSON lines (e.g. CLI plain text output).
		clean := stripANSI(line)
		clean = config.SanitizeSecret(clean, s.secrets...)
		if strings.TrimSpace(clean) != "" {
			emitted.Store(true)
			s.emit(protocol.AgentEvent{
				Kind:   "message.delta",
				TurnID: turnID,
				Engine: engineID,
				Delta:  clean + "\n",
			})
		}
		return
	}

	if sid := extractJSONLSessionID(obj); sid != "" {
		s.mu.Lock()
		s.nativeID = sid
		s.mu.Unlock()
	}

	if typ, _ := obj["type"].(string); strings.EqualFold(typ, "error") {
		msg := extractJSONLStringByPath(obj, "message")
		if msg == "" {
			msg = extractJSONLStringByPath(obj, "error.message")
		}
		if msg == "" {
			msg = extractJSONLStringByPath(obj, "error")
		}
		if msg != "" {
			errMu.Lock()
			*errMsg = msg
			errMu.Unlock()
		}
	}

	var delta string
	if s.cfg.JSONLTextField != "" {
		delta = extractJSONLStringByPath(obj, s.cfg.JSONLTextField)
	} else {
		delta = extractJSONLDefaultText(obj)
	}
	if delta == "" {
		return
	}
	delta = config.SanitizeSecret(stripANSI(delta), s.secrets...)
	if delta == "" {
		return
	}
	emitted.Store(true)
	s.emit(protocol.AgentEvent{
		Kind:   "message.delta",
		TurnID: turnID,
		Engine: engineID,
		Delta:  delta,
	})
}

func extractJSONLSessionID(obj map[string]any) string {
	for _, path := range []string{
		"session_id",
		"sessionId",
		"thread_id",
		"conversation_id",
		"data.session_id",
		"data.sessionId",
		"data.thread_id",
		"data.conversation_id",
	} {
		if val := strings.TrimSpace(extractJSONLStringByPath(obj, path)); val != "" && len(val) <= 128 {
			return val
		}
	}
	return ""
}

func extractJSONLDefaultText(obj map[string]any) string {
	for _, path := range []string{
		"delta",
		"delta.text",
		"delta.content",
		"text",
		"content",
		"message.content",
		"result",
	} {
		if val := extractJSONLStringByPath(obj, path); val != "" {
			return val
		}
	}
	return ""
}

func extractJSONLStringByPath(root any, path string) string {
	parts := strings.Split(strings.TrimSpace(path), ".")
	cur := root
	for _, p := range parts {
		if p == "" {
			return ""
		}
		switch node := cur.(type) {
		case map[string]any:
			next, ok := node[p]
			if !ok {
				return ""
			}
			cur = next
		case []any:
			idx, err := strconv.Atoi(p)
			if err != nil || idx < 0 || idx >= len(node) {
				return ""
			}
			cur = node[idx]
		default:
			return ""
		}
	}
	return extractTextValue(cur)
}

func extractTextValue(val any) string {
	switch v := val.(type) {
	case string:
		return v
	case []any:
		var sb strings.Builder
		for _, item := range v {
			m, ok := item.(map[string]any)
			if !ok {
				continue
			}
			if typ, _ := m["type"].(string); typ == "" || typ == "text" || typ == "output_text" {
				if t, ok := m["text"].(string); ok {
					sb.WriteString(t)
				}
			}
		}
		return sb.String()
	default:
		return ""
	}
}
