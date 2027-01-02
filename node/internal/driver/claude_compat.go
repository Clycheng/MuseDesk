package driver

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os/exec"
	"strings"
	"sync/atomic"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

var (
	findClaudeBinForCompat      = findClaudeBinary
	probeClaudeVersionForCompat = probeClaudeBinaryVersion
	lookupCompatHostIPs         = net.DefaultResolver.LookupIPAddr
	compatProxyFunc             = http.ProxyFromEnvironment
)

func probeClaudeBinaryVersion(ctx context.Context, bin string) string {
	pctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	out, err := exec.CommandContext(pctx, bin, "--version").CombinedOutput()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

// ClaudeCompatProbeResult carries verified metadata from testing a claude_compat engine.
type ClaudeCompatProbeResult struct {
	LatencyMs    int64
	Version      string
	ResolvedPath string
}

// ClaudeCompatDriver runs native Claude Code CLI against an Anthropic-compatible endpoint
// with per-subprocess env isolation. It never reads or modifies ~/.claude.
type ClaudeCompatDriver struct {
	cfg           config.CustomEngineConfig
	inner         *ClaudeDriver
	todayMessages atomic.Int64
}

func NewClaudeCompatDriver(cfg config.CustomEngineConfig) *ClaudeCompatDriver {
	return &ClaudeCompatDriver{cfg: cfg, inner: NewClaudeDriver()}
}

func (d *ClaudeCompatDriver) ID() protocol.EngineID { return protocol.EngineID(d.cfg.ID) }
func (d *ClaudeCompatDriver) DisplayName() string   { return d.cfg.DisplayName }
func (d *ClaudeCompatDriver) Capabilities() protocol.EngineCapabilities {
	return protocol.EngineCapabilities{SupportsQuota: false, SupportsTools: true, SupportsThinking: true, SupportsVision: true}
}

// buildClaudeCompatEnv builds isolated subprocess env overrides for a claude_compat instance,
// preserving caller overrides while stripping host ANTHROPIC_API_KEY via empty string.
func buildClaudeCompatEnv(cfg config.CustomEngineConfig, baseOverrides map[string]string) (map[string]string, []string, string) {
	overrides := make(map[string]string, len(baseOverrides)+8)
	for k, v := range baseOverrides {
		overrides[k] = v
	}
	secret, envVar, missing := config.ResolveAPIKey(cfg.APIKey)
	missingVar := ""
	if missing {
		missingVar = envVar
	}
	model := strings.TrimSpace(cfg.Model)
	overrides["ANTHROPIC_BASE_URL"] = strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/")
	overrides["ANTHROPIC_AUTH_TOKEN"] = secret
	overrides["ANTHROPIC_API_KEY"] = ""
	overrides["ANTHROPIC_MODEL"] = model
	overrides["ANTHROPIC_DEFAULT_SONNET_MODEL"] = model
	overrides["ANTHROPIC_DEFAULT_HAIKU_MODEL"] = model
	overrides["ANTHROPIC_SMALL_FAST_MODEL"] = model
	overrides["CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC"] = "1"
	secrets := make([]string, 0, 2)
	if raw := strings.TrimSpace(cfg.APIKey); raw != "" {
		secrets = append(secrets, raw)
	}
	if secret != "" && secret != strings.TrimSpace(cfg.APIKey) {
		secrets = append(secrets, secret)
	}
	return overrides, secrets, missingVar
}

// QuickReady checks readiness without spawning claude --version, safe under orchestrator locks.
func (d *ClaudeCompatDriver) QuickReady() bool {
	if !d.cfg.Enabled || findClaudeBinForCompat() == "" {
		return false
	}
	secret, _, envMissing := config.ResolveAPIKey(d.cfg.APIKey)
	return !envMissing && (secret != "" || config.IsLocalhostURL(d.cfg.BaseURL))
}

func (d *ClaudeCompatDriver) Detect(ctx context.Context) (protocol.EngineStatus, error) {
	enabled, caps := d.cfg.Enabled, d.Capabilities()
	bin := findClaudeBinForCompat()
	secret, _, envMissing := config.ResolveAPIKey(d.cfg.APIKey)
	hasKeyOrLocal := secret != "" || config.IsLocalhostURL(d.cfg.BaseURL)
	st := protocol.EngineStatus{
		Engine: protocol.EngineID(d.cfg.ID), Installed: bin != "",
		LoggedIn:    enabled && bin != "" && hasKeyOrLocal && !envMissing,
		DisplayName: d.cfg.DisplayName, Kind: protocol.EngineKindClaudeCompat,
		Provider: d.cfg.Provider, Model: d.cfg.Model,
		AvailableModels: RecommendedModelsForProvider(d.cfg.Provider, protocol.EngineKindClaudeCompat, d.cfg.Model),
		AccentColor:     d.cfg.AccentColor,
		ContextWindow:   d.cfg.ContextWindow, Enabled: &enabled, Capabilities: &caps, Source: "local",
	}
	if bin != "" {
		st.BinPath = &bin
		if ver := probeClaudeVersionForCompat(ctx, bin); ver != "" {
			st.Version = &ver
		}
	}
	if d.cfg.Model != "" {
		label := d.cfg.Model
		st.AccountLabel = &label
	}
	return st, nil
}

func (d *ClaudeCompatDriver) Quota(ctx context.Context) (*protocol.EngineQuota, error) {
	st, _ := d.Detect(ctx)
	plan := d.cfg.DisplayName
	return &protocol.EngineQuota{
		Engine: protocol.EngineID(d.cfg.ID), LoggedIn: st.LoggedIn, AccountLabel: st.AccountLabel,
		PlanLabel: &plan, TodayMessages: int(d.todayMessages.Load()), Buckets: []protocol.QuotaBucket{},
	}, nil
}

func (d *ClaudeCompatDriver) OpenSession(ctx context.Context, opts SessionOptions) (EngineSession, error) {
	if !d.cfg.Enabled {
		return nil, fmt.Errorf("引擎 %q 已停用", d.cfg.DisplayName)
	}
	cfg := d.cfg
	if m, err := ValidateModelName(opts.Model); err == nil && m != "" {
		cfg.Model = m
	}
	envOverrides, secrets, missingVar := buildClaudeCompatEnv(cfg, opts.EnvOverrides)
	if missingVar != "" {
		return nil, fmt.Errorf("缺少本机环境变量 $%s", missingVar)
	}
	if envOverrides["ANTHROPIC_AUTH_TOKEN"] == "" && !config.IsLocalhostURL(d.cfg.BaseURL) {
		return nil, fmt.Errorf("引擎 %q 尚未配置有效 API Key", d.cfg.DisplayName)
	}
	nextOpts := opts
	nextOpts.EnvOverrides = envOverrides
	nextOpts.EngineIDOverride = protocol.EngineID(d.cfg.ID)
	nextOpts.RedactSecrets = append(append([]string(nil), opts.RedactSecrets...), secrets...)
	sess, err := d.inner.OpenSession(ctx, nextOpts)
	if err != nil {
		return nil, fmt.Errorf("%s", config.SanitizeSecret(err.Error(), secrets...))
	}
	return &claudeCompatSessionWrapper{EngineSession: sess, drv: d}, nil
}

type claudeCompatSessionWrapper struct {
	EngineSession
	drv *ClaudeCompatDriver
}

func (w *claudeCompatSessionWrapper) SendPrompt(ctx context.Context, text string, attachments ...PromptAttachment) error {
	if err := w.EngineSession.SendPrompt(ctx, text, attachments...); err != nil {
		return err
	}
	w.drv.todayMessages.Add(1)
	return nil
}

func newClaudeCompatProbeHTTPClient(req *http.Request, allowLoopback bool) (*http.Client, error) {
	tr, err := config.NewSafeProbeTransport(req, allowLoopback, lookupCompatHostIPs, compatProxyFunc)
	if err != nil {
		return nil, err
	}
	return &http.Client{
		Timeout:       15 * time.Second,
		Transport:     tr,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse },
	}, nil
}

