package orchestrator

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

const DefaultAccountID = "default"

type AccountProfile struct {
	ID        string            `json:"id"`
	Engine    protocol.EngineID `json:"engine"`
	Name      string            `json:"name"`
	ConfigDir string            `json:"configDir,omitempty"`
	IsDefault bool              `json:"isDefault,omitempty"`
	CreatedAt int64             `json:"createdAt,omitempty"`
}

type AccountQuotaCache struct {
	LoggedIn     bool    `json:"loggedIn"`
	AccountLabel string  `json:"accountLabel,omitempty"`
	PlanLabel    string  `json:"planLabel,omitempty"`
	UsedPercent  float64 `json:"usedPercent"`
	HasQuota     bool    `json:"hasQuota"`
	ResetsAt     string  `json:"resetsAt,omitempty"`
	ProbedAt     int64   `json:"probedAt,omitempty"`
}

type AccountView struct {
	ID           string            `json:"id"`
	Engine       protocol.EngineID `json:"engine"`
	Name         string            `json:"name"`
	ConfigDir    string            `json:"configDir,omitempty"`
	IsDefault    bool              `json:"isDefault"`
	Active       bool              `json:"active"`
	LoggedIn     bool              `json:"loggedIn"`
	AccountLabel string            `json:"accountLabel,omitempty"`
	PlanLabel    string            `json:"planLabel,omitempty"`
	UsedPercent  float64           `json:"usedPercent"`
	HasQuota     bool              `json:"hasQuota"`
	ResetsAt     string            `json:"resetsAt,omitempty"`
	LoginCmd     string            `json:"loginCmd"`
	ProbedAt     int64             `json:"probedAt,omitempty"`
	CreatedAt    int64             `json:"createdAt,omitempty"`
}

type accountsFile struct {
	AutoRotate     bool              `json:"autoRotate"`
	ActiveByEngine map[string]string `json:"activeByEngine"`
	Accounts       []AccountProfile  `json:"accounts"`
}

type accountPool struct {
	mu          sync.Mutex
	filePath    string
	profilesDir string
	cfg         accountsFile
	quotas      map[string]*AccountQuotaCache // "<engine>:<accountId>" -> latest probe
}

func newAccountPool(dataDir string) *accountPool {
	baseDir := filepath.Dir(dataDir)
	p := &accountPool{
		filePath:    filepath.Join(baseDir, "accounts.json"),
		profilesDir: filepath.Join(baseDir, "profiles"),
		cfg: accountsFile{
			AutoRotate:     true,
			ActiveByEngine: map[string]string{},
			Accounts:       []AccountProfile{},
		},
		quotas: map[string]*AccountQuotaCache{},
	}
	p.load()
	return p
}

func accountCacheKey(engine protocol.EngineID, id string) string {
	if id == "" {
		id = DefaultAccountID
	}
	return string(engine) + ":" + id
}

func (p *accountPool) load() {
	raw, err := os.ReadFile(p.filePath)
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			return
		}
		return
	}
	var loaded accountsFile
	if json.Unmarshal(raw, &loaded) != nil {
		return
	}
	if loaded.ActiveByEngine == nil {
		loaded.ActiveByEngine = map[string]string{}
	}
	p.cfg = loaded
}

func (p *accountPool) saveLocked() error {
	if err := os.MkdirAll(filepath.Dir(p.filePath), 0o700); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(p.cfg, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(p.filePath), "accounts-*.tmp")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	_ = tmp.Chmod(0o600)
	if _, err := tmp.Write(raw); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	_ = tmp.Sync()
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return os.Rename(tmpPath, p.filePath)
}

func defaultProfileFor(engine protocol.EngineID) AccountProfile {
	return AccountProfile{
		ID:        DefaultAccountID,
		Engine:    engine,
		Name:      "默认账号",
		IsDefault: true,
	}
}

func envOverridesForProfile(prof AccountProfile) (map[string]string, bool) {
	if prof.IsDefault || prof.ID == "" || prof.ID == DefaultAccountID || strings.TrimSpace(prof.ConfigDir) == "" {
		return nil, false
	}
	switch prof.Engine {
	case protocol.EngineClaude:
		return map[string]string{"CLAUDE_CONFIG_DIR": prof.ConfigDir}, false
	case protocol.EngineCodex:
		return map[string]string{"CODEX_HOME": prof.ConfigDir}, false
	case protocol.EngineAntigravity:
		return map[string]string{"HOME": prof.ConfigDir}, true
	default:
		return nil, false
	}
}

