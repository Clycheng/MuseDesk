package driver

import (
	"context"
	"encoding/json"
	"math"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

type AntigravityDriver struct {
	todayMessages    atomic.Int64
	probeMu          sync.Mutex
	lastQuota        *protocol.EngineQuota
	modelsMu         sync.RWMutex
	lastModelID      string
	discoveredModels []string
}

func NewAntigravityDriver() *AntigravityDriver     { return &AntigravityDriver{} }
func (d *AntigravityDriver) ID() protocol.EngineID { return protocol.EngineAntigravity }

// RecordDiscoveredModels caches validated ACP session model metadata for subsequent Detect/models.list calls.
func (d *AntigravityDriver) RecordDiscoveredModels(currentModel string, models []string) {
	if d == nil {
		return
	}
	validCur, err := ValidateModelName(currentModel)
	if err != nil {
		validCur = ""
	}
	merged := MergeEngineModelLists(validCur, models)
	if validCur == "" && len(merged) == 0 {
		return
	}
	d.modelsMu.Lock()
	if validCur != "" {
		d.lastModelID = validCur
	}
	if len(merged) > 0 {
		d.discoveredModels = MergeEngineModelLists(d.lastModelID, merged, d.discoveredModels)
	}
	d.modelsMu.Unlock()
}

// AvailableModels returns merged ACP-discovered models (if any) plus built-in defaults.
func (d *AntigravityDriver) AvailableModels() ([]string, bool) {
	defaults := BuiltinEngineModels(protocol.EngineAntigravity)
	if d == nil {
		return defaults, false
	}
	d.modelsMu.RLock()
	cur := d.lastModelID
	disc := append([]string(nil), d.discoveredModels...)
	d.modelsMu.RUnlock()
	hasLive := cur != "" || len(disc) > 0
	return MergeEngineModelLists(cur, disc, defaults), hasLive
}
func findAgyBinary() string { return findAgyBinaryWithEnv(defaultCLILookupEnv()) }

func findAgyBinaryWithEnv(env cliLookupEnv) string {
	var unixCands, winExtraDirs []string
	if env.homeDir != "" {
		unixCands = append(unixCands, filepath.Join(env.homeDir, ".local", "bin", "agy"))
	}
	unixCands = append(unixCands, "/usr/local/bin/agy", "/opt/homebrew/bin/agy")
	if localAppData := env.envVal("LOCALAPPDATA"); localAppData != "" {
		winExtraDirs = append(winExtraDirs,
			filepath.Join(localAppData, "Programs", "antigravity"),
			filepath.Join(localAppData, "Programs", "Google", "Antigravity"),
			filepath.Join(localAppData, "Antigravity"),
		)
	}
	return findCLIBinaryWithEnv(env, "agy", unixCands, winExtraDirs, nil)
}

func (d *AntigravityDriver) Detect(ctx context.Context) (protocol.EngineStatus, error) {
	bin := findAgyBinary()
	st := protocol.EngineStatus{Engine: protocol.EngineAntigravity}
	if bin == "" {
		return st, nil
	}
	ver, ok := probeCLIVersion(ctx, bin)
	if !ok {
		return st, nil
	}
	st.Installed, st.BinPath, st.Version = true, &bin, &ver
	st.AvailableModels, _ = d.AvailableModels()
	if q, err := d.Quota(ctx); err == nil && q != nil && q.LoggedIn {
		st.LoggedIn, st.AccountLabel = true, q.AccountLabel
	}
	return st, nil
}

func parseAgyQuotaOutput(out []byte, todayMessages int) (*protocol.EngineQuota, error) {
	var resp struct {
		Status  string `json:"status"`
		Command struct {
			Data struct {
				Groups []struct {
					Name    string `json:"name"`
					Buckets []struct {
						ID                string  `json:"id"`
						Window            string  `json:"window"`
						RemainingFraction float64 `json:"remaining_fraction"`
						ResetTime         string  `json:"reset_time"`
					} `json:"buckets"`
				} `json:"groups"`
			} `json:"data"`
		} `json:"command"`
	}
	if err := json.Unmarshal(out, &resp); err != nil {
		return nil, err
	}
	plan := "Google AI"
	q := &protocol.EngineQuota{
		Engine: protocol.EngineAntigravity, LoggedIn: resp.Status == "SUCCESS",
		PlanLabel: &plan, TodayMessages: todayMessages, Buckets: []protocol.QuotaBucket{},
	}
	for _, g := range resp.Command.Data.Groups {
		gLower, groupPrefix := strings.ToLower(g.Name), g.Name
		switch {
		case strings.Contains(gLower, "gemini"):
			groupPrefix = "Gemini"
		case strings.Contains(gLower, "claude") || strings.Contains(gLower, "gpt"):
			groupPrefix = "Claude/GPT"
		}
		for _, b := range g.Buckets {
			used := math.Max(0, math.Min(100, math.Round((1.0-b.RemainingFraction)*100)))
			var rt *string
			if b.ResetTime != "" {
				s := b.ResetTime
				rt = &s
			}
			win, winCN := b.Window, "周额度"
			switch win {
			case "5h":
				winCN = "5h"
			case "daily":
				winCN = "日额度"
			case "weekly", "monthly":
			default:
				win = "weekly"
			}
			q.Buckets = append(q.Buckets, protocol.QuotaBucket{
				Window: win, Label: groupPrefix + " " + winCN, UsedPercent: used, ResetsAt: rt,
			})
		}
	}
	return q, nil
}

func runAgyUsageJSON(ctx context.Context, bin string, env []string, args ...string) ([]byte, error) {
	qctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	qcmd := exec.CommandContext(qctx, bin, args...)
	qcmd.Env = env
	return qcmd.Output()
}

func emptyAgyQuota() *protocol.EngineQuota {
	return &protocol.EngineQuota{Engine: protocol.EngineAntigravity, LoggedIn: false, Buckets: []protocol.QuotaBucket{}}
}

func (d *AntigravityDriver) Quota(ctx context.Context) (*protocol.EngineQuota, error) {
	bin := findAgyBinary()
	if bin == "" {
		return emptyAgyQuota(), nil
	}
	d.probeMu.Lock()
	defer d.probeMu.Unlock()
	out, err := runAgyUsageJSON(ctx, bin, BuildEngineEnv(), "usage", "--json")
	if err == nil {
		var q *protocol.EngineQuota
		if q, err = parseAgyQuotaOutput(out, int(d.todayMessages.Load())); err == nil {
			if q.LoggedIn {
				cp := *q
				d.lastQuota = &cp
			} else {
				d.lastQuota = nil
			}
			return q, nil
		}
	}
	if d.lastQuota != nil {
		cp := *d.lastQuota
		cp.TodayMessages = int(d.todayMessages.Load())
		return &cp, nil
	}
	return nil, err
}

func (d *AntigravityDriver) ProbeProfile(ctx context.Context, envOverrides map[string]string) (*protocol.EngineQuota, error) {
	if len(envOverrides) == 0 {
		return d.Quota(ctx)
	}
	bin := findAgyBinary()
	if bin == "" {
		return emptyAgyQuota(), nil
	}
	out, err := runAgyUsageJSON(ctx, bin, BuildEngineEnvWithOverrides(envOverrides), "--no-server", "usage", "--json")
	if err != nil {
		return emptyAgyQuota(), nil
	}
	q, err := parseAgyQuotaOutput(out, 0)
	if err != nil {
		return emptyAgyQuota(), nil
	}
	return q, nil
}

func buildAgyACPArgs(opts SessionOptions) []string {
	var args []string
	if opts.IsolatedServer {
		args = append(args, "--no-server")
	}
	args = append(args, "acp", "--disable-telemetry")
	if opts.IsolatedServer {
		args = append(args, "--include-default-customizations=false")
	}
	if opts.Permission == protocol.PermissionAuto {
		args = append(args, "--dangerously-skip-permissions")
	}
	for _, dir := range opts.ExtraDirs {
		if strings.TrimSpace(dir) != "" {
			args = append(args, "--add-dir", dir)
		}
	}
	return args
}

func acpMCPServers(cfgs []MCPServerConfig) []any {
	out := make([]any, 0, len(cfgs))
	for _, c := range cfgs {
		if c.Command == "" {
			continue
		}
		envList := make([]map[string]string, 0, len(c.Env))
		for k, v := range c.Env {
			envList = append(envList, map[string]string{"name": k, "value": v})
		}
		out = append(out, map[string]any{"name": c.Name, "command": c.Command, "args": c.Args, "env": envList})
	}
	return out
}
