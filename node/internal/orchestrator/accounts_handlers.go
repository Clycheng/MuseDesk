package orchestrator

import (
	"context"
	"strings"
	"sync"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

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
