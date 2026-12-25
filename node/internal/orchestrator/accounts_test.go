package orchestrator

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestAccountPoolIsolationAndAutoRotate(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	skillsDir := filepath.Join(tmp, "skills")
	_ = os.MkdirAll(skillsDir, 0o755)

	pool := newAccountPool(dataDir)

	// 1. Add a secondary Codex account and verify isolated CODEX_HOME & skills symlink
	prof, err := pool.addProfile(protocol.EngineCodex, "工作号", skillsDir)
	if err != nil {
		t.Fatalf("addProfile failed: %v", err)
	}
	envOv, isolated := envOverridesForProfile(prof)
	if isolated || envOv["CODEX_HOME"] != prof.ConfigDir {
		t.Fatalf("unexpected Codex env overrides: %+v isolated=%v", envOv, isolated)
	}
	if !strings.Contains(loginCommandForProfile(prof), "CODEX_HOME=") {
		t.Fatalf("expected CODEX_HOME in login command: %s", loginCommandForProfile(prof))
	}
	if _, err := os.Lstat(filepath.Join(prof.ConfigDir, "skills")); err != nil {
		t.Fatalf("expected skills symlink inside profile dir: %v", err)
	}

	// 2. Simulate default Codex account hitting 100% used, while 工作号 has 12% used
	lbl1, lbl2 := "main@example.com", "work@example.com"
	pool.setQuota(protocol.EngineCodex, DefaultAccountID, &protocol.EngineQuota{
		Engine:       protocol.EngineCodex,
		LoggedIn:     true,
		AccountLabel: &lbl1,
		Buckets:      []protocol.QuotaBucket{{Window: "5h", UsedPercent: 100}},
	})
	pool.setQuota(protocol.EngineCodex, prof.ID, &protocol.EngineQuota{
		Engine:       protocol.EngineCodex,
		LoggedIn:     true,
		AccountLabel: &lbl2,
		Buckets:      []protocol.QuotaBucket{{Window: "5h", UsedPercent: 12}},
	})

	from, to := pool.pickAutoRotateCandidate(protocol.EngineCodex, nil)
	if from.ID != DefaultAccountID || to == nil || to.ID != prof.ID {
		t.Fatalf("expected auto-rotate from default -> %s, got from=%s to=%+v", prof.ID, from.ID, to)
	}
	if cur := pool.activeProfile(protocol.EngineCodex); cur.ID != prof.ID {
		t.Fatalf("expected active profile updated to %s, got %s", prof.ID, cur.ID)
	}

	// 3. Verify persistence across reloads
	reloaded := newAccountPool(dataDir)
	if cur := reloaded.activeProfile(protocol.EngineCodex); cur.ID != prof.ID || cur.Name != "工作号" {
		t.Fatalf("expected persisted active profile %s, got %+v", prof.ID, cur)
	}

	// 4. Verify syncKey keeps backward compatibility for default account and isolates extra accounts
	if k := threadSyncKey("dm", "a1", protocol.EngineCodex, DefaultAccountID); k != "codex" {
		t.Fatalf("expected legacy default syncKey 'codex', got %q", k)
	}
	if k := threadSyncKey("dm", "a1", protocol.EngineCodex, prof.ID); k != "codex:"+prof.ID {
		t.Fatalf("expected per-account syncKey 'codex:%s', got %q", prof.ID, k)
	}
}
