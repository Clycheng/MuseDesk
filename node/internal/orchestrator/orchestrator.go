package orchestrator

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/channel"
	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/diagnostics"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/genesis"
	"github.com/musedesk/musedesk/node/internal/harvester"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
	"github.com/musedesk/musedesk/node/internal/upgrade"
	"github.com/musedesk/musedesk/node/internal/workspace"
)

const (
	// MaxGroupRelayHops defaults to 0 (unlimited): multi-agent group pipelines keep
	// relaying until no teammate is @-mentioned, <PROJECT_COMPLETED> is emitted, or
	// the user explicitly interrupts the turn. Set MUSEDESK_MAX_GROUP_RELAY_HOPS>0
	// to enforce an explicit hop ceiling.
	MaxGroupRelayHops     = 0
	groupCompleteMarker   = "<PROJECT_COMPLETED>"
	hotWindowTurns        = 12
	GeneralWorkspaceKey   = "__general__"
	maxAttachmentBytes    = 8 << 20 // 8 MiB per file
	maxInlinePreviewBytes = 4 << 20 // 4 MiB inline preview over live WS event
	maxAttachmentsCount   = 4
)

var fencedCodeBlockRe = regexp.MustCompile("(?s)```[^\\n]*\\n.*?```")

type AgentRecord struct {
	ID                  string                  `json:"id"`
	Name                string                  `json:"name"`
	Role                string                  `json:"role"`
	Engine              protocol.EngineID       `json:"engine"`
	WorkspacePath       string                  `json:"workspacePath"`
	PermissionMode      protocol.PermissionMode `json:"permissionMode"`
	Status              string                  `json:"status"`
	Profile             *protocol.AgentProfile  `json:"profile,omitempty"`
	TrustedRelayTargets []string                `json:"trustedRelayTargets,omitempty"`
	IsPlatformAdmin     bool                    `json:"isPlatformAdmin"`
	activeTurnCount     int
	activeByThread      map[string]int
}

const maxClientMsgIDLen = 128

func sanitizeClientMsgID(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	if utf8.RuneCountInString(s) > maxClientMsgIDLen {
		runes := []rune(s)
		s = string(runes[:maxClientMsgIDLen])
	}
	return s
}

type MessageRecord struct {
	From          string                       `json:"from"` // "user" | "relay" | agentID | "system"
	Engine        protocol.EngineID            `json:"engine,omitempty"`
	Text          string                       `json:"text"`
	Steps         string                       `json:"steps,omitempty"`
	Attachments   []protocol.Attachment        `json:"attachments,omitempty"`
	Citations     []protocol.MemoryCitation    `json:"citations,omitempty"`
	RelayMeta     *protocol.RelayMeta          `json:"relayMeta,omitempty"`
	RelayReceipts []protocol.RelayReceipt      `json:"relayReceipts,omitempty"`
	AdminReceipts []protocol.AdminReceipt      `json:"adminReceipts,omitempty"`
	WorkflowMeta  *protocol.MessageWorkflowMeta `json:"workflowMeta,omitempty"`
	ClientMsgID   string                       `json:"clientMsgId,omitempty"`
	TS            int64                        `json:"ts"`
}

type ThreadRecord struct {
	ID              string                  `json:"id"`
	Type            string                  `json:"type"` // "dm" | "group"
	Name            string                  `json:"name,omitempty"`
	AgentID         string                  `json:"agentId,omitempty"`
	Members         []string                `json:"members,omitempty"`
	LeadAgentID     string                  `json:"leadAgentId,omitempty"`
	WorkspaceID     string                  `json:"workspaceId,omitempty"`
	WorkspacePath   string                  `json:"workspacePath"`
	IsGitRepo       *bool                   `json:"isGitRepo,omitempty"`
	NativeRefs      map[string]string       `json:"nativeRefs,omitempty"`
	SyncedCounts    map[string]int          `json:"syncedCounts,omitempty"`
	SourceSessionID string                    `json:"sourceSessionId,omitempty"`
	Workflow        *protocol.WorkflowState   `json:"workflow,omitempty"`
	RelayMaxTurns   int                       `json:"relayMaxTurns,omitempty"`
	RelayCheckpoint *protocol.RelayCheckpoint `json:"relayCheckpoint"`
	Messages        []MessageRecord           `json:"messages"`
}

type IncomingAttachment struct {
	Name       string `json:"name"`
	MimeType   string `json:"mimeType"`
	DataBase64 string `json:"dataBase64"`
}

type SendOptions struct {
	Attachments     []IncomingAttachment
	CitedSessionIDs []string
	ClientMsgID     string
}

type liveTurnSnapshot struct {
	ThreadID      string                    `json:"threadId"`
	AgentID       string                    `json:"agentId"`
	Engine        protocol.EngineID         `json:"engine"`
	Text          string                    `json:"text"`
	Steps         string                    `json:"steps,omitempty"`
	Citations     []protocol.MemoryCitation `json:"citations,omitempty"`
	RelayReceipts []protocol.RelayReceipt   `json:"relayReceipts,omitempty"`
	AdminReceipts []protocol.AdminReceipt   `json:"adminReceipts,omitempty"`
	StartedAt     int64                     `json:"startedAt"`
}

type activeSession struct {
	threadID   string
	agentID    string
	engine     protocol.EngineID
	accountID  string
	sess       driver.EngineSession
	inFlight   int
	lastUsedAt time.Time
}

type Orchestrator struct {
	mu               sync.Mutex
	probeMu          sync.Mutex
	harvestMu        sync.Mutex
	queueMu          sync.Mutex
	hostID           string
	nodeVersion      string
	dataDir          string
	defaultWorkspace string
	drivers          map[protocol.EngineID]driver.EngineDriver
	engineStore      *config.EngineConfigStore
	customOrder      []protocol.EngineID
	skills           *skillhub.Hub
	leases           *workspace.LeaseManager
	store            *storage.Store
	harvester        *harvester.Harvester
	accounts         *accountPool
	agents           map[string]*AgentRecord
	threads          map[string]*ThreadRecord
	sessions         map[string]*activeSession // threadID+":"+agentID -> live EngineSession
	threadHealth     map[string]*protocol.ContextHealth
	agentHealth      map[string]*protocol.ContextHealth // threadID+":"+agentID -> latest per-member ContextHealth
	needsRescue      map[string]bool
	liveTurns        map[string]*liveTurnSnapshot
	queues           map[string]*threadQueue
	threadTurnMu     map[string]*sync.Mutex
	workflowCmdMu    map[string]*sync.Mutex
	turnCancels      map[string]context.CancelFunc
	turnCancelGen    map[string]uint64
	permIndex         map[string]driver.EngineSession
	permAgentIndex    map[string]string
	activeTurns       map[string]*activeTurnState      // threadID+":"+agentID -> current turn A2A state
	relayPendingPerms map[string]*pendingRelayApproval // requestID -> pending A2A handoff approval
	adminPendingPerms map[string]*pendingAdminApproval // requestID -> pending L2 platform admin plan approval
	ipcSrv            *localIPCServer
	baseCtx           context.Context
	baseCancel        context.CancelFunc
	closed            bool
	lastQuotas        map[protocol.EngineID]*protocol.EngineQuota
	lastQuotaAt      time.Time
	lastEngines      []protocol.EngineStatus
	runningSchedules map[string]bool
	channelBridge    *channel.Bridge
	syncMu           sync.Mutex
	fsUploadsMu      sync.Mutex
	fsUploads        map[string]*pendingFSUpload
	syncServerURL          string
	syncHostName           string
	syncDeviceToken        string
	syncDirty              atomic.Bool
	upgradeMu              sync.Mutex
	upgrading              bool
	upgradeRunner          func(context.Context, upgrade.Config) error
	onBeforeUpgradeRestart func() error
	genesisMu              sync.Mutex
	genesisUploads         *genesis.UploadManager
	activeGenesis          *activeGenesisSession
	genesisInvoker         genesis.EngineInvoker
	workflowRunGen         map[string]uint64
	workflowTurnUpdates    map[string]*workflowTurnCapture
	startedAt              time.Time
	evictedIdleSessions    atomic.Int64
	recentErrors           *diagnostics.ErrorRing
	reaperDone             chan struct{}
	seq                    atomic.Uint64
	emit                   func(protocol.Envelope)
}

func New(hostID, dataDir, defaultWorkspace string, drivers map[protocol.EngineID]driver.EngineDriver, skills *skillhub.Hub, emit func(protocol.Envelope)) *Orchestrator {
	_ = os.MkdirAll(filepath.Join(dataDir, "threads"), 0o700)
	st, _ := storage.Open(dataDir)
	h := harvester.New(harvester.Config{DataDir: dataDir}, st)
	if drivers == nil {
		drivers = map[protocol.EngineID]driver.EngineDriver{}
	}
	baseCtx, baseCancel := context.WithCancel(context.Background())
	if strings.TrimSpace(defaultWorkspace) != "" && !isExistingDir(defaultWorkspace) {
		defaultWorkspace = filepath.Join(filepath.Dir(dataDir), "general")
		_ = os.MkdirAll(defaultWorkspace, 0o755)
	}
	o := &Orchestrator{
		hostID:            hostID,
		dataDir:           dataDir,
		defaultWorkspace:  defaultWorkspace,
		drivers:           drivers,
		engineStore:       config.NewEngineConfigStore(filepath.Dir(dataDir)),
		customOrder:       []protocol.EngineID{},
		skills:            skills,
		leases:            workspace.NewLeaseManager(),
		store:             st,
		harvester:         h,
		accounts:          newAccountPool(dataDir),
		agents:            map[string]*AgentRecord{},
		threads:           map[string]*ThreadRecord{},
		sessions:          map[string]*activeSession{},
		threadHealth:      map[string]*protocol.ContextHealth{},
		agentHealth:       map[string]*protocol.ContextHealth{},
		needsRescue:       map[string]bool{},
		liveTurns:         map[string]*liveTurnSnapshot{},
		queues:            map[string]*threadQueue{},
		threadTurnMu:      map[string]*sync.Mutex{},
		workflowCmdMu:     map[string]*sync.Mutex{},
		turnCancels:       map[string]context.CancelFunc{},
		turnCancelGen:     map[string]uint64{},
		permIndex:         map[string]driver.EngineSession{},
		permAgentIndex:    map[string]string{},
		activeTurns:       map[string]*activeTurnState{},
		relayPendingPerms: map[string]*pendingRelayApproval{},
		adminPendingPerms: map[string]*pendingAdminApproval{},
		baseCtx:           baseCtx,
		baseCancel:        baseCancel,
		lastQuotas:          map[protocol.EngineID]*protocol.EngineQuota{},
		fsUploads:           map[string]*pendingFSUpload{},
		workflowRunGen:      map[string]uint64{},
		workflowTurnUpdates: map[string]*workflowTurnCapture{},
		startedAt:           time.Now(),
		recentErrors:        diagnostics.NewErrorRing(diagnostics.MaxRecentErrors),
		emit:                emit,
	}
	o.mu.Lock()
	o.loadCustomEnginesLocked()
	o.mu.Unlock()
	o.restoreFromDB()
	if idleTTL := effectiveSessionIdleTTL(); idleTTL > 0 {
		o.reaperDone = make(chan struct{})
		go o.runSessionIdleReaper(idleTTL, computeSessionSweepInterval(idleTTL))
	}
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
	o.mu.Lock()
	o.closed = true
	cancel := o.baseCancel
	pending := make([]*pendingRelayApproval, 0, len(o.relayPendingPerms))
	for k, p := range o.relayPendingPerms {
		pending = append(pending, p)
		delete(o.relayPendingPerms, k)
	}
	adminPending := o.cancelAllAdminPendingPermsLocked()
	reaperDone := o.reaperDone
	o.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	if reaperDone != nil {
		<-reaperDone
	}
	for _, p := range pending {
		select {
		case p.Ch <- relayApprovalDecision{Allow: false, Interrupted: true}:
		default:
		}
	}
	for _, p := range adminPending {
		select {
		case p.Ch <- adminApprovalDecision{Allow: false, Interrupted: true, Reason: "shutdown"}:
		default:
		}
	}
	o.genesisMu.Lock()
	if o.activeGenesis != nil && o.activeGenesis.cancel != nil {
		o.activeGenesis.cancel()
		o.activeGenesis.running = false
		o.activeGenesis = nil
	}
	if o.genesisUploads != nil {
		o.genesisUploads.CleanupAll()
	}
	o.genesisMu.Unlock()
	o.StopIPC()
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
		var trusted []string
		if a.TrustedRelayTargetsJSON != "" && a.TrustedRelayTargetsJSON != "[]" {
			_ = json.Unmarshal([]byte(a.TrustedRelayTargetsJSON), &trusted)
		}
		trusted = normalizeTrustedRelayTargets(a.ID, trusted)
		o.agents[a.ID] = &AgentRecord{
			ID: a.ID, Name: a.Name, Role: a.Role, Engine: protocol.EngineID(a.Engine),
			WorkspacePath: a.WorkspacePath, PermissionMode: pm, Status: "idle",
			Profile:             protocol.UnmarshalAgentProfile(a.ProfileJSON),
			TrustedRelayTargets: trusted,
			IsPlatformAdmin:     a.IsPlatformAdmin,
		}
	}
	for _, t := range threads {
		refs := t.NativeRefs
		if refs == nil {
			refs = map[string]string{}
		}
		synced := t.SyncedCounts
		if synced == nil {
			synced = map[string]int{}
		}
		rec := &ThreadRecord{
			ID: t.ID, Type: t.Type, Name: t.Name, AgentID: t.AgentID,
			Members: t.Members, LeadAgentID: t.LeadAgentID,
			WorkspaceID: t.WorkspaceID, WorkspacePath: t.WorkspacePath,
			NativeRefs: refs, SyncedCounts: synced, SourceSessionID: t.SourceSessionID,
			Workflow:        protocol.UnmarshalWorkflowState(t.WorkflowJSON),
			RelayMaxTurns:   t.RelayMaxTurns,
			RelayCheckpoint: protocol.UnmarshalRelayCheckpoint(t.RelayCheckpointJSON),
		}
		if healOrphanRunningWorkflow(rec.Workflow, time.Now().UnixMilli()) {
			o.persistThreadLocked(rec)
		}
		for _, m := range msgs[t.ID] {
			var atts []protocol.Attachment
			var cits []protocol.MemoryCitation
			var rMeta *protocol.RelayMeta
			var rReceipts []protocol.RelayReceipt
			var aReceipts []protocol.AdminReceipt
			if m.AttachmentsJSON != "" && m.AttachmentsJSON != "[]" {
				_ = json.Unmarshal([]byte(m.AttachmentsJSON), &atts)
			}
			if m.CitationsJSON != "" && m.CitationsJSON != "[]" {
				_ = json.Unmarshal([]byte(m.CitationsJSON), &cits)
			}
			if strings.TrimSpace(m.RelayMetaJSON) != "" {
				var parsed protocol.RelayMeta
				if json.Unmarshal([]byte(m.RelayMetaJSON), &parsed) == nil && parsed.FromAgentID != "" {
					rMeta = &parsed
				}
			}
			if m.RelayReceiptsJSON != "" && m.RelayReceiptsJSON != "[]" {
				_ = json.Unmarshal([]byte(m.RelayReceiptsJSON), &rReceipts)
			}
			if m.AdminReceiptsJSON != "" && m.AdminReceiptsJSON != "[]" {
				_ = json.Unmarshal([]byte(m.AdminReceiptsJSON), &aReceipts)
			}
			wMeta := protocol.UnmarshalMessageWorkflowMeta(m.WorkflowMetaJSON)
			rec.Messages = append(rec.Messages, MessageRecord{
				From: m.From, Engine: protocol.EngineID(m.Engine), Text: m.Text, Steps: m.Steps,
				Attachments: atts, Citations: cits, RelayMeta: rMeta, RelayReceipts: rReceipts, AdminReceipts: aReceipts,
				WorkflowMeta: wMeta, TS: m.TS,
			})
		}
		o.threads[t.ID] = rec
	}
}