func loginCommandForProfile(prof AccountProfile) string {
	if prof.IsDefault || prof.ID == "" || prof.ID == DefaultAccountID || strings.TrimSpace(prof.ConfigDir) == "" {
		switch prof.Engine {
		case protocol.EngineClaude:
			return "claude login"
		case protocol.EngineCodex:
			return "codex login"
		default:
			return "agy auth login"
		}
	}
	switch prof.Engine {
	case protocol.EngineClaude:
		return fmt.Sprintf("CLAUDE_CONFIG_DIR=%q claude login", prof.ConfigDir)
	case protocol.EngineCodex:
		return fmt.Sprintf("CODEX_HOME=%q codex login", prof.ConfigDir)
	default:
		return fmt.Sprintf("HOME=%q agy --no-server auth login", prof.ConfigDir)
	}
}

func extractWorstBucket(q *protocol.EngineQuota) (used float64, hasQuota bool, resetsAt string) {
	if q == nil || len(q.Buckets) == 0 {
		return 0, false, ""
	}
	worst := -1.0
	for _, b := range q.Buckets {
		if b.UsedPercent > worst {
			worst = b.UsedPercent
			if b.ResetsAt != nil {
				resetsAt = *b.ResetsAt
			}
		}
	}
	if worst < 0 {
		return 0, false, ""
	}
	return worst, true, resetsAt
}

func (p *accountPool) setQuota(engine protocol.EngineID, id string, q *protocol.EngineQuota) {
	if q == nil {
		return
	}
	used, hasQ, resets := extractWorstBucket(q)
	lbl := ""
	if q.AccountLabel != nil {
		lbl = *q.AccountLabel
	}
	plan := ""
	if q.PlanLabel != nil {
		plan = *q.PlanLabel
	}
	p.mu.Lock()
	p.quotas[accountCacheKey(engine, id)] = &AccountQuotaCache{
		LoggedIn:     q.LoggedIn,
		AccountLabel: lbl,
		PlanLabel:    plan,
		UsedPercent:  used,
		HasQuota:     hasQ,
		ResetsAt:     resets,
		ProbedAt:     time.Now().UnixMilli(),
	}
	p.mu.Unlock()
}

func (p *accountPool) activeProfile(engine protocol.EngineID) AccountProfile {
	p.mu.Lock()
	defer p.mu.Unlock()
	activeID := p.cfg.ActiveByEngine[string(engine)]
	if activeID != "" && activeID != DefaultAccountID {
		for _, a := range p.cfg.Accounts {
			if a.Engine == engine && a.ID == activeID {
				return a
			}
		}
	}
	return defaultProfileFor(engine)
}

func (p *accountPool) listAllProfilesLocked() []AccountProfile {
	engines := []protocol.EngineID{protocol.EngineClaude, protocol.EngineCodex, protocol.EngineAntigravity}
	out := make([]AccountProfile, 0, len(engines)+len(p.cfg.Accounts))
	for _, eng := range engines {
		out = append(out, defaultProfileFor(eng))
		var extras []AccountProfile
		for _, a := range p.cfg.Accounts {
			if a.Engine == eng {
				extras = append(extras, a)
			}
		}
		sort.Slice(extras, func(i, j int) bool { return extras[i].CreatedAt < extras[j].CreatedAt })
		out = append(out, extras...)
	}
	return out
}

