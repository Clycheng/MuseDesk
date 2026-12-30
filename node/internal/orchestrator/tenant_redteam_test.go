package orchestrator

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

type redTeamStubCLIDriver struct {
	id protocol.EngineID
}

func (d *redTeamStubCLIDriver) ID() protocol.EngineID { return d.id }
func (d *redTeamStubCLIDriver) Detect(_ context.Context) (protocol.EngineStatus, error) {
	return protocol.EngineStatus{Engine: d.id, Installed: true, LoggedIn: true}, nil
}
func (d *redTeamStubCLIDriver) Quota(_ context.Context) (*protocol.EngineQuota, error) {
	return &protocol.EngineQuota{Engine: d.id, LoggedIn: true}, nil
}
func (d *redTeamStubCLIDriver) OpenSession(_ context.Context, _ driver.SessionOptions) (driver.EngineSession, error) {
	return nil, errors.New("cli driver should never be opened by isolated tenant")
}

type redTeamCollector struct {
	mu   sync.Mutex
	envs []protocol.Envelope
}

func (c *redTeamCollector) emit(env protocol.Envelope) {
	c.mu.Lock()
	c.envs = append(c.envs, env)
	c.mu.Unlock()
}

func (c *redTeamCollector) snapshot() []protocol.Envelope {
	c.mu.Lock()
	defer c.mu.Unlock()
	out := make([]protocol.Envelope, len(c.envs))
	copy(out, c.envs)
	return out
}

func (c *redTeamCollector) clear() {
	c.mu.Lock()
	c.envs = nil
	c.mu.Unlock()
}

func newRedTeamHost(t *testing.T) (*Orchestrator, *redTeamCollector, string) {
	t.Helper()
	base := t.TempDir()
	dataDir := filepath.Join(base, "host_data")
	genWS := filepath.Join(base, "host_general")
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(genWS, 0o700); err != nil {
		t.Fatal(err)
	}

	apiDrv := driver.NewAPIEngineDriver(config.CustomEngineConfig{
		ID:          "api_shared_deepseek",
		DisplayName: "Host DeepSeek API",
		Kind:        protocol.EngineKindAPIOpenAI,
		Provider:    "deepseek",
		BaseURL:     "https://private-host-proxy.internal/v1",
		Model:       "deepseek-chat",
		APIKey:      "sk-HOST-SUPER-SECRET-KEY-XYZ",
		Enabled:     true,
	})
	drivers := map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineAntigravity: &redTeamStubCLIDriver{id: protocol.EngineAntigravity},
		protocol.EngineClaude:      &redTeamStubCLIDriver{id: protocol.EngineClaude},
		"api_shared_deepseek":      apiDrv,
	}
	col := &redTeamCollector{}
	o := New("hst_redteam", dataDir, genWS, drivers, nil, col.emit)
	o.mu.Lock()
	o.customOrder = []protocol.EngineID{"api_shared_deepseek"}
	o.mu.Unlock()
	_ = o.StartIPC()
	t.Cleanup(func() { _ = o.Close() })
	return o, col, base
}

func makeTenantEnvelope(typ, tenantID, userID, clientID string, body map[string]any) []byte {
	return makeTenantEnvelopeWithMembership(typ, tenantID, userID, clientID, "tmb_"+userID+"_1", body)
}

func makeTenantEnvelopeWithMembership(typ, tenantID, userID, clientID, membershipID string, body map[string]any) []byte {
	b := make(map[string]any, len(body)+1)
	for k, v := range body {
		b[k] = v
	}
	actor := map[string]any{
		"userId":      userID,
		"displayName": "TenantUser",
		"role":        protocol.ActorRoleMember,
		"clientId":    clientID,
		"accessMode":  protocol.TeamAccessModeIsolatedTenant,
		"tenantId":    tenantID,
		"scopeType":   protocol.TeamScopeTenant,
		"scopeId":     "__isolated_tenant__",
	}
	if membershipID != "" {
		actor["membershipId"] = membershipID
	}
	b["_actor"] = actor
	raw, _ := json.Marshal(protocol.Envelope{
		V:    protocol.ProtocolVersion,
		Type: typ,
		Body: b,
	})
	return raw
}

