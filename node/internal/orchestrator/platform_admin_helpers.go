package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func (o *Orchestrator) generalWorkspacePath() string {
	return cloudSandboxGeneralWorkspacePath(o.dataDir)
}

func workspaceRowDisplayName(w storage.WorkspaceRow) string {
	if n := strings.TrimSpace(w.Name); n != "" {
		return n
	}
	return filepath.Base(w.RootPath)
}

func (o *Orchestrator) lookupWorkspaceRowByPath(clean, norm string, wsByID, wsByPath map[string]storage.WorkspaceRow) (storage.WorkspaceRow, bool) {
	if w, ok := wsByPath[clean]; ok {
		return w, true
	}
	if norm == "" {
		return storage.WorkspaceRow{}, false
	}
	if w, ok := wsByPath[norm]; ok {
		return w, true
	}
	if o.store != nil {
		scope := o.store.ResolveWorkspaceScopeByPath(norm)
		if w, ok := wsByID[scope]; ok {
			return w, true
		}
	}
	return storage.WorkspaceRow{}, false
}

func (o *Orchestrator) workspaceDisplayInfo(wsID, wsPath string, wsByID map[string]storage.WorkspaceRow, wsByPath map[string]storage.WorkspaceRow) (resolvedID, name string, isGeneral bool) {
	trimmedID := strings.TrimSpace(wsID)
	trimmedPath := strings.TrimSpace(wsPath)
	if storage.IsGeneralWorkspaceID(trimmedID) {
		return GeneralWorkspaceKey, "通用空间", true
	}
	if trimmedID != "" {
		if w, ok := wsByID[trimmedID]; ok {
			return w.ID, workspaceRowDisplayName(w), false
		}
	}
	if trimmedID == "" && (trimmedPath == "" || storage.IsPseudoWorkspace("", trimmedPath)) {
		return GeneralWorkspaceKey, "通用空间", true
	}
	if trimmedPath != "" {
		clean := filepath.Clean(trimmedPath)
		norm := normalizeWorkspaceCompare(clean)
		if trimmedID == "" && (norm == "" || storage.IsPseudoWorkspace("", norm)) {
			return GeneralWorkspaceKey, "通用空间", true
		}
		if w, ok := o.lookupWorkspaceRowByPath(clean, norm, wsByID, wsByPath); ok {
			return w.ID, workspaceRowDisplayName(w), false
		}
		resolved := trimmedID
		if resolved == "" {
			if norm != "" {
				resolved = "path:" + norm
			} else {
				resolved = "path:" + clean
			}
		}
		if base := filepath.Base(clean); base != "" && base != "." && base != "/" {
			return resolved, base, false
		}
		return resolved, clean, false
	}
	if trimmedID != "" {
		return trimmedID, trimmedID, false
	}
	return GeneralWorkspaceKey, "通用空间", true
}

func (o *Orchestrator) appendAdminAudit(callerAgentID, callerAgentName, callerThreadID, actionType, planSummary, decision string, resultSummary any, errorDetail string) string {
	auditID := fmt.Sprintf("audit_admin_%d_%d", time.Now().UnixNano(), o.seq.Add(1))
	resJSON := "{}"
	if resultSummary != nil {
		if b, err := json.Marshal(resultSummary); err == nil {
			resJSON = string(b)
		}
	}
	if o.store != nil {
		_ = o.store.AppendPlatformAdminAuditLog(storage.PlatformAdminAuditRow{
			ID: auditID, TS: time.Now().UnixMilli(),
			CallerAgentID: callerAgentID, CallerAgentName: callerAgentName, CallerThreadID: callerThreadID,
			ActionType: actionType, PlanSummary: truncateRunesAdmin(planSummary, AdminMaxSummaryRunes),
			Decision: decision, ResultSummaryJSON: resJSON,
			ErrorDetail: truncateRunesAdmin(sanitizeWorkflowErrorMessage(errorDetail), 320),
		})
	}
	return auditID
}