func (o *Orchestrator) sendEnv(typ, threadID, agentID string, body map[string]any) {
	if typ == "agent.event" && body != nil && o.recentErrors != nil {
		if kind, _ := body["kind"].(string); kind == "error" {
			code, _ := body["code"].(string)
			msg, _ := body["message"].(string)
			if code != "relay_limit_reached" && strings.TrimSpace(msg) != "" {
				o.recentErrors.Record("agent", code, msg, o.knownDiagnosticSecrets()...)
			}
		}
	}
	env := protocol.Envelope{
		V:        protocol.ProtocolVersion,
		ID:       fmt.Sprintf("ev_%d", time.Now().UnixNano()),
		Seq:      o.seq.Add(1),
		Type:     typ,
		HostID:   o.hostID,
		ThreadID: threadID,
		AgentID:  agentID,
		TS:       time.Now().UnixMilli(),
		Body:     body,
	}
	if o.emit != nil {
		o.emit(env)
	}
	if o.channelBridge != nil {
		o.channelBridge.ObserveEnvelope(env)
	}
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
			var q *protocol.EngineQuota
			var err error
			if protocol.IsBuiltinEngineID(eid) {
				activeProf := defaultProfileFor(eid)
				if o.accounts != nil {
					activeProf = o.accounts.activeProfile(eid)
				}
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
			} else {
				q, err = d.Quota(ctx)
				if st, derr := d.Detect(ctx); derr == nil {
					customStatusMu.Lock()
					customStatuses[eid] = st
					customStatusMu.Unlock()
				}
			}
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
		opts := parseSendOptions(env.Body)
		if tid != "" && (strings.TrimSpace(text) != "" || len(opts.Attachments) > 0) {
			o.EnqueueUserMessage(ctx, tid, text, opts)
		}
	case "queue.remove":
		tid := env.ThreadID
		if tid == "" {
			tid, _ = env.Body["threadId"].(string)
		}
		mid, _ := env.Body["messageId"].(string)
		o.RemoveQueuedMessage(tid, mid)
	case "queue.clear":
		tid := env.ThreadID
		if tid == "" {
			tid, _ = env.Body["threadId"].(string)
		}
		o.ClearThreadQueue(tid)
	case "queue.steerNow":
		tid := env.ThreadID
		if tid == "" {
			tid, _ = env.Body["threadId"].(string)
		}
		go o.SteerThreadNow(ctx, tid)
	case "permission.answer":
		reqID, _ := env.Body["requestId"].(string)
		allow, _ := env.Body["allow"].(bool)
		trustTarget, _ := env.Body["trustTarget"].(bool)
		_ = o.AnswerPermissionWithOptions(ctx, reqID, allow, trustTarget)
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
	case "agent.setPlatformAdmin":
		aid := env.AgentID
		if aid == "" {
			aid, _ = env.Body["agentId"].(string)
		}
		enabled, _ := env.Body["enabled"].(bool)
		_ = o.SetAgentPlatformAdmin(ctx, aid, enabled)
	case "agent.update":
		aid, _ := env.Body["agentId"].(string)
		name, _ := env.Body["name"].(string)
		role, _ := env.Body["role"].(string)
		rawProfile, hasProfileKey := env.Body["profile"]
		var parsedProfile *protocol.AgentProfile
		profilePresent := false
		if hasProfileKey {
			if p, ok := protocol.ParseAgentProfile(rawProfile); ok {
				parsedProfile = p
				profilePresent = true
			}
		}
		rawTrusted, hasTrustedKey := env.Body["trustedRelayTargets"]
		var parsedTrusted []string
		trustedPresent := false
		if hasTrustedKey {
			trustedPresent = true
			if arr, ok := rawTrusted.([]any); ok {
				for _, item := range arr {
					if s, ok := item.(string); ok && strings.TrimSpace(s) != "" {
						parsedTrusted = append(parsedTrusted, strings.TrimSpace(s))
					}
				}
			} else if arr, ok := rawTrusted.([]string); ok {
				parsedTrusted = append(parsedTrusted, arr...)
			}
		}
		_ = o.UpdateAgentProfileWithOptions(aid, name, role, parsedProfile, profilePresent, parsedTrusted, trustedPresent)
	case "agent.delete":
		aid, _ := env.Body["agentId"].(string)
		_ = o.DeleteAgent(ctx, aid)
	case "group.delete":
		tid := env.ThreadID
		if tid == "" {
			tid, _ = env.Body["threadId"].(string)
		}
		_ = o.DeleteGroup(ctx, tid)
	case "thread.clear":
		tid := env.ThreadID
		if tid == "" {
			tid, _ = env.Body["threadId"].(string)
		}
		_ = o.ClearThread(ctx, tid)
	case "turn.interrupt":
		tid := env.ThreadID
		if tid == "" {
			tid, _ = env.Body["threadId"].(string)
		}
		if tid != "" {
			go o.InterruptThread(ctx, tid)
		}
	case "agent.create":
		name, _ := env.Body["name"].(string)
		role, _ := env.Body["role"].(string)
		eng, _ := env.Body["engine"].(string)
		wsPath, _ := env.Body["workspacePath"].(string)
		greeting, _ := env.Body["greeting"].(string)
		var parsedProfile *protocol.AgentProfile
		if rawProfile, hasProfileKey := env.Body["profile"]; hasProfileKey {
			if p, ok := protocol.ParseAgentProfile(rawProfile); ok {
				parsedProfile = p
			}
		}
		o.CreateAgentWithOptions(CreateAgentOptions{
			Name:          name,
			Role:          role,
			Engine:        protocol.EngineID(eng),
			WorkspacePath: wsPath,
			Profile:       parsedProfile,
			Greeting:      greeting,
		})
	case "agent.genesis.uploadChunk":
		o.handleGenesisUploadChunk(env.Body)
	case "agent.genesis.start":
		o.handleGenesisStart(env.Body)
	case "agent.genesis.confirm":
		o.handleGenesisConfirm(env.Body)
	case "agent.genesis.cancel":
		o.handleGenesisCancel(env.Body)
	case "agent.genesis.status":
		o.handleGenesisStatus()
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
		if _, hasWorkflow := env.Body["workflow"]; hasWorkflow {
			o.handleCreateGroupWithWorkflow(env.Body, name, members, leadID, wsPath)
		} else {
			o.CreateGroup(name, members, leadID, wsPath)
		}
	case "workflow.setGateMode":
		tid := env.ThreadID
		if tid == "" {
			tid, _ = env.Body["threadId"].(string)
		}
		mode, _ := env.Body["gateMode"].(string)
		o.SetWorkflowGateMode(tid, protocol.WorkflowGateMode(mode))
	case "workflow.action":
		tid := env.ThreadID
		if tid == "" {
			tid, _ = env.Body["threadId"].(string)
		}
		action, _ := env.Body["action"].(string)
		go o.HandleWorkflowAction(ctx, tid, action)
	case "relay.checkpoint.action":
		tid := env.ThreadID
		if tid == "" {
			tid, _ = env.Body["threadId"].(string)
		}
		action, _ := env.Body["action"].(string)
		go o.HandleRelayCheckpointAction(ctx, tid, action)
	case "group.setRelayLimit":
		tid := env.ThreadID
		if tid == "" {
			tid, _ = env.Body["threadId"].(string)
		}
		maxTurns := 0
		switch v := env.Body["maxTurns"].(type) {
		case float64:
			maxTurns = int(v)
		case int:
			maxTurns = v
		}
		_ = o.SetGroupRelayLimit(tid, maxTurns)
	case "host.diagnostics":
		reqID, _ := env.Body["requestId"].(string)
		go o.handleHostDiagnostics(reqID)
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
		var gitName, gitEmail string
		if wsRow := o.resolveWorkspaceRowForThread(env.ThreadID, ws); wsRow != nil {
			gitName = wsRow.GitAuthorName
			gitEmail = wsRow.GitAuthorEmail
		}
		out, err := workspace.CommitAllWithIdentity(ctx, ws, msg, gitName, gitEmail)
		o.sendEnv("workspace.commit.result", env.ThreadID, "", map[string]any{"ok": err == nil, "output": out, "error": errString(err)})
	case "workspace.create":
		o.handleWorkspaceCreate(env.Body)
	case "workspace.updateConfig":
		o.handleWorkspaceUpdateConfig(env.Body)
	case "workspace.copyStyle":
		o.handleWorkspaceCopyStyle(env.Body)
	case "skill.sync":
		if o.skills != nil {
			action, _ := env.Body["action"].(string)
			switch action {
			case "install":
				if skMap, ok := env.Body["skill"].(map[string]any); ok {
					if src, _ := skMap["source"].(string); src != "" {
						go func() {
							sk, err := o.skills.Install(context.Background(), src)
							o.sendEnv("skill.sync.result", "", "", map[string]any{"ok": err == nil, "skill": sk, "error": errString(err)})
							o.sendEnv("skills.updated", "", "", map[string]any{"skills": o.skills.List()})
						}()
					}
				}
			case "toggle":
				name, _ := env.Body["name"].(string)
				enabled, _ := env.Body["enabled"].(bool)
				if skMap, ok := env.Body["skill"].(map[string]any); ok {
					if n, _ := skMap["name"].(string); n != "" {
						name = n
					}
					if e, ok := skMap["enabled"].(bool); ok {
						enabled = e
					}
				}
				if name != "" {
					err := o.skills.SetEnabled(name, enabled)
					o.sendEnv("skill.sync.result", "", "", map[string]any{"ok": err == nil, "action": "toggle", "name": name, "enabled": enabled, "error": errString(err)})
					o.sendEnv("skills.updated", "", "", map[string]any{"skills": o.skills.List()})
				}
			case "delete", "remove":
				name, _ := env.Body["name"].(string)
				if skMap, ok := env.Body["skill"].(map[string]any); ok && name == "" {
					name, _ = skMap["name"].(string)
				}
				if name != "" {
					err := o.skills.Remove(name)
					o.sendEnv("skill.sync.result", "", "", map[string]any{"ok": err == nil, "action": "remove", "name": name, "error": errString(err)})
					o.sendEnv("skills.updated", "", "", map[string]any{"skills": o.skills.List()})
				}
			}
		}
	case "node.upgrade":
		// Security: deliberately ignore any fields in env.Body (never trust client-supplied URLs/hashes).
		go o.HandleNodeUpgrade(ctx)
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
	case "attachment.read":
		attID, _ := env.Body["attachmentId"].(string)
		go o.handleAttachmentRead(strings.TrimSpace(attID))
	case "fs.list":
		rawPath, _ := env.Body["path"].(string)
		wsPath, _ := env.Body["workspacePath"].(string)
		showHidden, _ := env.Body["showHidden"].(bool)
		go o.handleFSList(rawPath, wsPath, showHidden)
	case "fs.readImage":
		rawPath, _ := env.Body["path"].(string)
		reqID, _ := env.Body["requestId"].(string)
		go o.handleFSReadImage(rawPath, strings.TrimSpace(reqID))
	case "fs.readFile":
		rawPath, _ := env.Body["path"].(string)
		reqID, _ := env.Body["requestId"].(string)
		go o.handleFSReadFile(rawPath, strings.TrimSpace(reqID))
	case "fs.uploadFile":
		reqID, _ := env.Body["requestId"].(string)
		dirPath, _ := env.Body["dirPath"].(string)
		wsPath, _ := env.Body["workspacePath"].(string)
		fileName, _ := env.Body["fileName"].(string)
		sizeF, _ := env.Body["size"].(float64)
		dataB64, _ := env.Body["dataBase64"].(string)
		go o.handleFSUploadFile(strings.TrimSpace(reqID), dirPath, wsPath, fileName, int64(sizeF), dataB64)
	case "fs.uploadFile.chunk":
		reqID, _ := env.Body["requestId"].(string)
		dirPath, _ := env.Body["dirPath"].(string)
		wsPath, _ := env.Body["workspacePath"].(string)
		fileName, _ := env.Body["fileName"].(string)
		totalSizeF, _ := env.Body["totalSize"].(float64)
		chunkIdxF, _ := env.Body["chunkIndex"].(float64)
		totalChunksF, _ := env.Body["totalChunks"].(float64)
		dataB64, _ := env.Body["dataBase64"].(string)
		o.handleFSUploadChunk(strings.TrimSpace(reqID), dirPath, wsPath, fileName, int64(totalSizeF), int(chunkIdxF), int(totalChunksF), dataB64)
	case "channels.status":
		go o.handleChannelsStatus()
	case "channels.feishu.save":
		enabled, _ := env.Body["enabled"].(bool)
		appID, _ := env.Body["appId"].(string)
		appSecret, _ := env.Body["appSecret"].(string)
		domain, _ := env.Body["domain"].(string)
		go o.handleChannelsFeishuSave(enabled, appID, appSecret, domain)
	case "channels.weixin.qr":
		baseURL, _ := env.Body["baseUrl"].(string)
		go o.handleChannelsWeixinQR(baseURL)
	case "channels.weixin.poll":
		baseURL, _ := env.Body["baseUrl"].(string)
		qrcode, _ := env.Body["qrcode"].(string)
		go o.handleChannelsWeixinPoll(baseURL, qrcode)
	case "channels.weixin.toggle":
		enabled, _ := env.Body["enabled"].(bool)
		logout, _ := env.Body["logout"].(bool)
		go o.handleChannelsWeixinToggle(enabled, logout)
	case "channels.setDefaultThread":
		tid, _ := env.Body["threadId"].(string)
		go o.handleChannelsSetDefaultThread(tid)
	case "schedules.list":
		go o.handleSchedulesList()
	case "schedules.upsert":
		body := env.Body
		go o.handleScheduleUpsert(body)
	case "schedules.toggle":
		id, _ := env.Body["id"].(string)
		enabled, _ := env.Body["enabled"].(bool)
		go o.handleScheduleToggle(id, enabled)
	case "schedules.delete":
		id, _ := env.Body["id"].(string)
		go o.handleScheduleDelete(id)
	case "schedules.runNow":
		id, _ := env.Body["id"].(string)
		go o.handleScheduleRunNow(ctx, id)
	case "accounts.list":
		go o.handleAccountsList()
	case "accounts.probe":
		eng, _ := env.Body["engine"].(string)
		aid, _ := env.Body["accountId"].(string)
		go o.probeAccountPool(ctx, protocol.EngineID(strings.ToLower(strings.TrimSpace(eng))), strings.TrimSpace(aid))
	case "accounts.add":
		eng, _ := env.Body["engine"].(string)
		name, _ := env.Body["name"].(string)
		go o.handleAccountsAdd(eng, name)
	case "accounts.rename":
		aid, _ := env.Body["accountId"].(string)
		name, _ := env.Body["name"].(string)
		go o.handleAccountsRename(aid, name)
	case "accounts.setActive":
		eng, _ := env.Body["engine"].(string)
		aid, _ := env.Body["accountId"].(string)
		go o.handleAccountsSetActive(ctx, eng, aid)
	case "accounts.setAutoRotate":
		en, _ := env.Body["enabled"].(bool)
		go o.handleAccountsSetAutoRotate(en)
	case "accounts.delete":
		aid, _ := env.Body["accountId"].(string)
		go o.handleAccountsDelete(aid)

	// --- Dynamic Custom API Engines Management (local ~/.musedesk/engines.json 0600) ---
	case "engines.list":
		go o.handleEnginesList(ctx)
	case "engines.upsert":
		body := env.Body
		go o.handleEnginesUpsert(ctx, body)
	case "engines.delete":
		id, _ := env.Body["id"].(string)
		go o.handleEnginesDelete(ctx, id)
	case "engines.test":
		body := env.Body
		go o.handleEnginesTest(ctx, body)

	// --- Zero-Knowledge E2EE Cross-Host Memory Sync Vault ---
	case "sync.status":
		go o.handleSyncStatus(ctx)
	case "sync.push":
		pass, _ := env.Body["passphrase"].(string)
		savePass := true
		if v, ok := env.Body["savePassphrase"].(bool); ok {
			savePass = v
		}
		var autoPtr *bool
		if v, ok := env.Body["autoSync"].(bool); ok {
			autoPtr = &v
		}
		go o.handleSyncPush(ctx, pass, savePass, autoPtr)
	case "sync.pull":
		pass, _ := env.Body["passphrase"].(string)
		savePass := true
		if v, ok := env.Body["savePassphrase"].(bool); ok {
			savePass = v
		}
		go o.handleSyncPull(ctx, pass, savePass)
	case "sync.setAuto":
		en, _ := env.Body["autoSync"].(bool)
		pass, _ := env.Body["passphrase"].(string)
		go o.handleSyncSetAuto(ctx, en, pass)
	case "sync.deleteCloud":
		go o.handleSyncDeleteCloud(ctx)

	// --- Anti-Amnesia Working Memory Engine ---
	case "memory.get":
		tid := env.ThreadID
		if tid == "" {
			tid, _ = env.Body["threadId"].(string)
		}
		o.handleMemoryGet(tid)
	case "memory.upsert":
		tid := env.ThreadID
		if tid == "" {
			tid, _ = env.Body["threadId"].(string)
		}
		id, _ := env.Body["id"].(string)
		slot, _ := env.Body["slot"].(string)
		content, _ := env.Body["content"].(string)
		aid, _ := env.Body["agentId"].(string)
		fp, _ := env.Body["filePath"].(string)
		locked, hasLocked := env.Body["locked"].(bool)
		o.handleMemoryUpsert(tid, id, slot, content, aid, fp, hasLocked, locked)
	case "memory.delete":
		tid := env.ThreadID
		if tid == "" {
			tid, _ = env.Body["threadId"].(string)
		}
		id, _ := env.Body["id"].(string)
		o.handleMemoryDelete(tid, id)
	case "memory.setStatus":
		tid := env.ThreadID
		if tid == "" {
			tid, _ = env.Body["threadId"].(string)
		}
		id, _ := env.Body["id"].(string)
		status, _ := env.Body["status"].(string)
		o.handleMemorySetStatus(tid, id, status)
	case "memory.toggleLock":
		tid := env.ThreadID
		if tid == "" {
			tid, _ = env.Body["threadId"].(string)
		}
		id, _ := env.Body["id"].(string)
		locked, _ := env.Body["locked"].(bool)
		o.handleMemoryToggleLock(tid, id, locked)
	case "memory.handoff":
		tid := env.ThreadID
		if tid == "" {
			tid, _ = env.Body["threadId"].(string)
		}
		aid, _ := env.Body["agentId"].(string)
		reason, _ := env.Body["reason"].(string)
		go o.handleMemoryHandoff(ctx, tid, aid, reason)
	case "memory.setAutoHandoff":
		tid := env.ThreadID
		if tid == "" {
			tid, _ = env.Body["threadId"].(string)
		}
		enabled, _ := env.Body["enabled"].(bool)
		o.handleMemorySetAutoHandoff(tid, enabled)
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
	for _, m := range records {
		_ = o.store.AppendMessage(storage.MessageRow{
			ThreadID: tid, From: m.From, Engine: string(m.Engine), Text: m.Text, Steps: m.Steps, TS: m.TS,
		})
	}
	_ = o.store.MarkSessionAdopted(sess.ID, tid)
	o.mu.Unlock()
	o.MarkSyncDirty()

	return t, a, nil
}

