package orchestrator

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestAutopilotConstitution_ReadTruncateAndMissing(t *testing.T) {
	wsDir := t.TempDir()

	// Missing EVOLUTION.md returns found=false and never creates any file.
	clean, text, found := readAutopilotConstitution(wsDir, "")
	if clean != protocol.DefaultAutopilotConstitutionPath || found || text != "" {
		t.Fatalf("expected missing default constitution, got clean=%q found=%v text=%q", clean, found, text)
	}
	if _, err := os.Stat(filepath.Join(wsDir, protocol.DefaultAutopilotConstitutionPath)); !os.IsNotExist(err) {
		t.Fatalf("expected missing EVOLUTION.md not to be auto-created, stat err=%v", err)
	}

	// Normal read of default EVOLUTION.md.
	if err := os.WriteFile(filepath.Join(wsDir, "EVOLUTION.md"), []byte("  # 产品宪法\n第一原则：100% 纯本地。\n"), 0o600); err != nil {
		t.Fatalf("write EVOLUTION.md: %v", err)
	}
	clean, text, found = readAutopilotConstitution(wsDir, "./EVOLUTION.md")
	if !found || clean != "EVOLUTION.md" || !strings.Contains(text, "100% 纯本地") {
		t.Fatalf("unexpected normal read: clean=%q found=%v text=%q", clean, found, text)
	}

	// Over-limit (>2400 runes) file must be truncated with "...(已截断)".
	longBody := strings.Repeat("宪", autopilotConstitutionMaxRunes+300)
	if err := os.WriteFile(filepath.Join(wsDir, "LONG.md"), []byte(longBody), 0o600); err != nil {
		t.Fatalf("write LONG.md: %v", err)
	}
	clean, text, found = readAutopilotConstitution(wsDir, "LONG.md")
	if !found || clean != "LONG.md" || !strings.HasSuffix(text, "...(已截断)") {
		t.Fatalf("expected truncated constitution, got clean=%q found=%v suffix=%q", clean, found, text[max(0, len(text)-20):])
	}
	if gotRunes := len([]rune(strings.TrimSuffix(text, "...(已截断)"))); gotRunes != autopilotConstitutionMaxRunes {
		t.Fatalf("expected %d runes before suffix, got %d", autopilotConstitutionMaxRunes, gotRunes)
	}
}

func TestAutopilotConstitution_SecurityGuardsAndSymlinkEscape(t *testing.T) {
	wsDir := t.TempDir()
	outsideDir := t.TempDir()
	secretOutside := filepath.Join(outsideDir, "secret.md")
	if err := os.WriteFile(secretOutside, []byte("TOP_SECRET_OUTSIDE"), 0o600); err != nil {
		t.Fatalf("write outside secret: %v", err)
	}
	// Seed sensitive files inside workspace.
	for _, rel := range []string{".git/config", ".ssh/id_rsa", ".env", ".musedesk/data/node.db"} {
		full := filepath.Join(wsDir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(full), 0o700); err != nil {
			t.Fatalf("mkdir %s: %v", rel, err)
		}
		if err := os.WriteFile(full, []byte("SENSITIVE"), 0o600); err != nil {
			t.Fatalf("write %s: %v", rel, err)
		}
	}

	// Reject illegal syntax, traversal, absolute paths, Windows reserved names, and sensitive dirs/files.
	badPaths := []string{
		"/etc/passwd",
		`C:\Windows\win.ini`,
		"../secret.md",
		"docs/../../secret.md",
		"file:///etc/passwd",
		"bad\x00path.md",
		strings.Repeat("a", protocol.MaxAutopilotConstitutionPathLen+1),
		"CON.md",
		"docs/NUL.txt",
		".git/config",
		".ssh/id_rsa",
		".env",
		".musedesk/data/node.db",
	}
	for _, bad := range badPaths {
		if _, err := validateAutopilotConstitutionRelPath(bad); err == nil {
			t.Fatalf("expected validateAutopilotConstitutionRelPath(%q) to fail", bad)
		}
		if _, text, found := readAutopilotConstitution(wsDir, bad); found || text != "" {
			t.Fatalf("expected readAutopilotConstitution(%q) rejected, got found=%v text=%q", bad, found, text)
		}
	}

	// NormalizeAutopilotConfig must fall back to EVOLUTION.md if DB holds a corrupted path.
	norm := protocol.NormalizeAutopilotConfig(protocol.ThreadAutopilotConfig{ConstitutionPath: "../escape.md"})
	if norm.ConstitutionPath != protocol.DefaultAutopilotConstitutionPath {
		t.Fatalf("expected fallback to EVOLUTION.md, got %q", norm.ConstitutionPath)
	}

	// Symlink inside workspace pointing outside workspace MUST be blocked via EvalSymlinks.
	linkPath := filepath.Join(wsDir, "LINK.md")
	if err := os.Symlink(secretOutside, linkPath); err == nil {
		if _, text, found := readAutopilotConstitution(wsDir, "LINK.md"); found || strings.Contains(text, "TOP_SECRET_OUTSIDE") {
			t.Fatalf("expected symlink escape blocked, got found=%v text=%q", found, text)
		}
	}
}

