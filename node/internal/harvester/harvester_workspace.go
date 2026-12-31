package harvester

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/storage"
)

// resolveWorkspace normalizes any cwd (including git worktrees and subdirectories)
// into one canonical logical workspace while preserving the session's original cwd separately.
func (h *Harvester) resolveWorkspace(cwd string, activeTS int64) resolvedWS {
	clean := filepath.Clean(strings.TrimSpace(cwd))
	if clean == "" || clean == "." || clean == "/" {
		return resolvedWS{id: SharedWorkspaceID, name: SharedWorkspaceName, rootPath: h.MirrorDocsDir(SharedWorkspaceID)}
	}

	h.mu.Lock()
	if cached, ok := h.wsCache[clean]; ok {
		h.mu.Unlock()
		_ = h.store.UpsertWorkspace(storage.WorkspaceRow{
			ID: cached.id, Name: cached.name, RootPath: cached.rootPath, GitCommonDir: cached.gitCommonDir, LastActiveAt: activeTS,
		})
		return cached
	}
	h.mu.Unlock()

	var res resolvedWS
	codexTasksRoot := filepath.Join(h.cfg.HomeDir, "Documents", "Codex")
	claudeScratchRoot := filepath.Join(h.cfg.HomeDir, "Library", "Application Support", "Claude", "scratch-workspaces")

	switch {
	case h.cfg.HomeDir != "" && strings.HasPrefix(clean, codexTasksRoot+string(os.PathSeparator)) || clean == codexTasksRoot:
		res = resolvedWS{
			id:       stableID("ws", codexTasksRoot),
			name:     "Codex 任务区",
			rootPath: codexTasksRoot,
		}
	case h.cfg.HomeDir != "" && strings.HasPrefix(clean, claudeScratchRoot):
		res = resolvedWS{
			id:       stableID("ws", claudeScratchRoot),
			name:     "Claude 临时工作区",
			rootPath: claudeScratchRoot,
		}
	default:
		probeDir := nearestExistingDir(clean)
		root := clean
		gitCommon := ""
		if probeDir != "" {
			if common, top := probeGitRoot(probeDir); common != "" {
				gitCommon = common
				// If common dir is /repo/.git (even from a linked worktree!), main repo root is filepath.Dir(common)
				if filepath.Base(common) == ".git" {
					root = filepath.Dir(common)
				} else if top != "" {
					root = top
				}
			} else if top != "" {
				root = top
			}
		}
		name := filepath.Base(root)
		if name == "" || name == "." || name == "/" {
			name = root
		}
		res = resolvedWS{
			id:           stableID("ws", root),
			name:         name,
			rootPath:     root,
			gitCommonDir: gitCommon,
		}
	}

	h.mu.Lock()
	h.wsCache[clean] = res
	h.mu.Unlock()

	_ = h.store.UpsertWorkspace(storage.WorkspaceRow{
		ID:           res.id,
		Name:         res.name,
		RootPath:     res.rootPath,
		GitCommonDir: res.gitCommonDir,
		LastActiveAt: activeTS,
	})
	return res
}

func nearestExistingDir(p string) string {
	cur := p
	for i := 0; i < 8; i++ {
		if st, err := os.Stat(cur); err == nil && st.IsDir() {
			return cur
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			break
		}
		cur = parent
	}
	return ""
}

func probeGitRoot(dir string) (commonDir, topLevel string) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "git", "-C", dir, "rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel").Output()
	if err != nil {
		return "", ""
	}
	lines := strings.Split(strings.TrimSpace(string(out)), "\n")
	if len(lines) >= 1 {
		commonDir = filepath.Clean(strings.TrimSpace(lines[0]))
	}
	if len(lines) >= 2 {
		topLevel = filepath.Clean(strings.TrimSpace(lines[1]))
	}
	return commonDir, topLevel
}

// harvestWorkspaceDocs scans workspace Markdown docs and mirrors them non-destructively.
func (h *Harvester) harvestWorkspaceDocs(ctx context.Context) {
	workspaces, err := h.store.ListWorkspaces()
	if err != nil {
		return
	}
	candidates := []string{"CLAUDE.md", "AGENTS.md", "ARCHITECTURE.md", "DESIGN.md", "README.md"}
	for _, ws := range workspaces {
		if ctx.Err() != nil {
			return
		}
		if ws.ID == SharedWorkspaceID || ws.RootPath == "" {
			continue
		}
		if st, err := os.Stat(ws.RootPath); err != nil || !st.IsDir() {
			continue
		}
		h.harvestSingleWorkspaceDocs(ws, candidates)
	}
}

func (h *Harvester) harvestSingleWorkspaceDocs(ws storage.WorkspaceRow, candidates []string) {
	for _, name := range candidates {
		p := filepath.Join(ws.RootPath, name)
		if st, err := os.Stat(p); err == nil && !st.IsDir() && st.Size() > 0 && st.Size() < 512*1024 {
			h.indexDocFile(ws.ID, "workspace", "", p)
		}
	}
	docsDir := filepath.Join(ws.RootPath, "docs")
	entries, err := os.ReadDir(docsDir)
	if err != nil {
		return
	}
	count := 0
	for _, ent := range entries {
		if count >= 12 {
			break
		}
		if ent.IsDir() || !strings.HasSuffix(strings.ToLower(ent.Name()), ".md") {
			continue
		}
		p := filepath.Join(docsDir, ent.Name())
		if st, err := os.Stat(p); err == nil && st.Size() > 0 && st.Size() < 512*1024 {
			h.indexDocFile(ws.ID, "workspace", "", p)
			count++
		}
	}
}

func (h *Harvester) indexDocFile(workspaceID, sourceEngine, sourceSessionID, srcPath string) {
	st, err := os.Stat(srcPath)
	if err != nil || st.IsDir() || st.Size() == 0 || st.Size() > 2*1024*1024 {
		return
	}
	raw, err := os.ReadFile(srcPath)
	if err != nil {
		return
	}
	content := string(raw)
	title := extractMarkdownTitle(content, filepath.Base(srcPath))
	summary := extractDocSummary(content)

	mirrorDir := h.MirrorDocsDir(workspaceID)
	_ = os.MkdirAll(mirrorDir, 0o700)
	mirrorName := sanitizeFilename(strings.TrimSuffix(filepath.Base(srcPath), filepath.Ext(srcPath)))
	if mirrorName == "" {
		mirrorName = "doc"
	}
	mirrorPath := filepath.Join(mirrorDir, mirrorName+"-"+shortID(stableID("m", srcPath))+".md")
	// Refresh mirror only if missing or source is newer
	if mst, err := os.Stat(mirrorPath); err != nil || st.ModTime().After(mst.ModTime()) {
		_ = os.WriteFile(mirrorPath, raw, 0o600)
	}

	_ = h.store.UpsertSharedDoc(storage.SharedDocRow{
		ID:              stableID("doc", srcPath),
		WorkspaceID:     workspaceID,
		SourceEngine:    sourceEngine,
		SourceSessionID: sourceSessionID,
		Title:           title,
		SourcePath:      srcPath,
		MirrorPath:      mirrorPath,
		Summary:         summary,
		UpdatedAt:       st.ModTime().UnixMilli(),
	})
}