func (o *Orchestrator) handleSync(ctx context.Context) {
	o.mu.Lock()
	agents := make([]*AgentRecord, 0, len(o.agents))
	for _, a := range o.agents {
		cp := *a
		cp.Profile = protocol.CloneAgentProfile(a.Profile)
		agents = append(agents, &cp)
	}
	threads := make([]*ThreadRecord, 0, len(o.threads))
	for _, t := range o.threads {
		cp := *t
		cp.Workflow = protocol.CloneWorkflowState(t.Workflow)
		cp.RelayCheckpoint = t.RelayCheckpoint.PublicView()
		if t.Messages != nil {
			cp.Messages = append([]MessageRecord(nil), t.Messages...)
		}
		ws := t.WorkspacePath
		if ws == "" {
			ws = o.defaultWorkspace
		}
		isGit := isGitRepoDir(ws)
		cp.IsGitRepo = &isGit
		threads = append(threads, &cp)
	}
	activeTurns := make([]liveTurnSnapshot, 0, len(o.liveTurns))
	for _, lt := range o.liveTurns {
		if lt != nil {
			cp := *lt
			if len(lt.Citations) > 0 {
				cp.Citations = append([]protocol.MemoryCitation(nil), lt.Citations...)
			}
			if len(lt.RelayReceipts) > 0 {
				cp.RelayReceipts = append([]protocol.RelayReceipt(nil), lt.RelayReceipts...)
			}
			if len(lt.AdminReceipts) > 0 {
				cp.AdminReceipts = append([]protocol.AdminReceipt(nil), lt.AdminReceipts...)
			}
			activeTurns = append(activeTurns, cp)
		}
	}
	activeAdminPerms := o.snapshotActiveAdminPermissionsLocked()
	o.mu.Unlock()

	var skills []skillhub.Skill
	if o.skills != nil {
		skills = o.skills.List()
	}
	workspaces, _ := o.store.ListRealWorkspaces()
	stats, _ := o.store.ArchiveSummary()
	docs, _ := o.store.ListSharedDocs("all", "")

	body := map[string]any{
		"workspace":      o.defaultWorkspace,
		"agents":         agents,
		"threads":        threads,
		"activeTurns":    activeTurns,
		"queuedMessages": o.snapshotAllQueues(),
		"contextHealth":  o.snapshotAllContextHealth(),
		"skills":         skills,
		"workspaces":     workspaces,
		"archiveStats":   stats,
		"docs":           docs,
	}
	if len(activeAdminPerms) > 0 {
		body["activeAdminPermissions"] = activeAdminPerms
	}
	o.sendEnv("host.state", "", "", body)
	o.emitCachedQuotas()
	o.broadcastAccountsState()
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

func (o *Orchestrator) generalWorkspaceDir() string {
	dir := filepath.Join(filepath.Dir(o.dataDir), "general")
	_ = os.MkdirAll(dir, 0o755)
	return dir
}

func (o *Orchestrator) attachmentsDir() string {
	dir := filepath.Join(o.dataDir, "attachments")
	_ = os.MkdirAll(dir, 0o700)
	return dir
}

func isExistingDir(p string) bool {
	p = strings.TrimSpace(p)
	if p == "" {
		return false
	}
	info, err := os.Stat(p)
	return err == nil && info.IsDir()
}

func (o *Orchestrator) ensureValidWorkspacePath(requested string) (string, bool) {
	req := strings.TrimSpace(requested)
	if req == GeneralWorkspaceKey {
		return o.generalWorkspaceDir(), false
	}
	if req != "" && isExistingDir(req) {
		return req, false
	}
	fallback := strings.TrimSpace(o.defaultWorkspace)
	if fallback == "" || !isExistingDir(fallback) {
		fallback = o.generalWorkspaceDir()
	}
	return fallback, req != "" && filepath.Clean(req) != filepath.Clean(fallback)
}

func (o *Orchestrator) resolveWorkspacePath(requested string) string {
	resolved, _ := o.ensureValidWorkspacePath(requested)
	return resolved
}

// persistAgentLocked writes the full AgentRecord (including normalized ProfileJSON) to SQLite.
// Caller must hold o.mu.
func (o *Orchestrator) persistAgentLocked(a *AgentRecord) {
	if o.store == nil || a == nil {
		return
	}
	trustedJSON := "[]"
	if len(a.TrustedRelayTargets) > 0 {
		if b, err := json.Marshal(normalizeTrustedRelayTargets(a.ID, a.TrustedRelayTargets)); err == nil {
			trustedJSON = string(b)
		}
	}
	_ = o.store.SaveAgent(storage.AgentRow{
		ID:                      a.ID,
		Name:                    a.Name,
		Role:                    a.Role,
		Engine:                  string(a.Engine),
		WorkspacePath:           a.WorkspacePath,
		PermissionMode:          string(a.PermissionMode),
		Status:                  a.Status,
		ProfileJSON:             protocol.MarshalAgentProfile(a.Profile),
		TrustedRelayTargetsJSON: trustedJSON,
		IsPlatformAdmin:         a.IsPlatformAdmin,
	})
}

func (o *Orchestrator) CreateAgent(name, role string, engine protocol.EngineID, workspacePath ...string) *AgentRecord {
	reqWS := ""
	if len(workspacePath) > 0 {
		reqWS = workspacePath[0]
	}
	return o.CreateAgentWithProfile(name, role, engine, reqWS, nil)
}

type CreateAgentOptions struct {
	Name           string
	Role           string
	Engine         protocol.EngineID
	WorkspacePath  string
	PermissionMode protocol.PermissionMode
	Profile        *protocol.AgentProfile
	Greeting       string
	SilentAutoHire bool
	Source         string
}

func (o *Orchestrator) CreateAgentWithProfile(name, role string, engine protocol.EngineID, workspacePath string, profile *protocol.AgentProfile) *AgentRecord {
	return o.CreateAgentWithOptions(CreateAgentOptions{
		Name:          name,
		Role:          role,
		Engine:        engine,
		WorkspacePath: workspacePath,
		Profile:       profile,
	})
}

func (o *Orchestrator) CreateAgentWithOptions(opts CreateAgentOptions) *AgentRecord {
	name := strings.TrimSpace(opts.Name)
	role := strings.TrimSpace(opts.Role)
	engine := opts.Engine
	ws := o.resolveWorkspacePath(opts.WorkspacePath)
	wsID := o.lookupWorkspaceID(ws)
	if engine == "" && o.store != nil {
		if wsRow := o.resolveWorkspaceRowForThread("", ws); wsRow != nil && strings.TrimSpace(wsRow.DefaultEngine) != "" {
			engine = protocol.EngineID(strings.TrimSpace(wsRow.DefaultEngine))
		}
	}
	normProfile := protocol.NormalizeAgentProfile(opts.Profile)
	greeting := strings.TrimSpace(opts.Greeting)
	if greeting != "" {
		if runes := []rune(greeting); len(runes) > genesis.MaxGreetingRunes {
			greeting = strings.TrimSpace(string(runes[:genesis.MaxGreetingRunes]))
		}
	}

	o.mu.Lock()
	id := fmt.Sprintf("a_%d", time.Now().UnixNano())
	for _, exists := o.agents[id]; exists; _, exists = o.agents[id] {
		id = fmt.Sprintf("a_%d_%d", time.Now().UnixNano(), o.seq.Add(1))
	}
	if name == "" {
		name = "新助手"
	}
	if engine == "" {
		if best := o.pickBestReadyEngineLocked(); best != "" {
			engine = best
		} else {
			for _, candidate := range []protocol.EngineID{protocol.EngineClaude, protocol.EngineCodex, protocol.EngineAntigravity} {
				if _, ok := o.drivers[candidate]; ok {
					engine = candidate
					break
				}
			}
			if engine == "" {
				for _, candidate := range o.customOrder {
					if _, ok := o.drivers[candidate]; ok {
						engine = candidate
						break
					}
				}
			}
			if engine == "" {
				engine = protocol.EngineAntigravity
			}
		}
	}
	permMode := opts.PermissionMode
	switch permMode {
	case protocol.PermissionAuto, protocol.PermissionAsk, protocol.PermissionReadOnly:
	default:
		permMode = protocol.PermissionAuto
	}
	a := &AgentRecord{
		ID:             id,
		Name:           name,
		Role:           role,
		Engine:         engine,
		WorkspacePath:  ws,
		PermissionMode: permMode,
		Status:         "idle",
		Profile:        normProfile,
	}
	o.agents[id] = a
	wsLabel := ws
	if storage.IsPseudoWorkspace("", ws) {
		wsLabel = "通用工作区（免项目绑定，全局记忆与技能已联通）"
	}
	welcomeText := greeting
	if welcomeText == "" {
		welcomeText = fmt.Sprintf("你好，我是%s（AI 引擎：%s）。随时可在底部切换其他引擎接力，并按需检索全部跨端历史会话。工作目录：%s", name, o.engineDisplayNameLocked(engine), wsLabel)
	}
	welcome := MessageRecord{From: id, Engine: engine, Text: welcomeText, TS: time.Now().UnixMilli()}
	t := &ThreadRecord{
		ID: "dm-" + id, Type: "dm", Name: name, AgentID: id,
		WorkspaceID: wsID, WorkspacePath: ws, NativeRefs: map[string]string{}, SyncedCounts: map[string]int{},
		Messages: []MessageRecord{welcome},
	}
	o.threads[t.ID] = t
	o.persistAgentLocked(a)
	_ = o.store.SaveThread(storage.ThreadRow{ID: t.ID, Type: t.Type, Name: t.Name, AgentID: t.AgentID, WorkspaceID: t.WorkspaceID, WorkspacePath: t.WorkspacePath, NativeRefs: t.NativeRefs, SyncedCounts: t.SyncedCounts})
	_ = o.store.AppendMessage(storage.MessageRow{ThreadID: t.ID, From: welcome.From, Engine: string(welcome.Engine), Text: welcome.Text, TS: welcome.TS})
	agentSnap := *a
	agentSnap.Profile = protocol.CloneAgentProfile(a.Profile)
	threadSnap := *t
	isGit := isGitRepoDir(t.WorkspacePath)
	threadSnap.IsGitRepo = &isGit
	o.mu.Unlock()
	if !opts.SilentAutoHire {
		body := map[string]any{"agent": &agentSnap, "thread": &threadSnap}
		if strings.TrimSpace(opts.Source) != "" {
			body["source"] = strings.TrimSpace(opts.Source)
		}
		o.sendEnv("agent.created", t.ID, a.ID, body)
	}
	return a
}

type CreateGroupOptions struct {
	Name          string
	Members       []string
	LeadID        string
	WorkspacePath string
	Source        string
}

func (o *Orchestrator) CreateGroup(name string, members []string, leadID string, workspacePath ...string) *ThreadRecord {
	ws := ""
	if len(workspacePath) > 0 {
		ws = workspacePath[0]
	}
	return o.CreateGroupWithOptions(CreateGroupOptions{
		Name:          name,
		Members:       members,
		LeadID:        leadID,
		WorkspacePath: ws,
	})
}

func (o *Orchestrator) CreateGroupWithOptions(opts CreateGroupOptions) *ThreadRecord {
	name := opts.Name
	members := opts.Members
	leadID := opts.LeadID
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
		if strings.TrimSpace(opts.Source) != "platform_admin" {
			o.emitGroupCreateFailed("insufficient_members", "至少需要 2 位有效团队成员才能创建群聊。")
		}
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
	if strings.TrimSpace(opts.WorkspacePath) != "" {
		ws = strings.TrimSpace(opts.WorkspacePath)
	} else if leadAgent, ok := o.agents[leadID]; ok && leadAgent.WorkspacePath != "" {
		ws = leadAgent.WorkspacePath
	}
	ws, _ = o.ensureValidWorkspacePath(ws)
	wsID := o.lookupWorkspaceID(ws)

	id := fmt.Sprintf("g_%d", time.Now().UnixNano())
	for _, exists := o.threads[id]; exists; _, exists = o.threads[id] {
		id = fmt.Sprintf("g_%d_%d", time.Now().UnixNano(), o.seq.Add(1))
	}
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
		SyncedCounts:  map[string]int{},
		Messages:      []MessageRecord{sysMsg},
	}
	o.threads[id] = t
	o.persistThreadLocked(t)
	_ = o.store.AppendMessage(storage.MessageRow{ThreadID: t.ID, From: sysMsg.From, Text: sysMsg.Text, TS: sysMsg.TS})
	threadSnap := *t
	threadSnap.Workflow = protocol.CloneWorkflowState(t.Workflow)
	isGit := isGitRepoDir(t.WorkspacePath)
	threadSnap.IsGitRepo = &isGit
	o.mu.Unlock()
	body := map[string]any{"thread": &threadSnap}
	if strings.TrimSpace(opts.Source) != "" {
		body["source"] = strings.TrimSpace(opts.Source)
	}
	o.sendEnv("group.created", t.ID, "", body)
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
				sysMsg := MessageRecord{From: "system", Text: fmt.Sprintf("%s 加入了群聊，已共享之前的上下文与项目文档。", a.Name), TS: time.Now().UnixMilli()}
				t.Messages = append(t.Messages, sysMsg)
				_ = o.store.AppendMessage(storage.MessageRow{ThreadID: t.ID, From: sysMsg.From, Text: sysMsg.Text, TS: sysMsg.TS})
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
			if o.agentHealth != nil {
				delete(o.agentHealth, threadID+":"+agentID)
			}
			if o.needsRescue != nil {
				delete(o.needsRescue, threadID+":"+agentID)
			}
			if a, exists := o.agents[agentID]; exists {
				sysMsg := MessageRecord{From: "system", Text: fmt.Sprintf("%s 已移出群聊。", a.Name), TS: time.Now().UnixMilli()}
				t.Messages = append(t.Messages, sysMsg)
				_ = o.store.AppendMessage(storage.MessageRow{ThreadID: t.ID, From: sysMsg.From, Text: sysMsg.Text, TS: sysMsg.TS})
			}
		}
	case "setLead":
		for _, m := range t.Members {
			if m == agentID {
				t.LeadAgentID = agentID
				if a, exists := o.agents[agentID]; exists {
					sysMsg := MessageRecord{From: "system", Text: fmt.Sprintf("%s 成为新组长。", a.Name), TS: time.Now().UnixMilli()}
					t.Messages = append(t.Messages, sysMsg)
					_ = o.store.AppendMessage(storage.MessageRow{ThreadID: t.ID, From: sysMsg.From, Text: sysMsg.Text, TS: sysMsg.TS})
				}
				break
			}
		}
	case "rename":
		newName := strings.TrimSpace(agentID)
		if newName != "" {
			t.Name = newName
		}
	}
	o.persistThreadLocked(t)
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
	o.persistAgentLocked(a)
	for k, as := range o.sessions {
		if strings.HasSuffix(k, ":"+agentID) {
			_ = as.sess.Close()
			delete(o.sessions, k)
		}
	}
	agentSnap := *a
	agentSnap.Profile = protocol.CloneAgentProfile(a.Profile)
	o.mu.Unlock()
	o.sendEnv("agent.updated", "dm-"+agentID, agentID, map[string]any{"agent": &agentSnap})
	return nil
}

