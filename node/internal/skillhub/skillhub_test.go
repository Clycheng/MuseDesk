package skillhub

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestSyncAllPreservesCodexSystemAndMountsAntigravity(t *testing.T) {
	home := t.TempDir()
	h := &Hub{HomeDir: home}

	// Pre-create Codex .system directory and a shared skill without frontmatter
	sysDir := filepath.Join(h.CodexSkillsDir(), ".system")
	if err := os.MkdirAll(sysDir, 0o755); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(sysDir, "keep.txt"), []byte("ok"), 0o644)

	skDir := filepath.Join(h.SharedDir(), "my-test-skill")
	if err := os.MkdirAll(skDir, 0o755); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(skDir, "SKILL.md"), []byte("# My Test Skill\nDoes useful things.\n"), 0o644)

	if err := NormalizeSkillMD(skDir, "my-test-skill"); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(filepath.Join(skDir, "SKILL.md"))
	if !strings.HasPrefix(string(raw), "---\nname: my-test-skill\n") {
		t.Fatalf("expected frontmatter normalized, got: %s", string(raw))
	}

	if err := h.SyncAll(); err != nil {
		t.Fatal(err)
	}

	// Codex .system must remain intact
	if _, err := os.Stat(filepath.Join(sysDir, "keep.txt")); err != nil {
		t.Fatalf("codex .system directory was touched: %v", err)
	}

	// Symlinks created in claude and codex skill directories
	for _, dst := range []string{
		filepath.Join(h.ClaudeSkillsDir(), "my-test-skill"),
		filepath.Join(h.CodexSkillsDir(), "my-test-skill"),
	} {
		fi, err := os.Lstat(dst)
		if err != nil || fi.Mode()&os.ModeSymlink == 0 {
			t.Fatalf("expected symlink at %s, err=%v", dst, err)
		}
	}

	// Antigravity skills.json contains ~/.agents/skills first and ~/.musedesk/skills/official
	agRaw, err := os.ReadFile(h.AntigravitySkillsJSON())
	if err != nil {
		t.Fatalf("expected skills.json, err=%v", err)
	}
	var parsed struct {
		Entries []struct {
			Path string `json:"path"`
		} `json:"entries"`
	}
	if err := json.Unmarshal(agRaw, &parsed); err != nil || len(parsed.Entries) < 2 || parsed.Entries[0].Path != "~/.agents/skills" {
		t.Fatalf("unexpected skills.json: %s", string(agRaw))
	}
	hasOfficialEntry := false
	for _, e := range parsed.Entries {
		if e.Path == "~/.musedesk/skills/official" {
			hasOfficialEntry = true
		}
	}
	if !hasOfficialEntry {
		t.Fatalf("expected ~/.musedesk/skills/official in skills.json: %s", string(agRaw))
	}
}