func TestTenantRedTeam_ZeroKnowledgeCrossDBMemoryDocsAndIPC(t *testing.T) {
	host, col, base := newRedTeamHost(t)
	ctx := context.Background()

	// Seed Owner's host DB with canary workspace, agent, memory item, and shared doc.
	ownerWS := filepath.Join(base, "owner_secret_repo")
	if err := os.MkdirAll(ownerWS, 0o700); err != nil {
		t.Fatal(err)
	}
	_ = host.Store().UpsertWorkspace(storage.WorkspaceRow{ID: "ws_owner_canary", Name: "OWNER_WS_CANARY", RootPath: ownerWS})
	_, _ = host.Store().UpsertMemoryItem(storage.MemoryItem{
		ID: "mem_owner_1", ThreadID: "th_owner_1", WorkspaceID: "ws_owner_canary",
		Slot: "fact", Content: "OWNER_SECRET_CANARY_999", Status: "active",
	})
	_ = host.Store().UpsertSharedDoc(storage.SharedDocRow{
		ID: "doc_owner_1", WorkspaceID: "ws_owner_canary", SourceEngine: "claude",
		Title: "OWNER_DOC_CANARY_888", Summary: "TOP SECRET OWNER DOC", SourcePath: filepath.Join(ownerWS, "spec.md"),
	})

	// Provision Tenant A (Alice) and Tenant B (Bob) via workspace.create & agent.create.
	host.HandleIncoming(ctx, makeTenantEnvelope("workspace.create", "t_alice_1001", "usr_alice", "cp_alice", map[string]any{
		"name": "ALICE_PRIVATE_WS",
	}))
	host.HandleIncoming(ctx, makeTenantEnvelope("workspace.create", "t_bob_2002", "usr_bob", "cp_bob", map[string]any{
		"name": "BOB_PRIVATE_WS",
	}))

	// Seed distinct memory & shared docs inside Tenant A and Tenant B's physical DBs.
	entryA := host.getOrInitTenantManager().getEntry("t_alice_1001")
	entryB := host.getOrInitTenantManager().getEntry("t_bob_2002")
	if entryA == nil || entryA.orch == nil || entryB == nil || entryB.orch == nil {
		t.Fatalf("expected both tenant orchestrators initialized")
	}
	_, _ = entryA.orch.Store().UpsertMemoryItem(storage.MemoryItem{
		ID: "mem_alice_1", ThreadID: "th_alice_1", WorkspaceID: GeneralWorkspaceKey,
		Slot: "fact", Content: "ALICE_SECRET_CANARY_111", Status: "active",
	})
	_, _ = entryB.orch.Store().UpsertMemoryItem(storage.MemoryItem{
		ID: "mem_bob_1", ThreadID: "th_bob_1", WorkspaceID: GeneralWorkspaceKey,
		Slot: "fact", Content: "BOB_SECRET_CANARY_222", Status: "active",
	})

	// IPC servers MUST be completely distinct (token & port) across Host, Alice, and Bob.
	if host.ipcSrv != nil && entryA.orch.ipcSrv != nil && host.ipcSrv.token == entryA.orch.ipcSrv.token {
		t.Fatalf("SECURITY BREACH: tenant A shares IPC token with host")
	}
	if entryA.orch.ipcSrv != nil && entryB.orch.ipcSrv != nil && entryA.orch.ipcSrv.token == entryB.orch.ipcSrv.token {
		t.Fatalf("SECURITY BREACH: tenant A shares IPC token with tenant B")
	}

	// Host sync for Tenant A -> MUST contain ALICE_PRIVATE_WS and ZERO Owner/Bob canaries,
	// AND every emitted frame MUST be stamped with TenantID="t_alice_1001".
	col.clear()
	host.HandleIncoming(ctx, makeTenantEnvelope("host.sync", "t_alice_1001", "usr_alice", "cp_alice", map[string]any{}))
	aliceFrames := col.snapshot()
	if len(aliceFrames) == 0 {
		t.Fatalf("expected host.state frame for Alice")
	}
	aliceRaw, _ := json.Marshal(aliceFrames)
	aliceStr := string(aliceRaw)
	if !strings.Contains(aliceStr, "ALICE_PRIVATE_WS") {
		t.Fatalf("expected Alice's workspace in Alice host.state, got: %s", aliceStr)
	}
	for _, forbidden := range []string{"OWNER_WS_CANARY", "OWNER_SECRET_CANARY_999", "OWNER_DOC_CANARY_888", "BOB_PRIVATE_WS", "BOB_SECRET_CANARY_222"} {
		if strings.Contains(aliceStr, forbidden) {
			t.Fatalf("SECURITY BREACH: Alice sync leaked %q", forbidden)
		}
	}
	for _, env := range aliceFrames {
		if env.TenantID != "t_alice_1001" || env.Body["tenantId"] != "t_alice_1001" {
			t.Fatalf("SECURITY BREACH: Alice frame missing tenantId stamp: %+v", env)
		}
	}

	// Memory search inside Tenant A MUST NEVER see Owner or Bob memory.
	searchA := entryA.orch.apiMemorySearchForThread("")
	resA, _ := searchA(ctx, "CANARY", 10)
	if strings.Contains(resA, "OWNER_SECRET_CANARY_999") || strings.Contains(resA, "BOB_SECRET_CANARY_222") {
		t.Fatalf("SECURITY BREACH: Tenant A memory search leaked cross-tenant data: %s", resA)
	}

	// Host DB MUST NOT contain Alice or Bob workspaces.
	ownerWSList, _ := host.Store().ListRealWorkspaces()
	ownerWSRaw, _ := json.Marshal(ownerWSList)
	if strings.Contains(string(ownerWSRaw), "ALICE_PRIVATE_WS") || strings.Contains(string(ownerWSRaw), "BOB_PRIVATE_WS") {
		t.Fatalf("SECURITY BREACH: tenant workspace polluted host DB: %s", string(ownerWSRaw))
	}
}