func (p *accountPool) snapshot(defaultQuotas map[protocol.EngineID]*protocol.EngineQuota) map[string]any {
	p.mu.Lock()
	defer p.mu.Unlock()

	profiles := p.listAllProfilesLocked()
	views := make([]AccountView, 0, len(profiles))
	activeMap := map[string]string{}
	for _, eng := range []protocol.EngineID{protocol.EngineClaude, protocol.EngineCodex, protocol.EngineAntigravity} {
		aid := p.cfg.ActiveByEngine[string(eng)]
		if aid == "" {
			aid = DefaultAccountID
		}
		activeMap[string(eng)] = aid
	}

	for _, prof := range profiles {
		v := AccountView{
			ID:        prof.ID,
			Engine:    prof.Engine,
			Name:      prof.Name,
			ConfigDir: prof.ConfigDir,
			IsDefault: prof.IsDefault,
			Active:    activeMap[string(prof.Engine)] == prof.ID,
			LoginCmd:  loginCommandForProfile(prof),
			CreatedAt: prof.CreatedAt,
		}
		if qc, ok := p.quotas[accountCacheKey(prof.Engine, prof.ID)]; ok && qc != nil {
			v.LoggedIn = qc.LoggedIn
			v.AccountLabel = qc.AccountLabel
			v.PlanLabel = qc.PlanLabel
			v.UsedPercent = qc.UsedPercent
			v.HasQuota = qc.HasQuota
			v.ResetsAt = qc.ResetsAt
			v.ProbedAt = qc.ProbedAt
		} else if prof.IsDefault && defaultQuotas != nil {
			if dq := defaultQuotas[prof.Engine]; dq != nil {
				used, hasQ, resets := extractWorstBucket(dq)
				v.LoggedIn = dq.LoggedIn
				if dq.AccountLabel != nil {
					v.AccountLabel = *dq.AccountLabel
				}
				if dq.PlanLabel != nil {
					v.PlanLabel = *dq.PlanLabel
				}
				v.UsedPercent = used
				v.HasQuota = hasQ
				v.ResetsAt = resets
			}
		}
		views = append(views, v)
	}

	return map[string]any{
		"autoRotate":     p.cfg.AutoRotate,
		"activeByEngine": activeMap,
		"accounts":       views,
	}
}

func (p *accountPool) addProfile(engine protocol.EngineID, name string, sharedSkillsDir string) (AccountProfile, error) {
	if engine != protocol.EngineClaude && engine != protocol.EngineCodex && engine != protocol.EngineAntigravity {
		return AccountProfile{}, fmt.Errorf("unsupported engine: %s", engine)
	}
	name = strings.TrimSpace(name)
	if name == "" {
		return AccountProfile{}, fmt.Errorf("请填写账号别名（如：公司号、备用号 2）")
	}

	id := fmt.Sprintf("acc_%d", time.Now().UnixNano())
	dir := filepath.Join(p.profilesDir, string(engine), id)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return AccountProfile{}, err
	}

	// Mount shared skills into isolated profile directory so skills stay unified across accounts
	if sharedSkillsDir != "" {
		switch engine {
		case protocol.EngineClaude, protocol.EngineCodex:
			_ = os.Symlink(sharedSkillsDir, filepath.Join(dir, "skills"))
		case protocol.EngineAntigravity:
			_ = os.MkdirAll(filepath.Join(dir, ".agents"), 0o700)
			_ = os.Symlink(sharedSkillsDir, filepath.Join(dir, ".agents", "skills"))
		}
	}

	prof := AccountProfile{
		ID:        id,
		Engine:    engine,
		Name:      name,
		ConfigDir: dir,
		IsDefault: false,
		CreatedAt: time.Now().UnixMilli(),
	}
	p.mu.Lock()
	p.cfg.Accounts = append(p.cfg.Accounts, prof)
	err := p.saveLocked()
	p.mu.Unlock()
	return prof, err
}

func (p *accountPool) renameProfile(id, name string) error {
	name = strings.TrimSpace(name)
	if id == "" || id == DefaultAccountID || name == "" {
		return fmt.Errorf("无效的账号或名称")
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	for i := range p.cfg.Accounts {
		if p.cfg.Accounts[i].ID == id {
			p.cfg.Accounts[i].Name = name
			return p.saveLocked()
		}
	}
	return fmt.Errorf("账号不存在")
}

func (p *accountPool) setActive(engine protocol.EngineID, id string) (AccountProfile, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if id == "" || id == DefaultAccountID {
		p.cfg.ActiveByEngine[string(engine)] = DefaultAccountID
		_ = p.saveLocked()
		return defaultProfileFor(engine), nil
	}
	for _, a := range p.cfg.Accounts {
		if a.Engine == engine && a.ID == id {
			p.cfg.ActiveByEngine[string(engine)] = id
			_ = p.saveLocked()
			return a, nil
		}
	}
	return AccountProfile{}, fmt.Errorf("未找到该账号")
}

func (p *accountPool) setAutoRotate(enabled bool) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.cfg.AutoRotate = enabled
	return p.saveLocked()
}