// SetAgentPermission switches an agent between auto-execute, manual approval, and read-only modes.
func (o *Orchestrator) SetAgentPermission(agentID string, mode protocol.PermissionMode) error {
	switch mode {
	case protocol.PermissionAuto, protocol.PermissionAsk, protocol.PermissionReadOnly:
	default:
		mode = protocol.PermissionAuto
	}
	o.mu.Lock()
	a, ok := o.agents[agentID]
	if !ok {
		o.mu.Unlock()
		return fmt.Errorf("agent %s not found", agentID)
	}
	a.PermissionMode = mode
	o.persistAgentLocked(a)
	for k, as := range o.sessions {
		if strings.HasSuffix(k, ":"+agentID) {
			_ = as.sess.Close()
			delete(o.sessions, k)
		}
	}
	agentSnap := *a
	agentSnap.Profile = protocol.CloneAgentProfile(a.Profile)
	o.mu.Unlock()
	o.sendEnv("agent.updated", "dm-"+agentID, agentID, map[string]any{"agent": &agentSnap})
	return nil
}

// SetAgentWorkspace updates an agent and its DM thread to operate inside a different project folder.
func (o *Orchestrator) SetAgentWorkspace(agentID, wsPath string) error {
	wsPath = strings.TrimSpace(wsPath)
	if wsPath == "" {
		return nil
	}
	if wsPath == GeneralWorkspaceKey {
		wsPath = o.generalWorkspaceDir()
	}
	wsID := o.lookupWorkspaceID(wsPath)
	o.mu.Lock()
	a, ok := o.agents[agentID]
	if !ok {
		o.mu.Unlock()
		return fmt.Errorf("agent %s not found", agentID)
	}
	a.WorkspacePath = wsPath
	o.persistAgentLocked(a)
	if th, ok := o.threads["dm-"+agentID]; ok {
		th.WorkspacePath = wsPath
		th.WorkspaceID = wsID
		o.persistThreadLocked(th)
	}
	for k, as := range o.sessions {
		if strings.HasSuffix(k, ":"+agentID) {
			_ = as.sess.Close()
			delete(o.sessions, k)
		}
	}
	agentSnap := *a
	agentSnap.Profile = protocol.CloneAgentProfile(a.Profile)
	o.mu.Unlock()
	o.sendEnv("agent.updated", "dm-"+agentID, agentID, map[string]any{"agent": &agentSnap})
	return nil
}

// UpdateAgentProfile updates an agent's display name, role, and optional structured capability profile without resetting its history.
func (o *Orchestrator) UpdateAgentProfile(agentID, name, role string, profile *protocol.AgentProfile, profilePresent bool) error {
	return o.UpdateAgentProfileWithOptions(agentID, name, role, profile, profilePresent, nil, false)
}

// UpdateAgentProfileWithOptions updates an agent's display name, role, structured capability profile,
// and optional trusted relay partner whitelist without resetting its history.
func (o *Orchestrator) UpdateAgentProfileWithOptions(agentID, name, role string, profile *protocol.AgentProfile, profilePresent bool, trustedRelayTargets []string, trustedPresent bool) error {
	name = strings.TrimSpace(name)
	role = strings.TrimSpace(role)
	if name == "" && role == "" && !profilePresent && !trustedPresent {
		return nil
	}
	o.mu.Lock()
	a, ok := o.agents[agentID]
	if !ok {
		o.mu.Unlock()
		return fmt.Errorf("agent %s not found", agentID)
	}
	if name != "" {
		a.Name = name
	}
	if role != "" {
		a.Role = role
	}
	profileChanged := false
	if profilePresent {
		nextProfile := protocol.NormalizeAgentProfile(profile)
		if !protocol.AgentProfilesEqual(a.Profile, nextProfile) {
			a.Profile = nextProfile
			profileChanged = true
		}
	}
	if trustedPresent {
		a.TrustedRelayTargets = normalizeTrustedRelayTargets(agentID, trustedRelayTargets)
	}
	o.persistAgentLocked(a)
	if th, ok := o.threads["dm-"+agentID]; ok && name != "" {
		th.Name = name
		o.persistThreadLocked(th)
	}
	if profileChanged && a.Status != "working" && a.Status != "waiting" {
		for k, as := range o.sessions {
			if strings.HasSuffix(k, ":"+agentID) {
				_ = as.sess.Close()
				delete(o.sessions, k)
			}
		}
	}
	agentSnap := *a
	agentSnap.Profile = protocol.CloneAgentProfile(a.Profile)
	agentSnap.TrustedRelayTargets = append([]string(nil), a.TrustedRelayTargets...)
	o.mu.Unlock()
	o.sendEnv("agent.updated", "dm-"+agentID, agentID, map[string]any{"agent": &agentSnap})
	return nil
}

// DeleteAgent removes an agent, its DM thread, and removes it from any group memberships.
func (o *Orchestrator) DeleteAgent(ctx context.Context, agentID string) error {
	if strings.TrimSpace(agentID) == "" {
		return nil
	}
	o.mu.Lock()
	if _, ok := o.agents[agentID]; !ok {
		o.mu.Unlock()
		return fmt.Errorf("agent %s not found", agentID)
	}
	dmID := "dm-" + agentID
	if cancel, ok := o.turnCancels[dmID]; ok {
		cancel()
		delete(o.turnCancels, dmID)
	}
	for k, as := range o.sessions {
		if strings.HasSuffix(k, ":"+agentID) {
			_ = as.sess.Close()
			delete(o.sessions, k)
		}
	}
	canceledAdminPerms := o.cancelAdminPendingPermsForAgentLocked(agentID)
	delete(o.agents, agentID)
	delete(o.threads, dmID)
	delete(o.threadHealth, dmID)
	for k := range o.agentHealth {
		if strings.HasSuffix(k, ":"+agentID) || strings.HasPrefix(k, dmID+":") {
			delete(o.agentHealth, k)
		}
	}
	_ = o.store.DeleteThread(dmID)
	_ = o.store.DeleteAgent(agentID)
	for _, th := range o.threads {
		if th.Type != "group" {
			continue
		}
		changed := false
		filtered := make([]string, 0, len(th.Members))
		for _, m := range th.Members {
			if m == agentID {
				changed = true
				continue
			}
			filtered = append(filtered, m)
		}
		if changed {
			th.Members = filtered
			if th.LeadAgentID == agentID {
				if len(filtered) > 0 {
					th.LeadAgentID = filtered[0]
				} else {
					th.LeadAgentID = ""
				}
			}
			o.persistThreadLocked(th)
		}
	}
	o.mu.Unlock()
	for _, p := range canceledAdminPerms {
		select {
		case p.Ch <- adminApprovalDecision{Allow: false, Interrupted: true, Reason: "revoked"}:
		default:
		}
	}
	o.sendEnv("agent.deleted", dmID, agentID, map[string]any{"agentId": agentID})
	o.handleSync(ctx)
	return nil
}

// DeleteGroup dissolves a group thread and closes any active sessions belonging to it.
func (o *Orchestrator) DeleteGroup(ctx context.Context, threadID string) error {
	if strings.TrimSpace(threadID) == "" {
		return nil
	}
	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok || th.Type != "group" {
		o.mu.Unlock()
		return fmt.Errorf("group %s not found", threadID)
	}
	if cancel, ok := o.turnCancels[threadID]; ok {
		cancel()
		delete(o.turnCancels, threadID)
	}
	o.ClearThreadQueue(threadID)
	for k, as := range o.sessions {
		if strings.HasPrefix(k, threadID+":") {
			_ = as.sess.Close()
			delete(o.sessions, k)
		}
	}
	delete(o.threads, threadID)
	delete(o.threadHealth, threadID)
	for k := range o.agentHealth {
		if strings.HasPrefix(k, threadID+":") {
			delete(o.agentHealth, k)
		}
	}
	_ = o.store.DeleteThread(threadID)
	o.mu.Unlock()
	o.sendEnv("group.deleted", threadID, "", map[string]any{"threadId": threadID})
	o.handleSync(ctx)
	return nil
}

// ClearThread resets a thread's message history and native engine bindings to start a fresh topic.
func (o *Orchestrator) ClearThread(ctx context.Context, threadID string) error {
	if strings.TrimSpace(threadID) == "" {
		return nil
	}
	o.mu.Lock()
	th, ok := o.threads[threadID]
	if !ok {
		o.mu.Unlock()
		return fmt.Errorf("thread %s not found", threadID)
	}
	if cancel, ok := o.turnCancels[threadID]; ok {
		cancel()
		delete(o.turnCancels, threadID)
	}
	o.ClearThreadQueue(threadID)
	var evictedSessions []driver.EngineSession
	for k, as := range o.sessions {
		if strings.HasPrefix(k, threadID+":") {
			if as != nil && as.sess != nil {
				evictedSessions = append(evictedSessions, as.sess)
			}
			delete(o.sessions, k)
		}
	}
	for k := range o.needsRescue {
		if strings.HasPrefix(k, threadID+":") {
			delete(o.needsRescue, k)
		}
	}
	for k := range o.agentHealth {
		if strings.HasPrefix(k, threadID+":") {
			delete(o.agentHealth, k)
		}
	}
	delete(o.threadHealth, threadID)
	sysMsg := MessageRecord{From: "system", Text: "对话记录已清空，开启全新话题。", TS: time.Now().UnixMilli()}
	th.Messages = []MessageRecord{sysMsg}
	th.NativeRefs = map[string]string{}
	th.SyncedCounts = map[string]int{}
	clearedCheckpoint := th.RelayCheckpoint != nil
	th.RelayCheckpoint = nil
	if th.Workflow != nil {
		o.workflowRunGen[threadID]++
		delete(o.workflowTurnUpdates, threadID)
		resetWorkflowToIdle(th.Workflow)
	}
	_ = o.store.ClearThreadMessages(threadID)
	_ = o.store.ClearThreadMemory(threadID, true)
	if cfg, err := o.store.GetThreadMemoryConfig(threadID); err == nil {
		cfg.LastHandoffMsgCount = 1
		cfg.LastHeartbeatMsgCount = 0
		_ = o.store.SaveThreadMemoryConfig(cfg)
	}
	o.persistThreadLocked(th)
	_ = o.store.AppendMessage(storage.MessageRow{ThreadID: th.ID, From: sysMsg.From, Text: sysMsg.Text, TS: sysMsg.TS})
	o.mu.Unlock()
	for _, sess := range evictedSessions {
		_ = sess.Close()
	}
	if clearedCheckpoint {
		o.broadcastRelayCheckpointUpdated(threadID, nil)
	}
	defAgent, defEngine, _, _ := o.resolveDefaultThreadAgent(threadID)
	o.recordContextUsage(threadID, defAgent, defEngine, 0, defaultContextWindowTokens, true)
	o.broadcastMemoryState(threadID)
	o.sendEnv("thread.cleared", threadID, "", map[string]any{"threadId": threadID})
	o.handleSync(ctx)
	return nil
}

// InterruptThread interrupts any running engine turn(s) and cancels pending group relay hops for threadID.
func (o *Orchestrator) InterruptThread(ctx context.Context, threadID string) {
	if strings.TrimSpace(threadID) == "" {
		return
	}
	var toInterrupt []driver.EngineSession
	var affectedAgents []string
	interruptedSessions := map[driver.EngineSession]struct{}{}
	otherActiveSessions := map[driver.EngineSession]struct{}{}
	affectedSet := map[string]struct{}{}
	o.mu.Lock()
	clearedCheckpoint := o.clearRelayCheckpointLocked(o.threads[threadID])
	if cancel, ok := o.turnCancels[threadID]; ok {
		cancel()
		delete(o.turnCancels, threadID)
	}
	for k, as := range o.sessions {
		if strings.HasPrefix(k, threadID+":") {
			toInterrupt = append(toInterrupt, as.sess)
			interruptedSessions[as.sess] = struct{}{}
			aid := strings.TrimPrefix(k, threadID+":")
			affectedAgents = append(affectedAgents, aid)
			affectedSet[aid] = struct{}{}
		} else if as != nil && as.sess != nil {
			otherActiveSessions[as.sess] = struct{}{}
		}
	}
	if len(affectedAgents) == 0 {
		if th, ok := o.threads[threadID]; ok {
			if th.AgentID != "" {
				affectedAgents = append(affectedAgents, th.AgentID)
				affectedSet[th.AgentID] = struct{}{}
			}
			for _, m := range th.Members {
				if a, ok := o.agents[m]; ok && a.Status != "idle" {
					affectedAgents = append(affectedAgents, m)
					affectedSet[m] = struct{}{}
				}
			}
		}
	}
	for reqID, sess := range o.permIndex {
		_, matchSess := interruptedSessions[sess]
		_, matchAgent := affectedSet[o.permAgentIndex[reqID]]
		_, inOtherThread := otherActiveSessions[sess]
		if matchSess || (matchAgent && !inOtherThread) {
			delete(o.permIndex, reqID)
			delete(o.permAgentIndex, reqID)
		}
	}
	for reqID, aid := range o.permAgentIndex {
		if _, exists := o.permIndex[reqID]; exists {
			continue
		}
		if _, matchAgent := affectedSet[aid]; matchAgent {
			delete(o.permAgentIndex, reqID)
		}
	}
	var canceledRelays []*pendingRelayApproval
	for reqID, pending := range o.relayPendingPerms {
		if pending.CallerThreadID == threadID {
			canceledRelays = append(canceledRelays, pending)
			delete(o.relayPendingPerms, reqID)
			if _, seen := affectedSet[pending.CallerAgentID]; !seen && pending.CallerAgentID != "" {
				affectedSet[pending.CallerAgentID] = struct{}{}
				affectedAgents = append(affectedAgents, pending.CallerAgentID)
			}
		}
	}
	canceledAdminPerms := o.cancelAdminPendingPermsForThreadLocked(threadID)
	for _, pending := range canceledAdminPerms {
		if _, seen := affectedSet[pending.CallerAgentID]; !seen && pending.CallerAgentID != "" {
			affectedSet[pending.CallerAgentID] = struct{}{}
			affectedAgents = append(affectedAgents, pending.CallerAgentID)
		}
	}
	// Cross-thread safe status update: only mark an affected agent "idle" if it has NO active
	// turns or pending permissions in any OTHER thread.
	for aid := range affectedSet {
		a, ok := o.agents[aid]
		if !ok || a == nil {
			continue
		}
		inThisThread := 0
		if a.activeByThread != nil {
			inThisThread = a.activeByThread[threadID]
		}
		otherActive := a.activeTurnCount - inThisThread
		otherPerm := o.hasPendingPermForAgentLocked(aid, threadID)
		if otherPerm {
			a.Status = "waiting"
		} else if otherActive > 0 {
			a.Status = "working"
		} else {
			a.Status = "idle"
		}
	}
	o.mu.Unlock()

	if clearedCheckpoint {
		o.broadcastRelayCheckpointUpdated(threadID, nil)
	}

	for _, pending := range canceledRelays {
		select {
		case pending.Ch <- relayApprovalDecision{Allow: false, Interrupted: true}:
		default:
		}
	}
	for _, pending := range canceledAdminPerms {
		select {
		case pending.Ch <- adminApprovalDecision{Allow: false, Interrupted: true, Reason: "interrupted"}:
		default:
		}
	}

	ic, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	for _, sess := range toInterrupt {
		_ = sess.Interrupt(ic)
	}
	for _, aid := range affectedAgents {
		o.sendEnv("agent.event", threadID, aid, map[string]any{
			"kind":   "turn.completed",
			"status": "interrupted",
		})
	}
}

