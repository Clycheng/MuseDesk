package harvester

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/musedesk/musedesk/node/internal/storage"
	_ "modernc.org/sqlite"
)

type antigravitySummaryMeta struct {
	title         string
	workspacePath string
	nonTopLevel   bool
}

func resolveAntigravityDirs(cfg Config) []string {
	var raw []string
	if len(cfg.AntigravityDirs) > 0 {
		raw = append(raw, cfg.AntigravityDirs...)
	} else if strings.TrimSpace(cfg.AntigravityDir) != "" {
		raw = append(raw, cfg.AntigravityDir)
	} else if strings.TrimSpace(cfg.HomeDir) != "" {
		// Scan both Antigravity Desktop/IDE (~/.gemini/antigravity) and
		// Antigravity CLI (~/.gemini/antigravity-cli, default on Linux & CLI-only setups).
		raw = append(raw,
			filepath.Join(cfg.HomeDir, ".gemini", "antigravity"),
			filepath.Join(cfg.HomeDir, ".gemini", "antigravity-cli"),
		)
	}
	seen := make(map[string]struct{}, len(raw))
	out := make([]string, 0, len(raw))
	for _, dir := range raw {
		trimmed := strings.TrimSpace(dir)
		if trimmed == "" {
			continue
		}
		clean := filepath.Clean(trimmed)
		if _, dup := seen[clean]; dup {
			continue
		}
		seen[clean] = struct{}{}
		out = append(out, clean)
	}
	return out
}

func loadAntigravitySummaries(ctx context.Context, rootDir string) map[string]antigravitySummaryMeta {
	out := map[string]antigravitySummaryMeta{}
	dbPath := filepath.Join(rootDir, "conversation_summaries.db")
	st, err := os.Stat(dbPath)
	if err != nil || st.IsDir() || st.Size() == 0 {
		return out
	}

	// Open strictly read-only so we never mutate or create WAL files in the user's CLI/IDE dir.
	u := url.URL{Scheme: "file", Path: filepath.ToSlash(dbPath)}
	q := u.Query()
	q.Set("mode", "ro")
	q.Set("_pragma", "busy_timeout(1000)")
	u.RawQuery = q.Encode()

	db, err := sql.Open("sqlite", u.String())
	if err != nil {
		return out
	}
	defer func() { _ = db.Close() }()

	rows, err := db.QueryContext(ctx, `SELECT conversation_id, title, workspace_uris, non_top_level FROM conversation_summaries`)
	if err != nil {
		return out
	}
	defer func() { _ = rows.Close() }()

	for rows.Next() {
		var convID, title, wsURIsRaw string
		var nonTopLevel int
		if err := rows.Scan(&convID, &title, &wsURIsRaw, &nonTopLevel); err != nil {
			continue
		}
		convID = strings.TrimSpace(convID)
		if convID == "" {
			continue
		}
		out[convID] = antigravitySummaryMeta{
			title:         strings.TrimSpace(title),
			workspacePath: pickAntigravityWorkspacePath(wsURIsRaw),
			nonTopLevel:   nonTopLevel != 0,
		}
	}
	return out
}

func pickAntigravityWorkspacePath(wsURIsRaw string) string {
	wsURIsRaw = strings.TrimSpace(wsURIsRaw)
	if wsURIsRaw == "" {
		return ""
	}
	var uris []string
	if err := json.Unmarshal([]byte(wsURIsRaw), &uris); err != nil {
		return ""
	}
	for _, rawURI := range uris {
		p := parseFileURIPath(rawURI)
		if p == "" || isInternalAuxWorkspacePath(p) {
			continue
		}
		return p
	}
	return ""
}

func parseFileURIPath(rawURI string) string {
	rawURI = strings.TrimSpace(rawURI)
	if rawURI == "" {
		return ""
	}
	if !strings.HasPrefix(strings.ToLower(rawURI), "file://") {
		if filepath.IsAbs(rawURI) {
			return filepath.Clean(rawURI)
		}
		return ""
	}
	u, err := url.Parse(rawURI)
	if err != nil {
		return ""
	}
	p, err := url.PathUnescape(u.Path)
	if err != nil {
		p = u.Path
	}
	// On Windows file:///C:/foo yields "/C:/foo"; trim the leading slash before drive letter.
	if runtime.GOOS == "windows" && len(p) >= 3 && p[0] == '/' && p[2] == ':' {
		p = p[1:]
	}
	if strings.TrimSpace(p) == "" {
		return ""
	}
	return filepath.Clean(filepath.FromSlash(p))
}

func isInternalAuxWorkspacePath(p string) bool {
	norm := strings.ToLower(filepath.ToSlash(filepath.Clean(p)))
	return strings.Contains(norm, "/.musedesk/") ||
		strings.HasSuffix(norm, "/.musedesk") ||
		strings.Contains(norm, "/.agents/skills") ||
		strings.HasSuffix(norm, "/.agents/skills")
}

