package orchestrator

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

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