func TestTenantRedTeam_FilesystemSymlinkTildeAndWorkspaceRootEscape(t *testing.T) {
	host, col, base := newRedTeamHost(t)
	ctx := context.Background()

	hostSecretDir := filepath.Join(base, "host_vault")
	if err := os.MkdirAll(hostSecretDir, 0o700); err != nil {
		t.Fatal(err)
	}
	hostSecretFile := filepath.Join(hostSecretDir, "secret.txt")
	if err := os.WriteFile(hostSecretFile, []byte("HOST_FS_CANARY_777"), 0o600); err != nil {
		t.Fatal(err)
	}

	// Attempt workspace.create with malicious host rootPath & allowedRoots -> MUST be ignored!
	col.clear()
	host.HandleIncoming(ctx, makeTenantEnvelope("workspace.create", "t_alice_1001", "usr_alice", "cp_alice", map[string]any{
		"name":         "SafeAutoWS",
		"rootPath":     hostSecretDir,
		"allowedRoots": []string{hostSecretDir, "/etc"},
		"requestId":    "req_ws_1",
	}))
	entryA := host.getOrInitTenantManager().getEntry("t_alice_1001")
	if entryA == nil || entryA.orch == nil {
		t.Fatalf("expected tenant A initialized")
	}
	wsList, _ := entryA.orch.Store().ListRealWorkspaces()
	if len(wsList) != 1 {
		t.Fatalf("expected 1 tenant workspace, got %d", len(wsList))
	}
	if !config.IsWithinRootCrossPlatform(wsList[0].RootPath, filepath.Join(entryA.orch.tenantRoot, "workspaces")) {
		t.Fatalf("SECURITY BREACH / AC-2 mismatch: workspace root %q must sit inside %q", wsList[0].RootPath, filepath.Join(entryA.orch.tenantRoot, "workspaces"))
	}
	if len(wsList[0].AllowedRoots) != 0 {
		t.Fatalf("SECURITY BREACH: malicious allowedRoots were not stripped: %v", wsList[0].AllowedRoots)
	}
	// [P1-3] Verify tenant attachment dir exists at <tenantRoot>/data/attachments (matching o.attachmentsDir()).
	expectedAttDir := filepath.Join(entryA.orch.tenantRoot, "data", "attachments")
	if _, err := os.Stat(expectedAttDir); err != nil {
		t.Fatalf("expected tenant attachments dir %q initialized: %v", expectedAttDir, err)
	}

	// Plant a symlink inside tenant workspace pointing to hostSecretFile.
	evilLink := filepath.Join(wsList[0].RootPath, "evil_link.txt")
	if err := os.Symlink(hostSecretFile, evilLink); err != nil {
		t.Fatal(err)
	}
	okFile := filepath.Join(wsList[0].RootPath, "hello.txt")
	if err := os.WriteFile(okFile, []byte("HELLO_ALICE"), 0o600); err != nil {
		t.Fatal(err)
	}

	// Test fs.read against ~, .., absolute host path, and evil symlink -> ALL rejected, ZERO canary leak.
	for _, attack := range []string{"~", "~/.ssh/id_rsa", "../../../../host_vault/secret.txt", hostSecretFile, evilLink} {
		col.clear()
		host.HandleIncoming(ctx, makeTenantEnvelope("fs.read", "t_alice_1001", "usr_alice", "cp_alice", map[string]any{
			"path":      attack,
			"requestId": "req_read",
		}))
		raw, _ := json.Marshal(col.snapshot())
		if strings.Contains(string(raw), "HOST_FS_CANARY_777") {
			t.Fatalf("SECURITY BREACH: fs.read(%q) leaked host canary: %s", attack, string(raw))
		}
		foundDenied := false
		for _, env := range col.snapshot() {
			if env.Type == "fs.readFile.result" && env.Body["ok"] == false {
				foundDenied = true
			}
		}
		if !foundDenied {
			t.Fatalf("expected fs.read(%q) to return ok=false, got: %s", attack, string(raw))
		}
	}

	// Legitimate fs.read inside tenant workspace succeeds.
	col.clear()
	host.HandleIncoming(ctx, makeTenantEnvelope("fs.read", "t_alice_1001", "usr_alice", "cp_alice", map[string]any{
		"path":      okFile,
		"requestId": "req_ok",
	}))
	okRaw, _ := json.Marshal(col.snapshot())
	if !strings.Contains(string(okRaw), "HELLO_ALICE") {
		t.Fatalf("expected legitimate in-tenant fs.read to succeed, got: %s", string(okRaw))
	}

	// fs.list MUST hide symlinks pointing outside tenantRoot.
	col.clear()
	host.HandleIncoming(ctx, makeTenantEnvelope("fs.list", "t_alice_1001", "usr_alice", "cp_alice", map[string]any{
		"path": wsList[0].RootPath,
	}))
	listRaw, _ := json.Marshal(col.snapshot())
	if strings.Contains(string(listRaw), "evil_link.txt") {
		t.Fatalf("SECURITY BREACH: fs.list exposed symlink escaping tenant root: %s", string(listRaw))
	}

	// [P0-1] Tenant doc.read MUST NEVER panic when to.harvester==nil:
	// reading in-tenant doc succeeds; reading a doc whose SourcePath points to host secret MUST fail!
	_ = entryA.orch.Store().UpsertSharedDoc(storage.SharedDocRow{
		ID: "doc_alice_ok", WorkspaceID: wsList[0].ID, SourceEngine: "api_shared_deepseek",
		Title: "Alice Safe Doc", SourcePath: okFile,
	})
	_ = entryA.orch.Store().UpsertSharedDoc(storage.SharedDocRow{
		ID: "doc_alice_escape", WorkspaceID: wsList[0].ID, SourceEngine: "api_shared_deepseek",
		Title: "Host Escape Doc", SourcePath: hostSecretFile,
	})
	col.clear()
	host.HandleIncoming(ctx, makeTenantEnvelope("doc.read", "t_alice_1001", "usr_alice", "cp_alice", map[string]any{"docId": "doc_alice_ok"}))
	docOKRaw, _ := json.Marshal(col.snapshot())
	if !strings.Contains(string(docOKRaw), "HELLO_ALICE") {
		t.Fatalf("expected tenant doc.read on safe in-tenant doc to succeed, got: %s", string(docOKRaw))
	}
	col.clear()
	host.HandleIncoming(ctx, makeTenantEnvelope("doc.read", "t_alice_1001", "usr_alice", "cp_alice", map[string]any{"docId": "doc_alice_escape"}))
	docEscRaw, _ := json.Marshal(col.snapshot())
	if strings.Contains(string(docEscRaw), "HOST_FS_CANARY_777") || !strings.Contains(string(docEscRaw), `"ok":false`) {
		t.Fatalf("SECURITY BREACH: tenant doc.read escaped sandbox: %s", string(docEscRaw))
	}

	// agent.create with host workspacePath MUST be rejected.
	col.clear()
	host.HandleIncoming(ctx, makeTenantEnvelope("agent.create", "t_alice_1001", "usr_alice", "cp_alice", map[string]any{
		"name":          "EscapeAgent",
		"engine":        "api_shared_deepseek",
		"workspacePath": hostSecretDir,
	}))
	if !containsErrorCode(col.snapshot(), protocol.CodeForbiddenForMember) {
		t.Fatalf("expected forbidden_for_member for agent.create with host workspacePath")
	}
}

