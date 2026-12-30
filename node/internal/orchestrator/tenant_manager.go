package orchestrator

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

type tenantEntry struct {
	mu                 sync.Mutex
	opWG               sync.WaitGroup
	tenantID           string
	tenantRoot         string
	orch               *Orchestrator
	quota              *tenantQuotaTracker
	revoked            bool
	activeMembershipID string
	revokedMemberships map[string]bool
}

// TenantManager owns isolated per-tenant Orchestrator instances under
// <hostDataDir>/tenants/<tenantID>/ with zero shared SQLite, memory, docs, IPC, or files.
type TenantManager struct {
	mu          sync.Mutex
	host        *Orchestrator
	hostDataDir string
	tenants     map[string]*tenantEntry
	closed      bool
}

func newTenantManager(host *Orchestrator) *TenantManager {
	return &TenantManager{
		host:        host,
		hostDataDir: filepath.Clean(host.dataDir),
		tenants:     map[string]*tenantEntry{},
	}
}

func (o *Orchestrator) getOrInitTenantManager() *TenantManager {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.tenantMgr == nil {
		o.tenantMgr = newTenantManager(o)
	}
	return o.tenantMgr
}

func (m *TenantManager) tenantsBaseDir() string {
	return filepath.Clean(filepath.Join(m.hostDataDir, "tenants"))
}

func (m *TenantManager) tenantRootPath(tenantID string) (string, error) {
	if !protocol.ValidateTenantID(tenantID) {
		return "", fmt.Errorf("invalid tenant id %q", tenantID)
	}
	base := m.tenantsBaseDir()
	root := filepath.Clean(filepath.Join(base, tenantID))
	if filepath.Dir(root) != base {
		return "", fmt.Errorf("unsafe tenant path for %q", tenantID)
	}
	return root, nil
}

// acquireForOp returns the initialized tenant Orchestrator + entry with an active opWG lease.
// Caller MUST invoke entry.opWG.Done() when finished handling the envelope.
// Tombstone invariant: once a membershipId is revoked (or tenant revoked without a fresh
// non-revoked membershipId), stale/in-flight frames can NEVER resurrect the tenant directory.
func (m *TenantManager) acquireForOp(tenantID, membershipID string) (*tenantEntry, *Orchestrator, error) {
	if !protocol.ValidateTenantID(tenantID) {
		return nil, nil, fmt.Errorf("invalid tenant id %q", tenantID)
	}
	membershipID = strings.TrimSpace(membershipID)
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return nil, nil, errors.New("tenant manager is closed")
	}
	entry, ok := m.tenants[tenantID]
	if !ok {
		root, err := m.tenantRootPath(tenantID)
		if err != nil {
			m.mu.Unlock()
			return nil, nil, err
		}
		entry = &tenantEntry{
			tenantID:           tenantID,
			tenantRoot:         root,
			revokedMemberships: map[string]bool{},
		}
		m.tenants[tenantID] = entry
	}
	m.mu.Unlock()

	entry.mu.Lock()
	defer entry.mu.Unlock()
	if membershipID != "" && entry.revokedMemberships[membershipID] {
		return nil, nil, errors.New("tenant membership has been revoked")
	}
	if entry.revoked {
		// Only a brand-new Cloud-issued membershipId (from an explicit re-invite) may
		// reactivate a previously revoked tenant slot.
		if membershipID == "" {
			return nil, nil, errors.New("tenant has been revoked")
		}
		entry.revoked = false
	}
	if membershipID != "" {
		entry.activeMembershipID = membershipID
	}
	if entry.orch == nil {
		orch, quota, err := m.initTenantOrchestratorLocked(entry)
		if err != nil {
			return nil, nil, err
		}
		entry.orch = orch
		entry.quota = quota
	} else {
		// Refresh live proxy drivers from host on every op in case host added/removed API keys.
		m.refreshTenantProxyDrivers(entry)
	}
	entry.opWG.Add(1)
	return entry, entry.orch, nil
}

func (m *TenantManager) initTenantOrchestratorLocked(entry *tenantEntry) (*Orchestrator, *tenantQuotaTracker, error) {
	tenantRoot := entry.tenantRoot
	dataDir := filepath.Join(tenantRoot, "data")
	wsGeneral := filepath.Join(tenantRoot, "workspaces", "general")
	attDir := filepath.Join(dataDir, "attachments")
	homeDir := filepath.Join(tenantRoot, "home")
	tmpDir := filepath.Join(tenantRoot, "tmp")

	for _, dir := range []string{tenantRoot, dataDir, wsGeneral, attDir, homeDir, tmpDir} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return nil, nil, fmt.Errorf("prepare tenant dir: %w", err)
		}
	}
	realRoot, err := evalExistingRealDir(tenantRoot)
	if err != nil {
		return nil, nil, fmt.Errorf("resolve tenant root: %w", err)
	}

	quota := newTenantQuotaTracker(realRoot, loadTenantQuotaConfig())
	proxyDrivers, proxyOrder := m.host.buildTenantProxyDrivers(entry.tenantID, realRoot, quota)
	wrappedEmit := m.makeTenantEmit(entry.tenantID)

	// Pass nil skills so host private/user skills are NEVER exposed to tenants.
	to := New(m.host.hostID, dataDir, wsGeneral, proxyDrivers, nil, wrappedEmit)
	to.mu.Lock()
	to.tenantID = entry.tenantID
	to.tenantRoot = realRoot
	to.tenantQuota = quota
	to.customOrder = proxyOrder
	to.channelBridge = nil
	to.harvester = nil
	to.syncServerURL = ""
	to.syncDeviceToken = ""
	to.mu.Unlock()

	// Independent per-tenant IPC server (isolated token + port, never host IPC).
	_ = to.StartIPC()
	return to, quota, nil
}

func (m *TenantManager) refreshTenantProxyDrivers(entry *tenantEntry) {
	if entry == nil || entry.orch == nil {
		return
	}
	proxyDrivers, proxyOrder := m.host.buildTenantProxyDrivers(entry.tenantID, entry.orch.tenantRoot, entry.quota)
	entry.orch.mu.Lock()
	entry.orch.drivers = proxyDrivers
	entry.orch.customOrder = proxyOrder
	entry.orch.mu.Unlock()
}

func (m *TenantManager) makeTenantEmit(tenantID string) func(protocol.Envelope) {
	return func(env protocol.Envelope) {
		if m.host == nil || m.host.emit == nil {
			return
		}
		out := env
		out.TenantID = tenantID
		body := make(map[string]any, len(env.Body)+4)
		for k, v := range env.Body {
			body[k] = v
		}
		body["tenantId"] = tenantID
		if out.Type == "host.state" {
			body["accessMode"] = protocol.TeamAccessModeIsolatedTenant
			body["isIsolatedTenant"] = true
			// Never expose host-level account pools, channels, or upgrade metadata.
			delete(body, "accounts")
			delete(body, "channels")
			delete(body, "configPath")
		}
		out.Body = body
		m.host.emit(out)
	}
}

// GetTenantRootForTest exposes the resolved tenant root directory for in-package tests.
func (m *TenantManager) getEntry(tenantID string) *tenantEntry {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.tenants[strings.TrimSpace(tenantID)]
}
