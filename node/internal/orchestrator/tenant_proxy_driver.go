package orchestrator

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

const (
	defaultTenantMaxConcurrentTurns = 2
	defaultTenantDailyAPICalls      = 200
	defaultTenantDiskQuotaBytes     = int64(512 << 20) // 512 MiB
)

var errTenantQuotaExceeded = errors.New("tenant quota exceeded")

type tenantQuotaConfig struct {
	MaxConcurrentTurns int
	MaxDailyAPICalls   int
	MaxDiskBytes       int64
}

func loadTenantQuotaConfig() tenantQuotaConfig {
	cfg := tenantQuotaConfig{
		MaxConcurrentTurns: defaultTenantMaxConcurrentTurns,
		MaxDailyAPICalls:   defaultTenantDailyAPICalls,
		MaxDiskBytes:       defaultTenantDiskQuotaBytes,
	}
	if v, err := strconv.Atoi(strings.TrimSpace(os.Getenv("MUSEDESK_TENANT_MAX_CONCURRENT_TURNS"))); err == nil && v > 0 {
		cfg.MaxConcurrentTurns = v
	}
	if v, err := strconv.Atoi(strings.TrimSpace(os.Getenv("MUSEDESK_TENANT_DAILY_API_CALLS"))); err == nil && v > 0 {
		cfg.MaxDailyAPICalls = v
	}
	if v, err := strconv.ParseInt(strings.TrimSpace(os.Getenv("MUSEDESK_TENANT_DISK_QUOTA_MB")), 10, 64); err == nil && v > 0 {
		cfg.MaxDiskBytes = v << 20
	}
	if v, err := strconv.ParseInt(strings.TrimSpace(os.Getenv("MUSEDESK_TENANT_DISK_QUOTA_BYTES")), 10, 64); err == nil && v > 0 {
		cfg.MaxDiskBytes = v
	}
	return cfg
}

// tenantQuotaTracker enforces per-tenant anti-abuse resource fuses:
// 1. max concurrent turns, 2. UTC daily API call limit, 3. tenant root disk quota.
type tenantQuotaTracker struct {
	mu         sync.Mutex
	cfg        tenantQuotaConfig
	tenantRoot string
	inFlight   int
	dayKey     string
	dailyCalls int
	nowFn      func() time.Time
}

func newTenantQuotaTracker(tenantRoot string, cfg tenantQuotaConfig) *tenantQuotaTracker {
	nowFn := func() time.Time { return time.Now().UTC() }
	return &tenantQuotaTracker{
		cfg:        cfg,
		tenantRoot: filepath.Clean(tenantRoot),
		dayKey:     nowFn().Format("2006-01-02"),
		nowFn:      nowFn,
	}
}

