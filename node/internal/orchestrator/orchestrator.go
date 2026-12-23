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

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
	"github.com/musedesk/musedesk/node/internal/workspace"
)

const (
	MaxGroupRelayHops = 6
	hotWindowTurns    = 6
)

type AgentRecord struct {
	ID            string            `json:"id"`
	Name          string            `json:"name"`
	Role          string            `json:"role"`
	Engine        protocol.EngineID `json:"engine"`
	WorkspacePath string            `json:"workspacePath"`
	Status        string            `json:"status"`
}

type MessageRecord struct {
	From   string            `json:"from"` // "user" | agentID | "system"
	Engine protocol.EngineID `json:"engine,omitempty"`
	Text   string            `json:"text"`
	Steps  string            `json:"steps,omitempty"`
	TS     int64             `json:"ts"`
}

type ThreadRecord struct {
	ID            string          `json:"id"`
	Type          string          `json:"type"` // "dm" | "group"
	Name          string          `json:"name,omitempty"`
	AgentID       string          `json:"agentId,omitempty"`
	Members       []string        `json:"members,omitempty"`
	LeadAgentID   string          `json:"leadAgentId,omitempty"`
	WorkspacePath string          `json:"workspacePath"`
	Messages      []MessageRecord `json:"messages"`
}

type activeSession struct {
	engine protocol.EngineID
	sess   driver.EngineSession
}

type Orchestrator struct {
	mu               sync.Mutex
	probeMu          sync.Mutex
	hostID           string
	dataDir          string
	defaultWorkspace string
	drivers          map[protocol.EngineID]driver.EngineDriver
	skills           *skillhub.Hub
	leases           *workspace.LeaseManager
	store            *storage.Store
	agents           map[string]*AgentRecord
	threads          map[string]*ThreadRecord
	sessions         map[string]*activeSession // threadID+":"+agentID -> live EngineSession
	permIndex        map[string]driver.EngineSession
	lastQuotas       map[protocol.EngineID]*protocol.EngineQuota
	lastEngines      []protocol.EngineStatus
	seq              atomic.Uint64
	emit             func(protocol.Envelope)
}