// TestClaudeCompatEngine validates config, verifies local claude binary availability,
// and sends a lightweight /v1/messages probe with SSRF redirect/DNS-rebinding & secret guards.
func TestClaudeCompatEngine(ctx context.Context, cfg config.CustomEngineConfig) (*ClaudeCompatProbeResult, error) {
	cp := cfg
	cp.Kind = protocol.EngineKindClaudeCompat
	if err := config.ValidateCustomEngineConfig(&cp); err != nil {
		return nil, err
	}
	bin := findClaudeBinForCompat()
	if bin == "" {
		return nil, fmt.Errorf("本机未检测到 claude 命令，请先使用上方国内镜像命令安装 @anthropic-ai/claude-code")
	}
	secret, envVar, missing := config.ResolveAPIKey(cp.APIKey)
	if missing {
		return nil, fmt.Errorf("本机未设置环境变量 $%s", envVar)
	}
	secrets := []string{cp.APIKey, secret}
	ver := probeClaudeVersionForCompat(ctx, bin)
	payload, _ := json.Marshal(map[string]any{
		"model": cp.Model, "max_tokens": 1,
		"messages": []map[string]string{{"role": "user", "content": "ping"}},
	})
	pctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(pctx, http.MethodPost, strings.TrimRight(cp.BaseURL, "/")+"/v1/messages", bytes.NewReader(payload))
	if err != nil {
		return nil, fmt.Errorf("%s", config.SanitizeSecret(err.Error(), secrets...))
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("anthropic-version", "2023-06-01")
	if secret != "" {
		req.Header.Set("x-api-key", secret)
		req.Header.Set("Authorization", "Bearer "+secret)
	}
	client, err := newClaudeCompatProbeHTTPClient(req, config.IsLocalhostURL(cp.BaseURL))
	if err != nil {
		return nil, fmt.Errorf("连通性探测失败：%s", config.SanitizeSecret(err.Error(), secrets...))
	}
	start := time.Now()
	resp, err := client.Do(req)
	latency := time.Since(start).Milliseconds()
	if err != nil {
		return nil, fmt.Errorf("连通性探测失败：%s", config.SanitizeSecret(err.Error(), secrets...))
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode >= 300 && resp.StatusCode < 400 {
		return nil, fmt.Errorf("端点返回重定向 HTTP %d，出于安全策略已拒绝跟随重定向，请填写最终 HTTPS 端点地址", resp.StatusCode)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		bodyBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		if snippet := config.SanitizeSecret(strings.TrimSpace(string(bodyBytes)), secrets...); snippet != "" {
			return nil, fmt.Errorf("端点返回 HTTP %d：%s", resp.StatusCode, snippet)
		}
		return nil, fmt.Errorf("端点返回 HTTP %d", resp.StatusCode)
	}
	return &ClaudeCompatProbeResult{LatencyMs: latency, Version: ver, ResolvedPath: bin}, nil
}
