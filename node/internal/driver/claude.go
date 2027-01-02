package driver

import (
	"context"
	"encoding/json"
	"os/exec"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

type ClaudeDriver struct {
	todayMessages atomic.Int64
	probeMu       sync.Mutex
	lastStatus    *protocol.EngineStatus
}

func NewClaudeDriver() *ClaudeDriver { return &ClaudeDriver{} }

func (d *ClaudeDriver) ID() protocol.EngineID { return protocol.EngineClaude }

func findClaudeBinary() string {
	return findClaudeBinaryWithEnv(defaultCLILookupEnv())
}

func findClaudeBinaryWithEnv(env cliLookupEnv) string {
	var unixCands []string
	if env.homeDir != "" {
		unixCands = append(unixCands, filepath.Join(env.homeDir, ".local", "bin", "claude"))
	}
	unixCands = append(unixCands, "/usr/local/bin/claude", "/opt/homebrew/bin/claude")

	var winExtraDirs []string
	if localAppData := env.envVal("LOCALAPPDATA"); localAppData != "" {
		winExtraDirs = append(winExtraDirs,
			filepath.Join(localAppData, "Programs", "claude"),
			filepath.Join(localAppData, "AnthropicClaude"),
			filepath.Join(localAppData, "Claude"),
		)
	}

	return findCLIBinaryWithEnv(env, "claude", unixCands, winExtraDirs, func(e cliLookupEnv) string {
		if e.goos == "windows" {
			localAppData := e.envVal("LOCALAPPDATA")
			if localAppData == "" {
				return ""
			}
			return e.newestGlobFile(
				filepath.Join(localAppData, "AnthropicClaude", "app-*", "*", "claude.exe"),
				filepath.Join(localAppData, "AnthropicClaude", "app-*", "claude.exe"),
				filepath.Join(localAppData, "Claude", "claude-code", "*", "*", "claude.exe"),
			)
		}
		if e.homeDir == "" {
			return ""
		}
		// Auto-locate Claude Code bundled inside Claude Desktop on macOS
		base := filepath.Join(e.homeDir, "Library", "Application Support", "Claude", "claude-code")
		return e.newestGlobFile(filepath.Join(base, "*", "*", "claude.app", "Contents", "MacOS", "claude"))
	})
}

func parseClaudeAuthStatus(out []byte) (loggedIn bool, label *string, ok bool) {
	var authSt struct {
		LoggedIn   bool   `json:"loggedIn"`
		Email      string `json:"email"`
		AuthMethod string `json:"authMethod"`
	}
	if json.Unmarshal(out, &authSt) != nil {
		return false, nil, false
	}
	if authSt.Email != "" {
		label = &authSt.Email
	} else if authSt.LoggedIn && authSt.AuthMethod != "" {
		label = &authSt.AuthMethod
	}
	return authSt.LoggedIn, label, true
}

func (d *ClaudeDriver) Detect(ctx context.Context) (protocol.EngineStatus, error) {
	bin := findClaudeBinary()
	st := protocol.EngineStatus{Engine: protocol.EngineClaude}
	if bin == "" {
		return st, nil
	}
	d.probeMu.Lock()
	defer d.probeMu.Unlock()

	ver, ok := probeCLIVersion(ctx, bin)
	if !ok {
		return st, nil
	}
	st.Installed = true
	st.BinPath = &bin
	st.Version = &ver
	st.AvailableModels = BuiltinEngineModels(protocol.EngineClaude)
	pctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	if out, err := exec.CommandContext(pctx, bin, "auth", "status").Output(); err == nil {
		if loggedIn, label, ok := parseClaudeAuthStatus(out); ok {
			st.LoggedIn = loggedIn
			st.AccountLabel = label
			cp := st
			d.lastStatus = &cp
			return st, nil
		}
	}
	if d.lastStatus != nil {
		cp := *d.lastStatus
		cp.AvailableModels = st.AvailableModels
		return cp, nil
	}
	return st, nil
}

func (d *ClaudeDriver) Quota(ctx context.Context) (*protocol.EngineQuota, error) {
	st, _ := d.Detect(ctx)
	plan := "Claude"
	q := &protocol.EngineQuota{
		Engine:        protocol.EngineClaude,
		LoggedIn:      st.LoggedIn,
		AccountLabel:  st.AccountLabel,
		PlanLabel:     &plan,
		TodayMessages: int(d.todayMessages.Load()),
		Buckets:       []protocol.QuotaBucket{},
	}
	if st.LoggedIn {
		// Claude CLI does not expose remaining subscription percentage yet; mark estimated.
		est := float64(d.todayMessages.Load())
		if est > 95 {
			est = 95
		}
		q.Buckets = append(q.Buckets, protocol.QuotaBucket{
			Window:      "daily",
			UsedPercent: est,
			Estimated:   true,
		})
	}
	return q, nil
}

func (d *ClaudeDriver) ProbeProfile(ctx context.Context, envOverrides map[string]string) (*protocol.EngineQuota, error) {
	if len(envOverrides) == 0 {
		return d.Quota(ctx)
	}
	bin := findClaudeBinary()
	plan := "Claude"
	q := &protocol.EngineQuota{
		Engine:    protocol.EngineClaude,
		LoggedIn:  false,
		PlanLabel: &plan,
		Buckets:   []protocol.QuotaBucket{},
	}
	if bin == "" {
		return q, nil
	}
	pctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(pctx, bin, "auth", "status")
	cmd.Env = BuildEngineEnvWithOverrides(envOverrides)
	out, err := cmd.Output()
	if err != nil {
		return q, nil
	}
	if loggedIn, label, ok := parseClaudeAuthStatus(out); ok && loggedIn {
		q.LoggedIn = true
		q.AccountLabel = label
		q.Buckets = append(q.Buckets, protocol.QuotaBucket{
			Window:      "daily",
			UsedPercent: 0,
			Estimated:   true,
		})
	}
	return q, nil
}
