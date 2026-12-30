package orchestrator

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/harvester"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

// RunHarvest executes a single-flight incremental scan of local CC, Codex, and Antigravity sessions & docs.
func (o *Orchestrator) RunHarvest(ctx context.Context) storage.ArchiveStats {
	if !o.harvestMu.TryLock() {
		stats, _ := o.store.ArchiveSummary()
		return stats
	}
	defer o.harvestMu.Unlock()

	if o.harvester == nil {
		return storage.ArchiveStats{ByEngine: map[string]int{}}
	}
	stats, _ := o.harvester.HarvestAll(ctx)
	workspaces, _ := o.store.ListRealWorkspaces()
	docs, _ := o.store.ListSharedDocs("all", "")
	o.sendEnv("archive.state", "", "", map[string]any{
		"stats":      stats,
		"workspaces": workspaces,
		"docs":       docs,
	})
	return stats
}

func (o *Orchestrator) DetectAll(ctx context.Context) []protocol.EngineStatus {
	order, drvs := o.snapshotDrivers()
	out := make([]protocol.EngineStatus, len(order))
	var wg sync.WaitGroup
	for i, id := range order {
		drv, ok := drvs[id]
		if !ok {
			continue
		}
		wg.Add(1)
		go func(idx int, eid protocol.EngineID, d driver.EngineDriver) {
			defer wg.Done()
			st, err := d.Detect(ctx)
			if err != nil {
				st = protocol.EngineStatus{Engine: eid}
			}
			if st.Engine == "" {
				st.Engine = eid
			}
			if protocol.IsBuiltinEngineID(eid) {
				st = protocol.BuiltinEngineMeta(st)
			}
			out[idx] = st
		}(i, id, drv)
	}
	wg.Wait()
	res := make([]protocol.EngineStatus, 0, len(order))
	for _, st := range out {
		if st.Engine != "" {
			res = append(res, st)
		}
	}
	o.mu.Lock()
	o.lastEngines = res
	o.mu.Unlock()
	return res
}

func (o *Orchestrator) probeSingleEngineQuota(
	ctx context.Context,
	eid protocol.EngineID,
	d driver.EngineDriver,
	customStatusMu *sync.Mutex,
	customStatuses map[protocol.EngineID]protocol.EngineStatus,
) (*protocol.EngineQuota, error) {
	if !protocol.IsBuiltinEngineID(eid) {
		q, err := d.Quota(ctx)
		if st, derr := d.Detect(ctx); derr == nil {
			customStatusMu.Lock()
			customStatuses[eid] = st
			customStatusMu.Unlock()
		}
		return q, err
	}
	activeProf := defaultProfileFor(eid)
	if o.accounts != nil {
		activeProf = o.accounts.activeProfile(eid)
	}
	var q *protocol.EngineQuota
	var err error
	if !activeProf.IsDefault {
		if prober, ok := d.(driver.ProfileQuotaProber); ok {
			envOv, _ := envOverridesForProfile(activeProf)
			q, err = prober.ProbeProfile(ctx, envOv)
		}
	}
	if q == nil && err == nil {
		q, err = d.Quota(ctx)
	}
	if err == nil && q != nil && o.accounts != nil {
		o.accounts.setQuota(eid, activeProf.ID, q)
	}
	return q, err
}

func (o *Orchestrator) buildCapabilitiesFromQuotasLocked(
	order []protocol.EngineID,
	customStatuses map[protocol.EngineID]protocol.EngineStatus,
) []protocol.EngineStatus {
	caps := make([]protocol.EngineStatus, 0, len(order))
	for _, eid := range order {
		if !protocol.IsBuiltinEngineID(eid) {
			if st, ok := customStatuses[eid]; ok && st.Engine != "" {
				caps = append(caps, st)
				continue
			}
		}
		if q, ok := o.lastQuotas[eid]; ok && q != nil {
			st := protocol.EngineStatus{
				Engine:       eid,
				Installed:    true,
				LoggedIn:     q.LoggedIn,
				AccountLabel: q.AccountLabel,
			}
			if protocol.IsBuiltinEngineID(eid) {
				st = protocol.BuiltinEngineMeta(st)
			}
			caps = append(caps, st)
		}
	}
	return caps
}

