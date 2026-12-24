package memorymcp

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/harvester"
	"github.com/musedesk/musedesk/node/internal/skillhub"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestMemoryMCPServerToolsAndSmartSkills(t *testing.T) {
	tmp := t.TempDir()
	dataDir := filepath.Join(tmp, "data")
	homeDir := filepath.Join(tmp, "home")

	st, err := storage.Open(dataDir)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer st.Close()

	// Seed a workspace, an imported Codex session, a MuseDesk thread, and a global Skill.
	wsPath := filepath.Join(tmp, "fastgrowth")
	_ = os.MkdirAll(wsPath, 0o755)
	_ = st.UpsertWorkspace(storage.WorkspaceRow{
		ID: "ws_fg", Name: "fastgrowth", RootPath: wsPath, LastActiveAt: time.Now().UnixMilli(),
	})

	codexFile := filepath.Join(tmp, "codex_sess.jsonl")
	codexJSONL := strings.Join([]string{
		`{"timestamp":"2026-12-20T10:00:00Z","type":"session_meta","payload":{"id":"cdx-1","cwd":"` + wsPath + `"}}`,
		`{"timestamp":"2026-12-20T10:00:01Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"请帮我制定 Q1 增长定价方案"}]}}`,
		`{"timestamp":"2026-12-20T10:00:02Z","type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"建议采用 3 档定价：个人免费、Pro $19/月、团队 $49/席位。"}]}}`,
	}, "\n") + "\n"
	_ = os.WriteFile(codexFile, []byte(codexJSONL), 0o644)

	_ = st.UpsertImportedSession(storage.ImportedSessionRow{
		ID:              "sess_cdx_pricing",
		WorkspaceID:     "ws_fg",
		WorkspacePath:   wsPath,
		SourceEngine:    "codex",
		NativeSessionID: "cdx-1",
		SourceFile:      codexFile,
		Title:           "Q1 增长定价方案讨论",
		Preview:         "建议采用 3 档定价：个人免费、Pro $19/月",
		MessageCount:    2,
		LastActiveAt:    time.Now().UnixMilli(),
	})

	_ = st.SaveThread(storage.ThreadRow{
		ID:            "dm-a1",
		Type:          "dm",
		Name:          "Google SSO 改造",
		AgentID:       "a1",
		WorkspaceID:   "ws_fg",
		WorkspacePath: wsPath,
	})
	_ = st.AppendMessage(storage.MessageRow{
		ThreadID: "dm-a1", From: "user", Text: "把 Google SSO 回调校验改成 PKCE", TS: time.Now().UnixMilli(),
	})
	_ = st.AppendMessage(storage.MessageRow{
		ThreadID: "dm-a1", From: "a1", Engine: "claude", Text: "已把 Google SSO 升级为 PKCE + state 防 CSRF 校验。", TS: time.Now().UnixMilli(),
	})

	// Create a global skill under ~/.agents/skills/apple-ui-polish/SKILL.md
	skillDir := filepath.Join(homeDir, ".agents", "skills", "apple-ui-polish")
	_ = os.MkdirAll(skillDir, 0o755)
	_ = os.WriteFile(filepath.Join(skillDir, "SKILL.md"), []byte("---\nname: apple-ui-polish\ndescription: Polish interfaces with Apple-style fluid spring motion and typography\n---\n\n# Steps\n1. Use clean frosted surfaces.\n2. Use spring physics.\n"), 0o644)

	hub := &skillhub.Hub{HomeDir: homeDir}
	h := harvester.New(harvester.Config{HomeDir: homeDir, DataDir: dataDir}, st)
	srv := NewServer(dataDir, st, h, hub)

	reqs := []string{
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}`,
		`{"jsonrpc":"2.0","method":"notifications/initialized"}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/list"}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"musedesk_search_sessions","arguments":{"query":"定价方案"}}}`,
		`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"musedesk_read_session","arguments":{"sessionId":"sess_cdx_pricing"}}}`,
		`{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"musedesk_search_sessions","arguments":{"query":"PKCE"}}}`,
		`{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"musedesk_read_session","arguments":{"sessionId":"dm-a1"}}}`,
		`{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"musedesk_list_skills","arguments":{}}}`,
		`{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"musedesk_read_skill","arguments":{"name":"apple-ui-polish"}}}`,
	}

	var out bytes.Buffer
	if err := srv.ServeStdio(strings.NewReader(strings.Join(reqs, "\n")+"\n"), &out); err != nil {
		t.Fatalf("ServeStdio failed: %v", err)
	}

	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 8 {
		t.Fatalf("expected 8 JSON-RPC responses (notification skipped), got %d:\n%s", len(lines), out.String())
	}

	extractText := func(line string) string {
		var env struct {
			Result struct {
				Content []struct {
					Text string `json:"text"`
				} `json:"content"`
			} `json:"result"`
		}
		if err := json.Unmarshal([]byte(line), &env); err != nil || len(env.Result.Content) == 0 {
			return ""
		}
		return env.Result.Content[0].Text
	}

	if got := extractText(lines[2]); !strings.Contains(got, "sess_cdx_pricing") {
		t.Errorf("search_sessions(定价方案) missed Codex session: %s", got)
	}
	if got := extractText(lines[3]); !strings.Contains(got, "Pro $19/月") {
		t.Errorf("read_session(sess_cdx_pricing) missed content: %s", got)
	}
	if got := extractText(lines[4]); !strings.Contains(got, "dm-a1") {
		t.Errorf("search_sessions(PKCE) missed MuseDesk thread: %s", got)
	}
	if got := extractText(lines[5]); !strings.Contains(got, "state 防 CSRF") {
		t.Errorf("read_session(dm-a1) missed MuseDesk turns: %s", got)
	}
	if got := extractText(lines[6]); !strings.Contains(got, "apple-ui-polish") {
		t.Errorf("list_skills missed apple-ui-polish: %s", got)
	}
	if got := extractText(lines[7]); !strings.Contains(got, "Use spring physics") {
		t.Errorf("read_skill missed SKILL.md body: %s", got)
	}
}
