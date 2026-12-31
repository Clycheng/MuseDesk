package driver

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

type CodexDriver struct {
	todayMessages atomic.Int64
	probeMu       sync.Mutex
	lastQuota     *protocol.EngineQuota
}

func NewCodexDriver() *CodexDriver           { return &CodexDriver{} }
func (d *CodexDriver) ID() protocol.EngineID { return protocol.EngineCodex }
func findCodexBinary() string                { return findCodexBinaryWithEnv(defaultCLILookupEnv()) }

func findCodexBinaryWithEnv(env cliLookupEnv) string {
	unixCands := []string{
		"/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
		"/usr/local/bin/codex",
		"/opt/homebrew/bin/codex",
	}
	if env.homeDir != "" {
		unixCands = append(unixCands, filepath.Join(env.homeDir, ".local", "bin", "codex"))
	}
	var winExtraDirs []string
	if localAppData := env.envVal("LOCALAPPDATA"); localAppData != "" {
		winExtraDirs = append(winExtraDirs,
			filepath.Join(localAppData, "Programs", "codex"),
			filepath.Join(localAppData, "Programs", "OpenAI"),
			filepath.Join(localAppData, "OpenAI", "Codex"),
		)
	}
	return findCLIBinaryWithEnv(env, "codex", unixCands, winExtraDirs, nil)
}

func hasLocalCodexAuth() bool {
	home, err := os.UserHomeDir()
	if err != nil {
		return false
	}
	st, err := os.Stat(filepath.Join(home, ".codex", "auth.json"))
	return err == nil && !st.IsDir() && st.Size() > 20
}

func (d *CodexDriver) Detect(ctx context.Context) (protocol.EngineStatus, error) {
	bin := findCodexBinary()
	st := protocol.EngineStatus{Engine: protocol.EngineCodex}
	if bin == "" {
		return st, nil
	}
	st.Installed, st.BinPath = true, &bin
	if out, err := exec.CommandContext(ctx, bin, "--version").CombinedOutput(); err == nil {
		v := strings.TrimSpace(string(out))
		st.Version = &v
	}
	if q, err := d.Quota(ctx); err == nil && q != nil {
		st.LoggedIn, st.AccountLabel = q.LoggedIn, q.AccountLabel
	} else if hasLocalCodexAuth() {
		lbl := "Codex 本地已登录"
		st.LoggedIn, st.AccountLabel = true, &lbl
	}
	return st, nil
}

func emptyCodexQuota() *protocol.EngineQuota {
	return &protocol.EngineQuota{Engine: protocol.EngineCodex, LoggedIn: false, Buckets: []protocol.QuotaBucket{}}
}

func parseCodexRateLimitBucket(usedPercent float64, windowMins int, resetsAt int64) protocol.QuotaBucket {
	win, lbl := "weekly", "周额度"
	if windowMins <= 360 {
		win, lbl = "5h", "5h 额度"
	} else if windowMins <= 1440 {
		win, lbl = "daily", "日额度"
	}
	var rt *string
	if resetsAt > 0 {
		s := time.Unix(resetsAt, 0).UTC().Format(time.RFC3339)
		rt = &s
	}
	return protocol.QuotaBucket{Window: win, Label: lbl, UsedPercent: usedPercent, ResetsAt: rt}
}

func fetchCodexAccountQuota(ctx context.Context, sess *codexSession, todayMessages int) (*protocol.EngineQuota, error) {
	accRaw, err := sess.call(ctx, "account/read", map[string]any{})
	if err != nil {
		return nil, err
	}
	var acc struct {
		Account *struct {
			Email    string `json:"email"`
			PlanType string `json:"planType"`
		} `json:"account"`
	}
	_ = json.Unmarshal(accRaw, &acc)
	if acc.Account == nil {
		return emptyCodexQuota(), nil
	}
	email, plan := acc.Account.Email, acc.Account.PlanType
	q := &protocol.EngineQuota{
		Engine: protocol.EngineCodex, LoggedIn: true, AccountLabel: &email,
		PlanLabel: &plan, TodayMessages: todayMessages, Buckets: []protocol.QuotaBucket{},
	}
	if rlRaw, err := sess.call(ctx, "account/rateLimits/read", map[string]any{}); err == nil {
		var rl struct {
			RateLimits struct {
				Primary *struct {
					UsedPercent        float64 `json:"usedPercent"`
					WindowDurationMins int     `json:"windowDurationMins"`
					ResetsAt           int64   `json:"resetsAt"`
				} `json:"primary"`
			} `json:"rateLimits"`
		}
		if json.Unmarshal(rlRaw, &rl) == nil && rl.RateLimits.Primary != nil {
			p := rl.RateLimits.Primary
			q.Buckets = append(q.Buckets, parseCodexRateLimitBucket(p.UsedPercent, p.WindowDurationMins, p.ResetsAt))
		}
	}
	return q, nil
}

func (d *CodexDriver) Quota(ctx context.Context) (*protocol.EngineQuota, error) {
	if findCodexBinary() == "" {
		return emptyCodexQuota(), nil
	}
	// Serialize probes so concurrent sync/ticker calls never contend on ~/.codex/*.lock
	d.probeMu.Lock()
	defer d.probeMu.Unlock()

	qctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	sess, err := d.spawnAppServer(qctx, "", nil)
	if err != nil {
		if d.lastQuota != nil {
			cp := *d.lastQuota
			cp.TodayMessages = int(d.todayMessages.Load())
			return &cp, nil
		}
		if hasLocalCodexAuth() {
			plan, lbl := "Codex", "本地已登录（额度读取超时）"
			return &protocol.EngineQuota{
				Engine: protocol.EngineCodex, LoggedIn: true, AccountLabel: &lbl,
				PlanLabel: &plan, TodayMessages: int(d.todayMessages.Load()), Buckets: []protocol.QuotaBucket{},
			}, nil
		}
		return nil, err
	}
	defer func() { _ = sess.Close() }()

	q, err := fetchCodexAccountQuota(qctx, sess, int(d.todayMessages.Load()))
	if err != nil {
		if d.lastQuota != nil {
			cp := *d.lastQuota
			cp.TodayMessages = int(d.todayMessages.Load())
			return &cp, nil
		}
		return nil, err
	}
	if !q.LoggedIn {
		d.lastQuota = nil
		return q, nil
	}
	cp := *q
	d.lastQuota = &cp
	return q, nil
}

func (d *CodexDriver) ProbeProfile(ctx context.Context, envOverrides map[string]string) (*protocol.EngineQuota, error) {
	if len(envOverrides) == 0 {
		return d.Quota(ctx)
	}
	if findCodexBinary() == "" {
		return emptyCodexQuota(), nil
	}
	qctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	sess, err := d.spawnAppServer(qctx, "", envOverrides)
	if err != nil {
		// Check if isolated CODEX_HOME already has auth.json on disk
		if ch := envOverrides["CODEX_HOME"]; ch != "" {
			if st, serr := os.Stat(filepath.Join(ch, "auth.json")); serr == nil && !st.IsDir() && st.Size() > 20 {
				plan, lbl := "Codex", "本地已登录"
				return &protocol.EngineQuota{
					Engine: protocol.EngineCodex, LoggedIn: true,
					AccountLabel: &lbl, PlanLabel: &plan, Buckets: []protocol.QuotaBucket{},
				}, nil
			}
		}
		return emptyCodexQuota(), nil
	}
	defer func() { _ = sess.Close() }()

	q, err := fetchCodexAccountQuota(qctx, sess, 0)
	if err != nil {
		return emptyCodexQuota(), nil
	}
	return q, nil
}