func (o *Orchestrator) AnswerPermission(ctx context.Context, requestID string, allow bool) error {
	return o.AnswerPermissionWithOptions(ctx, requestID, allow, false)
}

func (o *Orchestrator) AnswerPermissionWithOptions(ctx context.Context, requestID string, allow bool, trustTarget bool) error {
	o.mu.Lock()
	if pending, isAdmin := o.adminPendingPerms[requestID]; isAdmin && pending != nil {
		if pending.Answered {
			o.mu.Unlock()
			return nil
		}
		pending.Answered = true
		delete(o.adminPendingPerms, requestID)
		if pending.CallerAgentID != "" {
			o.recomputeAgentStatusLocked(pending.CallerAgentID)
		}
		o.mu.Unlock()
		select {
		case pending.Ch <- adminApprovalDecision{Allow: allow}:
		default:
		}
		return nil
	}
	if pending, isRelay := o.relayPendingPerms[requestID]; isRelay && pending != nil {
		delete(o.relayPendingPerms, requestID)
		if pending.CallerAgentID != "" {
			o.recomputeAgentStatusLocked(pending.CallerAgentID)
		}
		effectiveTrust := trustTarget && !pending.SenderReadonly
		o.mu.Unlock()
		select {
		case pending.Ch <- relayApprovalDecision{Allow: allow, TrustTarget: effectiveTrust}:
		default:
		}
		return nil
	}
	sess, ok := o.permIndex[requestID]
	aid := o.permAgentIndex[requestID]
	if ok {
		delete(o.permIndex, requestID)
		delete(o.permAgentIndex, requestID)
		if aid != "" {
			o.recomputeAgentStatusLocked(aid)
		}
	}
	o.mu.Unlock()
	if !ok {
		return fmt.Errorf("permission request %s not found", requestID)
	}
	return sess.AnswerPermission(ctx, requestID, allow)
}

func (o *Orchestrator) appendMessage(threadID string, msg MessageRecord) {
	attJSON := "[]"
	if len(msg.Attachments) > 0 {
		if b, err := json.Marshal(msg.Attachments); err == nil {
			attJSON = string(b)
		}
	}
	citJSON := "[]"
	if len(msg.Citations) > 0 {
		if b, err := json.Marshal(msg.Citations); err == nil {
			citJSON = string(b)
		}
	}
	relayMetaJSON := ""
	if msg.RelayMeta != nil {
		if b, err := json.Marshal(msg.RelayMeta); err == nil {
			relayMetaJSON = string(b)
		}
	}
	relayReceiptsJSON := "[]"
	if len(msg.RelayReceipts) > 0 {
		if b, err := json.Marshal(msg.RelayReceipts); err == nil {
			relayReceiptsJSON = string(b)
		}
	}
	adminReceiptsJSON := "[]"
	if len(msg.AdminReceipts) > 0 {
		if b, err := json.Marshal(msg.AdminReceipts); err == nil {
			adminReceiptsJSON = string(b)
		}
	}
	workflowMetaJSON := protocol.MarshalMessageWorkflowMeta(msg.WorkflowMeta)
	var refSeq int
	var wsID string
	o.mu.Lock()
	if t, ok := o.threads[threadID]; ok {
		t.Messages = append(t.Messages, msg)
		refSeq = len(t.Messages)
		wsID = t.WorkspaceID
	}
	_ = o.store.AppendMessage(storage.MessageRow{
		ThreadID: threadID, From: msg.From, Engine: string(msg.Engine), Text: msg.Text, Steps: msg.Steps,
		AttachmentsJSON: attJSON, CitationsJSON: citJSON,
		RelayMetaJSON: relayMetaJSON, RelayReceiptsJSON: relayReceiptsJSON, AdminReceiptsJSON: adminReceiptsJSON,
		WorkflowMetaJSON: workflowMetaJSON, TS: msg.TS,
	})
	o.mu.Unlock()
	o.MarkSyncDirty()
	p := filepath.Join(o.dataDir, "threads", threadID+".jsonl")
	if f, err := os.OpenFile(p, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600); err == nil {
		if b, err := json.Marshal(msg); err == nil {
			_, _ = f.Write(append(b, '\n'))
		}
		_ = f.Close()
	}
	if msg.From == "user" && o.store != nil {
		if o.extractMemoryFromUserMessage(threadID, wsID, msg.Text, refSeq) > 0 {
			o.broadcastMemoryState(threadID)
		}
	}
}

func (o *Orchestrator) buildCapabilityPrimer(agentID string) string {
	var sb strings.Builder
	sb.WriteString("## MuseDesk Global Session Engine (On-Demand Memory MCP)\n")
	if o.store != nil {
		if stats, err := o.store.ArchiveSummary(); err == nil && stats.SessionCount > 0 {
			sb.WriteString(fmt.Sprintf("You have local MCP tools (`musedesk_search_sessions`, `musedesk_read_session`, `musedesk_search_docs`) indexing %d historical sessions across Claude Code, Codex, Antigravity, and MuseDesk threads.\n", stats.SessionCount))
		} else {
			sb.WriteString("You have local MCP tools (`musedesk_search_sessions`, `musedesk_read_session`, `musedesk_search_docs`) covering all local sessions and shared docs.\n")
		}
	}
	sb.WriteString("Rules: Do NOT load unrelated history. Only when the user refers to earlier work, another engine's conversation, or cross-session context, call `musedesk_search_sessions` first and read only the 1-3 most relevant sessions via `musedesk_read_session`.\n")
	sb.WriteString("Cross-Thread Collaboration: You also have `musedesk_list_targets` and `musedesk_send_message` to notify or hand off work to other local assistants/groups when requested. Default to `mode: \"notify\"`; use `mode: \"handoff\"` only for formal task delegation, and never send courtesy ping-pong replies back to a `notify` message.\n")
	if o.IsAgentPlatformAdmin(agentID) {
		sb.WriteString("Platform Secretary Control Plane: You are explicitly authorized as the Platform Secretary for this local account. Call `musedesk_admin_list_resources` first to check existing workspaces, employees, groups, official/private skills, and ready engines, then batch team setup requests into one `musedesk_admin_apply_plan` call so the Owner confirms once. Never attempt privilege escalation, destructive deletions, or cross-account access.\n")
	}
	if o.skills != nil {
		if cat := o.skills.BuildSmartSkillCatalogForAgent(agentID); cat != "" {
			sb.WriteString("\n")
			sb.WriteString(cat)
			sb.WriteString("\n")
		}
	}
	return strings.TrimSpace(sb.String())
}

func (o *Orchestrator) buildMCPServers(threadID, agentID string) []driver.MCPServerConfig {
	exe, err := os.Executable()
	if err != nil || exe == "" {
		return nil
	}
	// Skip spawning test binaries as MCP subprocesses during `go test`
	if strings.HasSuffix(filepath.Base(exe), ".test") {
		return nil
	}
	args := []string{"mcp-memory", "--data-dir", o.dataDir}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		args = append(args, "--home-dir", home)
	}
	if strings.TrimSpace(agentID) != "" {
		args = append(args, "--caller-agent", agentID)
	}
	if strings.TrimSpace(threadID) != "" {
		args = append(args, "--caller-thread", threadID)
	}
	env := map[string]string{}
	if strings.TrimSpace(agentID) != "" {
		env["MUSEDESK_CALLER_AGENT_ID"] = agentID
	}
	if strings.TrimSpace(threadID) != "" {
		env["MUSEDESK_CALLER_THREAD_ID"] = threadID
	}
	if netType, addr, token, ok := o.IPCInfo(); ok {
		env["MUSEDESK_IPC_NETWORK"] = netType
		env["MUSEDESK_IPC_ADDR"] = addr
		env["MUSEDESK_IPC_TOKEN"] = token
	}
	return []driver.MCPServerConfig{{
		Name:    "musedesk",
		Command: exe,
		Args:    args,
		Env:     env,
	}}
}

func (o *Orchestrator) buildExtraDirs(agentID string) []string {
	dirs := []string{o.attachmentsDir()}
	if o.skills != nil {
		if o.skills.OfficialSkillsDir() != "" {
			dirs = append(dirs, o.skills.OfficialSkillsDir())
		}
		if o.skills.SharedDir() != "" {
			dirs = append(dirs, o.skills.SharedDir())
		}
		if agentID != "" {
			if adir, err := o.skills.AgentSkillsDir(agentID); err == nil {
				if st, serr := os.Stat(adir); serr == nil && st.IsDir() {
					dirs = append(dirs, adir)
				}
			}
		}
	}
	return dirs
}

// BuildDeltaSyncContext returns ONLY the thread messages added since an engine's last
// synced watermark (for mid-chat engine switching CC -> Codex -> CC or group chat relay).
func (o *Orchestrator) BuildDeltaSyncContext(threadID string, fromIdx, toIdx int) string {
	o.mu.Lock()
	t, ok := o.threads[threadID]
	if !ok || fromIdx < 0 || toIdx <= fromIdx || fromIdx >= len(t.Messages) {
		o.mu.Unlock()
		return ""
	}
	if toIdx > len(t.Messages) {
		toIdx = len(t.Messages)
	}
	slice := make([]MessageRecord, toIdx-fromIdx)
	copy(slice, t.Messages[fromIdx:toIdx])
	wsPath := t.WorkspacePath
	names := map[string]string{}
	for id, a := range o.agents {
		names[id] = a.Name
	}
	o.mu.Unlock()

	var lines []string
	for _, m := range slice {
		if m.From == "system" || strings.TrimSpace(m.Text) == "" {
			continue
		}
		who := resolveSenderName(m.From, names)
		if m.From == "relay" && m.RelayMeta != nil {
			kindLabel := "同步通知"
			if m.RelayMeta.Mode == protocol.RelayModeHandoff {
				kindLabel = "正式转交"
			}
			who = fmt.Sprintf("来自「%s」的%s（受用户委托）", m.RelayMeta.FromAgentName, kindLabel)
		} else if m.From != "user" && m.Engine != "" {
			who = fmt.Sprintf("%s (%s)", who, engineDisplayCN(string(m.Engine)))
		}
		lines = append(lines, fmt.Sprintf("- [%s]: %s", who, truncateRunes(strings.TrimSpace(m.Text), 1400)))
	}
	if len(lines) == 0 {
		return ""
	}
	var sb strings.Builder
	sb.WriteString("<musedesk_sync_delta>\n")
	sb.WriteString("Messages exchanged in this shared thread since your last turn (cross-engine / group handoff):\n")
	sb.WriteString(strings.Join(lines, "\n"))
	if wsPath != "" && !storage.IsPseudoWorkspace("", wsPath) {
		gctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		diff, err := workspace.InspectDiff(gctx, wsPath)
		cancel()
		if err == nil && diff != nil && len(diff.ChangedFiles) > 0 {
			limit := len(diff.ChangedFiles)
			if limit > 12 {
				limit = 12
			}
			sb.WriteString("\nCurrent modified files in workspace: " + strings.Join(diff.ChangedFiles[:limit], ", "))
		}
	}
	sb.WriteString("\n</musedesk_sync_delta>")
	return sb.String()
}

// BuildBootstrapContext assembles the Anti-Amnesia Golden Handoff Bootstrap context
// when handing off across engines, rotating context epochs, or inviting agents to groups.
func (o *Orchestrator) BuildBootstrapContext(threadID string) string {
	return o.BuildAntiAmnesiaContext(threadID, "")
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
	o.HandleUserMessageWithOptions(ctx, threadID, text, SendOptions{})
}

func (o *Orchestrator) getThreadTurnMutex(threadID string) *sync.Mutex {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.threadTurnMu == nil {
		o.threadTurnMu = map[string]*sync.Mutex{}
	}
	m, ok := o.threadTurnMu[threadID]
	if !ok {
		m = &sync.Mutex{}
		o.threadTurnMu[threadID] = m
	}
	return m
}

func (o *Orchestrator) HandleUserMessageWithOptions(ctx context.Context, threadID, text string, opts SendOptions) {
	// Serialize turns strictly per thread (FIFO) so concurrent user follow-ups never
	// race on the same EngineSession event channel, never fuse two turns into one bubble,
	// and always persist [User1 -> Agent1 -> User2 -> Agent2] in exact order.
	thMu := o.getThreadTurnMutex(threadID)
	thMu.Lock()
	defer thMu.Unlock()

	o.mu.Lock()
	clearedCP := o.clearRelayCheckpointLocked(o.threads[threadID])
	o.mu.Unlock()
	if clearedCP {
		o.broadcastRelayCheckpointUpdated(threadID, nil)
	}

	savedAtts, promptAtts := o.persistIncomingAttachments(opts.Attachments)
	displayText := strings.TrimSpace(text)
	if displayText == "" && len(savedAtts) > 0 {
		displayText = "请查看我发送的截图/附件并处理。"
	}
	o.appendMessage(threadID, MessageRecord{
		From:        "user",
		Text:        displayText,
		Attachments: savedAtts,
		TS:          time.Now().UnixMilli(),
	})
	recipients := o.ResolveRecipients(threadID, displayText)
	turnCtx, cancel := context.WithCancel(ctx)
	cancelGen := o.setTurnCancel(threadID, cancel)
	defer func() {
		cancel()
		o.clearTurnCancelIfMatch(threadID, cancelGen)
	}()
	o.dispatchChain(turnCtx, threadID, displayText, recipients, 0, promptAtts, opts.CitedSessionIDs)
}

type relayStep struct {
	prompt          string
	agentID         string
	hop             int
	attachments     []driver.PromptAttachment
	citedSessionIDs []string
}

func hasCompletionMarker(replyText string) bool {
	cleaned := fencedCodeBlockRe.ReplaceAllString(replyText, " ")
	cleaned = strings.ReplaceAll(cleaned, "`"+groupCompleteMarker+"`", " ")
	return strings.Contains(cleaned, groupCompleteMarker)
}

func (o *Orchestrator) dispatchChain(ctx context.Context, threadID, prompt string, agentIDs []string, hop int, attachments []driver.PromptAttachment, citedSessionIDs []string) {
	o.dispatchChainWithMeta(ctx, threadID, prompt, agentIDs, hop, attachments, citedSessionIDs, a2aTurnMeta{TriggerMode: "user"})
}

func (o *Orchestrator) dispatchChainWithMeta(ctx context.Context, threadID, prompt string, agentIDs []string, hop int, attachments []driver.PromptAttachment, citedSessionIDs []string, meta a2aTurnMeta) {
	queue := make([]relayStep, 0, len(agentIDs))
	for _, aid := range agentIDs {
		queue = append(queue, relayStep{
			prompt:          prompt,
			agentID:         aid,
			hop:             hop,
			attachments:     attachments,
			citedSessionIDs: citedSessionIDs,
		})
	}
	o.dispatchChainWithCheckpoint(ctx, threadID, queue, 0, -1, nil, meta)
}

func threadSyncKey(threadType, agentID string, engineID protocol.EngineID, accountID ...string) string {
	acctSuffix := ""
	if len(accountID) > 0 && accountID[0] != "" && accountID[0] != DefaultAccountID {
		acctSuffix = ":" + accountID[0]
	}
	if threadType == "group" {
		return agentID + ":" + string(engineID) + acctSuffix
	}
	return string(engineID) + acctSuffix
}

