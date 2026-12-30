package orchestrator

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

// handleTenantRevoke processes Cloud-originated server control revocation frames.
// It fails closed unless body["_serverControl"] == true AND no member actor is present.
func (o *Orchestrator) handleTenantRevoke(env protocol.Envelope, actor *protocol.TeamActor) {
	if actor != nil && actor.IsMember() {
		if actor.IsIsolatedTenant() {
			o.emitTenantError(actor.TenantID, actor.ClientID, protocol.CodeForbiddenForMember, "tenant.revoke is a server-only control command")
		}
		return
	}
	serverCtrl, _ := env.Body["_serverControl"].(bool)
	if !serverCtrl {
		return
	}
	tenantID, _ := env.Body["tenantId"].(string)
	tenantID = strings.TrimSpace(tenantID)
	if !protocol.ValidateTenantID(tenantID) {
		return
	}
	wipeData, _ := env.Body["wipeData"].(bool)
	_ = o.getOrInitTenantManager().RevokeTenant(tenantID, wipeData)
}

// RevokeTenant atomically revokes a tenant: blocks new ops, cancels active turns,
// synchronously closes live EngineSessions, waits for in-flight ops & background
// goroutines, closes tenant SQLite & IPC, and removes <hostDataDir>/tenants/<tenantID>
// when wipeData is true.
func (m *TenantManager) RevokeTenant(tenantID string, wipeData bool) error {
	tenantID = strings.TrimSpace(tenantID)
	if !protocol.ValidateTenantID(tenantID) {
		return fmt.Errorf("invalid tenant id %q", tenantID)
	}
	rootPath, err := m.tenantRootPath(tenantID)
	if err != nil {
		return err
	}

	m.mu.Lock()
	entry, exists := m.tenants[tenantID]
	if !exists {
		entry = &tenantEntry{
			tenantID:   tenantID,
			tenantRoot: rootPath,
		}
		m.tenants[tenantID] = entry
	}
	m.mu.Unlock()

	entry.mu.Lock()
	entry.revoked = true
	to := entry.orch
	entry.mu.Unlock()

	// Cancel active turns and synchronously close all live EngineSessions so in-flight
	// operations unwind immediately before opWG.Wait().
	if to != nil {
		cancelAndCloseActiveSessions(to)
	}
	entry.opWG.Wait()

	var closeErr error
	entry.mu.Lock()
	if entry.orch != nil {
		closeErr = entry.orch.Close()
		entry.orch = nil
	}
	if wipeData {
		if err := safeRemoveTenantRoot(m.tenantsBaseDir(), entry.tenantRoot, tenantID); err != nil && closeErr == nil {
			closeErr = err
		}
	}
	entry.mu.Unlock()

	m.mu.Lock()
	if current, ok := m.tenants[tenantID]; ok && current == entry {
		delete(m.tenants, tenantID)
	}
	m.mu.Unlock()

	return closeErr
}

func cancelAndCloseActiveSessions(to *Orchestrator) {
	to.mu.Lock()
	to.closed = true
	baseCancel := to.baseCancel
	cancels := make([]context.CancelFunc, 0, len(to.turnCancels))
	for k, tc := range to.turnCancels {
		if tc != nil {
			cancels = append(cancels, tc)
		}
		delete(to.turnCancels, k)
	}
	liveSessions := make([]driver.EngineSession, 0, len(to.sessions))
	for k, as := range to.sessions {
		if as != nil && as.sess != nil {
			liveSessions = append(liveSessions, as.sess)
		}
		delete(to.sessions, k)
	}
	to.mu.Unlock()

	if baseCancel != nil {
		baseCancel()
	}
	for _, tc := range cancels {
		tc()
	}
	for _, sess := range liveSessions {
		_ = sess.Close()
	}
}

func safeRemoveTenantRoot(tenantsBase, tenantRoot, tenantID string) error {
	if !protocol.ValidateTenantID(tenantID) {
		return errors.New("refusing wipe: invalid tenant id")
	}
	cleanBase := filepath.Clean(tenantsBase)
	cleanRoot := filepath.Clean(tenantRoot)
	if filepath.Dir(cleanRoot) != cleanBase || filepath.Base(cleanRoot) != tenantID {
		return errors.New("refusing wipe: tenant path escapes tenants base directory")
	}
	// If tenants base does not exist, nothing to remove.
	if _, err := os.Stat(cleanRoot); errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return os.RemoveAll(cleanRoot)
}

// CloseAll gracefully shuts down every active tenant orchestrator when the host daemon closes.
func (m *TenantManager) CloseAll() {
	if m == nil {
		return
	}
	m.mu.Lock()
	m.closed = true
	entries := make([]*tenantEntry, 0, len(m.tenants))
	for _, e := range m.tenants {
		entries = append(entries, e)
	}
	m.tenants = map[string]*tenantEntry{}
	m.mu.Unlock()

	for _, e := range entries {
		e.mu.Lock()
		e.revoked = true
		to := e.orch
		e.mu.Unlock()
		if to != nil {
			cancelAndCloseActiveSessions(to)
		}
		e.opWG.Wait()
		e.mu.Lock()
		if e.orch != nil {
			_ = e.orch.Close()
			e.orch = nil
		}
		e.mu.Unlock()
	}
}

func (o *Orchestrator) closeTenantManager() {
	o.mu.Lock()
	mgr := o.tenantMgr
	o.tenantMgr = nil
	o.mu.Unlock()
	if mgr != nil {
		mgr.CloseAll()
	}
}
