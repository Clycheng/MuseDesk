package orchestrator

import (
	"context"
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
	RelayMaxTurns    int                       `json:"relayMaxTurns,omitempty"`
	RelayCheckpoint  *protocol.RelayCheckpoint `json:"relayCheckpoint"`
	RunMode          string                    `json:"runMode,omitempty"`
	RunStatus        string                    `json:"runStatus,omitempty"`
	RunPausedReason  string                    `json:"runPausedReason,omitempty"`
	RunHasSideEffect bool                      `json:"runHasSideEffect,omitempty"`
	HistoryTruncated bool                      `json:"historyTruncated,omitempty"`
	TotalMessages    int                       `json:"totalMessages,omitempty"`
	Messages         []MessageRecord           `json:"messages"`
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
	bgWG              sync.WaitGroup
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
	auto                   autonomousState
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
		startedAt:              time.Now(),
		recentErrors:           diagnostics.NewErrorRing(diagnostics.MaxRecentErrors),
		auto:                   newAutonomousState(),
		emit:                   emit,
	}
	o.mu.Lock()
	o.loadCustomEnginesLocked()
	o.mu.Unlock()
	o.restoreFromDB()
	o.scheduleStartupRecovery()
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
	turnCancels := make([]context.CancelFunc, 0, len(o.turnCancels))
	for k, tc := range o.turnCancels {
		if tc != nil {
			turnCancels = append(turnCancels, tc)
		}
		delete(o.turnCancels, k)
	}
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
	for _, tc := range turnCancels {
		tc()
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
	if reaperDone != nil {
		<-reaperDone
	}
	o.bgWG.Wait()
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
	o.hydrateThreadRunsAndQueuesLocked()
}

func (o *Orchestrator) sendEnv(typ, threadID, agentID string, body map[string]any) {
	if typ == protocol.EnvelopeTypeAgentEvent && body != nil && o.recentErrors != nil {
		if kind, _ := body["kind"].(string); kind == protocol.EventKindError {
			code, _ := body["code"].(string)
			msg, _ := body["message"].(string)
			if code != protocol.CodeRelayLimitReached && strings.TrimSpace(msg) != "" {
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

	compactStats := compactHostStateThreads(threads, hostStateSoftBudgetBytes)
	logHostStateCompaction(compactStats)

	var skills []skillhub.Skill
	if o.skills != nil {
		skills = o.skills.List()
	}
	workspaces, _ := o.store.ListRealWorkspaces()
	stats, _ := o.store.ArchiveSummary()
	docs, _ := o.store.ListSharedDocs("all", "")
	pendingDrafts, _ := o.store.ListAllPendingDraftPlans(50)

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
		"pendingDrafts":  pendingDrafts,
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
	if sandboxWS, serr := validateCloudSandboxWorkspaceDir(wsPath); serr != nil {
		o.sendEnv("error", "dm-"+agentID, agentID, map[string]any{"code": "cloud_sandbox_restricted", "message": serr.Error()})
		return serr
	} else if isCloudSandboxMode() {
		wsPath = sandboxWS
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
	_ = o.store.DeleteThreadRun(dmID)
	_ = o.store.ClearPendingQueue(dmID, "")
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
	o.cancelThreadAutonomousLocked(threadID)
	o.clearThreadQueueWithWS(threadID, th.WorkspaceID)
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
	_ = o.store.DeleteThreadRun(threadID)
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
	o.cancelThreadAutonomousLocked(threadID)
	o.clearThreadQueueWithWS(threadID, th.WorkspaceID)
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
	_ = o.store.DeleteThreadRun(threadID)
	th.RunStatus = storage.RunStatusIdle
	th.RunPausedReason = ""
	th.RunHasSideEffect = false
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
	o.cancelBrokenChainTimer(threadID)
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
		effectiveTrust := trustTarget && !pending.SenderReadonly && !pending.FromSystem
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
	var wsID, wsPath string
	o.mu.Lock()
	if t, ok := o.threads[threadID]; ok {
		t.Messages = append(t.Messages, msg)
		refSeq = len(t.Messages)
		wsID = t.WorkspaceID
		wsPath = t.WorkspacePath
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
		effWS := o.resolveEffectiveScope(wsID, wsPath)
		if o.extractMemoryFromUserMessage(threadID, effWS, msg.Text, refSeq) > 0 {
			o.broadcastMemoryState(threadID)
		}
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