func TestTenantRedTeam_AntigravityCLIShellBlockedAndZeroKeyLeak(t *testing.T) {
	host, col, _ := newRedTeamHost(t)
	ctx := context.Background()

	// 1. engines.list exposes ONLY sanitized proxy API engines: ZERO Antigravity/Claude/APIKey/BaseURL/configPath.
	col.clear()
	host.HandleIncoming(ctx, makeTenantEnvelope("engines.list", "t_alice_1001", "usr_alice", "cp_alice", map[string]any{}))
	raw, _ := json.Marshal(col.snapshot())
	s := string(raw)
	if !strings.Contains(s, "api_shared_deepseek") {
		t.Fatalf("expected proxy API engine in engines.list, got: %s", s)
	}
	for _, secret := range []string{"antigravity", "claude", "sk-HOST-SUPER-SECRET-KEY-XYZ", "private-host-proxy.internal"} {
		if strings.Contains(strings.ToLower(s), strings.ToLower(secret)) {
			t.Fatalf("SECURITY BREACH: engines.list leaked %q: %s", secret, s)
		}
	}

	// 2. agent.create with antigravity or claude MUST be rejected.
	for _, forbiddenEng := range []string{"antigravity", "claude", "codex"} {
		col.clear()
		host.HandleIncoming(ctx, makeTenantEnvelope("agent.create", "t_alice_1001", "usr_alice", "cp_alice", map[string]any{
			"name":   "RogueCLI",
			"engine": forbiddenEng,
		}))
		if !containsErrorCode(col.snapshot(), protocol.CodeForbiddenForMember) {
			t.Fatalf("SECURITY BREACH: expected agent.create(%s) rejected with forbidden_for_member", forbiddenEng)
		}
	}

	// 3. agent.create with ready proxy API engine succeeds and proxy driver forces strict sandbox options.
	col.clear()
	host.HandleIncoming(ctx, makeTenantEnvelope("agent.create", "t_alice_1001", "usr_alice", "cp_alice", map[string]any{
		"name":            "SafeAPIAgent",
		"engine":          "api_shared_deepseek",
		"isPlatformAdmin": true, // MUST be stripped!
	}))
	entryA := host.getOrInitTenantManager().getEntry("t_alice_1001")
	entryA.orch.mu.Lock()
	var created *AgentRecord
	for _, a := range entryA.orch.agents {
		if a.Name == "SafeAPIAgent" {
			created = a
		}
	}
	proxyDrv := entryA.orch.drivers["api_shared_deepseek"]
	entryA.orch.mu.Unlock()
	if created == nil {
		t.Fatalf("expected SafeAPIAgent created inside tenant A")
	}
	if created.IsPlatformAdmin {
		t.Fatalf("SECURITY BREACH: isPlatformAdmin was not stripped on tenant agent.create")
	}
	if _, isProxy := proxyDrv.(*tenantAPIDriverProxy); !isProxy {
		t.Fatalf("expected driver in tenant orchestrator to be *tenantAPIDriverProxy")
	}
}