func (o *Orchestrator) failAdminPlan(httpCode int, aid, callerName, tid, summary, status string, resultSummary any, detail string) (int, AdminApplyPlanResult) {
	auditID := o.appendAdminAudit(aid, callerName, tid, "apply_plan", summary, status, resultSummary, detail)
	return httpCode, AdminApplyPlanResult{OK: false, Status: status, AuditID: auditID, Message: detail}
}

func (o *Orchestrator) loadAdminWorkspaceMaps() ([]storage.WorkspaceRow, map[string]storage.WorkspaceRow, map[string]storage.WorkspaceRow) {
	wsRows, _ := o.store.ListWorkspaces()
	wsByID := map[string]storage.WorkspaceRow{}
	wsByPath := map[string]storage.WorkspaceRow{}
	for _, w := range wsRows {
		if storage.IsPseudoWorkspace(w.ID, w.RootPath) {
			continue
		}
		wsByID[w.ID] = w
		if clean := filepath.Clean(strings.TrimSpace(w.RootPath)); clean != "" {
			wsByPath[clean] = w
		}
		if norm := normalizeWorkspaceCompare(w.RootPath); norm != "" {
			wsByPath[norm] = w
		}
	}
	return wsRows, wsByID, wsByPath
}

func truncateRunesAdmin(s string, max int) string {
	trimmed := strings.TrimSpace(s)
	runes := []rune(trimmed)
	if len(runes) <= max {
		return trimmed
	}
	return string(runes[:max])
}

func (o *Orchestrator) engineKindLocked(id protocol.EngineID) protocol.EngineKind {
	if protocol.IsBuiltinEngineID(id) {
		return protocol.EngineKindBuiltinCLI
	}
	if drv, ok := o.drivers[id]; ok && drv != nil {
		switch d := drv.(type) {
		case *driver.PluginCLIDriver:
			return protocol.EngineKindPluginCLI
		case *driver.APIEngineDriver:
			if st, err := d.Detect(context.Background()); err == nil && st.Kind != "" {
				return st.Kind
			}
			return protocol.EngineKindAPIOpenAI
		}
	}
	return protocol.EngineKindAPIOpenAI
}

func (o *Orchestrator) deterministicDriverOrderLocked() []protocol.EngineID {
	seen := make(map[protocol.EngineID]bool, len(o.drivers))
	out := make([]protocol.EngineID, 0, len(o.drivers))
	for _, id := range protocol.BuiltinEngineOrder {
		if _, ok := o.drivers[id]; ok {
			out = append(out, id)
			seen[id] = true
		}
	}
	for _, id := range o.customOrder {
		if _, ok := o.drivers[id]; ok && !seen[id] {
			out = append(out, id)
			seen[id] = true
		}
	}
	var extra []protocol.EngineID
	for id := range o.drivers {
		if !seen[id] {
			extra = append(extra, id)
			seen[id] = true
		}
	}
	sort.Slice(extra, func(i, j int) bool { return extra[i] < extra[j] })
	out = append(out, extra...)
	return out
}

func (o *Orchestrator) resolveAdminCallerWorkspaceLocked(callerThreadID, callerAgentID string, caller *AgentRecord) (wsID, wsPath string) {
	if caller != nil {
		wsPath = caller.WorkspacePath
	}
	tid := strings.TrimSpace(callerThreadID)
	if tid != "" {
		if cth := o.threads[tid]; cth != nil {
			wsID = strings.TrimSpace(cth.WorkspaceID)
			if strings.TrimSpace(cth.WorkspacePath) != "" {
				wsPath = cth.WorkspacePath
			}
		}
	}
	if wsID == "" {
		aid := strings.TrimSpace(callerAgentID)
		if aid != "" && (tid == "" || tid == "dm-"+aid || strings.TrimSpace(wsPath) == "") {
			if cdm := o.threads["dm-"+aid]; cdm != nil {
				wsID = strings.TrimSpace(cdm.WorkspaceID)
				if strings.TrimSpace(wsPath) == "" && strings.TrimSpace(cdm.WorkspacePath) != "" {
					wsPath = cdm.WorkspacePath
				}
			}
		}
	}
	return wsID, wsPath
}

