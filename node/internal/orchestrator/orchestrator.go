package orchestrator

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/musedesk/musedesk/node/internal/channel"
	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/diagnostics"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/genesis"
	"github.com/musedesk/musedesk/node/internal/harvester"
	"github.com/musedesk/musedesk/node/internal/maintenance"
	"github.com/musedesk/musedesk/node/internal/procguard"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
	"github.com/musedesk/musedesk/node/internal/upgrade"
	"github.com/musedesk/musedesk/node/internal/workspace"
)

type Orchestrator struct {
	mu                     sync.Mutex
	probeMu                sync.Mutex
	harvestMu              sync.Mutex
	queueMu                sync.Mutex
	hostID                 string
	nodeVersion            string
	dataDir                string
	defaultWorkspace       string
	drivers                map[protocol.EngineID]driver.EngineDriver
	engineStore            *config.EngineConfigStore
	customOrder            []protocol.EngineID
	skills                 *skillhub.Hub
	leases                 *workspace.LeaseManager
	writeTracker           *workspaceWriteTracker
	store                  *storage.Store
	harvester              *harvester.Harvester
	accounts               *accountPool
	agents                 map[string]*AgentRecord
	threads                map[string]*ThreadRecord
	sessions               map[string]*activeSession // threadID+":"+agentID -> live EngineSession
	threadHealth           map[string]*protocol.ContextHealth
	agentHealth            map[string]*protocol.ContextHealth // threadID+":"+agentID -> latest per-member ContextHealth
	needsRescue            map[string]bool
	liveTurns              map[string]*liveTurnSnapshot
	queues                 map[string]*threadQueue
	threadTurnMu           map[string]*sync.Mutex
	workflowCmdMu          map[string]*sync.Mutex
	turnCancels            map[string]context.CancelFunc
	turnCancelGen          map[string]uint64
	permIndex              map[string]driver.EngineSession
	permAgentIndex         map[string]string
	activeTurns            map[string]*activeTurnState      // threadID+":"+agentID -> current turn A2A state
	relayPendingPerms      map[string]*pendingRelayApproval // requestID -> pending A2A handoff approval
	adminPendingPerms      map[string]*pendingAdminApproval // requestID -> pending L2 platform admin plan approval
	ipcSrv                 *localIPCServer
	baseCtx                context.Context
	baseCancel             context.CancelFunc
	closed                 bool
	bgWG                   sync.WaitGroup
	lastQuotas             map[protocol.EngineID]*protocol.EngineQuota
	lastQuotaAt            time.Time
	lastEngines            []protocol.EngineStatus
	runningSchedules       map[string]bool
	channelBridge          *channel.Bridge
	syncMu                 sync.Mutex
	fsUploadsMu            sync.Mutex
	fsUploads              map[string]*pendingFSUpload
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
	sampleNProc            func() procguard.NProcSnapshot
	lastNProcAlertAt       time.Time
	recentErrors           *diagnostics.ErrorRing
	reaperDone             chan struct{}
	auto                   autonomousState
	hostSync               hostSyncState
	evoHealth              evolutionEngineHealth
	threadWSKeys           sync.Map
	tenantMgr              *TenantManager
	tenantID               string
	tenantRoot             string
	tenantQuota            *tenantQuotaTracker
	maint                  *maintenance.Scheduler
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
		hostID:              hostID,
		dataDir:             dataDir,
		defaultWorkspace:    defaultWorkspace,
		drivers:             drivers,
		engineStore:         config.NewEngineConfigStore(filepath.Dir(dataDir)),
		customOrder:         []protocol.EngineID{},
		skills:              skills,
		leases:              workspace.NewLeaseManager(),
		writeTracker:        newWorkspaceWriteTracker(),
		store:               st,
		harvester:           h,
		accounts:            newAccountPool(dataDir),
		agents:              map[string]*AgentRecord{},
		threads:             map[string]*ThreadRecord{},
		sessions:            map[string]*activeSession{},
		threadHealth:        map[string]*protocol.ContextHealth{},
		agentHealth:         map[string]*protocol.ContextHealth{},
		needsRescue:         map[string]bool{},
		liveTurns:           map[string]*liveTurnSnapshot{},
		queues:              map[string]*threadQueue{},
		threadTurnMu:        map[string]*sync.Mutex{},
		workflowCmdMu:       map[string]*sync.Mutex{},
		turnCancels:         map[string]context.CancelFunc{},
		turnCancelGen:       map[string]uint64{},
		permIndex:           map[string]driver.EngineSession{},
		permAgentIndex:      map[string]string{},
		activeTurns:         map[string]*activeTurnState{},
		relayPendingPerms:   map[string]*pendingRelayApproval{},
		adminPendingPerms:   map[string]*pendingAdminApproval{},
		baseCtx:             baseCtx,
		baseCancel:          baseCancel,
		lastQuotas:          map[protocol.EngineID]*protocol.EngineQuota{},
		fsUploads:           map[string]*pendingFSUpload{},
		workflowRunGen:      map[string]uint64{},
		workflowTurnUpdates: map[string]*workflowTurnCapture{},
		startedAt:           time.Now(),
		recentErrors:        diagnostics.NewErrorRing(diagnostics.MaxRecentErrors),
		auto:                newAutonomousState(),
		emit:                emit,
	}
	o.mu.Lock()
	o.loadCustomEnginesLocked()
	o.mu.Unlock()
	o.restoreFromDB()
	o.scheduleStartupRecovery()
	o.resumeRecoveredAutopilotCooldowns()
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
	o.stopHostSyncTimer()
	o.stopAllAutopilotCooldowns()
	o.stopMaintenance()
	o.closeTenantManager()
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
	o.closeAllSessions()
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
			ID: a.ID, Name: a.Name, Role: a.Role, Engine: protocol.EngineID(a.Engine), Model: a.Model,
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
				ID: m.ID, From: m.From, Engine: protocol.EngineID(m.Engine), Text: m.Text, Steps: m.Steps,
				Attachments: atts, Citations: cits, RelayMeta: rMeta, RelayReceipts: rReceipts, AdminReceipts: aReceipts,
				WorkflowMeta: wMeta, SenderUserID: m.SenderUserID, SenderName: m.SenderName, SenderRole: m.SenderRole, TS: m.TS,
			})
		}
		o.threads[t.ID] = rec
		o.cacheThreadWorkspaceKeyLocked(rec)
	}
	o.hydrateThreadRunsAndQueuesLocked()
}

func (o *Orchestrator) sendEnv(typ, threadID, agentID string, body map[string]any) {
	o.emitEnvelope("", typ, threadID, agentID, body)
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