func (p *accountPool) deleteProfile(id string) (protocol.EngineID, error) {
	if id == "" || id == DefaultAccountID {
		return "", fmt.Errorf("默认账号不可删除")
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	var removed *AccountProfile
	filtered := make([]AccountProfile, 0, len(p.cfg.Accounts))
	for i := range p.cfg.Accounts {
		if p.cfg.Accounts[i].ID == id {
			cp := p.cfg.Accounts[i]
			removed = &cp
			continue
		}
		filtered = append(filtered, p.cfg.Accounts[i])
	}
	if removed == nil {
		return "", fmt.Errorf("账号不存在")
	}
	p.cfg.Accounts = filtered
	if p.cfg.ActiveByEngine[string(removed.Engine)] == id {
		p.cfg.ActiveByEngine[string(removed.Engine)] = DefaultAccountID
	}
	delete(p.quotas, accountCacheKey(removed.Engine, id))
	_ = p.saveLocked()
	if removed.ConfigDir != "" && strings.HasPrefix(removed.ConfigDir, p.profilesDir) {
		_ = os.RemoveAll(removed.ConfigDir)
	}
	return removed.Engine, nil
}

// pickAutoRotateCandidate checks whether the active account of `engine` is depleted
// (>=99% used) and returns the healthiest logged-in alternate account of the SAME engine.
func (p *accountPool) pickAutoRotateCandidate(engine protocol.EngineID, defaultQuota *protocol.EngineQuota) (from AccountProfile, to *AccountProfile) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if !p.cfg.AutoRotate {
		return AccountProfile{}, nil
	}
	activeID := p.cfg.ActiveByEngine[string(engine)]
	if activeID == "" {
		activeID = DefaultAccountID
	}

	profiles := []AccountProfile{defaultProfileFor(engine)}
	for _, a := range p.cfg.Accounts {
		if a.Engine == engine {
			profiles = append(profiles, a)
		}
	}
	if len(profiles) < 2 {
		return AccountProfile{}, nil
	}

	quotaOf := func(prof AccountProfile) (logged bool, used float64, known bool) {
		if qc, ok := p.quotas[accountCacheKey(engine, prof.ID)]; ok && qc != nil {
			return qc.LoggedIn, qc.UsedPercent, true
		}
		if prof.IsDefault && defaultQuota != nil {
			u, hasQ, _ := extractWorstBucket(defaultQuota)
			return defaultQuota.LoggedIn, u, hasQ || defaultQuota.LoggedIn
		}
		return false, 0, false
	}

	var curProf AccountProfile
	curFound := false
	for _, prof := range profiles {
		if prof.ID == activeID {
			curProf = prof
			curFound = true
			break
		}
	}
	if !curFound {
		curProf = profiles[0]
	}

	_, curUsed, curKnown := quotaOf(curProf)
	if !curKnown || curUsed < 99 {
		return curProf, nil
	}

	var best *AccountProfile
	bestUsed := 101.0
	for i := range profiles {
		cand := profiles[i]
		if cand.ID == curProf.ID {
			continue
		}
		logged, used, known := quotaOf(cand)
		if !known || !logged || used >= 95 {
			continue
		}
		if used < bestUsed {
			bestUsed = used
			cp := cand
			best = &cp
		}
	}
	if best != nil {
		p.cfg.ActiveByEngine[string(engine)] = best.ID
		_ = p.saveLocked()
	}
	return curProf, best
}

// --- Orchestrator integration helpers ---

func (o *Orchestrator) broadcastAccountsState() {
	if o.accounts == nil {
		return
	}
	o.mu.Lock()
	dq := make(map[protocol.EngineID]*protocol.EngineQuota, len(o.lastQuotas))
	for k, v := range o.lastQuotas {
		dq[k] = v
	}
	o.mu.Unlock()
	o.sendEnv("accounts.state", "", "", o.accounts.snapshot(dq))
}

func (o *Orchestrator) evictSessionsForEngine(engine protocol.EngineID) {
	o.mu.Lock()
	for k, as := range o.sessions {
		if as.engine == engine {
			_ = as.sess.Close()
			delete(o.sessions, k)
		}
	}
	o.mu.Unlock()
}