func TestAutopilotControls_ConstitutionPathValidationPersistenceAndWire(t *testing.T) {
	dataDir, wsDir := t.TempDir(), t.TempDir()
	docsDir := filepath.Join(wsDir, "docs")
	if err := os.MkdirAll(docsDir, 0o700); err != nil {
		t.Fatalf("mkdir docs: %v", err)
	}
	if err := os.WriteFile(filepath.Join(docsDir, "PRINCIPLES.md"), []byte("架构红线"), 0o600); err != nil {
		t.Fatalf("write PRINCIPLES.md: %v", err)
	}

	o := New("h_ap_ctl", dataDir, wsDir, nil, nil, nil)
	defer func() { _ = o.Close() }()
	a1 := o.CreateAgent("负责人", "Lead", protocol.EngineClaude, wsDir)
	a2 := o.CreateAgent("研发", "Dev", protocol.EngineClaude, wsDir)
	grp := o.CreateGroup("宪法配置群", []string{a1.ID, a2.ID}, a1.ID, wsDir)
	scope := testThreadScope(o, grp.ID)

	// Invalid path rejected without writing to DB.
	badCfg := protocol.ThreadAutopilotConfig{ConstitutionPath: "../escape.md"}
	if err := o.SetThreadAutopilot(grp.ID, true, &badCfg); err == nil {
		t.Fatalf("expected SetThreadAutopilot to reject traversal path")
	}
	if err := o.SetThreadAutopilot(grp.ID, true, &protocol.ThreadAutopilotConfig{ConstitutionPath: ".git/config"}); err == nil {
		t.Fatalf("expected SetThreadAutopilot to reject sensitive .git/config")
	}

	// Valid custom path persists and probes ConstitutionFound=true.
	goodCfg := protocol.ThreadAutopilotConfig{ConstitutionPath: "docs/PRINCIPLES.md"}
	if err := o.SetThreadAutopilot(grp.ID, true, &goodCfg); err != nil {
		t.Fatalf("SetThreadAutopilot valid path: %v", err)
	}
	apRow, _ := o.Store().GetThreadRunAutopilot(grp.ID, scope, time.Now())
	if apRow == nil || apRow.Config.ConstitutionPath != "docs/PRINCIPLES.md" {
		t.Fatalf("expected persisted docs/PRINCIPLES.md, got %+v", apRow)
	}
	o.mu.Lock()
	foundCustom := o.threads[grp.ID].Autopilot != nil && o.threads[grp.ID].Autopilot.ConstitutionFound
	o.threads[grp.ID].Autopilot.LastSignalCount = 3
	o.mu.Unlock()
	if !foundCustom {
		t.Fatalf("expected ConstitutionFound=true for existing docs/PRINCIPLES.md")
	}

	// Wire update omitting constitutionPath preserves custom path and LastSignalCount.
	o.handleIncomingRuntime(context.Background(), protocol.Envelope{
		Type: protocol.EnvelopeTypeRuntimeSetAutopilot,
		Body: map[string]any{"threadId": grp.ID, "enabled": true, "config": map[string]any{"maxWavesPerDay": float64(8)}},
	})
	apRow, _ = o.Store().GetThreadRunAutopilot(grp.ID, scope, time.Now())
	if apRow == nil || apRow.Config.ConstitutionPath != "docs/PRINCIPLES.md" || apRow.Config.MaxWavesPerDay != 8 {
		t.Fatalf("expected omitted constitutionPath preserved, got %+v", apRow)
	}
	o.mu.Lock()
	sigPreserved := o.threads[grp.ID].Autopilot.LastSignalCount
	o.mu.Unlock()
	if sigPreserved != 3 {
		t.Fatalf("expected LastSignalCount=3 preserved across control update, got %d", sigPreserved)
	}

	// Explicit empty constitutionPath resets to default EVOLUTION.md (missing => ConstitutionFound=false).
	o.handleIncomingRuntime(context.Background(), protocol.Envelope{
		Type: protocol.EnvelopeTypeRuntimeSetAutopilot,
		Body: map[string]any{"threadId": grp.ID, "enabled": true, "config": map[string]any{"constitutionPath": ""}},
	})
	apRow, _ = o.Store().GetThreadRunAutopilot(grp.ID, scope, time.Now())
	if apRow == nil || apRow.Config.ConstitutionPath != protocol.DefaultAutopilotConstitutionPath {
		t.Fatalf("expected reset to EVOLUTION.md, got %+v", apRow)
	}
	o.mu.Lock()
	foundDefault := o.threads[grp.ID].Autopilot.ConstitutionFound
	o.mu.Unlock()
	if foundDefault {
		t.Fatalf("expected ConstitutionFound=false when EVOLUTION.md does not exist")
	}
}