func New(hostID, dataDir, defaultWorkspace string, drivers map[protocol.EngineID]driver.EngineDriver, skills *skillhub.Hub, emit func(protocol.Envelope)) *Orchestrator {
	_ = os.MkdirAll(filepath.Join(dataDir, "threads"), 0o700)
	st, _ := storage.Open(dataDir)
	o := &Orchestrator{
		hostID:           hostID,
		dataDir:          dataDir,
		defaultWorkspace: defaultWorkspace,
		drivers:          drivers,
		skills:           skills,
		leases:           workspace.NewLeaseManager(),
		store:            st,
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
		o.agents[a.ID] = &AgentRecord{
			ID: a.ID, Name: a.Name, Role: a.Role, Engine: protocol.EngineID(a.Engine),
			WorkspacePath: a.WorkspacePath, Status: "idle",
		}
	}
	for _, t := range threads {
		rec := &ThreadRecord{
			ID: t.ID, Type: t.Type, Name: t.Name, AgentID: t.AgentID,
			Members: t.Members, LeadAgentID: t.LeadAgentID, WorkspacePath: t.WorkspacePath,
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

func (o *Orchestrator) RefreshQuotas(ctx context.Context) []*protocol.EngineQuota {
	// Single-flight: avoid overlapping subprocess probes contending on engine locks.
	if !o.probeMu.TryLock() {
		o.emitCachedQuotas()
		return nil
	}
	defer o.probeMu.Unlock()

	o.sendEnv("host.probing", "", "", map[string]any{"probing": true})
	defer o.sendEnv("host.probing", "", "", map[string]any{"probing": false})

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

	// Also push updated capabilities derived from successful quota probes
	o.mu.Lock()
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
	o.mu.Lock()
	cached := make([]*protocol.EngineQuota, 0, len(o.lastQuotas))
	for _, q := range o.lastQuotas {
		if q != nil {
			cached = append(cached, q)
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
	case "agent.create":
		name, _ := env.Body["name"].(string)
		role, _ := env.Body["role"].(string)
		eng, _ := env.Body["engine"].(string)
		o.CreateAgent(name, role, protocol.EngineID(eng))
	case "group.create":
		name, _ := env.Body["name"].(string)
		leadID, _ := env.Body["leadAgentId"].(string)
		var members []string
		if rawMembers, ok := env.Body["members"].([]any); ok {
			for _, m := range rawMembers {
				if s, ok := m.(string); ok && s != "" {
					members = append(members, s)
				}
			}
		}
		o.CreateGroup(name, members, leadID)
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
		go o.RefreshQuotas(ctx)
	}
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
	o.sendEnv("host.state", "", "", map[string]any{
		"workspace": o.defaultWorkspace,
		"agents":    agents,
		"threads":   threads,
		"skills":    skills,
	})
	o.emitCachedQuotas()
	go o.RefreshQuotas(ctx)
}

func (o *Orchestrator) getThread(id string) *ThreadRecord {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.threads[id]
}

func (o *Orchestrator) CreateAgent(name, role string, engine protocol.EngineID) *AgentRecord {
	o.mu.Lock()
	id := fmt.Sprintf("a_%d", time.Now().UnixNano())
	if name == "" {
		name = "新助手"
	}
	if engine == "" {
		engine = protocol.EngineAntigravity
	}
	a := &AgentRecord{ID: id, Name: name, Role: role, Engine: engine, WorkspacePath: o.defaultWorkspace, Status: "idle"}
	o.agents[id] = a
	welcome := MessageRecord{From: id, Engine: engine, Text: fmt.Sprintf("你好，我是%s，由 %s 驱动。", name, engine), TS: time.Now().UnixMilli()}
	t := &ThreadRecord{
		ID: "dm-" + id, Type: "dm", AgentID: id, WorkspacePath: o.defaultWorkspace,
		Messages: []MessageRecord{welcome},
	}
	o.threads[t.ID] = t
	_ = o.store.SaveAgent(storage.AgentRow{ID: a.ID, Name: a.Name, Role: a.Role, Engine: string(a.Engine), WorkspacePath: a.WorkspacePath, Status: a.Status})
	_ = o.store.SaveThread(storage.ThreadRow{ID: t.ID, Type: t.Type, AgentID: t.AgentID, WorkspacePath: t.WorkspacePath})
	_ = o.store.AppendMessage(storage.MessageRow{ThreadID: t.ID, From: welcome.From, Engine: string(welcome.Engine), Text: welcome.Text, TS: welcome.TS})
	o.mu.Unlock()
	o.sendEnv("agent.created", t.ID, a.ID, map[string]any{"agent": a, "thread": t})
	return a
}

func (o *Orchestrator) CreateGroup(name string, members []string, leadID string) *ThreadRecord {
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
	id := fmt.Sprintf("g_%d", time.Now().UnixNano())
	leadName := o.agents[leadID].Name
	sysMsg := MessageRecord{From: "system", Text: fmt.Sprintf("群聊已创建，%s 担任组长；全群共用同一份代码与上下文。", leadName), TS: time.Now().UnixMilli()}
	t := &ThreadRecord{
		ID:            id,
		Type:          "group",
		Name:          strings.TrimSpace(name),
		Members:       valid,
		LeadAgentID:   leadID,
		WorkspacePath: o.defaultWorkspace,
		Messages:      []MessageRecord{sysMsg},
	}
	o.threads[id] = t
	_ = o.store.SaveThread(storage.ThreadRow{ID: t.ID, Type: t.Type, Name: t.Name, Members: t.Members, LeadAgentID: t.LeadAgentID, WorkspacePath: t.WorkspacePath})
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
				t.Messages = append(t.Messages, MessageRecord{From: "system", Text: fmt.Sprintf("%s 加入了群聊，已共享之前的上下文。", a.Name), TS: time.Now().UnixMilli()})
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
	_ = o.store.SaveThread(storage.ThreadRow{ID: t.ID, Type: t.Type, Name: t.Name, Members: t.Members, LeadAgentID: t.LeadAgentID, WorkspacePath: t.WorkspacePath})
	o.mu.Unlock()
	o.sendEnv("group.updated", threadID, "", map[string]any{"threadId": threadID})
}

// SwitchAgentEngine changes an agent's engine and closes its old native session
// so the next prompt seamlessly bootstraps the new engine with shared thread history.
func (o *Orchestrator) SwitchAgentEngine(agentID string, newEngine protocol.EngineID) error {
	o.mu.Lock()
	a, ok := o.agents[agentID]
	if !ok {
		o.mu.Unlock()
		return fmt.Errorf("agent %s not found", agentID)
	}
	a.Engine = newEngine
	_ = o.store.SaveAgent(storage.AgentRow{ID: a.ID, Name: a.Name, Role: a.Role, Engine: string(a.Engine), WorkspacePath: a.WorkspacePath, Status: a.Status})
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
	// Append to canonical JSONL thread ledger
	p := filepath.Join(o.dataDir, "threads", threadID+".jsonl")
	if f, err := os.OpenFile(p, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600); err == nil {
		if b, err := json.Marshal(msg); err == nil {
			_, _ = f.Write(append(b, '\n'))
		}
		_ = f.Close()
	}
}

// BuildBootstrapContext assembles L1+L2 shared conversation context when handing off
// across engines or inviting a new agent into a group chat.
func (o *Orchestrator) BuildBootstrapContext(threadID string) string {
	o.mu.Lock()
	t, ok := o.threads[threadID]
	if !ok || len(t.Messages) == 0 {
		o.mu.Unlock()
		return ""
	}
	msgs := make([]MessageRecord, len(t.Messages))
	copy(msgs, t.Messages)
	names := map[string]string{}
	for id, a := range o.agents {
		names[id] = a.Name
	}
	o.mu.Unlock()

	start := 0
	if len(msgs) > hotWindowTurns {
		start = len(msgs) - hotWindowTurns
	}
	var sb strings.Builder
	sb.WriteString("Recent shared thread history (across engines):\n")
	for _, m := range msgs[start:] {
		who := m.From
		if who == "user" {
			who = "User"
		} else if n, ok := names[who]; ok {
			who = n
		}
		sb.WriteString(fmt.Sprintf("- [%s]: %s\n", who, m.Text))
	}
	return sb.String()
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
		// Check if the agent @mentioned another member in a group chat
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

	// Acquire workspace write lease (serialize writers cleanly)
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

	finalText := strings.TrimSpace(reply.String())
	if finalText != "" {
		o.appendMessage(threadID, MessageRecord{From: agentID, Engine: engineID, Text: finalText, TS: time.Now().UnixMilli()})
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
	o.mu.Unlock()

	skillsDir := ""
	if o.skills != nil {
		skillsDir = o.skills.SharedDir()
	}
	sess, err := drv.OpenSession(ctx, driver.SessionOptions{
		WorkspacePath: wsPath,
		BootstrapCtx:  o.BuildBootstrapContext(threadID),
		SkillsDir:     skillsDir,
		Permission:    protocol.PermissionAsk,
	})
	if err != nil {
		return nil, err
	}
	o.mu.Lock()
	o.sessions[key] = &activeSession{engine: drv.ID(), sess: sess}
	o.mu.Unlock()
	return sess, nil
}

func errString(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}