func (o *Orchestrator) runAgentTurn(ctx context.Context, threadID, agentID, prompt string, attachments []driver.PromptAttachment, citedSessionIDs []string) string {
	return o.runAgentTurnWithMeta(ctx, threadID, agentID, prompt, attachments, citedSessionIDs, a2aTurnMeta{TriggerMode: "user"})
}

func (o *Orchestrator) runAgentTurnWithMeta(ctx context.Context, threadID, agentID, prompt string, attachments []driver.PromptAttachment, citedSessionIDs []string, meta a2aTurnMeta) string {
	o.mu.Lock()
	a, ok := o.agents[agentID]
	t := o.threads[threadID]
	if !ok || t == nil {
		o.mu.Unlock()
		return ""
	}
	engineID := a.Engine
	agentName := a.Name
	agentRole := a.Role
	wsPath := t.WorkspacePath
	wsID := t.WorkspaceID
	threadType := t.Type
	curDefaultQuota := o.lastQuotas[engineID]
	o.mu.Unlock()

	if validWS, fellBack := o.ensureValidWorkspacePath(wsPath); fellBack || strings.TrimSpace(wsPath) == "" {
		oldWS := strings.TrimSpace(wsPath)
		wsPath = validWS
		wsID = o.lookupWorkspaceID(wsPath)
		o.mu.Lock()
		if th, exists := o.threads[threadID]; exists && th != nil {
			th.WorkspacePath = wsPath
			th.WorkspaceID = wsID
			o.persistThreadLocked(th)
		}
		if ag, exists := o.agents[agentID]; exists && ag != nil && (strings.TrimSpace(ag.WorkspacePath) == "" || !isExistingDir(ag.WorkspacePath)) {
			ag.WorkspacePath = wsPath
			o.persistAgentLocked(ag)
		}
		o.mu.Unlock()
		if fellBack && oldWS != "" {
			notice := fmt.Sprintf("原工作目录不存在（%s），已自动切换至默认工作区继续执行。", oldWS)
			o.appendMessage(threadID, MessageRecord{From: "system", Text: notice, TS: time.Now().UnixMilli()})
			o.sendEnv("agent.event", threadID, "", map[string]any{"kind": "system.notice", "message": notice})
		}
	}

	activeAcct := defaultProfileFor(engineID)
	if o.accounts != nil && protocol.IsBuiltinEngineID(engineID) {
		if fromAcct, rotatedTo := o.accounts.pickAutoRotateCandidate(engineID, curDefaultQuota); rotatedTo != nil {
			o.evictSessionsForEngine(engineID)
			activeAcct = *rotatedTo
			notice := fmt.Sprintf("🔁 %s「%s」额度已满，已自动轮换至同引擎「%s」继续执行（上下文已无缝衔接）。", engineDisplayCN(string(engineID)), fromAcct.Name, rotatedTo.Name)
			o.appendMessage(threadID, MessageRecord{From: "system", Text: notice, TS: time.Now().UnixMilli()})
			o.sendEnv("agent.event", threadID, "", map[string]any{"kind": "system.notice", "message": notice})
			o.broadcastAccountsState()
		} else {
			activeAcct = o.accounts.activeProfile(engineID)
		}
	}

	o.mu.Lock()
	t = o.threads[threadID]
	syncKey := threadSyncKey(threadType, agentID, engineID, activeAcct.ID)
	prevSynced := 0
	if t != nil && t.SyncedCounts != nil {
		prevSynced = t.SyncedCounts[syncKey]
	}
	// Prior message count before the current user/relay trigger turn
	priorCount := 0
	if t != nil {
		priorCount = len(t.Messages) - 1
	}
	if priorCount < 0 {
		priorCount = 0
	}
	o.beginAgentTurnLocked(agentID, threadID)
	o.mu.Unlock()

	turnReleased := false
	defer func() {
		if turnReleased {
			return
		}
		turnReleased = true
		o.mu.Lock()
		o.endAgentTurnLocked(agentID, threadID)
		o.mu.Unlock()
	}()

	o.mu.Lock()
	drv, ok := o.drivers[engineID]
	supportsTools := o.driverSupportsToolsLocked(engineID)
	agentPerm := protocol.PermissionAuto
	if a, aok := o.agents[agentID]; aok && a.PermissionMode != "" {
		agentPerm = a.PermissionMode
	}
	o.mu.Unlock()
	if !ok {
		errMsg := "当前助手绑定的引擎已移除或停用，请先在右上角管理模型与引擎中重新配置，或切换其他可用引擎。"
		o.recordWorkflowTurnError(threadID, errMsg)
		o.sendEnv("agent.event", threadID, agentID, map[string]any{
			"kind":    "error",
			"code":    "driver_missing",
			"message": errMsg,
		})
		return ""
	}

	if supportsTools && agentPerm != protocol.PermissionReadOnly && needsWorkspaceWriteLease(wsPath, agentName, agentRole) {
		waitedForLease := false
		leaseCallID := ""
		dirBase := filepath.Base(filepath.Clean(wsPath))
		for {
			if err := o.leases.Acquire(wsPath, agentID); err == nil {
				break
			}
			if !waitedForLease {
				waitedForLease = true
				leaseCallID = fmt.Sprintf("lease_%d", time.Now().UnixNano())
				holder := o.leaseHolderLabel(wsPath)
				summary := fmt.Sprintf("等待「%s」释放目录 %s 的写入租约，避免并发改花文件…", holder, dirBase)
				if holder == "" {
					summary = fmt.Sprintf("等待目录 %s 的写入租约释放，避免并发改花文件…", dirBase)
				}
				o.sendEnv("agent.event", threadID, agentID, map[string]any{
					"kind":    "tool.started",
					"callId":  leaseCallID,
					"name":    "workspace.lease",
					"summary": summary,
				})
			}
			select {
			case <-ctx.Done():
				if waitedForLease {
					o.sendEnv("agent.event", threadID, agentID, map[string]any{
						"kind":    "tool.completed",
						"callId":  leaseCallID,
						"name":    "workspace.lease",
						"summary": fmt.Sprintf("已取消等待目录 %s 的写入租约", dirBase),
						"ok":      false,
					})
				}
				return ""
			case <-time.After(300 * time.Millisecond):
			}
		}
		if waitedForLease {
			o.sendEnv("agent.event", threadID, agentID, map[string]any{
				"kind":    "tool.completed",
				"callId":  leaseCallID,
				"name":    "workspace.lease",
				"summary": fmt.Sprintf("已获取目录 %s 的写入租约", dirBase),
				"ok":      true,
			})
		}
		defer o.leases.Release(wsPath, agentID)
	}

	sess, freshWithBootstrap, releaseSess, err := o.getOrOpenSession(ctx, threadID, agentID, drv, wsPath, syncKey, activeAcct)
	if err != nil {
		o.recordWorkflowTurnError(threadID, err.Error())
		o.sendEnv("agent.event", threadID, agentID, map[string]any{
			"kind": "error", "code": "session_open_failed", "message": err.Error(),
		})
		return ""
	}
	curRelease := releaseSess
	defer func() {
		if curRelease != nil {
			curRelease()
		}
	}()

	// Build final prompt: identity guard (group resumed sessions) + compaction rescue
	// + constraint heartbeat + incremental delta sync + manually cited sessions + attachments.
	var prefixParts []string
	if freshWithBootstrap {
		o.clearCompactionRescue(threadID, agentID)
	} else {
		if threadType == "group" {
			if idHeader := o.buildAgentIdentityHeader(threadID, agentID); idHeader != "" {
				prefixParts = append(prefixParts, idHeader)
			}
		}
		if rescue := o.consumeCompactionRescuePrefix(threadID, agentID); rescue != "" {
			prefixParts = append(prefixParts, rescue)
		}
		if hb := o.buildConstraintHeartbeat(threadID); hb != "" {
			prefixParts = append(prefixParts, hb)
		}
		if prevSynced > 0 && priorCount > prevSynced {
			if delta := o.BuildDeltaSyncContext(threadID, prevSynced, priorCount); delta != "" {
				prefixParts = append(prefixParts, delta)
			}
		}
	}
	var turnCitations []protocol.MemoryCitation
	if len(citedSessionIDs) > 0 {
		citedText, cits := o.buildManualCitations(citedSessionIDs)
		if citedText != "" {
			prefixParts = append(prefixParts, citedText)
		}
		turnCitations = append(turnCitations, cits...)
	}
	if len(attachments) > 0 {
		var attLines []string
		for _, att := range attachments {
			attLines = append(attLines, fmt.Sprintf("- %s (%s): %s", att.Name, att.MimeType, att.Path))
		}
		prefixParts = append(prefixParts, "<attached_files>\nThe user attached the following file(s), saved locally on disk:\n"+strings.Join(attLines, "\n")+"\n</attached_files>")
	}

	finalPrompt := prompt
	if len(prefixParts) > 0 {
		finalPrompt = strings.Join(prefixParts, "\n\n") + "\n\n" + prompt
	}

	if len(turnCitations) > 0 {
		o.sendEnv("agent.event", threadID, agentID, map[string]any{
			"kind":      "memory.retrieved",
			"citations": turnCitations,
		})
	}

	turnStartedAt := time.Now()
	triggerMode := strings.TrimSpace(meta.TriggerMode)
	if triggerMode == "" {
		triggerMode = "user"
	}
	visited := append([]string(nil), meta.VisitedThreads...)
	if threadID != "" && !containsString(visited, threadID) {
		visited = append(visited, threadID)
	}
	turnState := &activeTurnState{
		TurnID:         fmt.Sprintf("aturn_%d_%s", turnStartedAt.UnixNano(), randomHexToken(4)),
		ThreadID:       threadID,
		AgentID:        agentID,
		HopCount:       meta.HopCount,
		CorrelationID:  meta.CorrelationID,
		TriggerMode:    triggerMode,
		VisitedThreads: visited,
	}
	sKey := sessionKey(threadID, agentID)
	o.mu.Lock()
	if o.activeTurns == nil {
		o.activeTurns = map[string]*activeTurnState{}
	}
	o.activeTurns[sKey] = turnState
	o.mu.Unlock()
	defer func() {
		o.mu.Lock()
		if o.activeTurns[sKey] == turnState {
			delete(o.activeTurns, sKey)
		}
		o.mu.Unlock()
	}()

	if err := sess.SendPrompt(ctx, finalPrompt, attachments...); err != nil {
		// If a cached subprocess exited right before sending, evict and retry once on a fresh resumed session.
		if curRelease != nil {
			curRelease()
			curRelease = nil
		}
		o.evictSession(threadID, agentID)
		retrySess, _, retryRelease, rerr := o.getOrOpenSession(ctx, threadID, agentID, drv, wsPath, syncKey, activeAcct)
		if rerr != nil {
			o.recordWorkflowTurnError(threadID, err.Error())
			o.sendEnv("agent.event", threadID, agentID, map[string]any{
				"kind": "error", "code": "send_failed", "message": err.Error(),
			})
			o.sendEnv("agent.event", threadID, agentID, map[string]any{
				"kind":   "turn.completed",
				"status": "failed",
			})
			return ""
		}
		sess = retrySess
		curRelease = retryRelease
		if err2 := sess.SendPrompt(ctx, finalPrompt, attachments...); err2 != nil {
			o.evictSession(threadID, agentID)
			o.recordWorkflowTurnError(threadID, err2.Error())
			o.sendEnv("agent.event", threadID, agentID, map[string]any{
				"kind": "error", "code": "send_failed", "message": err2.Error(),
			})
			o.sendEnv("agent.event", threadID, agentID, map[string]any{
				"kind":   "turn.completed",
				"status": "failed",
			})
			return ""
		}
	}

	var reply strings.Builder
	completedEmitted := false
	compactedThisTurn := false
	seenCitKey := map[string]bool{}
	for _, c := range turnCitations {
		seenCitKey[c.Kind+":"+c.ID] = true
	}
	var turnAttachments []protocol.Attachment
	seenImgSources := map[string]bool{}
	type stepRecord struct {
		ID      string `json:"id"`
		Name    string `json:"name"`
		Summary string `json:"summary"`
		Status  string `json:"status"`
		TS      int64  `json:"ts"`
	}
	var turnSteps []stepRecord
	stepIndex := map[string]int{}
	recordStep := func(callID, name, summary, status string) {
		summary = strings.TrimSpace(summary)
		if summary == "" {
			summary = strings.TrimSpace(name)
		}
		if summary == "" {
			return
		}
		if len(summary) > 360 {
			summary = summary[:360] + "…"
		}
		key := callID
		if key == "" {
			key = fmt.Sprintf("step_%d", len(turnSteps))
		}
		if idx, ok := stepIndex[key]; ok {
			if summary != "" {
				turnSteps[idx].Summary = summary
			}
			turnSteps[idx].Status = status
			return
		}
		stepIndex[key] = len(turnSteps)
		turnSteps = append(turnSteps, stepRecord{
			ID:      key,
			Name:    name,
			Summary: summary,
			Status:  status,
			TS:      time.Now().UnixMilli(),
		})
	}
	registerOutgoingAttachments := func(rawAtts []protocol.Attachment) {
		var liveBatch []protocol.Attachment
		for _, a := range rawAtts {
			key := a.Path
			if key == "" {
				key = a.PreviewURL
			}
			if key != "" && seenImgSources[key] {
				continue
			}
			meta, preview := o.persistOutgoingImageAttachment(a.Path, a.Name, a.MimeType, a.PreviewURL, len(turnAttachments))
			if meta == nil {
				continue
			}
			if key != "" {
				seenImgSources[key] = true
			}
			turnAttachments = append(turnAttachments, *meta)
			liveItem := *meta
			if preview != "" {
				liveItem.PreviewURL = preview
			}
			liveBatch = append(liveBatch, liveItem)
		}
		if len(liveBatch) > 0 {
			o.sendEnv("agent.event", threadID, agentID, map[string]any{
				"kind":        "attachment.added",
				"attachments": liveBatch,
			})
		}
	}

	o.mu.Lock()
	if o.liveTurns == nil {
		o.liveTurns = map[string]*liveTurnSnapshot{}
	}
	liveSnap := &liveTurnSnapshot{
		ThreadID:  threadID,
		AgentID:   agentID,
		Engine:    engineID,
		StartedAt: turnStartedAt.UnixMilli(),
	}
	o.liveTurns[threadID] = liveSnap
	o.mu.Unlock()
	defer func() {
		o.mu.Lock()
		if o.liveTurns[threadID] == liveSnap {
			delete(o.liveTurns, threadID)
		}
		o.mu.Unlock()
	}()

	evCh := sess.Events()
	sawRealUsage := false
	activeTurnID := ""
	canceledByCtx := false
eventLoop:
	for {
		var ev protocol.AgentEvent
		var ok bool
		select {
		case <-ctx.Done():
			canceledByCtx = true
			break eventLoop
		case ev, ok = <-evCh:
			if !ok {
				break eventLoop
			}
		}
		if ev.Kind == "turn.started" && ev.TurnID != "" {
			activeTurnID = ev.TurnID
		}
		if ev.Kind == "turn.completed" && activeTurnID != "" && ev.TurnID != "" && ev.TurnID != activeTurnID {
			// Ignore late turn.completed belonging to a previously canceled turn.
			continue
		}
		if ev.Kind == "usage.updated" || ev.ContextTokens > 0 {
			if ev.ContextTokens > 0 {
				sawRealUsage = true
				evEng := ev.Engine
				if evEng == "" {
					evEng = engineID
				}
				o.recordContextUsage(threadID, agentID, evEng, ev.ContextTokens, ev.ContextWindow, false)
			}
		}
		if ev.Kind == "context.compacted" || ev.Compacted {
			compactedThisTurn = true
			evEng := ev.Engine
			if evEng == "" {
				evEng = engineID
			}
			o.handleNativeCompaction(threadID, agentID, evEng)
		}
		if ev.Kind == "permission.requested" {
			o.mu.Lock()
			o.permIndex[ev.RequestID] = sess
			if o.permAgentIndex == nil {
				o.permAgentIndex = map[string]string{}
			}
			o.permAgentIndex[ev.RequestID] = agentID
			if a, ok := o.agents[agentID]; ok {
				a.Status = "waiting"
			}
			o.mu.Unlock()
		}
		if ev.Kind == "error" && strings.TrimSpace(ev.Message) != "" {
			o.recordWorkflowTurnError(threadID, strings.TrimSpace(ev.Message))
		}
		if ev.Kind == "system.notice" && strings.TrimSpace(ev.Message) != "" {
			o.appendMessage(threadID, MessageRecord{
				From: "system",
				Text: strings.TrimSpace(ev.Message),
				TS:   time.Now().UnixMilli(),
			})
		}
		if ev.Kind == "message.delta" {
			reply.WriteString(ev.Delta)
			o.mu.Lock()
			liveSnap.Text = reply.String()
			o.mu.Unlock()
		}
		if ev.Kind == "attachment.added" && len(ev.Attachments) > 0 {
			registerOutgoingAttachments(ev.Attachments)
			continue
		}
		// Detect autonomous MCP memory/skill tool calls and emit crisp UI citations
		if ev.Kind == "tool.started" || ev.Kind == "tool.completed" {
			st := "running"
			if ev.Kind == "tool.completed" {
				if ev.OK != nil && !*ev.OK {
					st = "failed"
				} else {
					st = "done"
				}
				refSeq := o.threadMessageCount(threadID)
				if refSeq < 1 {
					refSeq = 1
				}
				if o.extractMemoryFromToolEvent(threadID, wsID, agentID, wsPath, ev, refSeq) {
					o.broadcastMemoryState(threadID)
				}
			}
			recordStep(ev.CallID, ev.Name, ev.Summary, st)
			if rawSteps, err := json.Marshal(turnSteps); err == nil {
				o.mu.Lock()
				liveSnap.Steps = string(rawSteps)
				o.mu.Unlock()
			}
			if cit := detectMCPCitation(ev.Name, ev.Summary); cit != nil {
				k := cit.Kind + ":" + cit.ID
				if !seenCitKey[k] {
					seenCitKey[k] = true
					turnCitations = append(turnCitations, *cit)
					o.mu.Lock()
					liveSnap.Citations = append([]protocol.MemoryCitation(nil), turnCitations...)
					o.mu.Unlock()
					o.sendEnv("agent.event", threadID, agentID, map[string]any{
						"kind":      "memory.retrieved",
						"citations": turnCitations,
					})
				}
			}
		}
		if ev.Kind == "turn.completed" {
			// Auto-discover any local images referenced in the reply or generated by Codex during this turn.
			var discovered []protocol.Attachment
			for _, p := range extractLocalImagePaths(reply.String()) {
				discovered = append(discovered, protocol.Attachment{Path: p, Name: filepath.Base(p), MimeType: imageMimeFromExt(p)})
			}
			if engineID == protocol.EngineCodex {
				for _, p := range discoverRecentCodexImages(sess.NativeID(), turnStartedAt) {
					discovered = append(discovered, protocol.Attachment{Path: p, Name: filepath.Base(p), MimeType: imageMimeFromExt(p)})
				}
			}
			if len(discovered) > 0 {
				registerOutgoingAttachments(discovered)
			}
		}
		bodyBytes, _ := json.Marshal(ev)
		var bodyMap map[string]any
		_ = json.Unmarshal(bodyBytes, &bodyMap)
		o.sendEnv("agent.event", threadID, agentID, bodyMap)

		if ev.Kind == "turn.completed" {
			completedEmitted = true
			break
		}
	}
	if canceledByCtx {
		// Evict the canceled subprocess so any late ACP response or stale turn state
		// cannot poison the next turn; the next turn cleanly resumes via session/load.
		o.evictSession(threadID, agentID)
	}
	if !completedEmitted {
		var discovered []protocol.Attachment
		for _, p := range extractLocalImagePaths(reply.String()) {
			discovered = append(discovered, protocol.Attachment{Path: p, Name: filepath.Base(p), MimeType: imageMimeFromExt(p)})
		}
		if engineID == protocol.EngineCodex {
			for _, p := range discoverRecentCodexImages(sess.NativeID(), turnStartedAt) {
				discovered = append(discovered, protocol.Attachment{Path: p, Name: filepath.Base(p), MimeType: imageMimeFromExt(p)})
			}
		}
		if len(discovered) > 0 {
			registerOutgoingAttachments(discovered)
		}
		endStatus := "completed"
		if canceledByCtx {
			endStatus = "interrupted"
		}
		o.sendEnv("agent.event", threadID, agentID, map[string]any{
			"kind":   "turn.completed",
			"status": endStatus,
		})
	}

	finalText := strings.TrimSpace(reply.String())
	stepsJSON := ""
	if len(turnSteps) > 0 {
		for i := range turnSteps {
			if turnSteps[i].Status == "running" {
				turnSteps[i].Status = "done"
			}
		}
		if rawSteps, err := json.Marshal(turnSteps); err == nil {
			stepsJSON = string(rawSteps)
		}
	}
	o.mu.Lock()
	var turnReceipts []protocol.RelayReceipt
	if len(turnState.Receipts) > 0 {
		turnReceipts = append([]protocol.RelayReceipt(nil), turnState.Receipts...)
	}
	var turnAdminReceipts []protocol.AdminReceipt
	if len(turnState.AdminReceipts) > 0 {
		turnAdminReceipts = append([]protocol.AdminReceipt(nil), turnState.AdminReceipts...)
	}
	o.mu.Unlock()

	if finalText != "" || len(turnAttachments) > 0 || len(turnReceipts) > 0 || len(turnAdminReceipts) > 0 {
		o.appendMessage(threadID, MessageRecord{
			From:          agentID,
			Engine:        engineID,
			Text:          finalText,
			Steps:         stepsJSON,
			Attachments:   turnAttachments,
			Citations:     turnCitations,
			RelayReceipts: turnReceipts,
			AdminReceipts: turnAdminReceipts,
			TS:            time.Now().UnixMilli(),
		})
		o.emitCachedQuotas()
		o.broadcastAccountsState()
	}

	// Persist native session ID AND updated per-engine sync watermark
	nid := sess.NativeID()
	o.mu.Lock()
	if th, ok := o.threads[threadID]; ok {
		if th.NativeRefs == nil {
			th.NativeRefs = map[string]string{}
		}
		if th.SyncedCounts == nil {
			th.SyncedCounts = map[string]int{}
		}
		if nid != "" {
			th.NativeRefs[syncKey] = nid
		}
		th.SyncedCounts[syncKey] = len(th.Messages)
		o.persistThreadLocked(th)
	}
	o.mu.Unlock()

	if diff, err := workspace.InspectDiff(ctx, wsPath); err == nil && diff != nil {
		n := len(diff.ChangedFiles)
		o.sendEnv("agent.event", threadID, agentID, map[string]any{
			"kind": "files.changed", "changedFiles": n,
		})
	}

	// Update estimated context health when driver did not report exact token usage,
	// broadcast fresh working memory state, and run auto safe-point handoff check.
	if !sawRealUsage {
		o.estimateContextUsage(threadID, agentID, engineID)
	}
	o.broadcastMemoryState(threadID)
	if !compactedThisTurn && ctx.Err() == nil {
		o.maybeAutoHandoffAtSafePoint(ctx, threadID, agentID)
	}
	return finalText
}