func TestAutopilotPreWaveSignals_WorkspaceIsolationAndZeroGlobalErrors(t *testing.T) {
	dataDir, wsDir := t.TempDir(), t.TempDir()
	o := New("h_ap_iso", dataDir, wsDir, nil, nil, nil)
	defer func() { _ = o.Close() }()

	// Populate global recentErrors with a secret token that must NEVER leak into pre-wave signals.
	o.recentErrors.Record("sync", "ERR", "GLOBAL_SECRET_LEAK_TOKEN_999")

	// Seed defects in ws_a (open + candidate + dismissed) and ws_b (open critical).
	seed := []storage.EvolutionDefectRow{
		{WorkspaceID: "ws_a", SignalType: "db_warn", Severity: "warn", Fingerprint: "a:w1", Title: "WS-A 轻微告警 1", Evidence: "ev1", Status: storage.EvolutionDefectStatusOpen, LastSeenAt: 100},
		{WorkspaceID: "ws_a", SignalType: "db_crit", Severity: "critical", Fingerprint: "a:c1", Title: "WS-A 严重阻塞", Evidence: "ev_crit", Status: storage.EvolutionDefectStatusCandidate, LastSeenAt: 90},
		{WorkspaceID: "ws_a", SignalType: "db_dis", Severity: "critical", Fingerprint: "a:d1", Title: "WS-A 已忽略缺陷", Evidence: "ev_dis", Status: storage.EvolutionDefectStatusDismissed, LastSeenAt: 200},
		{WorkspaceID: "ws_a", SignalType: "db_w2", Severity: "warn", Fingerprint: "a:w2", Title: "WS-A 告警 2", Status: storage.EvolutionDefectStatusOpen, LastSeenAt: 102},
		{WorkspaceID: "ws_a", SignalType: "db_w3", Severity: "warn", Fingerprint: "a:w3", Title: "WS-A 告警 3", Status: storage.EvolutionDefectStatusOpen, LastSeenAt: 103},
		{WorkspaceID: "ws_a", SignalType: "db_w4", Severity: "warn", Fingerprint: "a:w4", Title: "WS-A 告警 4", Status: storage.EvolutionDefectStatusOpen, LastSeenAt: 104},
		{WorkspaceID: "ws_a", SignalType: "db_w5", Severity: "warn", Fingerprint: "a:w5", Title: "WS-A 告警 5", Status: storage.EvolutionDefectStatusOpen, LastSeenAt: 105},
		{WorkspaceID: "ws_b", SignalType: "db_leak", Severity: "critical", Fingerprint: "b:secret", Title: "WS-B 机密缺陷", Evidence: "WS_B_PRIVATE", Status: storage.EvolutionDefectStatusOpen, LastSeenAt: 999},
	}
	for _, row := range seed {
		if _, err := o.Store().UpsertEvolutionDefect(row); err != nil {
			t.Fatalf("seed defect %s: %v", row.Fingerprint, err)
		}
		if row.Status != storage.EvolutionDefectStatusOpen {
			id := storage.EvolutionDefectID(row.WorkspaceID, row.Fingerprint)
			if err := o.Store().UpdateEvolutionDefectStatus(row.WorkspaceID, id, storage.EvolutionDefectStatusOpen, row.Status, row.LastSeenAt); err != nil {
				t.Fatalf("update defect status %s: %v", row.Fingerprint, err)
			}
		}
	}

	sigs := o.collectAutopilotPreWaveSignals(context.Background(), "ws_a")
	if len(sigs) != autopilotMaxPreWaveSignals {
		t.Fatalf("expected capped %d signals, got %d (%v)", autopilotMaxPreWaveSignals, len(sigs), sigs)
	}
	if !strings.HasPrefix(sigs[0], "[critical] WS-A 严重阻塞") {
		t.Fatalf("expected critical defect sorted first, got %q", sigs[0])
	}
	joined := strings.Join(sigs, "\n")
	for _, forbidden := range []string{"WS-B 机密缺陷", "WS_B_PRIVATE", "WS-A 已忽略缺陷", "GLOBAL_SECRET_LEAK_TOKEN_999"} {
		if strings.Contains(joined, forbidden) {
			t.Fatalf("forbidden cross-workspace/dismissed/global content %q leaked into signals: %s", forbidden, joined)
		}
	}
}

