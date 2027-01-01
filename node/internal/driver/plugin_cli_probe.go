package driver

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/procguard"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func resolvePathLikePluginBinary(cmd string) (string, error) {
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

func resolvePluginBinary(command string) (string, error) {
	if strings.ContainsAny(command, "\r\n\x00") {
		return "", fmt.Errorf("命令包含非法控制字符")
	}
	cmd := strings.TrimSpace(command)
	if cmd == "" {
		return "", fmt.Errorf("可执行命令不能为空")
	}
	isPathLike := filepath.IsAbs(cmd) || strings.ContainsRune(cmd, '/') || strings.ContainsRune(cmd, '\\') || strings.HasPrefix(cmd, "~")
	if isPathLike {
		return resolvePathLikePluginBinary(cmd)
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

func stripANSI(s string) string { return ansiEscapeRe.ReplaceAllString(s, "") }

func firstNonEmptyLine(s string, maxRunes int) string {
	clean := strings.ReplaceAll(strings.ReplaceAll(stripANSI(s), "\r\n", "\n"), "\r", "\n")
	for _, line := range strings.Split(clean, "\n") {
		t := strings.TrimSpace(line)
		if t == "" {
			continue
		}
		if maxRunes > 0 && utf8.RuneCountInString(t) > maxRunes {
			return string([]rune(t)[:maxRunes])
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

	proc, _, err := procguard.Start(cmd)
	if err != nil {
		return "", fmt.Errorf("无法启动命令：%s", config.SanitizeSecret(err.Error(), secrets...))
	}

	waitDone := proc.Done()
	select {
	case <-waitDone:
	case <-probeCtx.Done():
		select {
		case <-waitDone:
		default:
			terminatePluginCmdProcessGroupFn(proc.Cmd(), waitDone)
			<-waitDone
			return "", fmt.Errorf("版本探活超过 %d 秒无响应（可在高级设置调整版本探活参数）", int(timeout.Seconds()))
		}
	}
	waitErr := proc.Wait()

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
	return &PluginCLITestResult{LatencyMs: time.Since(started).Milliseconds(), Version: ver, ResolvedPath: resolvedPath}, nil
}