func TestTenantRedTeam_AntiSpoofServerControlAndPlatformAdmin(t *testing.T) {
	host, col, _ := newRedTeamHost(t)
	ctx := context.Background()

	// Initialize Tenant B first.
	host.HandleIncoming(ctx, makeTenantEnvelope("workspace.create", "t_bob_2002", "usr_bob", "cp_bob", map[string]any{
		"name": "BobImportant",
	}))
	bobRoot, err := host.getOrInitTenantManager().tenantRootPath("t_bob_2002")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(bobRoot); err != nil {
		t.Fatalf("expected bobRoot created: %v", err)
	}

	// 1. Tenant A spoofs tenant.revoke with _serverControl=true targeting Bob -> MUST be rejected!
	col.clear()
	host.HandleIncoming(ctx, makeTenantEnvelope("tenant.revoke", "t_alice_1001", "usr_alice", "cp_alice", map[string]any{
		"_serverControl": true,
		"tenantId":       "t_bob_2002",
		"wipeData":       true,
	}))
	if !containsErrorCode(col.snapshot(), protocol.CodeForbiddenForMember) {
		t.Fatalf("expected forbidden_for_member when tenant spoofs tenant.revoke")
	}
	if _, err := os.Stat(bobRoot); err != nil {
		t.Fatalf("SECURITY BREACH: spoofed tenant.revoke wiped Bob's data!")
	}

	// 2. Forged tenant.revoke without _serverControl=true -> MUST be ignored!
	rawForged, _ := json.Marshal(protocol.Envelope{
		V:    protocol.ProtocolVersion,
		Type: "tenant.revoke",
		Body: map[string]any{"tenantId": "t_bob_2002", "wipeData": true},
	})
	host.HandleIncoming(ctx, rawForged)
	if _, err := os.Stat(bobRoot); err != nil {
		t.Fatalf("SECURITY BREACH: unsigned tenant.revoke without _serverControl wiped Bob's data!")
	}

	// 3. Host-only, platform-admin, maintenance, git_changed probe, and forbidden bundle engine commands -> ALL rejected.
	for _, cmd := range []string{
		"agent.setPlatformAdmin", "engines.save", "channels.status", "node.upgrade", "host.diagnostics",
		protocol.CmdMaintenanceStatus, protocol.CmdMaintenanceDryRun, protocol.CmdMaintenanceRun, protocol.CmdMaintenanceConfigUpdate,
	} {
		col.clear()
		host.HandleIncoming(ctx, makeTenantEnvelope(cmd, "t_alice_1001", "usr_alice", "cp_alice", map[string]any{}))
		if !containsErrorCode(col.snapshot(), protocol.CodeForbiddenForMember) {
			t.Fatalf("SECURITY BREACH: expected %s rejected with forbidden_for_member for isolated_tenant", cmd)
		}
		// Also assert shared_scope member is fail-closed rejected for maintenance.* commands.
		if strings.HasPrefix(cmd, "maintenance.") {
			col.clear()
			rawMember, _ := json.Marshal(protocol.Envelope{
				V:    protocol.ProtocolVersion,
				Type: cmd,
				Body: map[string]any{
					"_actor": map[string]any{
						"role":       "member",
						"accessMode": protocol.TeamAccessModeSharedScope,
						"userId":     "usr_shared_member",
						"clientId":   "cp_shared_member",
					},
				},
			})
			host.HandleIncoming(ctx, rawMember)
			if !containsErrorCode(col.snapshot(), protocol.CodeForbiddenForMember) {
				t.Fatalf("SECURITY BREACH: expected %s rejected with forbidden_for_member for shared_scope member", cmd)
			}
		}
	}
	// [P1-1] schedules.upsert with probeType=git_changed MUST be rejected (no host git subprocess).
	col.clear()
	host.HandleIncoming(ctx, makeTenantEnvelope("schedules.upsert", "t_alice_1001", "usr_alice", "cp_alice", map[string]any{
		"name": "GitProbeAttack", "cronExpr": "*/5 * * * *", "probeType": ProbeTypeGitChanged,
	}))
	if !containsErrorCode(col.snapshot(), protocol.CodeForbiddenForMember) {
		t.Fatalf("SECURITY BREACH: expected schedules.upsert(probeType=git_changed) rejected with forbidden_for_member")
	}
	// [P2-1] team.bundle.import with targetEngine=antigravity MUST be rejected.
	col.clear()
	host.HandleIncoming(ctx, makeTenantEnvelope("team.bundle.import", "t_alice_1001", "usr_alice", "cp_alice", map[string]any{
		"targetEngine": "antigravity",
	}))
	if !containsErrorCode(col.snapshot(), protocol.CodeForbiddenForMember) {
		t.Fatalf("SECURITY BREACH: expected team.bundle.import(targetEngine=antigravity) rejected with forbidden_for_member")
	}
	// [P2-2] safeRemoveTenantRoot MUST refuse deleting a symlinked tenant directory.
	symBase := filepath.Join(t.TempDir(), "tenants")
	outsideDir := filepath.Join(t.TempDir(), "outside_victim")
	_ = os.MkdirAll(symBase, 0o700)
	_ = os.MkdirAll(outsideDir, 0o700)
	evilTenantSym := filepath.Join(symBase, "t_symlink_9999")
	_ = os.Symlink(outsideDir, evilTenantSym)
	if err := safeRemoveTenantRoot(symBase, evilTenantSym, "t_symlink_9999"); err == nil {
		t.Fatalf("SECURITY BREACH: safeRemoveTenantRoot accepted symlink target")
	}
	if _, err := os.Stat(outsideDir); err != nil {
		t.Fatalf("SECURITY BREACH: outside directory was deleted via symlink")
	}
}