func (o *Orchestrator) evictSession(threadID, agentID string) {
	key := threadID + ":" + agentID
	var toClose driver.EngineSession
	o.mu.Lock()
	if cur, ok := o.sessions[key]; ok {
		if cur != nil {
			toClose = cur.sess
		}
		delete(o.sessions, key)
	}
	o.mu.Unlock()
	if toClose != nil {
		_ = toClose.Close()
	}
}

func (o *Orchestrator) makeSessionReleaseFn(entry *activeSession) func() {
	var once sync.Once
	return func() {
		once.Do(func() {
			if entry == nil {
				return
			}
			o.mu.Lock()
			if entry.inFlight > 0 {
				entry.inFlight--
			}
			entry.lastUsedAt = time.Now()
			o.mu.Unlock()
		})
	}
}

func (o *Orchestrator) getOrOpenSession(ctx context.Context, threadID, agentID string, drv driver.EngineDriver, wsPath, syncKey string, acct AccountProfile) (driver.EngineSession, bool, func(), error) {
	key := threadID + ":" + agentID
	var staleSess driver.EngineSession
	o.mu.Lock()
	if cur, ok := o.sessions[key]; ok && cur != nil && cur.engine == drv.ID() && cur.accountID == acct.ID && cur.sess != nil && cur.sess.Alive() {
		cur.inFlight++
		cur.lastUsedAt = time.Now()
		sess := cur.sess
		o.mu.Unlock()
		return sess, false, o.makeSessionReleaseFn(cur), nil
	}
	if cur, ok := o.sessions[key]; ok {
		if cur != nil {
			staleSess = cur.sess
		}
		delete(o.sessions, key)
	}
	resumeID := ""
	if th, ok := o.threads[threadID]; ok && th.NativeRefs != nil {
		resumeID = th.NativeRefs[syncKey]
		if resumeID == "" && th.Type == "dm" && (acct.ID == "" || acct.ID == DefaultAccountID) {
			resumeID = th.NativeRefs[string(drv.ID())]
		}
	}
	permMode := protocol.PermissionAuto
	if a, ok := o.agents[agentID]; ok && a.PermissionMode != "" {
		permMode = a.PermissionMode
	}
	o.mu.Unlock()

	if staleSess != nil {
		_ = staleSess.Close()
	}

	skillsDir := ""
	var skillListFn driver.SkillListFunc
	var skillReadFn driver.SkillReadFunc
	if o.skills != nil {
		skillsDir = o.skills.SharedDir()
		aid := agentID
		hub := o.skills
		skillListFn = func() string {
			list := hub.ListForAgent(aid)
			var lines []string
			for _, sk := range list {
				if !sk.Enabled {
					continue
				}
				label := sk.Name
				if sk.DisplayName != "" {
					label = fmt.Sprintf("%s (%s)", sk.Name, sk.DisplayName)
				}
				if sk.Description != "" {
					lines = append(lines, fmt.Sprintf("- %s [%s]: %s", label, sk.Source, sk.Description))
				} else {
					lines = append(lines, fmt.Sprintf("- %s [%s]", label, sk.Source))
				}
			}
			if len(lines) == 0 {
				return "No installed skills found."
			}
			return fmt.Sprintf("Installed skills (%d):\n%s", len(lines), strings.Join(lines, "\n"))
		}
		skillReadFn = func(name string) (string, error) {
			content, _, _, rerr := hub.ReadSkillContentForAgent(aid, name)
			if rerr != nil {
				return "", rerr
			}
			return fmt.Sprintf("# Skill: %s\n\n%s", name, content), nil
		}
	}
	envOv, isolatedSrv := envOverridesForProfile(acct)
	var allowedRoots []string
	var gitAuthorName, gitAuthorEmail string
	if wsRow := o.resolveWorkspaceRowForThread(threadID, wsPath); wsRow != nil {
		allowedRoots = append([]string(nil), wsRow.AllowedRoots...)
		gitAuthorName = strings.TrimSpace(wsRow.GitAuthorName)
		gitAuthorEmail = strings.TrimSpace(wsRow.GitAuthorEmail)
		if gitAuthorName != "" || gitAuthorEmail != "" {
			if envOv == nil {
				envOv = map[string]string{}
			}
			if gitAuthorName != "" {
				envOv["GIT_AUTHOR_NAME"] = gitAuthorName
				envOv["GIT_COMMITTER_NAME"] = gitAuthorName
			}
			if gitAuthorEmail != "" {
				envOv["GIT_AUTHOR_EMAIL"] = gitAuthorEmail
				envOv["GIT_COMMITTER_EMAIL"] = gitAuthorEmail
			}
		}
	}
	var workflowUpdateFn driver.WorkflowUpdateFunc
	if o.isWorkflowThread(threadID) {
		workflowUpdateFn = o.apiWorkflowUpdate(threadID, agentID)
	}
	sess, err := drv.OpenSession(ctx, driver.SessionOptions{
		WorkspacePath:      wsPath,
		ResumeID:           resumeID,
		BootstrapCtx:       o.BuildAntiAmnesiaContext(threadID, agentID),
		SystemAppend:       o.buildCapabilityPrimer(agentID),
		SkillsDir:          skillsDir,
		SkillList:          skillListFn,
		SkillRead:          skillReadFn,
		AttachmentsDir:     o.attachmentsDir(),
		ExtraDirs:          o.buildExtraDirs(agentID),
		AllowedRoots:       allowedRoots,
		GitAuthorName:      gitAuthorName,
		GitAuthorEmail:     gitAuthorEmail,
		MCPServers:         o.buildMCPServers(threadID, agentID),
		Permission:         permMode,
		EnvOverrides:       envOv,
		IsolatedServer:     isolatedSrv,
		MemorySearch:       o.apiMemorySearchForThread(threadID),
		RelayListTargets:   o.apiRelayListTargets(threadID, agentID),
		RelaySendMessage:   o.apiRelaySendMessage(threadID, agentID),
		WorkflowUpdate:     workflowUpdateFn,
		AdminAuthorized:    o.apiAdminAuthorized(agentID),
		AdminListResources: o.apiAdminListResources(agentID),
		AdminApplyPlan:     o.apiAdminApplyPlan(threadID, agentID),
	})
	if err != nil {
		return nil, false, nil, err
	}
	now := time.Now()
	entry := &activeSession{
		threadID:   threadID,
		agentID:    agentID,
		engine:     drv.ID(),
		accountID:  acct.ID,
		sess:       sess,
		inFlight:   1,
		lastUsedAt: now,
	}
	var replacedSess driver.EngineSession
	o.mu.Lock()
	if prev, ok := o.sessions[key]; ok && prev != nil {
		replacedSess = prev.sess
	}
	o.sessions[key] = entry
	if nid := sess.NativeID(); nid != "" {
		if th, ok := o.threads[threadID]; ok {
			if th.NativeRefs == nil {
				th.NativeRefs = map[string]string{}
			}
			th.NativeRefs[syncKey] = nid
			o.persistThreadLocked(th)
		}
	}
	o.mu.Unlock()
	if replacedSess != nil && replacedSess != sess {
		_ = replacedSess.Close()
	}
	// If resumeID was empty, the driver will inject BootstrapCtx on the first SendPrompt.
	return sess, resumeID == "", o.makeSessionReleaseFn(entry), nil
}

func parseSendOptions(body map[string]any) SendOptions {
	var opts SendOptions
	if rawAtts, ok := body["attachments"].([]any); ok {
		for _, item := range rawAtts {
			m, ok := item.(map[string]any)
			if !ok {
				continue
			}
			name, _ := m["name"].(string)
			mime, _ := m["mimeType"].(string)
			b64, _ := m["dataBase64"].(string)
			if b64 == "" {
				continue
			}
			if idx := strings.Index(b64, ","); idx >= 0 && strings.HasPrefix(b64[:idx], "data:") {
				b64 = b64[idx+1:]
			}
			opts.Attachments = append(opts.Attachments, IncomingAttachment{
				Name:       strings.TrimSpace(name),
				MimeType:   strings.TrimSpace(mime),
				DataBase64: b64,
			})
			if len(opts.Attachments) >= maxAttachmentsCount {
				break
			}
		}
	}
	if rawCites, ok := body["citedSessionIds"].([]any); ok {
		for _, item := range rawCites {
			if s, ok := item.(string); ok && strings.TrimSpace(s) != "" {
				opts.CitedSessionIDs = append(opts.CitedSessionIDs, strings.TrimSpace(s))
			}
		}
	}
	if rawCID, ok := body["clientMsgId"].(string); ok {
		opts.ClientMsgID = sanitizeClientMsgID(rawCID)
	}
	return opts
}