func (o *Orchestrator) RefreshQuotas(ctx context.Context, showProbing ...bool) []*protocol.EngineQuota {
	announce := true
	if len(showProbing) > 0 {
		announce = showProbing[0]
	}
	if !o.probeMu.TryLock() {
		o.emitCachedQuotas()
		o.broadcastAccountsState()
		return nil
	}
	defer o.probeMu.Unlock()

	if announce {
		o.sendEnv("host.probing", "", "", map[string]any{"probing": true})
		defer o.sendEnv("host.probing", "", "", map[string]any{"probing": false})
	}

	todayCounts := o.store.CountTodayMessagesByEngine()
	order, drvs := o.snapshotDrivers()
	results := make([]*protocol.EngineQuota, len(order))
	customStatuses := make(map[protocol.EngineID]protocol.EngineStatus)
	var customStatusMu sync.Mutex
	var wg sync.WaitGroup
	for i, id := range order {
		drv, ok := drvs[id]
		if !ok {
			continue
		}
		wg.Add(1)
		go func(idx int, eid protocol.EngineID, d driver.EngineDriver) {
			defer wg.Done()
			q, err := o.probeSingleEngineQuota(ctx, eid, d, &customStatusMu, customStatuses)
			if err == nil && q != nil {
				if persisted := todayCounts[string(eid)]; persisted > q.TodayMessages {
					q.TodayMessages = persisted
				}
				results[idx] = q
				o.mu.Lock()
				o.lastQuotas[eid] = q
				o.mu.Unlock()
				o.sendEnv("agent.event", "", "", map[string]any{
					"kind":  "quota.updated",
					"quota": q,
				})
			}
		}(i, id, drv)
	}
	wg.Wait()
	o.broadcastAccountsState()

	o.mu.Lock()
	o.lastQuotaAt = time.Now()
	caps := o.buildCapabilitiesFromQuotasLocked(order, customStatuses)
	if len(caps) > 0 {
		o.lastEngines = caps
	}
	o.mu.Unlock()
	if len(caps) > 0 {
		o.sendHostCapabilities(caps)
	}

	var out []*protocol.EngineQuota
	for _, q := range results {
		if q != nil {
			out = append(out, q)
		}
	}
	return out
}

func (o *Orchestrator) SetNodeVersion(v string) {
	o.mu.Lock()
	o.nodeVersion = strings.TrimSpace(v)
	o.mu.Unlock()
}

func (o *Orchestrator) sendHostCapabilities(caps []protocol.EngineStatus) {
	o.mu.Lock()
	nv := o.nodeVersion
	o.mu.Unlock()
	body := map[string]any{"engines": caps}
	if nv != "" {
		body["nodeVersion"] = nv
	}
	o.sendEnv("host.capabilities", "", "", body)
}

func (o *Orchestrator) emitCachedQuotas() {
	todayCounts := o.store.CountTodayMessagesByEngine()
	o.mu.Lock()
	cached := make([]*protocol.EngineQuota, 0, len(o.lastQuotas))
	for eid, q := range o.lastQuotas {
		if q != nil {
			cp := *q
			if persisted := todayCounts[string(eid)]; persisted > cp.TodayMessages {
				cp.TodayMessages = persisted
			}
			cached = append(cached, &cp)
		}
	}
	caps := append([]protocol.EngineStatus(nil), o.lastEngines...)
	o.mu.Unlock()
	if len(caps) > 0 {
		o.sendHostCapabilities(caps)
	}
	for _, q := range cached {
		o.sendEnv("agent.event", "", "", map[string]any{
			"kind":  "quota.updated",
			"quota": q,
		})
	}
}

func (o *Orchestrator) handleArchiveList(wsID, engine, query string) {
	workspaces, _ := o.store.ListRealWorkspaces()
	sessions, _ := o.store.ListImportedSessions(wsID, engine, query, 150)
	docs, _ := o.store.ListSharedDocs(wsID, query)
	stats, _ := o.store.ArchiveSummary()
	o.sendEnv("archive.list.result", "", "", map[string]any{
		"workspaces": workspaces,
		"sessions":   sessions,
		"docs":       docs,
		"stats":      stats,
	})
}

func (o *Orchestrator) handleArchivePreview(sessionID string) {
	sess, err := o.store.GetImportedSession(sessionID)
	if err != nil || sess == nil {
		o.sendEnv("archive.preview.result", "", "", map[string]any{
			"ok":        false,
			"sessionId": sessionID,
			"error":     "未找到该历史会话",
		})
		return
	}
	msgs, rerr := o.harvester.ReadSessionMessages(sess, 40)
	o.sendEnv("archive.preview.result", "", "", map[string]any{
		"ok":        rerr == nil,
		"sessionId": sessionID,
		"session":   sess,
		"messages":  msgs,
		"error":     errString(rerr),
	})
}

func (o *Orchestrator) tryAdoptExistingSession(sess *storage.ImportedSessionRow, targetEngine protocol.EngineID) (*ThreadRecord, *AgentRecord, bool) {
	if sess.AdoptedThreadID == "" {
		return nil, nil, false
	}
	o.mu.Lock()
	existing, ok := o.threads[sess.AdoptedThreadID]
	if !ok {
		o.mu.Unlock()
		return nil, nil, false
	}
	a := o.agents[existing.AgentID]
	o.mu.Unlock()
	if a != nil && a.Engine != targetEngine {
		_ = o.SwitchAgentEngine(a.ID, targetEngine)
		o.mu.Lock()
		a = o.agents[existing.AgentID]
		o.mu.Unlock()
	}
	return existing, a, true
}