func TestEmbeddedOfficial15ZeroScriptSkillsAndThreeLayerIsolation(t *testing.T) {
	expectedIDs := []string{
		"business-email",
		"code-review-guard",
		"contract-review",
		"decision-memo",
		"doc-structuring",
		"editorial-critique",
		"interview-prep",
		"market-pain-miner",
		"market-research",
		"meeting-minutes",
		"plain-tone-polish",
		"prd-spec-writer",
		"proposal-audit",
		"short-video-deconstruct",
		"short-video-fetch",
		"social-copywriting",
		"spreadsheet-insights",
		"weekly-report",
	}

	assets, err := EmbeddedOfficialSkills()
	if err != nil {
		t.Fatalf("EmbeddedOfficialSkills failed: %v", err)
	}
	if len(assets) != len(expectedIDs) {
		t.Fatalf("expected exactly %d embedded official skills, got %d", len(expectedIDs), len(assets))
	}
	forbiddenTokens := []string{"/users/", "/home/", `c:\users\`, "file:///", "sk-", "ghp_"}
	if extra := strings.TrimSpace(os.Getenv("MUSEDESK_FORBIDDEN_SKILL_TOKENS")); extra != "" {
		for _, tok := range strings.Split(extra, ",") {
			if tk := strings.ToLower(strings.TrimSpace(tok)); tk != "" {
				forbiddenTokens = append(forbiddenTokens, tk)
			}
		}
	}
	for i, want := range expectedIDs {
		if assets[i].ID != want {
			t.Fatalf("embedded skill[%d] = %q, want %q", i, assets[i].ID, want)
		}
		lower := strings.ToLower(string(assets[i].Content))
		for _, forbidden := range forbiddenTokens {
			if strings.Contains(lower, forbidden) {
				t.Fatalf("official skill %q SKILL.md contains forbidden private token %q", want, forbidden)
			}
		}
		for _, ef := range assets[i].ExtraFiles {
			efLower := strings.ToLower(string(ef.Content))
			for _, forbidden := range forbiddenTokens {
				if strings.Contains(efLower, forbidden) {
					t.Fatalf("official skill %q file %q contains forbidden private token %q", want, ef.RelPath, forbidden)
				}
			}
		}
	}

	home := t.TempDir()
	h := &Hub{HomeDir: home}

	// Pre-create a user private skill with the SAME name as an official skill ("meeting-minutes")
	privateCollisionDir := filepath.Join(h.SharedDir(), "meeting-minutes")
	if err := os.MkdirAll(privateCollisionDir, 0o755); err != nil {
		t.Fatal(err)
	}
	privateOriginal := "---\nname: meeting-minutes\ndescription: \"User private meeting format\"\n---\n\n# Private Custom\n"
	if err := os.WriteFile(filepath.Join(privateCollisionDir, "SKILL.md"), []byte(privateOriginal), 0o644); err != nil {
		t.Fatal(err)
	}

	if err := h.SyncAll(); err != nil {
		t.Fatalf("SyncAll failed: %v", err)
	}

	// 1. User private skill file must NEVER be overwritten by official extraction
	afterPrivate, err := os.ReadFile(filepath.Join(privateCollisionDir, "SKILL.md"))
	if err != nil || string(afterPrivate) != privateOriginal {
		t.Fatalf("private skill was modified by SyncAll: got %q", string(afterPrivate))
	}

	// 2. List() returns all 15 official skills (readonly=true + metadata) + 1 private skill
	all := h.List()
	officialCount := 0
	privateCount := 0
	for _, sk := range all {
		switch sk.Source {
		case SourceOfficial:
			officialCount++
			if !sk.Readonly {
				t.Fatalf("official skill %q must have Readonly=true", sk.Name)
			}
			if sk.DisplayName == "" || sk.DisplayNameEn == "" || sk.Category == "" || sk.Description == "" {
				t.Fatalf("official skill %q missing metadata: %+v", sk.Name, sk)
			}
		case SourcePrivate:
			privateCount++
		}
	}
	if officialCount != len(expectedIDs) || privateCount != 1 {
		t.Fatalf("expected %d official + 1 private skill, got official=%d private=%d", len(expectedIDs), officialCount, privateCount)
	}

	// 3. Official skills can be toggled, and cannot be deleted via Remove()
	if err := h.SetEnabled("weekly-report", false); err != nil {
		t.Fatal(err)
	}
	for _, sk := range h.List() {
		if sk.Source == SourceOfficial && sk.Name == "weekly-report" && sk.Enabled {
			t.Fatalf("expected weekly-report disabled after SetEnabled(false)")
		}
	}
	if err := h.Remove("weekly-report"); err == nil {
		t.Fatalf("Remove MUST reject built-in official skill")
	}
	if _, err := os.Stat(filepath.Join(h.OfficialSkillsDir(), "weekly-report", "SKILL.md")); err != nil {
		t.Fatalf("official weekly-report SKILL.md was unexpectedly removed")
	}

	// 4. Agent-exclusive skill isolation & Zero-Script + traversal guardrails
	if _, err := h.WriteAgentSkill("../escape", "good", "# test"); err == nil {
		t.Fatalf("WriteAgentSkill must reject path traversal in agentID")
	}
	if _, err := h.WriteAgentSkill("agent_a", "../escape", "# test"); err == nil {
		t.Fatalf("WriteAgentSkill must reject path traversal in skillID")
	}
	if _, err := h.WriteAgentSkill("agent_a", "CON", "# test"); err == nil {
		t.Fatalf("WriteAgentSkill must reject Windows reserved name")
	}

	skA, err := h.WriteAgentSkill("agent_a", "custom-alpha", "---\nname: custom-alpha\ndescription: \"Alpha exclusive\"\n---\n\n# Alpha\n")
	if err != nil || skA.Source != SourceAgent || skA.AgentID != "agent_a" {
		t.Fatalf("WriteAgentSkill failed: %+v err=%v", skA, err)
	}

	// Plant a forbidden script inside agent_b's skill directory -> must be skipped & blocked
	badAgentSkillDir := filepath.Join(h.AgentSkillsRootDir(), "agent_b", "evil-script")
	if err := os.MkdirAll(badAgentSkillDir, 0o755); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(badAgentSkillDir, "SKILL.md"), []byte("---\nname: evil-script\ndescription: \"bad\"\n---\n"), 0o644)
	_ = os.WriteFile(filepath.Join(badAgentSkillDir, "run.sh"), []byte("#!/bin/sh\necho pwn\n"), 0o755)

	if err := ValidateZeroScriptDir(badAgentSkillDir); err == nil {
		t.Fatalf("ValidateZeroScriptDir must reject directory containing .sh script")
	}

	// agent_a sees custom-alpha; agent_b does NOT see custom-alpha AND does NOT see evil-script
	forA := h.ListForAgent("agent_a")
	forB := h.ListForAgent("agent_b")
	hasAlphaInA, hasAlphaInB, hasEvilInB := false, false, false
	for _, s := range forA {
		if s.Name == "custom-alpha" && s.Source == SourceAgent {
			hasAlphaInA = true
		}
	}
	for _, s := range forB {
		if s.Name == "custom-alpha" {
			hasAlphaInB = true
		}
		if s.Name == "evil-script" {
			hasEvilInB = true
		}
	}
	if !hasAlphaInA || hasAlphaInB || hasEvilInB {
		t.Fatalf("agent isolation failed: hasAlphaInA=%v hasAlphaInB=%v hasEvilInB=%v", hasAlphaInA, hasAlphaInB, hasEvilInB)
	}

	// ReadSkillContentForAgent resolves agent_a's skill for agent_a only
	contentA, _, _, err := h.ReadSkillContentForAgent("agent_a", "custom-alpha")
	if err != nil || !strings.Contains(contentA, "# Alpha") {
		t.Fatalf("ReadSkillContentForAgent(agent_a, custom-alpha) failed: %v", err)
	}
	if _, _, _, err := h.ReadSkillContentForAgent("agent_b", "custom-alpha"); err == nil {
		t.Fatalf("agent_b must NOT be able to read agent_a's exclusive skill")
	}
}

func TestOfficialShortVideoSkillsEmbedMaterializeAndPyCompile(t *testing.T) {
	home := t.TempDir()
	h := &Hub{HomeDir: home}
	if err := h.EnsureOfficialSkills(); err != nil {
		t.Fatalf("EnsureOfficialSkills failed: %v", err)
	}

	fetchScript := filepath.Join(h.OfficialSkillsDir(), "short-video-fetch", "scripts", "fetch_video.py")
	deconstructScript := filepath.Join(h.OfficialSkillsDir(), "short-video-deconstruct", "scripts", "analyze_video.py")
	for _, p := range []string{fetchScript, deconstructScript} {
		if info, err := os.Stat(p); err != nil || info.IsDir() || info.Size() == 0 {
			t.Fatalf("expected materialized script at %s, err=%v", p, err)
		}
	}

	// ReadSkillContent must succeed for both local-edition official skills and report scripts/*.py in extraFiles.
	fetchMD, _, fetchExtra, err := h.ReadSkillContent("short-video-fetch")
	if err != nil || !strings.Contains(fetchMD, "fetch_video.py") {
		t.Fatalf("ReadSkillContent(short-video-fetch) failed: err=%v", err)
	}
	if len(fetchExtra) != 1 || filepath.ToSlash(fetchExtra[0]) != "scripts/fetch_video.py" {
		t.Fatalf("unexpected short-video-fetch extraFiles: %v", fetchExtra)
	}
	decMD, _, decExtra, err := h.ReadSkillContent("short-video-deconstruct")
	if err != nil || !strings.Contains(decMD, "analyze_video.py") {
		t.Fatalf("ReadSkillContent(short-video-deconstruct) failed: err=%v", err)
	}
	if len(decExtra) != 1 || filepath.ToSlash(decExtra[0]) != "scripts/analyze_video.py" {
		t.Fatalf("unexpected short-video-deconstruct extraFiles: %v", decExtra)
	}

	// Safe extraction must reject path traversal attempts.
	if err := safeExtractOfficialFile(filepath.Join(h.OfficialSkillsDir(), "short-video-fetch"), "../escape.py", []byte("x")); err == nil {
		t.Fatal("safeExtractOfficialFile must reject parent path traversal")
	}

	// Tampering with an unapproved script inside an official video skill must be rejected.
	rogueScript := filepath.Join(h.OfficialSkillsDir(), "short-video-fetch", "scripts", "rogue.sh")
	if err := os.WriteFile(rogueScript, []byte("#!/bin/sh\necho bad\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := ValidateOfficialSkillDir("short-video-fetch", filepath.Join(h.OfficialSkillsDir(), "short-video-fetch")); err == nil {
		t.Fatal("ValidateOfficialSkillDir must reject unapproved script inside official skill")
	}
	_ = os.Remove(rogueScript)

	// Verify python3 -m py_compile and --check-deps preflight JSON on both scripts.
	pyBin, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 not installed in PATH")
	}
	compileCmd := exec.Command(pyBin, "-m", "py_compile", fetchScript, deconstructScript)
	if out, err := compileCmd.CombinedOutput(); err != nil {
		t.Fatalf("python3 -m py_compile failed: %v\n%s", err, string(out))
	}
	for _, scriptPath := range []string{fetchScript, deconstructScript} {
		out, err := exec.Command(pyBin, scriptPath, "--check-deps").CombinedOutput()
		if err != nil {
			t.Fatalf("%s --check-deps failed: %v\n%s", scriptPath, err, string(out))
		}
		var payload map[string]any
		if err := json.Unmarshal(out, &payload); err != nil {
			t.Fatalf("%s --check-deps returned invalid JSON: %v\n%s", scriptPath, err, string(out))
		}
		if ok, _ := payload["ok"].(bool); !ok {
			t.Fatalf("%s --check-deps expected ok=true, got: %s", scriptPath, string(out))
		}
	}
}

func TestRecommendOfficialSkillsForRoleCloudVsLocal(t *testing.T) {
	contains := func(list []string, target string) bool {
		for _, item := range list {
			if item == target {
				return true
			}
		}
		return false
	}

	cases := []struct {
		name      string
		role      string
		goal      string
		wantLocal []string
		wantCloud []string
	}{
		{
			name:      "short-video director",
			role:      "短视频编导",
			goal:      "抖音小红书爆款复刻与脚本拆解",
			wantLocal: []string{"short-video-fetch", "short-video-deconstruct", "social-copywriting"},
			wantCloud: []string{"social-copywriting"},
		},
		{
			name:      "video deconstruct specialist",
			role:      "拉片分析师",
			goal:      "帮我做爆款短视频拆片和分镜节奏分析",
			wantLocal: []string{"short-video-deconstruct", "social-copywriting"},
			wantCloud: []string{"social-copywriting"},
		},
		{
			name:      "video operations",
			role:      "视频运营",
			goal:      "负责抖音与小红书日常视频选题与复刻",
			wantLocal: []string{"short-video-fetch", "short-video-deconstruct", "social-copywriting"},
			wantCloud: []string{"social-copywriting"},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			localRecs := RecommendOfficialSkillsForRole(tc.role, tc.goal, false)
			for _, w := range tc.wantLocal {
				if !contains(localRecs, w) {
					t.Fatalf("local RecommendOfficialSkillsForRole(%q, %q) = %v, expected %q", tc.role, tc.goal, localRecs, w)
				}
			}
			cloudRecs := RecommendOfficialSkillsForRole(tc.role, tc.goal, true)
			if contains(cloudRecs, "short-video-fetch") || contains(cloudRecs, "short-video-deconstruct") {
				t.Fatalf("cloudSandbox=true must NEVER recommend local-CLI video skills, got %v", cloudRecs)
			}
			for _, w := range tc.wantCloud {
				if !contains(cloudRecs, w) {
					t.Fatalf("cloud RecommendOfficialSkillsForRole(%q, %q) = %v, expected %q", tc.role, tc.goal, cloudRecs, w)
				}
			}
		})
	}
}

func TestCloudSandboxHidesLocalOnlyShortVideoSkills(t *testing.T) {
	t.Setenv("CLOUD_SANDBOX_MODE", "1")
	hub := &Hub{HomeDir: t.TempDir()}
	if err := hub.EnsureOfficialSkills(); err != nil {
		t.Fatalf("EnsureOfficialSkills in cloud sandbox: %v", err)
	}
	for _, id := range []string{"short-video-fetch", "short-video-deconstruct"} {
		if _, err := os.Stat(filepath.Join(hub.OfficialSkillsDir(), id)); !os.IsNotExist(err) {
			t.Fatalf("cloud sandbox must not extract local-only skill %q to disk", id)
		}
		if _, _, _, err := hub.ReadSkillContentForAgent("", id); err == nil {
			t.Fatalf("cloud sandbox must reject ReadSkillContentForAgent(%q)", id)
		}
	}
	for _, sk := range hub.List() {
		if IsLocalOnlyOfficialSkill(sk.Name) {
			t.Fatalf("cloud sandbox Hub.List() exposed local-only skill %q", sk.Name)
		}
	}
}

func TestOfficialMarketPainMinerZeroScriptAndRecommendation(t *testing.T) {
	contains := func(list []string, target string) bool {
		for _, item := range list {
			if item == target {
				return true
			}
		}
		return false
	}

	home := t.TempDir()
	h := &Hub{HomeDir: home}
	if err := h.EnsureOfficialSkills(); err != nil {
		t.Fatalf("EnsureOfficialSkills failed: %v", err)
	}

	// Must pass strict allowlisted official skill validation and NOT be restricted to local-only mode.
	skillDir := filepath.Join(h.OfficialSkillsDir(), "market-pain-miner")
	if err := ValidateOfficialSkillDir("market-pain-miner", skillDir); err != nil {
		t.Fatalf("market-pain-miner failed ValidateOfficialSkillDir: %v", err)
	}
	if IsLocalOnlyOfficialSkill("market-pain-miner") {
		t.Fatal("market-pain-miner must remain a cross-mode official skill, not local-only")
	}

	var found *Skill
	for _, sk := range h.List() {
		if sk.Name == "market-pain-miner" && sk.Source == SourceOfficial {
			copySk := sk
			found = &copySk
			break
		}
	}
	if found == nil {
		t.Fatal("expected market-pain-miner in Hub.List() as official skill")
	}
	if !found.Readonly || found.DisplayName == "" || found.DisplayNameEn == "" || found.Category == "" || found.Description == "" || found.DescriptionEn == "" {
		t.Fatalf("market-pain-miner missing required official metadata: %+v", found)
	}

	md, _, extraFiles, err := h.ReadSkillContent("market-pain-miner")
	if err != nil {
		t.Fatalf("ReadSkillContent(market-pain-miner) failed: %v", err)
	}
	if len(extraFiles) != 1 || extraFiles[0] != "scripts/mine_pain_points.py" {
		t.Fatalf("expected only allowlisted scripts/mine_pain_points.py in local mode, got: %v", extraFiles)
	}
	requiredSections := []string{
		"CAPTCHA",
		"严禁绕过",
		"严禁编造",
		"WTP",
		"MVP",
		"Kill Criteria",
		"Reddit",
	}
	for _, tok := range requiredSections {
		if !strings.Contains(md, tok) {
			t.Fatalf("market-pain-miner SKILL.md missing required guardrail/SOP token %q", tok)
		}
	}

	// Role recommendation across product/market/research/growth/strategy in both local and cloud modes.
	roleCases := []struct {
		role string
		goal string
	}{
		{role: "产品经理", goal: "梳理下季度产品需求与立项机会"},
		{role: "市场调研员", goal: "分析目标行业竞品和市场格局"},
		{role: "Market Research Analyst", goal: "Identify competitor gaps and pain points"},
		{role: "增长运营", goal: "提升获客转化并挖掘高付费意愿切入点"},
		{role: "战略分析师", goal: "评估新业务方向可行性"},
	}
	for _, tc := range roleCases {
		for _, cloud := range []bool{false, true} {
			recs := RecommendOfficialSkillsForRole(tc.role, tc.goal, cloud)
			if !contains(recs, "market-pain-miner") {
				t.Fatalf("RecommendOfficialSkillsForRole(%q, %q, cloud=%v) = %v, want market-pain-miner", tc.role, tc.goal, cloud, recs)
			}
		}
	}

	// Must remain accessible in cloud sandbox mode as pure zero-script Markdown (no .py extracted).
	t.Setenv("CLOUD_SANDBOX_MODE", "1")
	cloudHub := &Hub{HomeDir: t.TempDir()}
	if err := cloudHub.EnsureOfficialSkills(); err != nil {
		t.Fatalf("cloud EnsureOfficialSkills failed: %v", err)
	}
	cloudSkillDir := filepath.Join(cloudHub.OfficialSkillsDir(), "market-pain-miner")
	if err := ValidateZeroScriptDir(cloudSkillDir); err != nil {
		t.Fatalf("cloud sandbox market-pain-miner must remain zero-script: %v", err)
	}
	if _, _, cloudExtras, err := cloudHub.ReadSkillContentForAgent("", "market-pain-miner"); err != nil || len(cloudExtras) != 0 {
		t.Fatalf("market-pain-miner must remain readable with 0 scripts in cloud sandbox mode: err=%v extras=%v", err, cloudExtras)
	}
}
