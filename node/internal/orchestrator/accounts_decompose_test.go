package orchestrator

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/driver"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

type accountProbeTestDriver struct {
	fakeDriver
	used float64
}

func (d *accountProbeTestDriver) ProbeProfile(_ context.Context, _ map[string]string) (*protocol.EngineQuota, error) {
	lbl := string(d.id) + "@test"
	return &protocol.EngineQuota{Engine: d.id, LoggedIn: true, AccountLabel: &lbl, Buckets: []protocol.QuotaBucket{{Window: "5h", UsedPercent: d.used}}}, nil
}

func TestAccountsDecomposePermissionsDeleteRotationAndConcurrentProbe(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "state", "data")
	skillsDir := filepath.Join(tmp, "skills")
	if err := os.MkdirAll(skillsDir, 0o755); err != nil {
		t.Fatalf("mkdir skills: %v", err)
	}
	pool := newAccountPool(dataDir)

	// 1. Atomic 0600 save + 0700 isolated dir + skills symlinks + 3-engine env/login mapping
	pClaude, err := pool.addProfile(protocol.EngineClaude, "Claude备用", skillsDir)
	if err != nil {
		t.Fatalf("add Claude: %v", err)
	}
	pAgy, err := pool.addProfile(protocol.EngineAntigravity, "Agy备用", skillsDir)
	if err != nil {
		t.Fatalf("add Agy: %v", err)
	}
	if runtime.GOOS != "windows" {
		if st, err := os.Stat(pool.filePath); err != nil || st.Mode().Perm() != 0o600 {
			t.Fatalf("expected accounts.json 0600, got err=%v perm=%v", err, st)
		}
		if st, err := os.Stat(pClaude.ConfigDir); err != nil || st.Mode().Perm() != 0o700 {
			t.Fatalf("expected profile dir 0700, got err=%v perm=%v", err, st)
		}
	}
	if _, err := os.Lstat(filepath.Join(pAgy.ConfigDir, ".agents", "skills")); err != nil {
		t.Fatalf("expected agy .agents/skills symlink: %v", err)
	}
	if ov, iso := envOverridesForProfile(pClaude); iso || ov["CLAUDE_CONFIG_DIR"] != pClaude.ConfigDir || !strings.Contains(loginCommandForProfile(pClaude), "CLAUDE_CONFIG_DIR=") {
		t.Fatalf("claude env/login mismatch: %+v iso=%v", ov, iso)
	}
	if ov, iso := envOverridesForProfile(pAgy); !iso || ov["HOME"] != pAgy.ConfigDir || !strings.Contains(loginCommandForProfile(pAgy), "agy --no-server auth login") {
		t.Fatalf("agy env/login mismatch: %+v iso=%v", ov, iso)
	}
	if loginCommandForProfile(defaultProfileFor(protocol.EngineClaude)) != "claude login" || loginCommandForProfile(defaultProfileFor(protocol.EngineCodex)) != "codex login" || loginCommandForProfile(defaultProfileFor(protocol.EngineAntigravity)) != "agy auth login" {
		t.Fatalf("default login commands mismatch")
	}

	// 2. deleteProfile: reject default, reset active -> default, block outside profilesDir removal
	if _, err := pool.deleteProfile(DefaultAccountID); err == nil {
		t.Fatalf("expected deleting default account to fail")
	}
	outsideDir := filepath.Join(tmp, "outside-keep")
	if err := os.MkdirAll(outsideDir, 0o700); err != nil {
		t.Fatalf("mkdir outside: %v", err)
	}
	pool.mu.Lock()
	pool.cfg.Accounts = append(pool.cfg.Accounts, AccountProfile{ID: "acc_out", Engine: protocol.EngineCodex, Name: "Out", ConfigDir: outsideDir})
	pool.cfg.ActiveByEngine[string(protocol.EngineCodex)] = "acc_out"
	pool.mu.Unlock()
	if eng, err := pool.deleteProfile("acc_out"); err != nil || eng != protocol.EngineCodex || pool.activeProfile(protocol.EngineCodex).ID != DefaultAccountID {
		t.Fatalf("delete active outside profile mismatch: eng=%s err=%v active=%s", eng, err, pool.activeProfile(protocol.EngineCodex).ID)
	}
	if _, err := os.Stat(outsideDir); err != nil {
		t.Fatalf("outsideDir must NOT be removed by deleteProfile: %v", err)
	}

	// 3. pickAutoRotateCandidate thresholds: AutoRotate=false / >=95% / lowest <95%
	pAlt2, err := pool.addProfile(protocol.EngineClaude, "Claude备用2", skillsDir)
	if err != nil {
		t.Fatalf("add Claude 2: %v", err)
	}
	pool.setQuota(protocol.EngineClaude, DefaultAccountID, &protocol.EngineQuota{Engine: protocol.EngineClaude, LoggedIn: true, Buckets: []protocol.QuotaBucket{{UsedPercent: 99}}})
	pool.setQuota(protocol.EngineClaude, pClaude.ID, &protocol.EngineQuota{Engine: protocol.EngineClaude, LoggedIn: true, Buckets: []protocol.QuotaBucket{{UsedPercent: 95}}})
	pool.setQuota(protocol.EngineClaude, pAlt2.ID, &protocol.EngineQuota{Engine: protocol.EngineClaude, LoggedIn: true, Buckets: []protocol.QuotaBucket{{UsedPercent: 25}}})
	if err := pool.setAutoRotate(false); err != nil {
		t.Fatalf("setAutoRotate(false): %v", err)
	}
	if _, to := pool.pickAutoRotateCandidate(protocol.EngineClaude, nil); to != nil {
		t.Fatalf("expected nil rotation when AutoRotate=false, got %+v", to)
	}
	if err := pool.setAutoRotate(true); err != nil {
		t.Fatalf("setAutoRotate(true): %v", err)
	}
	if from, to := pool.pickAutoRotateCandidate(protocol.EngineClaude, nil); from.ID != DefaultAccountID || to == nil || to.ID != pAlt2.ID {
		t.Fatalf("expected rotation default -> %s (25%%), got from=%s to=%+v", pAlt2.ID, from.ID, to)
	}

	// 4. probeAccountPool concurrent (-race): updates quotas, lastQuotas & broadcasts
	var mu sync.Mutex
	var envs []protocol.Envelope
	orch := New("hst_acc", filepath.Join(tmp, "orch", "data"), filepath.Join(tmp, "ws"), map[protocol.EngineID]driver.EngineDriver{
		protocol.EngineClaude: &accountProbeTestDriver{fakeDriver: fakeDriver{id: protocol.EngineClaude}, used: 33},
		protocol.EngineCodex:  &accountProbeTestDriver{fakeDriver: fakeDriver{id: protocol.EngineCodex}, used: 44},
	}, nil, func(env protocol.Envelope) {
		mu.Lock()
		envs = append(envs, env)
		mu.Unlock()
	})
	defer func() { _ = orch.Close() }()
	orch.handleAccountsAdd("claude", "并发探针号")
	orch.probeAccountPool(context.Background(), "", "")
	orch.mu.Lock()
	claudeQ := orch.lastQuotas[protocol.EngineClaude]
	orch.mu.Unlock()
	mu.Lock()
	hasQuotaEvt, hasStateEvt := false, false
	for _, e := range envs {
		if e.Type == "agent.event" && e.Body["kind"] == "quota.updated" {
			hasQuotaEvt = true
		}
		if e.Type == "accounts.state" {
			hasStateEvt = true
		}
	}
	mu.Unlock()
	if claudeQ == nil || !hasQuotaEvt || !hasStateEvt {
		t.Fatalf("probeAccountPool did not update/broadcast: claudeQ=%+v quotaEvt=%v stateEvt=%v", claudeQ, hasQuotaEvt, hasStateEvt)
	}
}