func findAntigravityTranscriptPath(convDir string) string {
	logsDir := filepath.Join(convDir, ".system_generated", "logs")
	for _, name := range []string{"transcript.jsonl", "transcript_full.jsonl"} {
		candidate := filepath.Join(logsDir, name)
		if st, err := os.Stat(candidate); err == nil && !st.IsDir() && st.Size() > 0 {
			return candidate
		}
	}
	return ""
}

// isMuseDeskInternalAntigravityInput filters out MuseDesk's own ACP-spawned agent
// and Genesis forging transcripts written into ~/.gemini/antigravity-cli so they do
// not duplicate native MuseDesk threads in the external history archive.
func isMuseDeskInternalAntigravityInput(rawContent string) bool {
	trimmed := strings.TrimSpace(rawContent)
	if trimmed == "" {
		return false
	}
	if strings.Contains(trimmed, "<agent_identity>") || strings.Contains(trimmed, "<shared_context>") {
		return true
	}
	if strings.Contains(trimmed, "<system_instructions>") && strings.Contains(trimmed, "You are Cangjie") {
		return true
	}
	if strings.Contains(trimmed, "Target Language:") &&
		(strings.Contains(trimmed, "\nEmployee:") || strings.Contains(trimmed, "\nUser Request:")) {
		return true
	}
	return false
}

func (h *Harvester) harvestAntigravityDir(ctx context.Context, rootDir string) {
	brainRoot := filepath.Join(rootDir, "brain")
	entries, err := os.ReadDir(brainRoot)
	if err != nil {
		return
	}
	summaries := loadAntigravitySummaries(ctx, rootDir)

	for _, ent := range entries {
		if ctx.Err() != nil {
			return
		}
		if !ent.IsDir() || ent.Name() == "tempmediaStorage" {
			continue
		}
		convID := ent.Name()
		summary := summaries[convID]
		if summary.nonTopLevel {
			continue
		}
		convDir := filepath.Join(brainRoot, convID)
		trPath := findAntigravityTranscriptPath(convDir)

		// Always index top-level Markdown artifacts inside brain/<id>/*.md.
		mdFiles, _ := filepath.Glob(filepath.Join(convDir, "*.md"))
		wsID := SharedWorkspaceID
		wsPath := h.MirrorDocsDir(SharedWorkspaceID)

		if trPath != "" {
			wsID = h.harvestAntigravityTranscript(convID, trPath, summary, wsID, wsPath)
		}

		for _, md := range mdFiles {
			h.indexDocFile(wsID, "antigravity", convID, md)
		}
	}
}

func (h *Harvester) harvestAntigravityTranscript(
	convID, trPath string,
	summary antigravitySummaryMeta,
	defaultWSID, defaultWSPath string,
) string {
	st, err := os.Stat(trPath)
	if err != nil || st.IsDir() || st.Size() == 0 {
		return defaultWSID
	}
	mtime := st.ModTime().UnixMilli()
	existing, _ := h.store.GetImportedSessionByFile(trPath)
	if existing != nil && existing.FileMtime == mtime && existing.FileSize == st.Size() {
		// Upgrade workspace attribution if the session was previously stored in SharedWorkspaceID
		// and conversation_summaries.db now provides a concrete project workspace path.
		if existing.WorkspaceID == SharedWorkspaceID && summary.workspacePath != "" {
			ws := h.resolveWorkspace(summary.workspacePath, existing.LastActiveAt)
			if ws.id != "" && ws.id != SharedWorkspaceID {
				existing.WorkspaceID = ws.id
				existing.WorkspacePath = summary.workspacePath
				_ = h.store.UpsertImportedSession(*existing)
				return ws.id
			}
		}
		return existing.WorkspaceID
	}

	meta, _, perr := parseAntigravityTranscript(trPath, false)
	if perr != nil || meta.messageCount == 0 {
		return defaultWSID
	}
	if meta.lastTS == 0 {
		meta.lastTS = mtime
	}
	if meta.cwd == "" && summary.workspacePath != "" {
		meta.cwd = summary.workspacePath
	}

	wsID := defaultWSID
	wsPath := defaultWSPath
	if meta.cwd != "" {
		ws := h.resolveWorkspace(meta.cwd, meta.lastTS)
		wsID = ws.id
		wsPath = meta.cwd
	}
	title := fallbackTitle(meta.title, summary.title)
	title = fallbackTitle(title, "Antigravity 对话 "+shortID(convID))
	_ = h.store.UpsertImportedSession(storage.ImportedSessionRow{
		ID:              stableID("imp", "agy:"+trPath),
		WorkspaceID:     wsID,
		WorkspacePath:   wsPath,
		SourceEngine:    "antigravity",
		NativeSessionID: convID,
		SourceFile:      trPath,
		Title:           title,
		Preview:         meta.preview,
		MessageCount:    meta.messageCount,
		LastActiveAt:    meta.lastTS,
		FileMtime:       mtime,
		FileSize:        st.Size(),
	})
	return wsID
}