func (o *Orchestrator) persistIncomingAttachments(in []IncomingAttachment) ([]protocol.Attachment, []driver.PromptAttachment) {
	if len(in) == 0 {
		return nil, nil
	}
	dir := o.attachmentsDir()
	var meta []protocol.Attachment
	var promptAtts []driver.PromptAttachment
	for idx, a := range in {
		raw, err := base64.StdEncoding.DecodeString(a.DataBase64)
		if err != nil || len(raw) == 0 || len(raw) > maxAttachmentBytes {
			continue
		}
		mime := a.MimeType
		if mime == "" {
			mime = "image/png"
		}
		name := sanitizeAttachmentName(a.Name, mime, idx)
		id := fmt.Sprintf("att_%d_%d", time.Now().UnixNano(), idx)
		fullPath := filepath.Join(dir, id+"-"+name)
		if err := os.WriteFile(fullPath, raw, 0o600); err != nil {
			continue
		}
		meta = append(meta, protocol.Attachment{
			ID:       id,
			Name:     name,
			MimeType: mime,
			Path:     fullPath,
			Size:     int64(len(raw)),
		})
		promptAtts = append(promptAtts, driver.PromptAttachment{
			ID:         id,
			Name:       name,
			MimeType:   mime,
			Path:       fullPath,
			Size:       int64(len(raw)),
			DataBase64: a.DataBase64,
		})
	}
	return meta, promptAtts
}

func sanitizeAttachmentName(name, mime string, idx int) string {
	base := filepath.Base(strings.TrimSpace(name))
	var out strings.Builder
	for _, r := range base {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '.' || r == '-' || r == '_' {
			out.WriteRune(r)
		}
	}
	clean := strings.Trim(out.String(), ".-_")
	if clean == "" {
		ext := ".bin"
		switch strings.ToLower(mime) {
		case "image/png":
			ext = ".png"
		case "image/jpeg", "image/jpg":
			ext = ".jpg"
		case "image/webp":
			ext = ".webp"
		case "image/gif":
			ext = ".gif"
		case "application/pdf":
			ext = ".pdf"
		case "text/plain", "text/markdown":
			ext = ".txt"
		}
		clean = fmt.Sprintf("attachment-%d%s", idx+1, ext)
	}
	return clean
}

func (o *Orchestrator) handleAttachmentRead(attachmentID string) {
	if !isSafeAttachmentID(attachmentID) {
		o.sendEnv("attachment.read.result", "", "", map[string]any{
			"ok":           false,
			"attachmentId": attachmentID,
			"error":        "无效的附件编号",
		})
		return
	}
	dir := o.attachmentsDir()
	entries, err := os.ReadDir(dir)
	if err != nil {
		o.sendEnv("attachment.read.result", "", "", map[string]any{
			"ok":           false,
			"attachmentId": attachmentID,
			"error":        "附件目录不可读",
		})
		return
	}
	prefix := attachmentID + "-"
	var matchedPath, matchedName string
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		if strings.HasPrefix(e.Name(), prefix) {
			matchedPath = filepath.Join(dir, e.Name())
			matchedName = strings.TrimPrefix(e.Name(), prefix)
			break
		}
	}
	if matchedPath == "" {
		o.sendEnv("attachment.read.result", "", "", map[string]any{
			"ok":           false,
			"attachmentId": attachmentID,
			"error":        "附件不存在或已被清理",
		})
		return
	}
	info, err := os.Stat(matchedPath)
	if err != nil || info.IsDir() || info.Size() <= 0 || info.Size() > maxAttachmentBytes {
		o.sendEnv("attachment.read.result", "", "", map[string]any{
			"ok":           false,
			"attachmentId": attachmentID,
			"error":        "附件过大或不可读取",
		})
		return
	}
	raw, err := os.ReadFile(matchedPath)
	if err != nil {
		o.sendEnv("attachment.read.result", "", "", map[string]any{
			"ok":           false,
			"attachmentId": attachmentID,
			"error":        "读取附件失败",
		})
		return
	}
	mime := fileMimeFromExt(matchedName)
	dataURL := "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(raw)
	body := map[string]any{
		"ok":           true,
		"attachmentId": attachmentID,
		"name":         matchedName,
		"mimeType":     mime,
		"size":         int64(len(raw)),
		"dataUrl":      dataURL,
	}
	if localImageMime(matchedName) == "" && isPreviewableTextExt(filepath.Ext(matchedName)) && len(raw) <= maxInlineTextBytes {
		body["isText"] = true
		body["textContent"] = string(raw)
	}
	o.sendEnv("attachment.read.result", "", "", body)
}

func isSafeAttachmentID(id string) bool {
	if !strings.HasPrefix(id, "att_") || len(id) < 8 || len(id) > 80 {
		return false
	}
	for _, r := range id {
		if !((r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_' || r == '-') {
			return false
		}
	}
	return true
}

func imageMimeFromExt(p string) string {
	switch strings.ToLower(filepath.Ext(p)) {
	case ".png":
		return "image/png"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".webp":
		return "image/webp"
	case ".gif":
		return "image/gif"
	case ".svg":
		return "image/svg+xml"
	default:
		return ""
	}
}

func (o *Orchestrator) persistOutgoingImageAttachment(srcPath, name, mime, inlineDataURL string, idx int) (*protocol.Attachment, string) {
	var raw []byte
	var err error
	if srcPath != "" {
		info, stErr := os.Stat(srcPath)
		if stErr != nil || info.IsDir() || info.Size() <= 0 || info.Size() > maxAttachmentBytes {
			return nil, ""
		}
		raw, err = os.ReadFile(srcPath)
		if err != nil || len(raw) == 0 {
			return nil, ""
		}
		if mime == "" {
			mime = imageMimeFromExt(srcPath)
		}
		if name == "" {
			name = filepath.Base(srcPath)
		}
	} else if inlineDataURL != "" {
		b64 := inlineDataURL
		if comma := strings.Index(inlineDataURL, ","); comma >= 0 && strings.HasPrefix(inlineDataURL, "data:") {
			header := inlineDataURL[5:comma]
			if semi := strings.Index(header, ";"); semi > 0 && mime == "" {
				mime = header[:semi]
			}
			b64 = inlineDataURL[comma+1:]
		}
		raw, err = base64.StdEncoding.DecodeString(b64)
		if err != nil || len(raw) == 0 || len(raw) > maxAttachmentBytes {
			return nil, ""
		}
	} else {
		return nil, ""
	}
	if mime == "" {
		mime = "image/png"
	}
	if !strings.HasPrefix(strings.ToLower(mime), "image/") {
		return nil, ""
	}
	cleanName := sanitizeAttachmentName(name, mime, idx)
	id := fmt.Sprintf("att_%d_%d", time.Now().UnixNano(), idx)
	fullPath := filepath.Join(o.attachmentsDir(), id+"-"+cleanName)
	if err := os.WriteFile(fullPath, raw, 0o600); err != nil {
		return nil, ""
	}
	meta := &protocol.Attachment{
		ID:       id,
		Name:     cleanName,
		MimeType: mime,
		Path:     fullPath,
		Size:     int64(len(raw)),
	}
	preview := ""
	if len(raw) <= maxInlinePreviewBytes {
		preview = "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(raw)
	}
	return meta, preview
}

var (
	reMarkdownFileImg = regexp.MustCompile(`!?\[[^\]]*\]\((file://)?(/[^)\s]+?\.(?:png|jpe?g|webp|gif))\)`)
	rePlainAbsImgPath = regexp.MustCompile(`(?:^|[\s` + "`" + `"'(])(/[^)\s` + "`" + `"']+\.(?:png|jpe?g|webp|gif))`)
)

func extractLocalImagePaths(text string) []string {
	if text == "" {
		return nil
	}
	seen := map[string]bool{}
	var out []string
	add := func(p string) {
		p = strings.TrimSpace(p)
		if p == "" || seen[p] {
			return
		}
		if st, err := os.Stat(p); err == nil && !st.IsDir() && st.Size() > 0 && st.Size() <= maxAttachmentBytes {
			seen[p] = true
			out = append(out, p)
		}
	}
	for _, m := range reMarkdownFileImg.FindAllStringSubmatch(text, -1) {
		if len(m) >= 3 {
			add(m[2])
		}
	}
	for _, m := range rePlainAbsImgPath.FindAllStringSubmatch(text, -1) {
		if len(m) >= 2 {
			add(m[1])
		}
	}
	return out
}

func discoverRecentCodexImages(nativeThreadID string, since time.Time) []string {
	if strings.TrimSpace(nativeThreadID) == "" {
		return nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return nil
	}
	dir := filepath.Join(home, ".codex", "generated_images", nativeThreadID)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	cutoff := since.Add(-3 * time.Second)
	var out []string
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		if imageMimeFromExt(e.Name()) == "" {
			continue
		}
		info, err := e.Info()
		if err != nil || info.ModTime().Before(cutoff) || info.Size() <= 0 || info.Size() > maxAttachmentBytes {
			continue
		}
		out = append(out, filepath.Join(dir, e.Name()))
	}
	return out
}

func (o *Orchestrator) buildManualCitations(sessionIDs []string) (string, []protocol.MemoryCitation) {
	if o.store == nil || len(sessionIDs) == 0 {
		return "", nil
	}
	var sb strings.Builder
	var cits []protocol.MemoryCitation
	for _, sid := range sessionIDs {
		if sess, err := o.store.GetImportedSession(sid); err == nil && sess != nil {
			cits = append(cits, protocol.MemoryCitation{
				Kind:    "session",
				ID:      sess.ID,
				Title:   sess.Title,
				Engine:  sess.SourceEngine,
				Summary: sess.WorkspaceName,
			})
			sb.WriteString(fmt.Sprintf("### Cited Session: %s (%s)\n", sess.Title, engineDisplayCN(sess.SourceEngine)))
			if o.harvester != nil {
				if msgs, rerr := o.harvester.ReadSessionMessages(sess, 10); rerr == nil {
					for _, m := range msgs {
						sb.WriteString(fmt.Sprintf("- [%s]: %s\n", m.From, truncateRunes(strings.TrimSpace(m.Text), 500)))
					}
				}
			}
			sb.WriteString("\n")
		} else if th, msgs, err := o.store.GetThreadWithMessages(sid, 10); err == nil && th != nil {
			title := th.Name
			if title == "" {
				title = th.ID
			}
			cits = append(cits, protocol.MemoryCitation{
				Kind:   "session",
				ID:     th.ID,
				Title:  title,
				Engine: "musedesk",
			})
			sb.WriteString(fmt.Sprintf("### Cited MuseDesk Thread: %s\n", title))
			for _, m := range msgs {
				if m.From == "system" {
					continue
				}
				sb.WriteString(fmt.Sprintf("- [%s]: %s\n", m.From, truncateRunes(strings.TrimSpace(m.Text), 500)))
			}
			sb.WriteString("\n")
		}
	}
	if len(cits) == 0 {
		return "", nil
	}
	return "<cited_sessions>\nThe user explicitly referenced these historical session(s) for this turn:\n\n" + strings.TrimSpace(sb.String()) + "\n</cited_sessions>", cits
}

func (o *Orchestrator) apiMemorySearch(_ context.Context, query string, limit int) (string, error) {
	if o.store == nil {
		return "Local memory index is unavailable.", nil
	}
	q := strings.TrimSpace(query)
	if q == "" {
		return "Query is required.", nil
	}
	if limit <= 0 || limit > 20 {
		limit = 6
	}
	var sb strings.Builder
	hits, err := o.store.SearchGlobalSessions(q, "", "all", limit)
	if err == nil && len(hits) > 0 {
		sb.WriteString(fmt.Sprintf("## Historical Sessions (%d)\n", len(hits)))
		for _, h := range hits {
			ws := h.WorkspaceName
			if ws == "" {
				ws = filepath.Base(h.WorkspacePath)
			}
			sb.WriteString(fmt.Sprintf("- [%s · %s] %s (%s): %s\n",
				h.Kind, engineDisplayCN(h.Engine), truncateRunes(h.Title, 80), ws, truncateRunes(strings.TrimSpace(h.Preview), 200)))
		}
	}
	docs, err := o.store.ListSharedDocs("all", q)
	if err == nil && len(docs) > 0 {
		if len(docs) > limit {
			docs = docs[:limit]
		}
		if sb.Len() > 0 {
			sb.WriteByte('\n')
		}
		sb.WriteString(fmt.Sprintf("## Shared Documents (%d)\n", len(docs)))
		for _, d := range docs {
			sb.WriteString(fmt.Sprintf("- [doc · %s] %s (%s): %s\n",
				d.SourceEngine, truncateRunes(d.Title, 80), d.SourcePath, truncateRunes(strings.TrimSpace(d.Summary), 200)))
		}
	}
	if sb.Len() == 0 {
		return fmt.Sprintf("No matching historical sessions or shared documents found for %q.", q), nil
	}
	return strings.TrimSpace(sb.String()), nil
}

func detectMCPCitation(name, summary string) *protocol.MemoryCitation {
	normName := strings.ToLower(strings.TrimSpace(name))
	if normName == "skill_read" {
		lowSum := strings.ToLower(strings.TrimSpace(summary))
		if lowSum == "skill_read · list" || strings.HasSuffix(lowSum, "· list") {
			return nil
		}
		skillName := ""
		if idx := strings.Index(summary, "·"); idx >= 0 {
			skillName = strings.TrimSpace(summary[idx+len("·"):])
		}
		if skillName != "" && !strings.EqualFold(skillName, "list") {
			return &protocol.MemoryCitation{
				Kind:    "skill",
				ID:      "skill:" + skillName,
				Title:   "已加载 Skill：" + skillName,
				Summary: summary,
			}
		}
		return &protocol.MemoryCitation{Kind: "skill", ID: "auto_skill", Title: "已自动调用全局 Skill", Summary: summary}
	}
	if normName == "memory_search" {
		return &protocol.MemoryCitation{
			Kind:    "session",
			ID:      "auto_memory_search",
			Title:   "已检索跨端历史与共享文档",
			Summary: summary,
		}
	}

	low := strings.ToLower(name + " " + summary)
	switch {
	case strings.Contains(low, "musedesk_read_skill"):
		return &protocol.MemoryCitation{Kind: "skill", ID: "auto_skill", Title: "已自动调用全局 Skill", Summary: summary}
	case strings.Contains(low, "musedesk_read_session"):
		return &protocol.MemoryCitation{Kind: "session", ID: "auto_session", Title: "已按需查阅跨端历史会话", Summary: summary}
	case strings.Contains(low, "musedesk_search_sessions"):
		return &protocol.MemoryCitation{Kind: "session", ID: "auto_search", Title: "已检索全局会话索引", Summary: summary}
	case strings.Contains(low, "musedesk_read_turn"):
		return &protocol.MemoryCitation{Kind: "session", ID: "auto_read_turn", Title: "已按需回查原始对话轮次", Summary: summary}
	case strings.Contains(low, "musedesk_get_working_memory"):
		return &protocol.MemoryCitation{Kind: "doc", ID: "auto_working_memory", Title: "已查阅结构化工作记忆账本", Summary: summary}
	case strings.Contains(low, "musedesk_search_docs"):
		return &protocol.MemoryCitation{Kind: "doc", ID: "auto_doc", Title: "已检索共享文档与附件", Summary: summary}
	default:
		return nil
	}
}

func engineDisplayCN(eng string) string {
	switch eng {
	case "claude":
		return "Claude Code"
	case "codex":
		return "Codex"
	case "antigravity":
		return "Antigravity"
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

// needsWorkspaceWriteLease decides whether an agent turn should acquire an
// exclusive write lease for wsPath. Shared general/pseudo workspaces (such as
// ~/.musedesk/general or ~/Documents/Codex) and strictly read-only advisory
// roles (code reviewers, researchers) are exempted so unrelated groups and
// read-only reviewers can work in parallel without blocking each other.
func needsWorkspaceWriteLease(wsPath, agentName, agentRole string) bool {
	trimmed := strings.TrimSpace(wsPath)
	if trimmed == "" || storage.IsPseudoWorkspace("", trimmed) {
		return false
	}
	combined := strings.ToLower(strings.TrimSpace(agentName + " " + agentRole))
	for _, kw := range []string{
		"代码审查", "审查助手", "code review", "reviewer",
		"调研", "research",
		"产品经理", "product manager",
		"ui ux", "ui/ux",
		"测试验收",
	} {
		if strings.Contains(combined, kw) {
			return false
		}
	}
	return true
}

func (o *Orchestrator) leaseHolderLabel(wsPath string) string {
	if o.leases == nil {
		return ""
	}
	holderID := o.leases.Holder(wsPath)
	if holderID == "" {
		return ""
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	if a, ok := o.agents[holderID]; ok && strings.TrimSpace(a.Name) != "" {
		return a.Name
	}
	return holderID
}