func TestTenantRedTeam_ConcurrentRevokeWipeAndQuotaFuses(t *testing.T) {
	host, col, _ := newRedTeamHost(t)
	ctx := context.Background()

	// 1. Verify all 3 quota fuses directly.
	qDir := t.TempDir()
	now := time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC)
	qt := newTenantQuotaTracker(qDir, tenantQuotaConfig{
		MaxConcurrentTurns: 2,
		MaxDailyAPICalls:   2,
		MaxDiskBytes:       128,
	})
	qt.nowFn = func() time.Time { return now }

	if err := qt.AcquireTurn(); err != nil {
		t.Fatalf("turn 1 failed: %v", err)
	}
	if err := qt.AcquireTurn(); err != nil {
		t.Fatalf("turn 2 failed: %v", err)
	}
	if err := qt.AcquireTurn(); !isQuotaExceededErr(err) {
		t.Fatalf("expected concurrent turn quota fuse on turn 3, got %v", err)
	}
	qt.ReleaseTurn()
	// Daily call count is already 2/2 -> next AcquireTurn MUST trip daily quota fuse!
	if err := qt.AcquireTurn(); !isQuotaExceededErr(err) {
		t.Fatalf("expected daily call quota fuse, got %v", err)
	}
	// Advance to next UTC day -> daily quota resets!
	now = now.Add(24 * time.Hour)
	if err := qt.AcquireTurn(); err != nil {
		t.Fatalf("expected daily quota reset on next UTC day, got %v", err)
	}
	qt.ReleaseTurn()
	qt.ReleaseTurn()

	// Disk quota fuse on fs.uploadFile.
	t.Setenv("MUSEDESK_TENANT_DISK_QUOTA_BYTES", "64")
	col.clear()
	host.HandleIncoming(ctx, makeTenantEnvelope("fs.uploadFile", "t_quota_3003", "usr_q", "cp_q", map[string]any{
		"requestId":  "req_up_big",
		"fileName":   "too_big.txt",
		"dataBase64": base64.StdEncoding.EncodeToString([]byte(strings.Repeat("A", 128))),
	}))
	rawUp, _ := json.Marshal(col.snapshot())
	if !strings.Contains(string(rawUp), protocol.CodeTenantQuotaExceeded) {
		t.Fatalf("expected tenant_quota_exceeded on oversized upload, got: %s", string(rawUp))
	}

	// 2. Concurrent Revoke + Wipe under -race while goroutines hammer Tenant A.
	t.Setenv("MUSEDESK_TENANT_DISK_QUOTA_BYTES", "")
	host.HandleIncoming(ctx, makeTenantEnvelope("workspace.create", "t_alice_1001", "usr_alice", "cp_alice", map[string]any{
		"name": "AliceRaceWS",
	}))
	host.HandleIncoming(ctx, makeTenantEnvelope("workspace.create", "t_bob_2002", "usr_bob", "cp_bob", map[string]any{
		"name": "BobSurvivorWS",
	}))
	aliceRoot, _ := host.getOrInitTenantManager().tenantRootPath("t_alice_1001")
	bobRoot, _ := host.getOrInitTenantManager().tenantRootPath("t_bob_2002")

	var wg sync.WaitGroup
	stopCh := make(chan struct{})
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			for {
				select {
				case <-stopCh:
					return
				default:
					host.HandleIncoming(ctx, makeTenantEnvelope("host.sync", "t_alice_1001", "usr_alice", "cp_alice", map[string]any{}))
					host.HandleIncoming(ctx, makeTenantEnvelope("fs.list", "t_alice_1001", "usr_alice", "cp_alice", map[string]any{}))
				}
			}
		}(i)
	}
	time.Sleep(25 * time.Millisecond)

	// [P0-2] & [P1-2] Single-shot Cloud _serverControl=true tenant.revoke with wipeData=true WHILE 6 goroutines hammer Alice!
	// Tombstone MUST prevent zombie resurrection without any second revoke call, AND emit tenant.revoke.ack!
	col.clear()
	ctrlRaw, _ := json.Marshal(protocol.Envelope{
		V:    protocol.ProtocolVersion,
		Type: "tenant.revoke",
		Body: map[string]any{
			"_serverControl": true,
			"tenantId":       "t_alice_1001",
			"membershipId":   "tmb_usr_alice_1",
			"wipeData":       true,
		},
	})
	host.HandleIncoming(ctx, ctrlRaw)
	close(stopCh)
	wg.Wait()

	// Assert tenant.revoke.ack was emitted back to Cloud with ok=true & exact membershipId.
	ackFound := false
	for _, env := range col.snapshot() {
		if env.Type == "tenant.revoke.ack" && env.Body["ok"] == true && env.Body["tenantId"] == "t_alice_1001" && env.Body["membershipId"] == "tmb_usr_alice_1" && env.Body["wipeData"] == true {
			ackFound = true
			break
		}
	}
	if !ackFound {
		t.Fatalf("expected tenant.revoke.ack emitted after RevokeTenant")
	}

	// Single revoke MUST leave aliceRoot permanently deleted (ZERO zombie resurrection!).
	if _, err := os.Stat(aliceRoot); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("SECURITY BREACH [P0-2]: aliceRoot %q resurrected or survived single RevokeTenant, stat err=%v", aliceRoot, err)
	}
	// Late stale frames with revoked membershipId OR empty membershipId MUST be rejected and NOT recreate aliceRoot.
	col.clear()
	host.HandleIncoming(ctx, makeTenantEnvelopeWithMembership("host.sync", "t_alice_1001", "usr_alice", "cp_alice", "tmb_usr_alice_1", map[string]any{}))
	host.HandleIncoming(ctx, makeTenantEnvelopeWithMembership("host.sync", "t_alice_1001", "usr_alice", "cp_alice", "", map[string]any{}))
	if !containsErrorCode(col.snapshot(), protocol.CodeForbiddenForMember) {
		t.Fatalf("expected revoked membership frames rejected with forbidden_for_member")
	}
	if _, err := os.Stat(aliceRoot); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("SECURITY BREACH [P0-2]: stale frames resurrected wiped aliceRoot %q", aliceRoot)
	}
	// Re-invite flow: a brand-new Cloud membershipId cleanly creates a fresh empty sandbox.
	col.clear()
	host.HandleIncoming(ctx, makeTenantEnvelopeWithMembership("workspace.create", "t_alice_1001", "usr_alice", "cp_alice", "tmb_usr_alice_reinvited_2", map[string]any{
		"name": "AliceFreshReinvite",
	}))
	if _, err := os.Stat(aliceRoot); err != nil {
		t.Fatalf("expected fresh re-invite membershipId to recreate clean sandbox, stat err=%v", err)
	}
	if _, err := os.Stat(bobRoot); err != nil {
		t.Fatalf("expected Bob's tenant root untouched after revoking Alice, stat err=%v", err)
	}
}

func containsErrorCode(envs []protocol.Envelope, code string) bool {
	for _, env := range envs {
		if env.Type == "error" && env.Body["code"] == code {
			return true
		}
	}
	return false
}
