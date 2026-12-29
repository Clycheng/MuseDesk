package skillhub

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestMarketPainMinerEmbeddedScriptSyncAndPythonUnitTests(t *testing.T) {
	assets, err := EmbeddedOfficialSkills()
	if err != nil {
		t.Fatalf("EmbeddedOfficialSkills failed: %v", err)
	}
	var found *OfficialSkillAsset
	for i := range assets {
		if assets[i].ID == "market-pain-miner" {
			found = &assets[i]
			break
		}
	}
	if found == nil {
		t.Fatalf("market-pain-miner missing from EmbeddedOfficialSkills")
	}
	if IsLocalOnlyOfficialSkill("market-pain-miner") {
		t.Fatalf("market-pain-miner must remain available in cloud sandbox (not local-only)")
	}
	if !strings.Contains(string(found.Content), `version: "1.1.0"`) {
		t.Fatalf("market-pain-miner SKILL.md expected version 1.1.0")
	}
	var scriptBytes []byte
	for _, ef := range found.ExtraFiles {
		if ef.RelPath == "scripts/mine_pain_points.py" {
			scriptBytes = ef.Content
			break
		}
	}
	if len(scriptBytes) == 0 {
		t.Fatalf("market-pain-miner missing embedded scripts/mine_pain_points.py")
	}

	forbidden := []string{"/users/", "/home/", `c:\users\`, "file:///", "sk-", "ghp_"}
	lowerScript := strings.ToLower(string(scriptBytes))
	for _, tok := range forbidden {
		if strings.Contains(lowerScript, tok) {
			t.Fatalf("mine_pain_points.py contains forbidden token %q", tok)
		}
	}

	// Verify SyncAll extracts scripts/mine_pain_points.py to disk cleanly.
	home := t.TempDir()
	h := &Hub{HomeDir: home}
	if err := h.SyncAll(); err != nil {
		t.Fatalf("SyncAll failed: %v", err)
	}
	extracted := filepath.Join(h.OfficialSkillsDir(), "market-pain-miner", "scripts", "mine_pain_points.py")
	if info, statErr := os.Stat(extracted); statErr != nil || info.Size() == 0 {
		t.Fatalf("expected synced script at %s, err=%v", extracted, statErr)
	}

	pyBin, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 not available in PATH")
	}
	testFile := filepath.Join("testdata", "test_mine_pain_points.py")
	cmd := exec.Command(pyBin, "-B", "-m", "unittest", "-v", testFile)
	cmd.Env = append(os.Environ(), "PYTHONDONTWRITEBYTECODE=1")
	out, runErr := cmd.CombinedOutput()
	if runErr != nil {
		t.Fatalf("python offline unit tests failed: %v\n%s", runErr, string(out))
	}
}
