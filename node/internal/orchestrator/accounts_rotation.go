package orchestrator

import "github.com/musedesk/musedesk/node/internal/protocol"

func (p *accountPool) buildAccountViewLocked(
	prof AccountProfile,
	activeID string,
	defaultQuotas map[protocol.EngineID]*protocol.EngineQuota,
) AccountView {
	v := AccountView{
		ID:        prof.ID,
		Engine:    prof.Engine,
		Name:      prof.Name,
		ConfigDir: prof.ConfigDir,
		IsDefault: prof.IsDefault,
		Active:    activeID == prof.ID,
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
		return v
	}
	if prof.IsDefault && defaultQuotas != nil {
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
	return v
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
		views = append(views, p.buildAccountViewLocked(prof, activeMap[string(prof.Engine)], defaultQuotas))
	}
	return map[string]any{
		"autoRotate":     p.cfg.AutoRotate,
		"activeByEngine": activeMap,
		"accounts":       views,
	}
}

func (p *accountPool) readProfileQuotaLocked(
	engine protocol.EngineID,
	prof AccountProfile,
	defaultQuota *protocol.EngineQuota,
) (logged bool, used float64, known bool) {
	if qc, ok := p.quotas[accountCacheKey(engine, prof.ID)]; ok && qc != nil {
		return qc.LoggedIn, qc.UsedPercent, true
	}
	if prof.IsDefault && defaultQuota != nil {
		u, hasQ, _ := extractWorstBucket(defaultQuota)
		return defaultQuota.LoggedIn, u, hasQ || defaultQuota.LoggedIn
	}
	return false, 0, false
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

	curProf := profiles[0]
	for _, prof := range profiles {
		if prof.ID == activeID {
			curProf = prof
			break
		}
	}

	_, curUsed, curKnown := p.readProfileQuotaLocked(engine, curProf, defaultQuota)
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
		logged, used, known := p.readProfileQuotaLocked(engine, cand, defaultQuota)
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
