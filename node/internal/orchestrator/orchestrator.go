package orchestrator

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/harvester"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
	"github.com/musedesk/musedesk/node/internal/workspace"
)

const (
	MaxGroupRelayHops = 6
	hotWindowTurns    = 12
)

type AgentRecord struct {
	ID             string                  `json:"id"`
	Name           string                  `json:"name"`
	Role           string                  `json:"role"`
	Engine         protocol.EngineID       `json:"engine"`
	WorkspacePath  string                  `json:"workspacePath"`
	PermissionMode protocol.PermissionMode `json:"permissionMode"`
	Status         string                  `json:"status"`
}

type MessageRecord struct {
	From   string            `json:"from"` // "user" | agentID | "system"
	Engine protocol.EngineID `json:"engine,omitempty"`
	Text   string            `json:"text"`
	Steps  string            `json:"steps,omitempty"`
	TS     int64             `json:"ts"`
}

type ThreadRecord struct {
	ID              string            `json:"id"`
	Type            string            `json:"type"` // "dm" | "group"
	Name            string            `json:"name,omitempty"`
	AgentID         string            `json:"agentId,omitempty"`
	Members         []string          `json:"members,omitempty"`
	LeadAgentID     string            `json:"leadAgentId,omitempty"`
	WorkspaceID     string            `json:"workspaceId,omitempty"`
	WorkspacePath   string            `json:"workspacePath"`
	NativeRefs      map[string]string `json:"nativeRefs,omitempty"`
	SourceSessionID string            `json:"sourceSessionId,omitempty"`
	Messages        []MessageRecord   `json:"messages"`
}

type activeSession struct {
	engine protocol.EngineID
	sess   driver.EngineSession
}

type Orchestrator struct {
	mu               sync.Mutex
	probeMu          sync.Mutex
	harvestMu        sync.Mutex
	hostID           string
	dataDir          string
	defaultWorkspace string
	drivers          map[protocol.EngineID]driver.EngineDriver
	skills           *skillhub.Hub
	leases           *workspace.LeaseManager
	store            *storage.Store
	harvester        *harvester.Harvester
	agents           map[string]*AgentRecord
	threads          map[string]*ThreadRecord
	sessions         map[string]*activeSession // threadID+":"+agentID -> live EngineSession
	permIndex        map[string]driver.EngineSession
	lastQuotas       map[protocol.EngineID]*protocol.EngineQuota
	lastQuotaAt      time.Time
	lastEngines      []protocol.EngineStatus
	seq              atomic.Uint64
	emit             func(protocol.Envelope)
}

func New(hostID, dataDir, defaultWorkspace string, drivers map[protocol.EngineID]driver.EngineDriver, skills *skillhub.Hub, emit func(protocol.Envelope)) *Orchestrator {
	_ = os.MkdirAll(filepath.Join(dataDir, "threads"), 0o700)
	st, _ := storage.Open(dataDir)
	h := harvester.New(harvester.Config{DataDir: dataDir}, st)
	o := &Orchestrator{
		hostID:           hostID,
		dataDir:          dataDir,
		defaultWorkspace: defaultWorkspace,
		drivers:          drivers,
		skills:           skills,
		leases:           workspace.NewLeaseManager(),
		store:            st,
		harvester:        h,
		agents:           map[string]*AgentRecord{},
		threads:          map[string]*ThreadRecord{},
		sessions:         map[string]*activeSession{},
		permIndex:        map[string]driver.EngineSession{},
		lastQuotas:       map[protocol.EngineID]*protocol.EngineQuota{},
		emit:             emit,
	}
	o.restoreFromDB()
	return o
}

// SetHarvester overrides the harvester instance (used in tests with synthetic home directories).
func (o *Orchestrator) SetHarvester(h *harvester.Harvester) {
	o.mu.Lock()
	o.harvester = h
	o.mu.Unlock()
}

func (o *Orchestrator) Store() *storage.Store {
	return o.store
}

func (o *Orchestrator) Close() error {
	if o.store != nil {
		return o.store.Close()
	}
	return nil
}

func (o *Orchestrator) restoreFromDB() {
	if o.store == nil {
		return
	}
	agents, threads, msgs, err := o.store.LoadAll()
	if err != nil {
		return
	}
	for _, a := range agents {
		pm := protocol.PermissionMode(a.PermissionMode)
		if pm == "" {
			pm = protocol.PermissionAuto
		}
		o.agents[a.ID] = &AgentRecord{
			ID: a.ID, Name: a.Name, Role: a.Role, Engine: protocol.EngineID(a.Engine),
			WorkspacePath: a.WorkspacePath, PermissionMode: pm, Status: "idle",
		}
	}
	for _, t := range threads {
		refs := t.NativeRefs
		if refs == nil {
			refs = map[string]string{}
		}
		rec := &ThreadRecord{
			ID: t.ID, Type: t.Type, Name: t.Name, AgentID: t.AgentID,
			Members: t.Members, LeadAgentID: t.LeadAgentID,
			WorkspaceID: t.WorkspaceID, WorkspacePath: t.WorkspacePath,
			NativeRefs: refs, SourceSessionID: t.SourceSessionID,
		}
		for _, m := range msgs[t.ID] {
			rec.Messages = append(rec.Messages, MessageRecord{
				From: m.From, Engine: protocol.EngineID(m.Engine), Text: m.Text, Steps: m.Steps, TS: m.TS,
			})
		}
		o.threads[t.ID] = rec
	}
}

