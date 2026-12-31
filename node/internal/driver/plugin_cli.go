package driver

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"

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
	return &PluginCLIDriver{cfg: cfg, tmpDir: strings.TrimSpace(tmpDir)}
}

func (d *PluginCLIDriver) ID() protocol.EngineID { return protocol.EngineID(d.cfg.ID) }

func (d *PluginCLIDriver) DisplayName() string {
	if strings.TrimSpace(d.cfg.DisplayName) != "" {
		return d.cfg.DisplayName
	}
	return d.cfg.ID
}

func (d *PluginCLIDriver) Capabilities() protocol.EngineCapabilities {
	return protocol.EngineCapabilities{SupportsTools: true}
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
// and none of its $HOST_VAR references are missing — purely in-process without spawning.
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
		name := entry.Name()
		if entry.IsDir() || !strings.HasPrefix(name, "prompt-") || !strings.HasSuffix(name, ".txt") {
			continue
		}
		if info, err := entry.Info(); err == nil && info.ModTime().Before(cutoff) {
			_ = os.Remove(filepath.Join(dir, name))
		}
	}
}

func (d *PluginCLIDriver) Detect(ctx context.Context) (protocol.EngineStatus, error) {
	enabled := d.cfg.Enabled
	caps := d.Capabilities()
	st := protocol.EngineStatus{
		Engine: d.ID(), DisplayName: d.DisplayName(), Kind: protocol.EngineKindPluginCLI,
		Provider: d.cfg.Provider, Command: d.cfg.Command, AccentColor: d.cfg.AccentColor,
		ContextWindow: d.cfg.ContextWindow, Enabled: &enabled, Capabilities: &caps, Source: d.cfg.Source,
	}

	resolvedPath, err := resolvePluginBinary(d.cfg.Command)
	if err != nil {
		lbl := "未找到命令"
		st.AccountLabel = &lbl
		return st, nil
	}
	st.Installed = true
	st.BinPath = &resolvedPath

	resolvedEnv, missingVars := config.ResolveEnvMap(d.cfg.Env)
	if len(missingVars) > 0 {
		lbl := "缺少环境变量 $" + missingVars[0]
		st.AccountLabel = &lbl
		return st, nil
	}

	lbl := d.cfg.Command
	st.AccountLabel = &lbl
	if !d.cfg.Enabled {
		return st, nil
	}
	st.LoggedIn = true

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
		d.probePath, d.probeVersion, d.probeAt = resolvedPath, ver, time.Now()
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
		Engine: d.ID(), LoggedIn: st.LoggedIn, AccountLabel: st.AccountLabel,
		PlanLabel: &plan, Buckets: []protocol.QuotaBucket{},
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
		cfg: d.cfg, resolvedPath: resolvedPath, resolvedEnv: resolvedEnv,
		secrets: config.CollectEnvSecrets(d.cfg.Env), tmpDir: tmpDir, opts: opts,
		systemCtx: strings.Join(sysParts, "\n\n"), nativeID: strings.TrimSpace(opts.ResumeID),
		events: make(chan protocol.AgentEvent, 256), baseCtx: baseCtx, baseCancel: baseCancel,
	}, nil
}