func buildAdoptedMessages(sess *storage.ImportedSessionRow, aid, wsPath string, targetEngine protocol.EngineID, normMsgs []harvester.NormalizedMessage) []MessageRecord {
	banner := fmt.Sprintf("已接管 %s 历史会话「%s」（共 %d 条消息，工作目录：%s）。",
		engineDisplayCN(sess.SourceEngine), sess.Title, sess.MessageCount, wsPath)
	if string(targetEngine) != sess.SourceEngine {
		banner += fmt.Sprintf(" 当前由 %s 跨引擎无缝接力，已自动同步上下文与共享文档。", engineDisplayCN(string(targetEngine)))
	} else {
		banner += " 下一次发消息将直接原会话续聊。"
	}
	records := make([]MessageRecord, 0, len(normMsgs)+1)
	records = append(records, MessageRecord{From: "system", Text: banner, TS: time.Now().UnixMilli()})
	for _, nm := range normMsgs {
		from := nm.From
		if from != "user" {
			from = aid
		}
		ts := nm.TS
		if ts == 0 {
			ts = sess.LastActiveAt
		}
		records = append(records, MessageRecord{
			From:   from,
			Engine: protocol.EngineID(sess.SourceEngine),
			Text:   nm.Text,
			Steps:  nm.Steps,
			TS:     ts,
		})
	}
	return records
}

// AdoptSession brings a discovered historical session from Claude Code, Codex, or Antigravity
// into MuseDesk as a persistent Agent + Thread (supporting native resume or cross-engine handoff).
func (o *Orchestrator) AdoptSession(sessionID string, targetEngine protocol.EngineID, mode string) (*ThreadRecord, *AgentRecord, error) {
	sess, err := o.store.GetImportedSession(sessionID)
	if err != nil || sess == nil {
		return nil, nil, fmt.Errorf("未找到历史会话 %s", sessionID)
	}
	if targetEngine == "" {
		targetEngine = protocol.EngineID(sess.SourceEngine)
	}
	if mode == "" {
		if string(targetEngine) == sess.SourceEngine {
			mode = "native"
		} else {
			mode = "handoff"
		}
	}

	if existing, a, ok := o.tryAdoptExistingSession(sess, targetEngine); ok {
		return existing, a, nil
	}

	normMsgs, err := o.harvester.ReadSessionMessages(sess, 60)
	if err != nil {
		return nil, nil, fmt.Errorf("读取历史记录失败: %w", err)
	}

	wsPath := sess.WorkspacePath
	if wsPath == "" {
		wsPath = o.defaultWorkspace
	}
	agentName := truncateRunes(sess.Title, 24)
	if agentName == "" {
		agentName = "接管会话"
	}
	role := fmt.Sprintf("接管自 %s", engineDisplayCN(sess.SourceEngine))
	if sess.WorkspaceName != "" {
		role = sess.WorkspaceName + " · " + role
	}

	o.mu.Lock()
	aid := fmt.Sprintf("a_%d", time.Now().UnixNano())
	a := &AgentRecord{
		ID:             aid,
		Name:           agentName,
		Role:           role,
		Engine:         targetEngine,
		WorkspacePath:  wsPath,
		PermissionMode: protocol.PermissionAuto,
		Status:         "idle",
	}
	o.agents[aid] = a

	tid := "dm-" + aid
	nativeRefs := map[string]string{}
	if mode == "native" && string(targetEngine) == sess.SourceEngine && sess.NativeSessionID != "" {
		nativeRefs[sess.SourceEngine] = sess.NativeSessionID
	}
	records := buildAdoptedMessages(sess, aid, wsPath, targetEngine, normMsgs)

	t := &ThreadRecord{
		ID:              tid,
		Type:            "dm",
		Name:            sess.Title,
		AgentID:         aid,
		WorkspaceID:     sess.WorkspaceID,
		WorkspacePath:   wsPath,
		NativeRefs:      nativeRefs,
		SyncedCounts:    map[string]int{},
		SourceSessionID: sess.ID,
		Messages:        records,
	}
	if mode == "native" && string(targetEngine) == sess.SourceEngine {
		t.SyncedCounts[string(targetEngine)] = len(records)
	}
	o.threads[tid] = t

	o.persistAgentLocked(a)
	o.persistThreadLocked(t)
	for i := range t.Messages {
		m := &t.Messages[i]
		if id, err := o.store.AppendMessageWithID(storage.MessageRow{
			ThreadID: tid, From: m.From, Engine: string(m.Engine), Text: m.Text, Steps: m.Steps, TS: m.TS,
		}); err == nil && id > 0 {
			m.ID = id
		}
	}
	_ = o.store.MarkSessionAdopted(sess.ID, tid)
	o.mu.Unlock()
	o.MarkSyncDirty()

	return t, a, nil
}