func (o *Orchestrator) sendEnv(typ, threadID, agentID string, body map[string]any) {
	if o.emit == nil {
		return
	}
	o.emit(protocol.Envelope{
		V:        protocol.ProtocolVersion,
		ID:       fmt.Sprintf("ev_%d", time.Now().UnixNano()),
		Seq:      o.seq.Add(1),
		Type:     typ,
		HostID:   o.hostID,
		ThreadID: threadID,
		AgentID:  agentID,
		TS:       time.Now().UnixMilli(),
		Body:     body,
	})
}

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
	workspaces, _ := o.store.ListWorkspaces()
	docs, _ := o.store.ListSharedDocs("all", "")
	o.sendEnv("archive.state", "", "", map[string]any{
		"stats":      stats,
		"workspaces": workspaces,
		"docs":       docs,
	})
	return stats
}

func (o *Orchestrator) DetectAll(ctx context.Context) []protocol.EngineStatus {
	order := []protocol.EngineID{protocol.EngineClaude, protocol.EngineCodex, protocol.EngineAntigravity}
	out := make([]protocol.EngineStatus, len(order))
	var wg sync.WaitGroup
	for i, id := range order {
		drv, ok := o.drivers[id]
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

func (o *Orchestrator) RefreshQuotas(ctx context.Context, showProbing ...bool) []*protocol.EngineQuota {
	announce := true
	if len(showProbing) > 0 {
		announce = showProbing[0]
	}
	if !o.probeMu.TryLock() {
		o.emitCachedQuotas()
		return nil
	}
	defer o.probeMu.Unlock()

	if announce {
		o.sendEnv("host.probing", "", "", map[string]any{"probing": true})
		defer o.sendEnv("host.probing", "", "", map[string]any{"probing": false})
	}

	todayCounts := o.store.CountTodayMessagesByEngine()
	order := []protocol.EngineID{protocol.EngineClaude, protocol.EngineCodex, protocol.EngineAntigravity}
	results := make([]*protocol.EngineQuota, len(order))
	var wg sync.WaitGroup
	for i, id := range order {
		drv, ok := o.drivers[id]
		if !ok {
			continue
		}
		wg.Add(1)
		go func(idx int, eid protocol.EngineID, d driver.EngineDriver) {
			defer wg.Done()
			q, err := d.Quota(ctx)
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

	o.mu.Lock()
	o.lastQuotaAt = time.Now()
	caps := make([]protocol.EngineStatus, 0, len(order))
	for _, eid := range order {
		if q, ok := o.lastQuotas[eid]; ok && q != nil {
			caps = append(caps, protocol.EngineStatus{
				Engine:       eid,
				Installed:    true,
				LoggedIn:     q.LoggedIn,
				AccountLabel: q.AccountLabel,
			})
		}
	}
	if len(caps) > 0 {
		o.lastEngines = caps
	}
	o.mu.Unlock()
	if len(caps) > 0 {
		o.sendEnv("host.capabilities", "", "", map[string]any{"engines": caps})
	}

	var out []*protocol.EngineQuota
	for _, q := range results {
		if q != nil {
			out = append(out, q)
		}
	}
	return out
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
		o.sendEnv("host.capabilities", "", "", map[string]any{"engines": caps})
	}
	for _, q := range cached {
		o.sendEnv("agent.event", "", "", map[string]any{
			"kind":  "quota.updated",
			"quota": q,
		})
	}
}

// HandleIncoming dispatches a command envelope received from the cloud relay.
func (o *Orchestrator) HandleIncoming(ctx context.Context, raw []byte) {
	var env protocol.Envelope
	if err := json.Unmarshal(raw, &env); err != nil {
		return
	}
	switch env.Type {
	case "host.sync":
		o.handleSync(ctx)
	case "thread.send":
		text, _ := env.Body["text"].(string)
		tid := env.ThreadID
		if tid == "" {
			tid, _ = env.Body["threadId"].(string)
		}
		if tid != "" && strings.TrimSpace(text) != "" {
			go o.HandleUserMessage(ctx, tid, text)
		}
	case "permission.answer":
		reqID, _ := env.Body["requestId"].(string)
		allow, _ := env.Body["allow"].(bool)
		_ = o.AnswerPermission(ctx, reqID, allow)
	case "agent.switchEngine":
		aid, _ := env.Body["agentId"].(string)
		eng, _ := env.Body["engine"].(string)
		_ = o.SwitchAgentEngine(aid, protocol.EngineID(eng))
	case "agent.setPermission":
		aid, _ := env.Body["agentId"].(string)
		mode, _ := env.Body["permissionMode"].(string)
		_ = o.SetAgentPermission(aid, protocol.PermissionMode(mode))
	case "agent.setWorkspace":
		aid, _ := env.Body["agentId"].(string)
		wsPath, _ := env.Body["workspacePath"].(string)
		_ = o.SetAgentWorkspace(aid, wsPath)
	case "agent.create":
		name, _ := env.Body["name"].(string)
		role, _ := env.Body["role"].(string)
		eng, _ := env.Body["engine"].(string)
		wsPath, _ := env.Body["workspacePath"].(string)
		o.CreateAgent(name, role, protocol.EngineID(eng), wsPath)
	case "group.create":
		name, _ := env.Body["name"].(string)
		leadID, _ := env.Body["leadAgentId"].(string)
		wsPath, _ := env.Body["workspacePath"].(string)
		var members []string
		if rawMembers, ok := env.Body["members"].([]any); ok {
			for _, m := range rawMembers {
				if s, ok := m.(string); ok && s != "" {
					members = append(members, s)
				}
			}
		}
		o.CreateGroup(name, members, leadID, wsPath)
	case "group.update":
		tid := env.ThreadID
		if tid == "" {
			tid, _ = env.Body["threadId"].(string)
		}
		action, _ := env.Body["action"].(string)
		aid, _ := env.Body["agentId"].(string)
		o.UpdateGroup(tid, action, aid)
	case "workspace.diff":
		ws := o.defaultWorkspace
		if t := o.getThread(env.ThreadID); t != nil && t.WorkspacePath != "" {
			ws = t.WorkspacePath
		}
		diff, _ := workspace.InspectDiff(ctx, ws)
		o.sendEnv("workspace.diff.result", env.ThreadID, "", map[string]any{"diff": diff})
	case "workspace.commit":
		msg, _ := env.Body["message"].(string)
		ws := o.defaultWorkspace
		if t := o.getThread(env.ThreadID); t != nil && t.WorkspacePath != "" {
			ws = t.WorkspacePath
		}
		out, err := workspace.CommitAll(ctx, ws, msg)
		o.sendEnv("workspace.commit.result", env.ThreadID, "", map[string]any{"ok": err == nil, "output": out, "error": errString(err)})
	case "skill.sync":
		if o.skills != nil {
			if action, _ := env.Body["action"].(string); action == "install" {
				if skMap, ok := env.Body["skill"].(map[string]any); ok {
					if src, _ := skMap["source"].(string); src != "" {
						go func() {
							sk, err := o.skills.Install(context.Background(), src)
							o.sendEnv("skill.sync.result", "", "", map[string]any{"ok": err == nil, "skill": sk, "error": errString(err)})
						}()
					}
				}
			}
		}
	case "quota.refresh":
		go o.RefreshQuotas(ctx, true)

	// --- Unified Session Archive & Shared Document Hub ---
	case "archive.scan":
		go func() {
			o.RunHarvest(ctx)
			o.handleArchiveList("all", "all", "")
		}()
	case "archive.list":
		wsID, _ := env.Body["workspaceId"].(string)
		eng, _ := env.Body["engine"].(string)
		q, _ := env.Body["query"].(string)
		go o.handleArchiveList(wsID, eng, q)
	case "archive.preview":
		sid, _ := env.Body["sessionId"].(string)
		go o.handleArchivePreview(sid)
	case "archive.adopt":
		sid, _ := env.Body["sessionId"].(string)
		targetEng, _ := env.Body["targetEngine"].(string)
		mode, _ := env.Body["mode"].(string)
		go func() {
			t, a, err := o.AdoptSession(sid, protocol.EngineID(targetEng), mode)
			if err != nil {
				o.sendEnv("archive.adopt.result", "", "", map[string]any{"ok": false, "error": err.Error()})
				return
			}
			o.sendEnv("archive.adopt.result", t.ID, a.ID, map[string]any{
				"ok":        true,
				"sessionId": sid,
				"thread":    t,
				"agent":     a,
			})
			o.handleSync(ctx)
		}()
	case "doc.list":
		wsID, _ := env.Body["workspaceId"].(string)
		q, _ := env.Body["query"].(string)
		go func() {
			docs, _ := o.store.ListSharedDocs(wsID, q)
			o.sendEnv("doc.list.result", "", "", map[string]any{"docs": docs})
		}()
	case "doc.read":
		docID, _ := env.Body["docId"].(string)
		go func() {
			doc, err := o.store.GetSharedDoc(docID)
			if err != nil || doc == nil {
				o.sendEnv("doc.read.result", "", "", map[string]any{"ok": false, "docId": docID, "error": "文档不存在"})
				return
			}
			content, rerr := o.harvester.ReadDocContent(doc)
			o.sendEnv("doc.read.result", "", "", map[string]any{
				"ok":      rerr == nil,
				"docId":   docID,
				"doc":     doc,
				"content": content,
				"error":   errString(rerr),
			})
		}()
	case "doc.pin":
		docID, _ := env.Body["docId"].(string)
		pinned, _ := env.Body["pinned"].(bool)
		go func() {
			_ = o.store.SetSharedDocPinned(docID, pinned)
			docs, _ := o.store.ListSharedDocs("all", "")
			o.sendEnv("doc.list.result", "", "", map[string]any{"docs": docs})
		}()
	case "doc.save":
		wsID, _ := env.Body["workspaceId"].(string)
		title, _ := env.Body["title"].(string)
		content, _ := env.Body["content"].(string)
		pinned, _ := env.Body["pinned"].(bool)
		go func() {
			doc, err := o.harvester.SaveCustomDoc(wsID, title, content, pinned)
			docs, _ := o.store.ListSharedDocs("all", "")
			stats, _ := o.store.ArchiveSummary()
			o.sendEnv("doc.save.result", "", "", map[string]any{
				"ok":    err == nil,
				"doc":   doc,
				"docs":  docs,
				"stats": stats,
				"error": errString(err),
			})
		}()
	}
}

func (o *Orchestrator) handleArchiveList(wsID, engine, query string) {
	workspaces, _ := o.store.ListWorkspaces()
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

	// If already adopted, switch its engine if requested and return existing thread cleanly
	if sess.AdoptedThreadID != "" {
		o.mu.Lock()
		if existing, ok := o.threads[sess.AdoptedThreadID]; ok {
			a := o.agents[existing.AgentID]
			o.mu.Unlock()
			if a != nil && a.Engine != targetEngine {
				_ = o.SwitchAgentEngine(a.ID, targetEngine)
				o.mu.Lock()
				a = o.agents[existing.AgentID]
				o.mu.Unlock()
			}
			return existing, a, nil
		}
		o.mu.Unlock()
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

	var records []MessageRecord
	banner := fmt.Sprintf("已接管 %s 历史会话「%s」（共 %d 条消息，工作目录：%s）。",
		engineDisplayCN(sess.SourceEngine), sess.Title, sess.MessageCount, wsPath)
	if string(targetEngine) != sess.SourceEngine {
		banner += fmt.Sprintf(" 当前由 %s 跨引擎无缝接力，已自动同步上下文与共享文档。", engineDisplayCN(string(targetEngine)))
	} else {
		banner += " 下一次发消息将直接原会话续聊。"
	}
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

	t := &ThreadRecord{
		ID:              tid,
		Type:            "dm",
		Name:            sess.Title,
		AgentID:         aid,
		WorkspaceID:     sess.WorkspaceID,
		WorkspacePath:   wsPath,
		NativeRefs:      nativeRefs,
		SourceSessionID: sess.ID,
		Messages:        records,
	}
	o.threads[tid] = t

	_ = o.store.SaveAgent(storage.AgentRow{
		ID: a.ID, Name: a.Name, Role: a.Role, Engine: string(a.Engine), WorkspacePath: a.WorkspacePath, PermissionMode: string(a.PermissionMode), Status: a.Status,
	})
	_ = o.store.SaveThread(storage.ThreadRow{
		ID: t.ID, Type: t.Type, Name: t.Name, AgentID: t.AgentID,
		WorkspaceID: t.WorkspaceID, WorkspacePath: t.WorkspacePath,
		NativeRefs: t.NativeRefs, SourceSessionID: t.SourceSessionID,
	})
	for _, m := range records {
		_ = o.store.AppendMessage(storage.MessageRow{
			ThreadID: tid, From: m.From, Engine: string(m.Engine), Text: m.Text, Steps: m.Steps, TS: m.TS,
		})
	}
	_ = o.store.MarkSessionAdopted(sess.ID, tid)
	o.mu.Unlock()

	return t, a, nil
}

func (o *Orchestrator) handleSync(ctx context.Context) {
	o.mu.Lock()
	agents := make([]*AgentRecord, 0, len(o.agents))
	for _, a := range o.agents {
		cp := *a
		agents = append(agents, &cp)
	}
	threads := make([]*ThreadRecord, 0, len(o.threads))
	for _, t := range o.threads {
		cp := *t
		threads = append(threads, &cp)
	}
	o.mu.Unlock()

	var skills []skillhub.Skill
	if o.skills != nil {
		skills = o.skills.List()
	}
	workspaces, _ := o.store.ListWorkspaces()
	stats, _ := o.store.ArchiveSummary()
	docs, _ := o.store.ListSharedDocs("all", "")

	o.sendEnv("host.state", "", "", map[string]any{
		"workspace":    o.defaultWorkspace,
		"agents":       agents,
		"threads":      threads,
		"skills":       skills,
		"workspaces":   workspaces,
		"archiveStats": stats,
		"docs":         docs,
	})
	o.emitCachedQuotas()
	o.mu.Lock()
	lastAt := o.lastQuotaAt
	o.mu.Unlock()
	if lastAt.IsZero() {
		go o.RefreshQuotas(ctx, true)
	} else if time.Since(lastAt) > 2*time.Minute {
		go o.RefreshQuotas(ctx, false)
	}
}

func (o *Orchestrator) getThread(id string) *ThreadRecord {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.threads[id]
}

func (o *Orchestrator) lookupWorkspaceID(wsPath string) string {
	if o.store == nil || wsPath == "" {
		return ""
	}
	list, err := o.store.ListWorkspaces()
	if err != nil {
		return ""
	}
	clean := filepath.Clean(wsPath)
	for _, w := range list {
		if w.RootPath != "" && (clean == filepath.Clean(w.RootPath) || strings.HasPrefix(clean, filepath.Clean(w.RootPath)+string(os.PathSeparator))) {
			return w.ID
		}
	}
	return ""
}

func (o *Orchestrator) CreateAgent(name, role string, engine protocol.EngineID, workspacePath ...string) *AgentRecord {
	ws := o.defaultWorkspace
	if len(workspacePath) > 0 && strings.TrimSpace(workspacePath[0]) != "" {
		ws = strings.TrimSpace(workspacePath[0])
	}
	wsID := o.lookupWorkspaceID(ws)

	o.mu.Lock()
	id := fmt.Sprintf("a_%d", time.Now().UnixNano())
	if name == "" {
		name = "新助手"
	}
	if engine == "" {
		engine = protocol.EngineAntigravity
	}
	a := &AgentRecord{ID: id, Name: name, Role: role, Engine: engine, WorkspacePath: ws, PermissionMode: protocol.PermissionAuto, Status: "idle"}
	o.agents[id] = a
	welcome := MessageRecord{From: id, Engine: engine, Text: fmt.Sprintf("你好，我是%s，由 %s 驱动。当前工作目录：%s", name, engine, ws), TS: time.Now().UnixMilli()}
	t := &ThreadRecord{
		ID: "dm-" + id, Type: "dm", AgentID: id,
		WorkspaceID: wsID, WorkspacePath: ws, NativeRefs: map[string]string{},
		Messages: []MessageRecord{welcome},
	}
	o.threads[t.ID] = t
	_ = o.store.SaveAgent(storage.AgentRow{ID: a.ID, Name: a.Name, Role: a.Role, Engine: string(a.Engine), WorkspacePath: a.WorkspacePath, PermissionMode: string(a.PermissionMode), Status: a.Status})
	_ = o.store.SaveThread(storage.ThreadRow{ID: t.ID, Type: t.Type, AgentID: t.AgentID, WorkspaceID: t.WorkspaceID, WorkspacePath: t.WorkspacePath, NativeRefs: t.NativeRefs})
	_ = o.store.AppendMessage(storage.MessageRow{ThreadID: t.ID, From: welcome.From, Engine: string(welcome.Engine), Text: welcome.Text, TS: welcome.TS})
	o.mu.Unlock()
	o.sendEnv("agent.created", t.ID, a.ID, map[string]any{"agent": a, "thread": t})
	return a
}

func (o *Orchestrator) CreateGroup(name string, members []string, leadID string, workspacePath ...string) *ThreadRecord {
	o.mu.Lock()
	valid := make([]string, 0, len(members))
	seen := map[string]bool{}
	for _, mid := range members {
		if _, ok := o.agents[mid]; ok && !seen[mid] {
			seen[mid] = true
			valid = append(valid, mid)
		}
	}
	if len(valid) < 2 {
		o.mu.Unlock()
		return nil
	}
	if leadID == "" || !seen[leadID] {
		leadID = valid[0]
	}
	if strings.TrimSpace(name) == "" {
		names := make([]string, 0, len(valid))
		for _, mid := range valid {
			names = append(names, o.agents[mid].Name)
		}
		name = strings.Join(names, "、")
	}
	ws := o.defaultWorkspace
	if len(workspacePath) > 0 && strings.TrimSpace(workspacePath[0]) != "" {
		ws = strings.TrimSpace(workspacePath[0])
	} else if leadAgent, ok := o.agents[leadID]; ok && leadAgent.WorkspacePath != "" {
		ws = leadAgent.WorkspacePath
	}
	wsID := o.lookupWorkspaceID(ws)

	id := fmt.Sprintf("g_%d", time.Now().UnixNano())
	leadName := o.agents[leadID].Name
	sysMsg := MessageRecord{From: "system", Text: fmt.Sprintf("群聊已创建，%s 担任组长；全群共用同一份代码、上下文与共享文档。", leadName), TS: time.Now().UnixMilli()}
	t := &ThreadRecord{
		ID:            id,
		Type:          "group",
		Name:          strings.TrimSpace(name),
		Members:       valid,
		LeadAgentID:   leadID,
		WorkspaceID:   wsID,
		WorkspacePath: ws,
		NativeRefs:    map[string]string{},
		Messages:      []MessageRecord{sysMsg},
	}
	o.threads[id] = t
	_ = o.store.SaveThread(storage.ThreadRow{ID: t.ID, Type: t.Type, Name: t.Name, Members: t.Members, LeadAgentID: t.LeadAgentID, WorkspaceID: t.WorkspaceID, WorkspacePath: t.WorkspacePath, NativeRefs: t.NativeRefs})
	_ = o.store.AppendMessage(storage.MessageRow{ThreadID: t.ID, From: sysMsg.From, Text: sysMsg.Text, TS: sysMsg.TS})
	o.mu.Unlock()
	o.sendEnv("group.created", t.ID, "", map[string]any{"thread": t})
	return t
}

func (o *Orchestrator) UpdateGroup(threadID, action, agentID string) {
	o.mu.Lock()
	t, ok := o.threads[threadID]
	if !ok || t.Type != "group" {
		o.mu.Unlock()
		return
	}
	switch action {
	case "add":
		if a, exists := o.agents[agentID]; exists {
			found := false
			for _, m := range t.Members {
				if m == agentID {
					found = true
					break
				}
			}
			if !found {
				t.Members = append(t.Members, agentID)
				t.Messages = append(t.Messages, MessageRecord{From: "system", Text: fmt.Sprintf("%s 加入了群聊，已共享之前的上下文与项目文档。", a.Name), TS: time.Now().UnixMilli()})
			}
		}
	case "remove":
		if agentID != t.LeadAgentID {
			filtered := make([]string, 0, len(t.Members))
			for _, m := range t.Members {
				if m != agentID {
					filtered = append(filtered, m)
				}
			}
			t.Members = filtered
			if a, exists := o.agents[agentID]; exists {
				t.Messages = append(t.Messages, MessageRecord{From: "system", Text: fmt.Sprintf("%s 已移出群聊。", a.Name), TS: time.Now().UnixMilli()})
			}
		}
	case "setLead":
		for _, m := range t.Members {
			if m == agentID {
				t.LeadAgentID = agentID
				if a, exists := o.agents[agentID]; exists {
					t.Messages = append(t.Messages, MessageRecord{From: "system", Text: fmt.Sprintf("%s 成为新组长。", a.Name), TS: time.Now().UnixMilli()})
				}
				break
			}
		}
	}
	_ = o.store.SaveThread(storage.ThreadRow{ID: t.ID, Type: t.Type, Name: t.Name, Members: t.Members, LeadAgentID: t.LeadAgentID, WorkspaceID: t.WorkspaceID, WorkspacePath: t.WorkspacePath, NativeRefs: t.NativeRefs, SourceSessionID: t.SourceSessionID})
	o.mu.Unlock()
	o.sendEnv("group.updated", threadID, "", map[string]any{"threadId": threadID})
}

// SwitchAgentEngine changes an agent's engine and closes its old native session
// so the next prompt seamlessly bootstraps the new engine with 4-layer shared memory.
func (o *Orchestrator) SwitchAgentEngine(agentID string, newEngine protocol.EngineID) error {
	o.mu.Lock()
	a, ok := o.agents[agentID]
	if !ok {
		o.mu.Unlock()
		return fmt.Errorf("agent %s not found", agentID)
	}
	a.Engine = newEngine
	_ = o.store.SaveAgent(storage.AgentRow{ID: a.ID, Name: a.Name, Role: a.Role, Engine: string(a.Engine), WorkspacePath: a.WorkspacePath, PermissionMode: string(a.PermissionMode), Status: a.Status})
	for k, as := range o.sessions {
		if strings.HasSuffix(k, ":"+agentID) {
			_ = as.sess.Close()
			delete(o.sessions, k)
		}
	}
	o.mu.Unlock()
	o.sendEnv("agent.updated", "dm-"+agentID, agentID, map[string]any{"agent": a})
	return nil
}

// SetAgentPermission switches an agent between auto-execute and manual approval modes.
func (o *Orchestrator) SetAgentPermission(agentID string, mode protocol.PermissionMode) error {
	if mode != protocol.PermissionAuto && mode != protocol.PermissionAsk {
		mode = protocol.PermissionAuto
	}
	o.mu.Lock()
	a, ok := o.agents[agentID]
	if !ok {
		o.mu.Unlock()
		return fmt.Errorf("agent %s not found", agentID)
	}
	a.PermissionMode = mode
	_ = o.store.SaveAgent(storage.AgentRow{ID: a.ID, Name: a.Name, Role: a.Role, Engine: string(a.Engine), WorkspacePath: a.WorkspacePath, PermissionMode: string(a.PermissionMode), Status: a.Status})
	for k, as := range o.sessions {
		if strings.HasSuffix(k, ":"+agentID) {
			_ = as.sess.Close()
			delete(o.sessions, k)
		}
	}
	o.mu.Unlock()
	o.sendEnv("agent.updated", "dm-"+agentID, agentID, map[string]any{"agent": a})
	return nil
}

// SetAgentWorkspace updates an agent and its DM thread to operate inside a different project folder.
func (o *Orchestrator) SetAgentWorkspace(agentID, wsPath string) error {
	wsPath = strings.TrimSpace(wsPath)
	if wsPath == "" {
		return nil
	}
	wsID := o.lookupWorkspaceID(wsPath)
	o.mu.Lock()
	a, ok := o.agents[agentID]
	if !ok {
		o.mu.Unlock()
		return fmt.Errorf("agent %s not found", agentID)
	}
	a.WorkspacePath = wsPath
	_ = o.store.SaveAgent(storage.AgentRow{ID: a.ID, Name: a.Name, Role: a.Role, Engine: string(a.Engine), WorkspacePath: a.WorkspacePath, PermissionMode: string(a.PermissionMode), Status: a.Status})
	if th, ok := o.threads["dm-"+agentID]; ok {
		th.WorkspacePath = wsPath
		th.WorkspaceID = wsID
		_ = o.store.SaveThread(storage.ThreadRow{
			ID: th.ID, Type: th.Type, Name: th.Name, AgentID: th.AgentID,
			Members: th.Members, LeadAgentID: th.LeadAgentID,
			WorkspaceID: th.WorkspaceID, WorkspacePath: th.WorkspacePath,
			NativeRefs: th.NativeRefs, SourceSessionID: th.SourceSessionID,
		})
	}
	for k, as := range o.sessions {
		if strings.HasSuffix(k, ":"+agentID) {
			_ = as.sess.Close()
			delete(o.sessions, k)
		}
	}
	o.mu.Unlock()
	o.sendEnv("agent.updated", "dm-"+agentID, agentID, map[string]any{"agent": a})
	return nil
}

func (o *Orchestrator) AnswerPermission(ctx context.Context, requestID string, allow bool) error {
	o.mu.Lock()
	sess, ok := o.permIndex[requestID]
	if ok {
		delete(o.permIndex, requestID)
	}
	o.mu.Unlock()
	if !ok {
		return fmt.Errorf("permission request %s not found", requestID)
	}
	return sess.AnswerPermission(ctx, requestID, allow)
}

func (o *Orchestrator) appendMessage(threadID string, msg MessageRecord) {
	o.mu.Lock()
	if t, ok := o.threads[threadID]; ok {
		t.Messages = append(t.Messages, msg)
	}
	_ = o.store.AppendMessage(storage.MessageRow{ThreadID: threadID, From: msg.From, Engine: string(msg.Engine), Text: msg.Text, Steps: msg.Steps, TS: msg.TS})
	o.mu.Unlock()
	p := filepath.Join(o.dataDir, "threads", threadID+".jsonl")
	if f, err := os.OpenFile(p, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600); err == nil {
		if b, err := json.Marshal(msg); err == nil {
			_, _ = f.Write(append(b, '\n'))
		}
		_ = f.Close()
	}
}

// BuildBootstrapContext assembles the 4-layer shared memory (L0 Shared Docs + L1 Earlier Summary
// + L2 Hot Window + L3 Live Git State) when handing off across engines or inviting agents to groups.
func (o *Orchestrator) BuildBootstrapContext(threadID string) string {
	o.mu.Lock()
	t, ok := o.threads[threadID]
	if !ok {
		o.mu.Unlock()
		return ""
	}
	msgs := make([]MessageRecord, len(t.Messages))
	copy(msgs, t.Messages)
	wsID := t.WorkspaceID
	wsPath := t.WorkspacePath
	names := map[string]string{}
	for id, a := range o.agents {
		names[id] = a.Name
	}
	o.mu.Unlock()

	if wsID == "" && wsPath != "" {
		wsID = o.lookupWorkspaceID(wsPath)
	}

	var sb strings.Builder

	// L0: Shared Project Docs (Pinned inline or referenced by local mirror path)
	if o.store != nil {
		docs, _ := o.store.ListSharedDocs(wsID, "")
		if len(docs) > 0 {
			sb.WriteString("## L0 Shared Project Documents (readable directly from disk)\n")
			unpinnedCount := 0
			for _, d := range docs {
				path := d.MirrorPath
				if path == "" {
					path = d.SourcePath
				}
				if d.Pinned {
					sb.WriteString(fmt.Sprintf("- [PINNED] %s (source: %s, path: %s)\n", d.Title, d.SourceEngine, path))
					if o.harvester != nil {
						if body, err := o.harvester.ReadDocContent(&d); err == nil && strings.TrimSpace(body) != "" {
							sb.WriteString("  ```markdown\n  ")
							sb.WriteString(strings.ReplaceAll(truncateRunes(strings.TrimSpace(body), 1400), "\n", "\n  "))
							sb.WriteString("\n  ```\n")
						}
					}
				} else if unpinnedCount < 6 {
					sb.WriteString(fmt.Sprintf("- %s (source: %s, path: %s) — %s\n", d.Title, d.SourceEngine, path, d.Summary))
					unpinnedCount++
				}
			}
			sb.WriteString("\n")
		}
	}

	// L1: Earlier Conversation Rollup Summary (for long conversations > hotWindowTurns)
	if len(msgs) > hotWindowTurns {
		earlier := msgs[:len(msgs)-hotWindowTurns]
		sb.WriteString(fmt.Sprintf("## L1 Earlier Conversation Summary (%d earlier turns)\n", len(earlier)))
		budget := 1800
		written := 0
		for _, m := range earlier {
			if m.From == "system" {
				continue
			}
			who := resolveSenderName(m.From, names)
			line := fmt.Sprintf("- [%s]: %s\n", who, truncateRunes(strings.Join(strings.Fields(m.Text), " "), 160))
			if written+len(line) > budget {
				sb.WriteString("- ...(earlier turns condensed; full history preserved in MuseDesk ledger)\n")
				break
			}
			sb.WriteString(line)
			written += len(line)
		}
		sb.WriteString("\n")
	}

	// L2: Hot Window (last 12 full turns)
	if len(msgs) > 0 {
		start := 0
		if len(msgs) > hotWindowTurns {
			start = len(msgs) - hotWindowTurns
		}
		sb.WriteString("## L2 Recent Shared Thread History (across engines)\n")
		for _, m := range msgs[start:] {
			who := resolveSenderName(m.From, names)
			sb.WriteString(fmt.Sprintf("- [%s]: %s\n", who, m.Text))
		}
		sb.WriteString("\n")
	}

	// L3: Live Git Workspace Snapshot
	if wsPath != "" {
		gctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		diff, err := workspace.InspectDiff(gctx, wsPath)
		cancel()
		if err == nil && diff != nil && (diff.Branch != "" || len(diff.ChangedFiles) > 0) {
			sb.WriteString("## L3 Current Workspace Git State\n")
			sb.WriteString(fmt.Sprintf("- Workspace: %s (branch: %s)\n", wsPath, diff.Branch))
			if len(diff.ChangedFiles) > 0 {
				limit := len(diff.ChangedFiles)
				if limit > 15 {
					limit = 15
				}
				sb.WriteString("- Modified files: " + strings.Join(diff.ChangedFiles[:limit], ", ") + "\n")
			}
		}
	}

	return strings.TrimSpace(sb.String())
}

func resolveSenderName(from string, names map[string]string) string {
	if from == "user" {
		return "User"
	}
	if from == "system" {
		return "System"
	}
	if n, ok := names[from]; ok {
		return n
	}
	return from
}

// ResolveRecipients determines which agents should answer a message in a thread.
func (o *Orchestrator) ResolveRecipients(threadID, text string) []string {
	o.mu.Lock()
	defer o.mu.Unlock()
	t, ok := o.threads[threadID]
	if !ok {
		return nil
	}
	if t.Type == "dm" {
		if t.AgentID != "" {
			return []string{t.AgentID}
		}
		return nil
	}
	var mentioned []string
	for _, mid := range t.Members {
		if a, ok := o.agents[mid]; ok && strings.Contains(text, "@"+a.Name) {
			mentioned = append(mentioned, mid)
		}
	}
	if len(mentioned) > 0 {
		return mentioned
	}
	if t.LeadAgentID != "" {
		return []string{t.LeadAgentID}
	}
	if len(t.Members) > 0 {
		return []string{t.Members[0]}
	}
	return nil
}

func (o *Orchestrator) HandleUserMessage(ctx context.Context, threadID, text string) {
	o.appendMessage(threadID, MessageRecord{From: "user", Text: text, TS: time.Now().UnixMilli()})
	recipients := o.ResolveRecipients(threadID, text)
	o.dispatchChain(ctx, threadID, text, recipients, 0)
}

func (o *Orchestrator) dispatchChain(ctx context.Context, threadID, prompt string, agentIDs []string, hop int) {
	if hop >= MaxGroupRelayHops {
		o.sendEnv("agent.event", threadID, "", map[string]any{
			"kind":    "error",
			"code":    "relay_limit_reached",
			"message": fmt.Sprintf("群聊自动接力达到上限（%d 次），已暂停等待你确认。", MaxGroupRelayHops),
		})
		return
	}
	for _, aid := range agentIDs {
		replyText := o.runAgentTurn(ctx, threadID, aid, prompt)
		if replyText == "" {
			continue
		}
		t := o.getThread(threadID)
		if t != nil && t.Type == "group" {
			var next []string
			o.mu.Lock()
			for _, mid := range t.Members {
				if mid == aid {
					continue
				}
				if a, ok := o.agents[mid]; ok && strings.Contains(replyText, "@"+a.Name) {
					next = append(next, mid)
				}
			}
			o.mu.Unlock()
			if len(next) > 0 {
				o.dispatchChain(ctx, threadID, fmt.Sprintf("上一位同事回复并 @ 了你：\n%s", replyText), next, hop+1)
			}
		}
	}
}

func (o *Orchestrator) runAgentTurn(ctx context.Context, threadID, agentID, prompt string) string {
	o.mu.Lock()
	a, ok := o.agents[agentID]
	t := o.threads[threadID]
	if !ok || t == nil {
		o.mu.Unlock()
		return ""
	}
	engineID := a.Engine
	wsPath := t.WorkspacePath
	a.Status = "working"
	o.mu.Unlock()

	defer func() {
		o.mu.Lock()
		if a, ok := o.agents[agentID]; ok {
			a.Status = "idle"
		}
		o.mu.Unlock()
	}()

	drv, ok := o.drivers[engineID]
	if !ok {
		o.sendEnv("agent.event", threadID, agentID, map[string]any{
			"kind": "error", "code": "driver_missing", "message": "engine driver not registered: " + string(engineID),
		})
		return ""
	}

	for {
		if err := o.leases.Acquire(wsPath, agentID); err == nil {
			break
		}
		select {
		case <-ctx.Done():
			return ""
		case <-time.After(300 * time.Millisecond):
		}
	}
	defer o.leases.Release(wsPath, agentID)

	sess, err := o.getOrOpenSession(ctx, threadID, agentID, drv, wsPath)
	if err != nil {
		o.sendEnv("agent.event", threadID, agentID, map[string]any{
			"kind": "error", "code": "session_open_failed", "message": err.Error(),
		})
		return ""
	}

	if err := sess.SendPrompt(ctx, prompt); err != nil {
		o.sendEnv("agent.event", threadID, agentID, map[string]any{
			"kind": "error", "code": "send_failed", "message": err.Error(),
		})
		return ""
	}

	var reply strings.Builder
	for ev := range sess.Events() {
		if ev.Kind == "permission.requested" {
			o.mu.Lock()
			o.permIndex[ev.RequestID] = sess
			if a, ok := o.agents[agentID]; ok {
				a.Status = "waiting"
			}
			o.mu.Unlock()
		}
		if ev.Kind == "message.delta" {
			reply.WriteString(ev.Delta)
		}
		bodyBytes, _ := json.Marshal(ev)
		var bodyMap map[string]any
		_ = json.Unmarshal(bodyBytes, &bodyMap)
		o.sendEnv("agent.event", threadID, agentID, bodyMap)

		if ev.Kind == "turn.completed" {
			break
		}
	}

	// Persist native session ID back to thread so restarts resume seamlessly
	if nid := sess.NativeID(); nid != "" {
		o.mu.Lock()
		if th, ok := o.threads[threadID]; ok {
			if th.NativeRefs == nil {
				th.NativeRefs = map[string]string{}
			}
			if th.NativeRefs[string(engineID)] != nid {
				th.NativeRefs[string(engineID)] = nid
				_ = o.store.SaveThread(storage.ThreadRow{
					ID: th.ID, Type: th.Type, Name: th.Name, AgentID: th.AgentID,
					Members: th.Members, LeadAgentID: th.LeadAgentID,
					WorkspaceID: th.WorkspaceID, WorkspacePath: th.WorkspacePath,
					NativeRefs: th.NativeRefs, SourceSessionID: th.SourceSessionID,
				})
			}
		}
		o.mu.Unlock()
	}

	finalText := strings.TrimSpace(reply.String())
	if finalText != "" {
		o.appendMessage(threadID, MessageRecord{From: agentID, Engine: engineID, Text: finalText, TS: time.Now().UnixMilli()})
		o.emitCachedQuotas()
	}
	if diff, err := workspace.InspectDiff(ctx, wsPath); err == nil && diff != nil {
		n := len(diff.ChangedFiles)
		o.sendEnv("agent.event", threadID, agentID, map[string]any{
			"kind": "files.changed", "changedFiles": n,
		})
	}
	return finalText
}

func (o *Orchestrator) getOrOpenSession(ctx context.Context, threadID, agentID string, drv driver.EngineDriver, wsPath string) (driver.EngineSession, error) {
	key := threadID + ":" + agentID
	o.mu.Lock()
	if cur, ok := o.sessions[key]; ok && cur.engine == drv.ID() {
		o.mu.Unlock()
		return cur.sess, nil
	}
	if cur, ok := o.sessions[key]; ok {
		_ = cur.sess.Close()
		delete(o.sessions, key)
	}
	resumeID := ""
	if th, ok := o.threads[threadID]; ok && th.NativeRefs != nil {
		resumeID = th.NativeRefs[string(drv.ID())]
	}
	permMode := protocol.PermissionAuto
	if a, ok := o.agents[agentID]; ok && a.PermissionMode != "" {
		permMode = a.PermissionMode
	}
	o.mu.Unlock()

	skillsDir := ""
	if o.skills != nil {
		skillsDir = o.skills.SharedDir()
	}
	sess, err := drv.OpenSession(ctx, driver.SessionOptions{
		WorkspacePath: wsPath,
		ResumeID:      resumeID,
		BootstrapCtx:  o.BuildBootstrapContext(threadID),
		SkillsDir:     skillsDir,
		Permission:    permMode,
	})
	if err != nil {
		return nil, err
	}
	o.mu.Lock()
	o.sessions[key] = &activeSession{engine: drv.ID(), sess: sess}
	if nid := sess.NativeID(); nid != "" {
		if th, ok := o.threads[threadID]; ok {
			if th.NativeRefs == nil {
				th.NativeRefs = map[string]string{}
			}
			th.NativeRefs[string(drv.ID())] = nid
			_ = o.store.SaveThread(storage.ThreadRow{
				ID: th.ID, Type: th.Type, Name: th.Name, AgentID: th.AgentID,
				Members: th.Members, LeadAgentID: th.LeadAgentID,
				WorkspaceID: th.WorkspaceID, WorkspacePath: th.WorkspacePath,
				NativeRefs: th.NativeRefs, SourceSessionID: th.SourceSessionID,
			})
		}
	}
	o.mu.Unlock()
	return sess, nil
}

func engineDisplayCN(eng string) string {
	switch eng {
	case "claude":
		return "Claude Code"
	case "codex":
		return "Codex"
	case "antigravity":
		return "反重力"
	default:
		return eng
	}
}

func truncateRunes(s string, max int) string {
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	return string([]rune(s)[:max]) + "…"
}

func errString(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}
