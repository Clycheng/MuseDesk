package orchestrator

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
	"github.com/musedesk/musedesk/node/internal/storage"
)

func TestSanitizeWorkspaceSlug(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"财务部", "ws"},
		{"   ", "ws"},
		{"..", "ws"},
		{".", "ws"},
		{"../../../etc/passwd", "etc-passwd"},
		{"  My Project 2026!!  ", "my-project-2026"},
		{"Alpha___Beta---Gamma", "alpha-beta-gamma"},
		{strings.Repeat("a", 50), strings.Repeat("a", 32)},
	}
	for _, tc := range cases {
		if got := sanitizeWorkspaceSlug(tc.in); got != tc.want {
			t.Errorf("sanitizeWorkspaceSlug(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestHandleWorkspaceCreateAutoManagedAndBackwardCompat(t *testing.T) {
	dataDir := t.TempDir()
	baseWS := t.TempDir()

	var mu sync.Mutex
	var envelopes []protocol.Envelope
	o := New("hst_ws_create", dataDir, baseWS, nil, nil, func(env protocol.Envelope) {
		mu.Lock()
		envelopes = append(envelopes, env)
		mu.Unlock()
	})
	defer func() { _ = o.Close() }()

	lastCreateResult := func() map[string]any {
		mu.Lock()
		defer mu.Unlock()
		for i := len(envelopes) - 1; i >= 0; i-- {
			if envelopes[i].Type == "workspace.create.result" {
				return envelopes[i].Body
			}
		}
		t.Fatalf("no workspace.create.result emitted")
		return nil
	}

	// 1. Pure Chinese name without rootPath -> auto-managed <dataDir>/workspaces/ws-<shortId>
	o.handleWorkspaceCreate(map[string]any{
		"name":      "财务部",
		"requestId": "req_cn_1",
	})
	res1 := lastCreateResult()
	if ok, _ := res1["ok"].(bool); !ok {
		t.Fatalf("expected ok=true for Chinese quick create, got %#v", res1)
	}
	if res1["requestId"] != "req_cn_1" {
		t.Fatalf("expected requestId=req_cn_1, got %v", res1["requestId"])
	}
	if auto, _ := res1["autoCreated"].(bool); !auto {
		t.Fatalf("expected autoCreated=true, got %#v", res1["autoCreated"])
	}
	ws1, _ := res1["workspace"].(*storage.WorkspaceRow)
	if ws1 == nil {
		t.Fatalf("expected workspace row in result, got %#v", res1["workspace"])
	}
	if ws1.Name != "财务部" {
		t.Fatalf("expected workspace name 财务部, got %q", ws1.Name)
	}
	realDataDir, _ := filepath.EvalSymlinks(dataDir)
	expectedParent := filepath.Join(realDataDir, "workspaces")
	if filepath.Dir(ws1.RootPath) != expectedParent {
		t.Fatalf("expected dir under %q, got %q", expectedParent, ws1.RootPath)
	}
	if !strings.HasPrefix(filepath.Base(ws1.RootPath), "ws-") {
		t.Fatalf("expected ws-<shortId> dir name, got %q", filepath.Base(ws1.RootPath))
	}
	if st, err := os.Stat(ws1.RootPath); err != nil || !st.IsDir() {
		t.Fatalf("expected real directory at %q, err=%v", ws1.RootPath, err)
	}

	// 2. Malicious traversal name must not escape managed root
	o.handleWorkspaceCreate(map[string]any{
		"name":      "../../../etc",
		"requestId": "req_trav",
	})
	resTrav := lastCreateResult()
	if ok, _ := resTrav["ok"].(bool); !ok {
		t.Fatalf("expected sanitized creation to stay inside managed root, got %#v", resTrav)
	}
	wsTrav, _ := resTrav["workspace"].(*storage.WorkspaceRow)
	if wsTrav == nil || filepath.Dir(wsTrav.RootPath) != expectedParent {
		t.Fatalf("traversal name escaped managed root: %#v", wsTrav)
	}

	// 3. Empty name + empty rootPath fails and echoes requestId
	o.handleWorkspaceCreate(map[string]any{
		"name":      "   ",
		"requestId": "req_empty",
	})
	resEmpty := lastCreateResult()
	if ok, _ := resEmpty["ok"].(bool); ok {
		t.Fatalf("expected ok=false for empty name/rootPath, got %#v", resEmpty)
	}
	if resEmpty["requestId"] != "req_empty" {
		t.Fatalf("expected requestId echo on error, got %v", resEmpty["requestId"])
	}

	// 4. Concurrent duplicate-name creations must allocate unique directories
	var wg sync.WaitGroup
	dirs := make([]string, 6)
	errs := make([]error, 6)
	for i := range 6 {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			d, auto, err := resolveWorkspaceCreateRoot(dataDir, "研发部", "", false)
			if err != nil {
				errs[idx] = err
				return
			}
			if !auto {
				t.Errorf("expected autoCreated=true")
			}
			dirs[idx] = d
		}(i)
	}
	wg.Wait()
	seen := map[string]bool{}
	for i, d := range dirs {
		if errs[i] != nil {
			t.Fatalf("concurrent create %d failed: %v", i, errs[i])
		}
		if seen[d] {
			t.Fatalf("duplicate directory allocated: %q", d)
		}
		seen[d] = true
	}

	// 5. Explicit rootPath remains 100% backward compatible (autoCreated=false)
	explicitDir := t.TempDir()
	o.handleWorkspaceCreate(map[string]any{
		"name":      "Legacy Explicit",
		"rootPath":  explicitDir,
		"requestId": "req_explicit",
	})
	resExp := lastCreateResult()
	if ok, _ := resExp["ok"].(bool); !ok {
		t.Fatalf("expected explicit rootPath ok=true, got %#v", resExp)
	}
	if auto, _ := resExp["autoCreated"].(bool); auto {
		t.Fatalf("expected autoCreated=false for explicit rootPath")
	}
	wsExp, _ := resExp["workspace"].(*storage.WorkspaceRow)
	if wsExp == nil || wsExp.RootPath != filepath.Clean(explicitDir) {
		t.Fatalf("expected explicit rootPath %q, got %#v", explicitDir, wsExp)
	}

	// 6. forceAutoManaged=true ignores client-provided rootPath (reserved for Wave 6R US-03T3)
	ignoredDir := t.TempDir()
	forcedPath, autoForced, err := resolveWorkspaceCreateRoot(dataDir, "租户空间", ignoredDir, true)
	if err != nil {
		t.Fatalf("forceAutoManaged create failed: %v", err)
	}
	if !autoForced {
		t.Fatalf("expected autoCreated=true when forceAutoManaged=true")
	}
	if forcedPath == filepath.Clean(ignoredDir) || filepath.Dir(forcedPath) != expectedParent {
		t.Fatalf("forceAutoManaged failed to ignore client rootPath: got %q, want under %q", forcedPath, expectedParent)
	}
}

func TestResolveWorkspaceCreateRootCloudSandboxAndRollback(t *testing.T) {
	sandboxRoot := t.TempDir()
	t.Setenv("CLOUD_SANDBOX_MODE", "1")
	t.Setenv("MUSEDESK_CLOUD_WORKSPACE_ROOT", sandboxRoot)

	realSandbox, _ := filepath.EvalSymlinks(sandboxRoot)
	created, auto, err := resolveWorkspaceCreateRoot(t.TempDir(), "Cloud Quick", "", false)
	if err != nil {
		t.Fatalf("cloud sandbox auto create failed: %v", err)
	}
	if !auto {
		t.Fatalf("expected autoCreated=true in cloud sandbox")
	}
	if filepath.Dir(created) != filepath.Clean(realSandbox) {
		t.Fatalf("expected dir under cloud sandbox root %q, got %q", realSandbox, created)
	}

	// Rollback test: if sanitizeWorkspaceRoots fails (e.g. blocked root), auto-created dir is removed
	t.Setenv("CLOUD_SANDBOX_MODE", "0")
	dataDir := t.TempDir()

	var gotErr bool
	o := New("hst_rollback", dataDir, t.TempDir(), nil, nil, func(env protocol.Envelope) {
		if env.Type == "workspace.create.result" {
			if okv, _ := env.Body["ok"].(bool); !okv {
				gotErr = true
			}
		}
	})
	defer func() { _ = o.Close() }()
	o.handleWorkspaceCreate(map[string]any{
		"name":         "Rollback Check",
		"allowedRoots": []any{"/"},
		"requestId":    "req_rb",
	})
	if !gotErr {
		t.Fatalf("expected error for blocked allowedRoots=/")
	}
	entries, err := os.ReadDir(filepath.Join(dataDir, "workspaces"))
	if err == nil && len(entries) > 0 {
		t.Fatalf("expected empty workspaces dir after rollback, found %d entries", len(entries))
	}

	// DB failure rollback test: close underlying store before handleWorkspaceCreate
	_ = o.store.Close()
	o.handleWorkspaceCreate(map[string]any{
		"name":      "DB Fail Check",
		"requestId": "req_dbfail",
	})
	entries2, err := os.ReadDir(filepath.Join(dataDir, "workspaces"))
	if err == nil && len(entries2) > 0 {
		t.Fatalf("expected empty workspaces dir after DB failure rollback, found %d entries", len(entries2))
	}
}