type adminPathGuard struct {
	curHome      string
	dataRoots    []string
	homeRoots    []string
	generalClean string
	realGeneral  string
}

func evalSymlinksClean(p string) string {
	if r, err := filepath.EvalSymlinks(p); err == nil {
		return filepath.Clean(r)
	}
	return p
}

func sameAdminPath(a, b string) bool {
	if a == "" || b == "" {
		return false
	}
	if runtime.GOOS == "windows" {
		return strings.EqualFold(filepath.Clean(a), filepath.Clean(b))
	}
	return filepath.Clean(a) == filepath.Clean(b)
}

func (o *Orchestrator) buildAdminPathGuard(curHome string) adminPathGuard {
	g := adminPathGuard{curHome: curHome}
	dataDirClean := filepath.Clean(o.dataDir)
	if dataDirClean != "" {
		g.dataRoots = append(g.dataRoots, dataDirClean, evalSymlinksClean(dataDirClean))
		if parent := filepath.Dir(dataDirClean); parent != dataDirClean && !config.IsFilesystemRoot(parent) {
			mh := filepath.Clean(parent)
			g.homeRoots = append(g.homeRoots, mh, evalSymlinksClean(mh))
		}
	}
	if curHome != "" {
		dmh := filepath.Clean(filepath.Join(curHome, ".musedesk"))
		g.homeRoots = append(g.homeRoots, dmh, evalSymlinksClean(dmh))
	}
	g.generalClean = filepath.Clean(o.generalWorkspacePath())
	g.realGeneral = evalSymlinksClean(g.generalClean)
	return g
}

func (g adminPathGuard) check(p string) error {
	if config.IsFilesystemRoot(p) {
		return fmt.Errorf("filesystem root is blocked by security policy")
	}
	if config.IsSensitiveDir(p) || config.IsSensitiveLocalPath(p) {
		return fmt.Errorf("sensitive path is blocked by security policy")
	}
	if config.IsOtherOSUserHome(p, g.curHome) {
		return fmt.Errorf("access to another OS user's home directory is blocked")
	}
	for _, root := range g.dataRoots {
		if root != "" && config.IsWithinRootCrossPlatform(p, root) {
			return fmt.Errorf("MuseDesk internal data directory is blocked")
		}
	}
	if !sameAdminPath(p, g.generalClean) && !sameAdminPath(p, g.realGeneral) {
		for _, root := range g.homeRoots {
			if root != "" && config.IsWithinRootCrossPlatform(p, root) {
				return fmt.Errorf("MuseDesk home directory and internal files are blocked")
			}
		}
	}
	return nil
}

func (o *Orchestrator) validateAdminTargetWorkspace(ws resolvedAdminWorkspace, callerScopeID string, wsByID, wsByPath map[string]storage.WorkspaceRow) (string, error) {
	targetID := GeneralWorkspaceKey
	if !ws.IsGeneral {
		targetID, _, _ = o.workspaceDisplayInfo("", ws.Path, wsByID, wsByPath)
	}
	if targetID == "" {
		return "blocked_cross_workspace", fmt.Errorf("cross-workspace action denied: unresolved target workspace")
	}
	if targetID == callerScopeID {
		return "", nil
	}
	if callerScopeID == GeneralWorkspaceKey {
		return "blocked_cross_workspace", fmt.Errorf("cross-workspace action denied: caller in general workspace cannot target project workspace %q", targetID)
	}
	if targetID == GeneralWorkspaceKey {
		return "blocked_cross_workspace", fmt.Errorf("cross-workspace action denied: project workspace %q cannot target general workspace", callerScopeID)
	}
	normTarget := normalizeWorkspaceCompare(ws.Path)
	if callerRow, ok := wsByID[callerScopeID]; ok {
		if normRoot := normalizeWorkspaceCompare(callerRow.RootPath); normRoot != "" && config.IsWithinRootCrossPlatform(normTarget, normRoot) {
			return "", nil
		}
		for _, ar := range callerRow.AllowedRoots {
			if normAR := normalizeWorkspaceCompare(ar); normAR != "" && config.IsWithinRootCrossPlatform(normTarget, normAR) {
				return "", nil
			}
		}
	} else if strings.HasPrefix(callerScopeID, "path:") {
		callerRoot := strings.TrimPrefix(callerScopeID, "path:")
		if callerRoot != "" && normTarget != "" && config.IsWithinRootCrossPlatform(normTarget, callerRoot) {
			return "", nil
		}
	}
	return "blocked_cross_workspace", fmt.Errorf("cross-workspace action denied: target workspace %q is outside caller workspace %q", targetID, callerScopeID)
}

