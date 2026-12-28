package memorymcp

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/diagnostics"
	"github.com/musedesk/musedesk/node/internal/harvester"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestMCPToolSpillPreservesSkillAndAdminJSONAndIsolatesSearchSpill(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	homeDir := filepath.Join(tmp, "home")

	st, err := storage.Open(dataDir)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer func() { _ = st.Close() }()

	wsPath := filepath.Join(tmp, "ws-alpha")
	_ = os.MkdirAll(wsPath, 0o755)
	_ = st.UpsertWorkspace(storage.WorkspaceRow{
		ID: "ws_alpha", Name: "alpha", RootPath: wsPath, LastActiveAt: time.Now().UnixMilli(),
	})

	// Create a >6 KB skill SKILL.md.
	bigSkillBody := "# Big Workflow\n" + strings.Repeat("Detailed step instruction for testing.\n", 200)
	skillDir := filepath.Join(homeDir, ".agents", "skills", "large-workflow")
	_ = os.MkdirAll(skillDir, 0o755)
	_ = os.WriteFile(filepath.Join(skillDir, "SKILL.md"), []byte("---\nname: large-workflow\ndescription: Large skill\n---\n\n"+bigSkillBody), 0o644)

	// Create 45 skills so musedesk_list_skills exceeds 4 KB and triggers workspace-isolated spill.
	for i := 1; i <= 45; i++ {
		d := filepath.Join(homeDir, ".agents", "skills", fmt.Sprintf("bulk-skill-%02d", i))
		_ = os.MkdirAll(d, 0o755)
		desc := fmt.Sprintf("Bulk skill number %02d %s", i, strings.Repeat("description ", 10))
		_ = os.WriteFile(filepath.Join(d, "SKILL.md"), []byte(fmt.Sprintf("---\nname: bulk-skill-%02d\ndescription: %s\n---\n# Body\n", i, desc)), 0o644)
	}

	// Mock local IPC server returning >6 KB valid JSON for musedesk_admin_list_resources.
	employees := make([]map[string]string, 0, 80)
	for i := 0; i < 80; i++ {
		employees = append(employees, map[string]string{
			"id":   fmt.Sprintf("agt_%03d", i),
			"name": fmt.Sprintf("专家_%03d_%s", i, strings.Repeat("详情", 20)),
		})
	}
	bigAdminJSON, _ := json.Marshal(map[string]any{"ok": true, "employees": employees})
	if len(bigAdminJSON) <= diagnostics.MaxInlineToolOutputBytes {
		t.Fatalf("admin fixture too small: %d", len(bigAdminJSON))
	}

	ipcSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/internal/admin/status":
			_ = json.NewEncoder(w).Encode(map[string]any{"isPlatformAdmin": true})
		case "/internal/admin/resources":
			_, _ = w.Write(bigAdminJSON)
		default:
			http.NotFound(w, r)
		}
	}))
	defer ipcSrv.Close()

	hub := &skillhub.Hub{HomeDir: homeDir}
	h := harvester.New(harvester.Config{HomeDir: homeDir, DataDir: dataDir}, st)
	srv := NewServer(dataDir, st, h, hub)
	srv.SetA2AConfig(A2AConfig{
		DataDir:           dataDir,
		IPCNetwork:        "tcp",
		IPCAddr:           strings.TrimPrefix(ipcSrv.URL, "http://"),
		IPCToken:          "test-tok",
		CallerAgentID:     "a_admin",
		CallerWorkspaceID: "ws_alpha",
	})

	reqs := []string{
		`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"musedesk_read_skill","arguments":{"name":"large-workflow"}}}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"musedesk_admin_list_resources","arguments":{}}}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"musedesk_list_skills","arguments":{}}}`,
	}
	var out bytes.Buffer
	if err := srv.ServeStdio(strings.NewReader(strings.Join(reqs, "\n")+"\n"), &out); err != nil {
		t.Fatalf("ServeStdio: %v", err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 3 {
		t.Fatalf("expected 3 responses, got %d", len(lines))
	}
	extract := func(line string) string {
		var env struct {
			Result struct {
				Content []struct {
					Text string `json:"text"`
				} `json:"content"`
			} `json:"result"`
		}
		_ = json.Unmarshal([]byte(line), &env)
		if len(env.Result.Content) == 0 {
			return ""
		}
		return env.Result.Content[0].Text
	}

	// 1. musedesk_read_skill > 4 KB must NOT be truncated/spilled.
	skillTxt := extract(lines[0])
	if strings.Contains(skillTxt, "[output truncated:") || !strings.Contains(skillTxt, "Detailed step instruction") {
		t.Fatalf("musedesk_read_skill was unexpectedly truncated: len=%d", len(skillTxt))
	}

	// 2. musedesk_admin_list_resources > 4 KB must remain valid parseable JSON.
	adminTxt := extract(lines[1])
	var parsed map[string]any
	if err := json.Unmarshal([]byte(adminTxt), &parsed); err != nil {
		t.Fatalf("musedesk_admin_list_resources JSON corrupted: %v\nhead=%s", err, adminTxt[:min(len(adminTxt), 300)])
	}

	// 3. musedesk_list_skills > 4 KB spills into workspace-isolated dataDir/tmp/mcp-tool-outputs/ws_alpha.
	listTxt := extract(lines[2])
	wantDir := filepath.Join(dataDir, "tmp", "mcp-tool-outputs", "ws_alpha")
	if !strings.Contains(listTxt, "[output truncated:") || !strings.Contains(listTxt, wantDir) {
		t.Fatalf("expected musedesk_list_skills to spill under %q, got:\n%s", wantDir, listTxt)
	}
}