func (o *Orchestrator) probeAccountPool(ctx context.Context, filterEngine protocol.EngineID, filterAccountID string) {
	if o.accounts == nil {
		return
	}
	o.accounts.mu.Lock()
	all := o.accounts.listAllProfilesLocked()
	o.accounts.mu.Unlock()

	var wg sync.WaitGroup
	for _, prof := range all {
		if filterEngine != "" && prof.Engine != filterEngine {
			continue
		}
		if filterAccountID != "" && prof.ID != filterAccountID {
			continue
		}
		drv, ok := o.drivers[prof.Engine]
		if !ok {
			continue
		}
		wg.Add(1)
		go func(pf AccountProfile, d driver.EngineDriver) {
			defer wg.Done()
			envOv, _ := envOverridesForProfile(pf)
			var q *protocol.EngineQuota
			var err error
			if prober, ok := d.(driver.ProfileQuotaProber); ok {
				q, err = prober.ProbeProfile(ctx, envOv)
			} else if pf.IsDefault {
				q, err = d.Quota(ctx)
			}
			if err == nil && q != nil {
				o.accounts.setQuota(pf.Engine, pf.ID, q)
				// Also update live quota pill if this profile is currently active
				if o.accounts.activeProfile(pf.Engine).ID == pf.ID {
					o.mu.Lock()
					o.lastQuotas[pf.Engine] = q
					o.mu.Unlock()
					o.sendEnv("agent.event", "", "", map[string]any{
						"kind":  "quota.updated",
						"quota": q,
					})
				}
			}
		}(prof, drv)
	}
	wg.Wait()
	o.broadcastAccountsState()
}

func (o *Orchestrator) handleAccountsList() {
	o.broadcastAccountsState()
}

func (o *Orchestrator) handleAccountsAdd(engineStr, name string) {
	if o.accounts == nil {
		return
	}
	sharedDir := ""
	if o.skills != nil {
		sharedDir = o.skills.SharedDir()
	}
	prof, err := o.accounts.addProfile(protocol.EngineID(strings.ToLower(strings.TrimSpace(engineStr))), name, sharedDir)
	if err != nil {
		o.sendEnv("accounts.action.result", "", "", map[string]any{"ok": false, "error": err.Error()})
		return
	}
	o.sendEnv("accounts.action.result", "", "", map[string]any{
		"ok":       true,
		"account":  prof,
		"loginCmd": loginCommandForProfile(prof),
	})
	o.broadcastAccountsState()
}

func (o *Orchestrator) handleAccountsRename(id, name string) {
	if o.accounts == nil {
		return
	}
	if err := o.accounts.renameProfile(strings.TrimSpace(id), name); err != nil {
		o.sendEnv("accounts.action.result", "", "", map[string]any{"ok": false, "error": err.Error()})
		return
	}
	o.sendEnv("accounts.action.result", "", "", map[string]any{"ok": true})
	o.broadcastAccountsState()
}

func (o *Orchestrator) handleAccountsSetActive(ctx context.Context, engineStr, accountID string) {
	if o.accounts == nil {
		return
	}
	eng := protocol.EngineID(strings.ToLower(strings.TrimSpace(engineStr)))
	prof, err := o.accounts.setActive(eng, strings.TrimSpace(accountID))
	if err != nil {
		o.sendEnv("accounts.action.result", "", "", map[string]any{"ok": false, "error": err.Error()})
		return
	}
	// Close live subprocesses of this engine so next turn seamlessly opens with the new account
	// and runs 4-layer Bootstrap / <musedesk_sync_delta> context handoff.
	o.evictSessionsForEngine(eng)
	o.sendEnv("accounts.action.result", "", "", map[string]any{"ok": true, "account": prof})
	o.broadcastAccountsState()
	// Refresh active account quota in background
	go o.probeAccountPool(ctx, eng, prof.ID)
}

func (o *Orchestrator) handleAccountsSetAutoRotate(enabled bool) {
	if o.accounts == nil {
		return
	}
	_ = o.accounts.setAutoRotate(enabled)
	o.broadcastAccountsState()
}

func (o *Orchestrator) handleAccountsDelete(id string) {
	if o.accounts == nil {
		return
	}
	eng, err := o.accounts.deleteProfile(strings.TrimSpace(id))
	if err != nil {
		o.sendEnv("accounts.action.result", "", "", map[string]any{"ok": false, "error": err.Error()})
		return
	}
	o.evictSessionsForEngine(eng)
	o.sendEnv("accounts.action.result", "", "", map[string]any{"ok": true})
	o.broadcastAccountsState()
}