type adminAgentDMScope struct {
	wsID, wsPath string
}

type adminPlanValidationEnv struct {
	callerWS, callerScopeID string
	wsByID, wsByPath        map[string]storage.WorkspaceRow
	allowedSkills           map[string]skillhub.Skill
	existingAgents          map[string]*AgentRecord
	existingAgentDM         map[string]adminAgentDMScope
	registeredDrivers       map[protocol.EngineID]bool
	driverDisplay           map[protocol.EngineID]string
	defaultEngine           protocol.EngineID
}

func (o *Orchestrator) buildAdminPlanValidationEnv(tid, aid, callerWS string) (adminPlanValidationEnv, string) {
	_, wsByID, wsByPath := o.loadAdminWorkspaceMaps()
	allowedSkills := map[string]skillhub.Skill{}
	if o.skills != nil {
		for _, sk := range o.skills.List() {
			if sk.Enabled && (sk.Source == skillhub.SourceOfficial || sk.Source == skillhub.SourcePrivate) {
				allowedSkills[sk.Source+":"+sk.Name] = sk
			}
		}
	}
	o.mu.Lock()
	callerWSID, callerWSPath := o.resolveAdminCallerWorkspaceLocked(tid, aid, o.agents[aid])
	if strings.TrimSpace(callerWSPath) == "" {
		callerWSPath = callerWS
	}
	existingAgents := make(map[string]*AgentRecord, len(o.agents))
	existingAgentDM := make(map[string]adminAgentDMScope, len(o.agents))
	for k, v := range o.agents {
		if v == nil {
			continue
		}
		cp := *v
		existingAgents[k] = &cp
		aWSID, aWSPath := "", v.WorkspacePath
		if dm := o.threads["dm-"+k]; dm != nil {
			aWSID = strings.TrimSpace(dm.WorkspaceID)
			if strings.TrimSpace(aWSPath) == "" && strings.TrimSpace(dm.WorkspacePath) != "" {
				aWSPath = dm.WorkspacePath
			}
		}
		existingAgentDM[k] = adminAgentDMScope{wsID: aWSID, wsPath: aWSPath}
	}
	driverOrder := o.deterministicDriverOrderLocked()
	registeredDrivers := make(map[protocol.EngineID]bool, len(o.drivers))
	driverDisplay := make(map[protocol.EngineID]string, len(o.drivers))
	for _, id := range driverOrder {
		registeredDrivers[id] = true
		driverDisplay[id] = o.engineDisplayNameLocked(id)
	}
	defaultEngine := o.pickBestReadyEngineLocked()
	if defaultEngine == "" && len(driverOrder) > 0 {
		defaultEngine = driverOrder[0]
	}
	if defaultEngine == "" {
		defaultEngine = protocol.EngineAntigravity
	}
	o.mu.Unlock()

	callerScopeID, _, _ := o.workspaceDisplayInfo(callerWSID, callerWSPath, wsByID, wsByPath)
	return adminPlanValidationEnv{
		callerWS: callerWS, callerScopeID: callerScopeID, wsByID: wsByID, wsByPath: wsByPath,
		allowedSkills: allowedSkills, existingAgents: existingAgents, existingAgentDM: existingAgentDM,
		registeredDrivers: registeredDrivers, driverDisplay: driverDisplay, defaultEngine: defaultEngine,
	}, callerWSPath
}