func TestAutopilotCooldownWakeup_InjectsConstitutionAndSignalsAndSyncsState(t *testing.T) {
	dataDir, wsDir := t.TempDir(), t.TempDir()
	if err := os.WriteFile(filepath.Join(wsDir, "EVOLUTION.md"), []byte("# 群产品宪法\n严禁引入付费墙。"), 0o600); err != nil {
		t.Fatalf("write EVOLUTION.md: %v", err)
	}

	var mu sync.Mutex
	var prompts []string
	var lastBroadcastFound bool
	var lastBroadcastSignals int

	drv := &autoMockDriver{
		id: protocol.EngineClaude,
		onPrompt: func(_ context.Context, prompt string, _ driver.SessionOptions, evCh chan protocol.AgentEvent) {
			mu.Lock()
			prompts = append(prompts, prompt)
			n := len(prompts)
			mu.Unlock()
			evCh <- protocol.AgentEvent{Kind: "message.delta", Delta: "波次收口\nWAVE_DONE"}
			evCh <- protocol.AgentEvent{Kind: "turn.completed", Status: "completed"}
			_ = n
		},
	}

	o := New("h_ap_wake", dataDir, wsDir, map[protocol.EngineID]driver.EngineDriver{protocol.EngineClaude: drv}, nil, func(env protocol.Envelope) {
		if env.Type == protocol.EnvelopeTypeRuntimeStateUpdated {
			if ap, ok := env.Body["autopilot"].(*protocol.ThreadAutopilotState); ok && ap != nil {
				mu.Lock()
				lastBroadcastFound = ap.ConstitutionFound
				lastBroadcastSignals = ap.LastSignalCount
				mu.Unlock()
			}
		}
	})
	defer func() { _ = o.Close() }()
	o.auto.autopilotCooldownDelayFn = func(int) time.Duration { return 25 * time.Millisecond }
	o.recentErrors.Record("sync", "ERR", "MUST_NOT_LEAK_TO_WAKEUP_PROMPT")

	a1 := o.CreateAgent("负责人", "Lead", protocol.EngineClaude, wsDir)
	a2 := o.CreateAgent("研发", "Dev", protocol.EngineClaude, wsDir)
	grp := o.CreateGroup("宪法续波群", []string{a1.ID, a2.ID}, a1.ID, wsDir)
	scope := testThreadScope(o, grp.ID)

	if _, err := o.Store().UpsertEvolutionDefect(storage.EvolutionDefectRow{
		WorkspaceID: scope, SignalType: "build_red", Severity: "critical", Fingerprint: "ci:red", Title: "构建门禁告警", Evidence: "1 failure", Status: storage.EvolutionDefectStatusOpen, LastSeenAt: time.Now().UnixMilli(),
	}); err != nil {
		t.Fatalf("seed defect: %v", err)
	}
	cfg := protocol.ThreadAutopilotConfig{MaxWavesPerDay: 2, MaxTurnsPerWave: 20, MaxConsecutiveFailures: 2, CooldownSec: 15}
	if err := o.SetThreadAutopilot(grp.ID, true, &cfg); err != nil {
		t.Fatalf("SetThreadAutopilot: %v", err)
	}

	o.HandleUserMessage(context.Background(), grp.ID, "开始第 1 波")
	waitCooldownCond(t, 5*time.Second, func() bool {
		row, _ := o.Store().GetThreadRun(grp.ID, scope)
		return row != nil && row.Status == storage.RunStatusCompleted
	}, "2 waves completion with constitution and signals")

	mu.Lock()
	gotPrompts := append([]string(nil), prompts...)
	gotFound := lastBroadcastFound
	gotSignals := lastBroadcastSignals
	mu.Unlock()
	if len(gotPrompts) != 2 {
		t.Fatalf("expected 2 prompts (wave 1 + cooldown wakeup wave 2), got %d", len(gotPrompts))
	}
	wakePrompt := gotPrompts[1]
	if !strings.Contains(wakePrompt, "[群产品宪法: EVOLUTION.md]") || !strings.Contains(wakePrompt, "严禁引入付费墙") {
		t.Fatalf("expected wakeup prompt to include constitution, got: %s", wakePrompt)
	}
	if !strings.Contains(wakePrompt, "[启动前只读巡检信号 (1 条)]") || !strings.Contains(wakePrompt, "构建门禁告警") {
		t.Fatalf("expected wakeup prompt to include pre-wave signals, got: %s", wakePrompt)
	}
	if strings.Contains(wakePrompt, "MUST_NOT_LEAK_TO_WAKEUP_PROMPT") {
		t.Fatalf("global recentErrors leaked into wakeup prompt: %s", wakePrompt)
	}
	if !gotFound || gotSignals != 1 {
		t.Fatalf("expected broadcast ConstitutionFound=true & LastSignalCount=1, got found=%v signals=%d", gotFound, gotSignals)
	}
}