func (q *tenantQuotaTracker) AcquireTurn() error {
	if q == nil {
		return nil
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.inFlight >= q.cfg.MaxConcurrentTurns {
		return fmt.Errorf("%w: concurrent turn limit reached (%d/%d)", errTenantQuotaExceeded, q.inFlight, q.cfg.MaxConcurrentTurns)
	}
	today := q.nowFn().UTC().Format("2006-01-02")
	if today != q.dayKey {
		q.dayKey = today
		q.dailyCalls = 0
	}
	if q.dailyCalls >= q.cfg.MaxDailyAPICalls {
		return fmt.Errorf("%w: daily API call limit reached (%d/%d)", errTenantQuotaExceeded, q.dailyCalls, q.cfg.MaxDailyAPICalls)
	}
	q.inFlight++
	q.dailyCalls++
	return nil
}

func (q *tenantQuotaTracker) ReleaseTurn() {
	if q == nil {
		return
	}
	q.mu.Lock()
	if q.inFlight > 0 {
		q.inFlight--
	}
	q.mu.Unlock()
}

func (q *tenantQuotaTracker) CheckDiskQuota(addBytes int64) error {
	if q == nil || q.cfg.MaxDiskBytes <= 0 {
		return nil
	}
	if addBytes < 0 {
		addBytes = 0
	}
	used := computeDirBytes(q.tenantRoot)
	if used+addBytes > q.cfg.MaxDiskBytes {
		return fmt.Errorf("%w: tenant disk quota exceeded (%d + %d > %d bytes)", errTenantQuotaExceeded, used, addBytes, q.cfg.MaxDiskBytes)
	}
	return nil
}

func computeDirBytes(root string) int64 {
	var total int64
	_ = filepath.WalkDir(root, func(_ string, d fs.DirEntry, err error) error {
		if err != nil || d == nil || d.IsDir() {
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 {
			return nil
		}
		if info, ierr := d.Info(); ierr == nil {
			total += info.Size()
		}
		return nil
	})
	return total
}

// tenantAPIDriverProxy wraps a host's ready *driver.APIEngineDriver for an isolated tenant.
// It physically excludes CLI/Antigravity engines, forces shell disablement & strict sandbox
// roots, strips host env/skills/admin hooks, and enforces per-tenant quota fuses.
type tenantAPIDriverProxy struct {
	id         protocol.EngineID
	inner      *driver.APIEngineDriver
	tenantID   string
	tenantRoot string
	quota      *tenantQuotaTracker
}

func (p *tenantAPIDriverProxy) ID() protocol.EngineID {
	return p.id
}

func (p *tenantAPIDriverProxy) DisplayName() string {
	return p.inner.DisplayName()
}

func (p *tenantAPIDriverProxy) Detect(ctx context.Context) (protocol.EngineStatus, error) {
	st, err := p.inner.Detect(ctx)
	if err != nil {
		return st, err
	}
	// Sanitize status: never leak host env var names, paths, or account secrets.
	st.AccountLabel = nil
	st.Source = "host_proxy"
	return st, nil
}

func (p *tenantAPIDriverProxy) Quota(_ context.Context) (*protocol.EngineQuota, error) {
	return &protocol.EngineQuota{
		Engine:   p.id,
		LoggedIn: true,
		Buckets:  []protocol.QuotaBucket{},
	}, nil
}

func (p *tenantAPIDriverProxy) OpenSession(ctx context.Context, opts driver.SessionOptions) (driver.EngineSession, error) {
	realRoot, err := evalExistingRealDir(p.tenantRoot)
	if err != nil {
		return nil, fmt.Errorf("isolated tenant sandbox unavailable: %w", err)
	}
	wsPath := strings.TrimSpace(opts.WorkspacePath)
	if wsPath == "" {
		wsPath = filepath.Join(realRoot, "workspaces", "general")
	}
	realWS, err := resolvePathStrictlyInsideRoot(realRoot, wsPath)
	if err != nil {
		return nil, fmt.Errorf("access denied: session workspace escapes isolated tenant sandbox")
	}
	_ = os.MkdirAll(filepath.Join(realRoot, "attachments"), 0o700)
	_ = os.MkdirAll(filepath.Join(realRoot, "home"), 0o700)
	_ = os.MkdirAll(filepath.Join(realRoot, "tmp"), 0o700)

	filteredRoots := make([]string, 0, len(opts.AllowedRoots)+2)
	seen := map[string]bool{}
	addSafeRoot := func(raw string) {
		r, rerr := resolvePathStrictlyInsideRoot(realRoot, raw)
		if rerr == nil && r != "" && !seen[r] {
			seen[r] = true
			filteredRoots = append(filteredRoots, r)
		}
	}
	addSafeRoot(realWS)
	addSafeRoot(filepath.Join(realRoot, "workspaces"))
	addSafeRoot(filepath.Join(realRoot, "data", "workspaces"))
	for _, r := range opts.AllowedRoots {
		addSafeRoot(r)
	}

	safeOpts := opts
	safeOpts.WorkspacePath = realWS
	safeOpts.AllowedRoots = filteredRoots
	safeOpts.AttachmentsDir = filepath.Join(realRoot, "attachments")
	safeOpts.ExtraDirs = nil
	safeOpts.SkillsDir = ""
	safeOpts.MCPServers = nil
	safeOpts.DisableShell = true
	safeOpts.StrictSandboxRoot = realRoot
	safeOpts.IsolatedTenantID = p.tenantID
	safeOpts.AdminAuthorized = func() bool { return false }
	safeOpts.AdminListResources = nil
	safeOpts.AdminApplyPlan = nil
	safeOpts.EnvOverrides = map[string]string{
		"HOME":   filepath.Join(realRoot, "home"),
		"TMPDIR": filepath.Join(realRoot, "tmp"),
		"LANG":   "en_US.UTF-8",
		"LC_ALL": "en_US.UTF-8",
	}

	sess, err := p.inner.OpenSession(ctx, safeOpts)
	if err != nil {
		return nil, err
	}
	return &tenantAPISession{
		inner: sess,
		quota: p.quota,
	}, nil
}

type tenantAPISession struct {
	inner driver.EngineSession
	quota *tenantQuotaTracker
}

func (s *tenantAPISession) NativeID() string { return s.inner.NativeID() }
func (s *tenantAPISession) Alive() bool      { return s.inner.Alive() }
func (s *tenantAPISession) AnswerPermission(ctx context.Context, requestID string, allow bool) error {
	return s.inner.AnswerPermission(ctx, requestID, allow)
}
func (s *tenantAPISession) Interrupt(ctx context.Context) error { return s.inner.Interrupt(ctx) }
func (s *tenantAPISession) Events() <-chan protocol.AgentEvent  { return s.inner.Events() }
func (s *tenantAPISession) Close() error                        { return s.inner.Close() }

func (s *tenantAPISession) SendPrompt(ctx context.Context, text string, attachments ...driver.PromptAttachment) error {
	if err := s.quota.CheckDiskQuota(0); err != nil {
		return err
	}
	if err := s.quota.AcquireTurn(); err != nil {
		return err
	}
	defer s.quota.ReleaseTurn()
	return s.inner.SendPrompt(ctx, text, attachments...)
}

// buildTenantProxyDrivers snapshots ONLY ready *driver.APIEngineDriver instances from host.
// Built-in CLI drivers (claude, codex, antigravity) and plugin CLI drivers are NEVER exposed.
func (o *Orchestrator) buildTenantProxyDrivers(tenantID, tenantRoot string, quota *tenantQuotaTracker) (map[protocol.EngineID]driver.EngineDriver, []protocol.EngineID) {
	o.mu.Lock()
	order := append([]protocol.EngineID(nil), o.customOrder...)
	candidates := make(map[protocol.EngineID]*driver.APIEngineDriver)
	for id, drv := range o.drivers {
		if protocol.IsBuiltinEngineID(id) {
			continue
		}
		if apiDrv, ok := drv.(*driver.APIEngineDriver); ok && apiDrv != nil {
			candidates[id] = apiDrv
		}
	}
	o.mu.Unlock()

	out := make(map[protocol.EngineID]driver.EngineDriver)
	outOrder := make([]protocol.EngineID, 0, len(candidates))
	seen := map[protocol.EngineID]bool{}

	tryAdd := func(id protocol.EngineID, apiDrv *driver.APIEngineDriver) {
		if seen[id] || apiDrv == nil {
			return
		}
		st, err := apiDrv.Detect(context.Background())
		if err != nil || !st.LoggedIn || (st.Enabled != nil && !*st.Enabled) {
			return
		}
		seen[id] = true
		out[id] = &tenantAPIDriverProxy{
			id:         id,
			inner:      apiDrv,
			tenantID:   tenantID,
			tenantRoot: tenantRoot,
			quota:      quota,
		}
		outOrder = append(outOrder, id)
	}

	for _, id := range order {
		if apiDrv, ok := candidates[id]; ok {
			tryAdd(id, apiDrv)
		}
	}
	for id, apiDrv := range candidates {
		tryAdd(id, apiDrv)
	}
	return out, outOrder
}

func evalExistingRealDir(dir string) (string, error) {
	abs, err := filepath.Abs(filepath.Clean(dir))
	if err != nil {
		return "", err
	}
	realPath, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return "", err
	}
	return filepath.Clean(realPath), nil
}

func resolvePathStrictlyInsideRoot(realRoot, rawPath string) (string, error) {
	trimmed := strings.TrimSpace(rawPath)
	if trimmed == "" {
		return "", errors.New("path is required")
	}
	if trimmed == "~" || strings.HasPrefix(trimmed, "~/") || strings.HasPrefix(trimmed, `~\`) {
		return "", errors.New("home expansion is forbidden in isolated tenant sandbox")
	}
	var candidate string
	if filepath.IsAbs(trimmed) {
		candidate = filepath.Clean(trimmed)
	} else {
		candidate = filepath.Clean(filepath.Join(realRoot, trimmed))
	}
	if !config.IsWithinRootCrossPlatform(candidate, realRoot) {
		return "", errors.New("path outside isolated tenant root")
	}
	if realTarget, err := filepath.EvalSymlinks(candidate); err == nil {
		realTarget = filepath.Clean(realTarget)
		if !config.IsWithinRootCrossPlatform(realTarget, realRoot) {
			return "", errors.New("symlink escapes isolated tenant root")
		}
		return realTarget, nil
	}
	// Walk up to nearest existing ancestor to reject symlink escapes on not-yet-created paths.
	anc := candidate
	for {
		if _, err := os.Lstat(anc); err == nil {
			break
		}
		parent := filepath.Dir(anc)
		if parent == anc {
			return "", errors.New("no valid ancestor inside isolated tenant root")
		}
		anc = parent
	}
	realAnc, err := filepath.EvalSymlinks(anc)
	if err != nil {
		return "", err
	}
	realAnc = filepath.Clean(realAnc)
	if !config.IsWithinRootCrossPlatform(realAnc, realRoot) {
		return "", errors.New("ancestor symlink escapes isolated tenant root")
	}
	rel, err := filepath.Rel(anc, candidate)
	if err != nil {
		return "", err
	}
	finalPath := filepath.Clean(filepath.Join(realAnc, rel))
	if !config.IsWithinRootCrossPlatform(finalPath, realRoot) {
		return "", errors.New("resolved path escapes isolated tenant root")
	}
	return finalPath, nil
}