func TestAutopilotWireReject_BroadcastsAuthoritativeRollbackAndCASGuard(t *testing.T) {
	dataDir, wsDir := t.TempDir(), t.TempDir()
	if err := os.WriteFile(filepath.Join(wsDir, "EVOLUTION.md"), []byte("# 宪法"), 0o600); err != nil {
		t.Fatalf("write EVOLUTION.md: %v", err)
	}
	docsDir := filepath.Join(wsDir, "docs")
	if err := os.MkdirAll(docsDir, 0o700); err != nil {
		t.Fatalf("mkdir docs: %v", err)
	}
	if err := os.WriteFile(filepath.Join(docsDir, "PRINCIPLES.md"), []byte("# 原则"), 0o600); err != nil {
		t.Fatalf("write PRINCIPLES.md: %v", err)
	}

	var mu sync.Mutex
	var errCodes []string
	var broadcasts []*protocol.ThreadAutopilotState
	o := New("h_ap_rb", dataDir, wsDir, nil, nil, func(env protocol.Envelope) {
		mu.Lock()
		defer mu.Unlock()
		if env.Type == protocol.EnvelopeTypeAgentEvent && env.Body["kind"] == "error" {
			if code, _ := env.Body["code"].(string); code != "" {
				errCodes = append(errCodes, code)
			}
		}
		if env.Type == protocol.EnvelopeTypeRuntimeStateUpdated {
			if ap, ok := env.Body["autopilot"].(*protocol.ThreadAutopilotState); ok && ap != nil {
				broadcasts = append(broadcasts, ap.Clone())
			}
		}
	})
	defer func() { _ = o.Close() }()

	a1 := o.CreateAgent("负责人", "Lead", protocol.EngineClaude, wsDir)
	a2 := o.CreateAgent("研发", "Dev", protocol.EngineClaude, wsDir)
	grp := o.CreateGroup("回滚群", []string{a1.ID, a2.ID}, a1.ID, wsDir)

	// 1) Brand-new group (th.Autopilot == nil) receiving sensitive ".env" must emit error AND rollback runtime.state.updated.
	o.handleIncomingRuntime(context.Background(), protocol.Envelope{
		Type: protocol.EnvelopeTypeRuntimeSetAutopilot,
		Body: map[string]any{"threadId": grp.ID, "enabled": true, "config": map[string]any{"constitutionPath": ".env"}},
	})
	mu.Lock()
	if len(errCodes) != 1 || errCodes[0] != "invalid_autopilot_config" {
		mu.Unlock()
		t.Fatalf("expected invalid_autopilot_config error, got %v", errCodes)
	}
	if len(broadcasts) == 0 {
		mu.Unlock()
		t.Fatalf("expected authoritative runtime.state.updated rollback on invalid wire config")
	}
	rb1 := broadcasts[len(broadcasts)-1]
	mu.Unlock()
	if rb1.Enabled || rb1.Config.ConstitutionPath != protocol.DefaultAutopilotConstitutionPath || !rb1.ConstitutionFound {
		t.Fatalf("unexpected rollback state for fresh group: %+v", rb1)
	}

	// 2) Valid custom path then rejected "../escape.md" must roll back to docs/PRINCIPLES.md and preserve LastSignalCount.
	if err := o.SetThreadAutopilot(grp.ID, true, &protocol.ThreadAutopilotConfig{ConstitutionPath: "docs/PRINCIPLES.md"}); err != nil {
		t.Fatalf("SetThreadAutopilot custom: %v", err)
	}
	o.mu.Lock()
	o.threads[grp.ID].Autopilot.LastSignalCount = 4
	o.mu.Unlock()
	o.handleIncomingRuntime(context.Background(), protocol.Envelope{
		Type: protocol.EnvelopeTypeRuntimeSetAutopilot,
		Body: map[string]any{"threadId": grp.ID, "enabled": true, "config": map[string]any{"constitutionPath": "../escape.md"}},
	})
	mu.Lock()
	rb2 := broadcasts[len(broadcasts)-1]
	mu.Unlock()
	if !rb2.Enabled || rb2.Config.ConstitutionPath != "docs/PRINCIPLES.md" || !rb2.ConstitutionFound || rb2.LastSignalCount != 4 {
		t.Fatalf("unexpected rollback state for configured group: %+v", rb2)
	}

	// 3) CAS guard (P2-2): stale expectedPath must not clobber current ConstitutionFound.
	o.applyAutopilotContextMeta(grp.ID, "EVOLUTION.md", false, nil)
	o.mu.Lock()
	stillFound := o.threads[grp.ID].Autopilot.ConstitutionFound
	o.mu.Unlock()
	if !stillFound {
		t.Fatalf("expected stale expectedPath probe to be ignored by CAS guard")
	}
	o.applyAutopilotContextMeta(grp.ID, "docs/PRINCIPLES.md", false, nil)
	o.mu.Lock()
	updatedFound := o.threads[grp.ID].Autopilot.ConstitutionFound
	o.mu.Unlock()
	if updatedFound {
		t.Fatalf("expected matching expectedPath probe to update ConstitutionFound")
	}
}
