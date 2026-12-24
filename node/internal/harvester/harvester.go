package harvester

import (
	"bufio"
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	SharedWorkspaceID   = "ws_shared"
	SharedWorkspaceName = "全局共享知识库"
	maxLineBytes        = 4 * 1024 * 1024 // Skip pathological multi-MB inline image/blob lines safely
)

// Config locates local client directories (read-only) and MuseDesk's mirror root.
type Config struct {
	HomeDir        string
	DataDir        string
	ClaudeDir      string
	CodexDir       string
	AntigravityDir string
}

// NormalizedMessage represents one clean chat turn extracted from any engine transcript.
type NormalizedMessage struct {
	From   string `json:"from"` // "user" | "assistant"
	Engine string `json:"engine"`
	Text   string `json:"text"`
	Steps  string `json:"steps,omitempty"`
	TS     int64  `json:"ts"`
}

// Harvester performs non-destructive, incremental indexing of local Claude Code,
// Codex, and Antigravity sessions plus Markdown artifacts/docs into node.db.
type Harvester struct {
	cfg   Config
	store *storage.Store

	mu      sync.Mutex
	wsCache map[string]resolvedWS
}

type resolvedWS struct {
	id           string
	name         string
	rootPath     string
	gitCommonDir string
}

func New(cfg Config, store *storage.Store) *Harvester {
	if cfg.HomeDir == "" {
		cfg.HomeDir, _ = os.UserHomeDir()
	}
	if cfg.ClaudeDir == "" && cfg.HomeDir != "" {
		cfg.ClaudeDir = filepath.Join(cfg.HomeDir, ".claude")
	}
	if cfg.CodexDir == "" && cfg.HomeDir != "" {
		cfg.CodexDir = filepath.Join(cfg.HomeDir, ".codex")
	}
	if cfg.AntigravityDir == "" && cfg.HomeDir != "" {
		cfg.AntigravityDir = filepath.Join(cfg.HomeDir, ".gemini", "antigravity")
	}
	return &Harvester{
		cfg:     cfg,
		store:   store,
		wsCache: map[string]resolvedWS{},
	}
}

func stableID(prefix, key string) string {
	h := sha1.Sum([]byte(key))
	return prefix + "_" + hex.EncodeToString(h[:8])
}

func (h *Harvester) MirrorDocsDir(workspaceID string) string {
	if workspaceID == "" {
		workspaceID = SharedWorkspaceID
	}
	return filepath.Join(h.cfg.DataDir, "workspaces", workspaceID, "docs")
}

// HarvestAll performs an incremental read-only sweep across all three engines and shared docs.
func (h *Harvester) HarvestAll(ctx context.Context) (storage.ArchiveStats, error) {
	if h == nil || h.store == nil {
		return storage.ArchiveStats{ByEngine: map[string]int{}}, nil
	}
	_ = h.store.UpsertWorkspace(storage.WorkspaceRow{
		ID:           SharedWorkspaceID,
		Name:         SharedWorkspaceName,
		RootPath:     h.MirrorDocsDir(SharedWorkspaceID),
		LastActiveAt: 1,
	})

	h.harvestClaude(ctx)
	h.harvestCodex(ctx)
	h.harvestAntigravity(ctx)
	h.harvestWorkspaceDocs(ctx)

	return h.store.ArchiveSummary()
}

// SaveCustomDoc creates or updates a MuseDesk-native Markdown shared doc inside
// ~/.musedesk/data/workspaces/<ws>/docs/ so all 3 engines can read it without touching git.
func (h *Harvester) SaveCustomDoc(workspaceID, title, content string, pinned bool) (*storage.SharedDocRow, error) {
	if h == nil || h.store == nil {
		return nil, fmt.Errorf("harvester store unavailable")
	}
	if workspaceID == "" || workspaceID == "all" {
		workspaceID = SharedWorkspaceID
	}
	title = strings.TrimSpace(title)
	if title == "" {
		title = "未命名共享文档"
	}
	slug := sanitizeFilename(title)
	if slug == "" {
		slug = fmt.Sprintf("doc-%d", time.Now().Unix())
	}
	dir := h.MirrorDocsDir(workspaceID)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	dst := filepath.Join(dir, slug+".md")
	if err := os.WriteFile(dst, []byte(content), 0o600); err != nil {
		return nil, err
	}
	doc := storage.SharedDocRow{
		ID:           stableID("doc", dst),
		WorkspaceID:  workspaceID,
		SourceEngine: "musedesk",
		Title:        title,
		SourcePath:   dst,
		MirrorPath:   dst,
		Pinned:       pinned,
		Summary:      extractDocSummary(content),
		UpdatedAt:    time.Now().UnixMilli(),
	}
	if err := h.store.UpsertSharedDoc(doc); err != nil {
		return nil, err
	}
	if pinned {
		_ = h.store.SetSharedDocPinned(doc.ID, true)
	}
	return h.store.GetSharedDoc(doc.ID)
}

// ReadDocContent reads a shared doc from its mirror path (falling back to source path).
func (h *Harvester) ReadDocContent(doc *storage.SharedDocRow) (string, error) {
	if doc == nil {
		return "", fmt.Errorf("doc not found")
	}
	for _, p := range []string{doc.MirrorPath, doc.SourcePath} {
		if p == "" {
			continue
		}
		if b, err := os.ReadFile(p); err == nil {
			return string(b), nil
		}
	}
	return "", fmt.Errorf("document file unreadable")
}

// ReadSessionMessages streams normalized conversation turns on demand from an imported session.
func (h *Harvester) ReadSessionMessages(sess *storage.ImportedSessionRow, maxMsgs int) ([]NormalizedMessage, error) {
	if sess == nil {
		return nil, fmt.Errorf("session not found")
	}
	if maxMsgs <= 0 {
		maxMsgs = 80
	}
	var msgs []NormalizedMessage
	var err error
	switch sess.SourceEngine {
	case "claude":
		_, msgs, err = parseClaudeTranscript(sess.SourceFile, true)
	case "codex":
		_, msgs, err = parseCodexTranscript(sess.SourceFile, true)
	case "antigravity":
		_, msgs, err = parseAntigravityTranscript(sess.SourceFile, true)
	default:
		return nil, fmt.Errorf("unsupported engine: %s", sess.SourceEngine)
	}
	if err != nil {
		return nil, err
	}
	if len(msgs) > maxMsgs {
		msgs = msgs[len(msgs)-maxMsgs:]
	}
	return msgs, nil
}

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

// --- 1. Claude Code Harvester ---

type parsedMeta struct {
	sessionID    string
	cwd          string
	gitBranch    string
	title        string
	preview      string
	messageCount int
	lastTS       int64
}

func (h *Harvester) harvestClaude(ctx context.Context) {
	if h.cfg.ClaudeDir == "" {
		return
	}
	pattern := filepath.Join(h.cfg.ClaudeDir, "projects", "*", "*.jsonl")
	files, _ := filepath.Glob(pattern)
	for _, f := range files {
		if ctx.Err() != nil {
			return
		}
		st, err := os.Stat(f)
		if err != nil || st.IsDir() || st.Size() == 0 {
			continue
		}
		mtime := st.ModTime().UnixMilli()
		if existing, _ := h.store.GetImportedSessionByFile(f); existing != nil && existing.FileMtime == mtime && existing.FileSize == st.Size() {
			continue
		}
		meta, _, err := parseClaudeTranscript(f, false)
		if err != nil || meta.messageCount == 0 {
			continue
		}
		if meta.lastTS == 0 {
			meta.lastTS = mtime
		}
		if meta.cwd == "" {
			meta.cwd = decodeClaudeProjectSlug(filepath.Base(filepath.Dir(f)))
		}
		ws := h.resolveWorkspace(meta.cwd, meta.lastTS)
		_ = h.store.UpsertImportedSession(storage.ImportedSessionRow{
			ID:              stableID("imp", "claude:"+f),
			WorkspaceID:     ws.id,
			WorkspacePath:   meta.cwd,
			SourceEngine:    "claude",
			NativeSessionID: meta.sessionID,
			SourceFile:      f,
			Title:           fallbackTitle(meta.title, ws.name+" · Claude 会话"),
			Preview:         meta.preview,
			GitBranch:       meta.gitBranch,
			MessageCount:    meta.messageCount,
			LastActiveAt:    meta.lastTS,
			FileMtime:       mtime,
			FileSize:        st.Size(),
		})
	}

	// Claude plans (*.md)
	plans, _ := filepath.Glob(filepath.Join(h.cfg.ClaudeDir, "plans", "*.md"))
	for _, p := range plans {
		if ctx.Err() != nil {
			return
		}
		h.indexDocFile(SharedWorkspaceID, "claude", "", p)
	}
}

func parseClaudeTranscript(path string, collectMessages bool) (parsedMeta, []NormalizedMessage, error) {
	f, err := os.Open(path)
	if err != nil {
		return parsedMeta{}, nil, err
	}
	defer f.Close()

	meta := parsedMeta{
		sessionID: strings.TrimSuffix(filepath.Base(path), ".jsonl"),
	}
	var msgs []NormalizedMessage
	var customTitle, firstUser string

	err = streamJSONL(f, func(line []byte) {
		var raw struct {
			Type        string          `json:"type"`
			SessionID   string          `json:"sessionId"`
			CWD         string          `json:"cwd"`
			GitBranch   string          `json:"gitBranch"`
			Timestamp   string          `json:"timestamp"`
			CustomTitle string          `json:"customTitle"`
			IsSidechain bool            `json:"isSidechain"`
			Message     json.RawMessage `json:"message"`
		}
		if json.Unmarshal(line, &raw) != nil {
			return
		}
		if raw.SessionID != "" {
			meta.sessionID = raw.SessionID
		}
		if raw.CWD != "" {
			meta.cwd = raw.CWD
		}
		if raw.GitBranch != "" && raw.GitBranch != "HEAD" {
			meta.gitBranch = raw.GitBranch
		}
		ts := parseISOTime(raw.Timestamp)
		if ts > meta.lastTS {
			meta.lastTS = ts
		}

		switch raw.Type {
		case "custom-title":
			if t := strings.TrimSpace(raw.CustomTitle); t != "" {
				customTitle = t
			}
		case "user":
			if raw.IsSidechain || len(raw.Message) == 0 {
				return
			}
			txt := extractClaudeMessageText(raw.Message, false)
			txt = cleanBoilerplate(txt)
			if txt == "" {
				return
			}
			meta.messageCount++
			if firstUser == "" {
				firstUser = truncateRunes(firstLine(txt), 64)
			}
			meta.preview = truncateRunes(collapseSpace(txt), 140)
			if collectMessages {
				msgs = append(msgs, NormalizedMessage{From: "user", Engine: "claude", Text: txt, TS: ts})
			}
		case "assistant":
			if raw.IsSidechain || len(raw.Message) == 0 {
				return
			}
			txt := extractClaudeMessageText(raw.Message, true)
			if txt == "" {
				return
			}
			meta.messageCount++
			meta.preview = truncateRunes(collapseSpace(txt), 140)
			if collectMessages {
				msgs = append(msgs, NormalizedMessage{From: "assistant", Engine: "claude", Text: txt, TS: ts})
			}
		}
	})
	if customTitle != "" {
		meta.title = truncateRunes(customTitle, 72)
	} else {
		meta.title = firstUser
	}
	return meta, msgs, err
}

func extractClaudeMessageText(raw json.RawMessage, assistant bool) string {
	var msg struct {
		Content json.RawMessage `json:"content"`
	}
	if json.Unmarshal(raw, &msg) != nil || len(msg.Content) == 0 {
		return ""
	}
	var asStr string
	if json.Unmarshal(msg.Content, &asStr) == nil {
		return strings.TrimSpace(asStr)
	}
	var blocks []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	if json.Unmarshal(msg.Content, &blocks) != nil {
		return ""
	}
	var parts []string
	for _, b := range blocks {
		if b.Type == "text" {
			if t := strings.TrimSpace(b.Text); t != "" {
				parts = append(parts, t)
			}
		}
	}
	_ = assistant
	return strings.TrimSpace(strings.Join(parts, "\n"))
}

func decodeClaudeProjectSlug(slug string) string {
	if !strings.HasPrefix(slug, "-") {
		return ""
	}
	// Best-effort reconstruction only when cwd wasn't recorded in jsonl
	cand := "/" + strings.ReplaceAll(strings.TrimPrefix(slug, "-"), "-", "/")
	if st, err := os.Stat(cand); err == nil && st.IsDir() {
		return cand
	}
	return ""
}

// --- 2. Codex Harvester ---

func (h *Harvester) harvestCodex(ctx context.Context) {
	if h.cfg.CodexDir == "" {
		return
	}
	var files []string
	for _, root := range []string{
		filepath.Join(h.cfg.CodexDir, "sessions"),
		filepath.Join(h.cfg.CodexDir, "archived_sessions"),
	} {
		_ = filepath.WalkDir(root, func(p string, d os.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return nil
			}
			if strings.HasSuffix(d.Name(), ".jsonl") {
				files = append(files, p)
			}
			return nil
		})
	}
	for _, f := range files {
		if ctx.Err() != nil {
			return
		}
		st, err := os.Stat(f)
		if err != nil || st.IsDir() || st.Size() == 0 {
			continue
		}
		mtime := st.ModTime().UnixMilli()
		if existing, _ := h.store.GetImportedSessionByFile(f); existing != nil && existing.FileMtime == mtime && existing.FileSize == st.Size() {
			continue
		}
		meta, _, err := parseCodexTranscript(f, false)
		if err != nil || meta.messageCount == 0 {
			continue
		}
		if meta.lastTS == 0 {
			meta.lastTS = mtime
		}
		ws := h.resolveWorkspace(meta.cwd, meta.lastTS)
		_ = h.store.UpsertImportedSession(storage.ImportedSessionRow{
			ID:              stableID("imp", "codex:"+f),
			WorkspaceID:     ws.id,
			WorkspacePath:   meta.cwd,
			SourceEngine:    "codex",
			NativeSessionID: meta.sessionID,
			SourceFile:      f,
			Title:           fallbackTitle(meta.title, filepath.Base(meta.cwd)),
			Preview:         meta.preview,
			GitBranch:       meta.gitBranch,
			MessageCount:    meta.messageCount,
			LastActiveAt:    meta.lastTS,
			FileMtime:       mtime,
			FileSize:        st.Size(),
		})
	}
}

func parseCodexTranscript(path string, collectMessages bool) (parsedMeta, []NormalizedMessage, error) {
	f, err := os.Open(path)
	if err != nil {
		return parsedMeta{}, nil, err
	}
	defer f.Close()

	meta := parsedMeta{
		sessionID: strings.TrimSuffix(filepath.Base(path), ".jsonl"),
	}
	var msgs []NormalizedMessage
	var firstUser string

	err = streamJSONL(f, func(line []byte) {
		var raw struct {
			Type      string          `json:"type"`
			Timestamp string          `json:"timestamp"`
			Payload   json.RawMessage `json:"payload"`
		}
		if json.Unmarshal(line, &raw) != nil {
			return
		}
		ts := parseISOTime(raw.Timestamp)
		if ts > meta.lastTS {
			meta.lastTS = ts
		}
		switch raw.Type {
		case "session_meta":
			var p struct {
				ID  string `json:"id"`
				CWD string `json:"cwd"`
				Git *struct {
					Branch string `json:"branch"`
				} `json:"git"`
			}
			if json.Unmarshal(raw.Payload, &p) == nil {
				if p.ID != "" {
					meta.sessionID = p.ID
				}
				if p.CWD != "" {
					meta.cwd = p.CWD
				}
				if p.Git != nil && p.Git.Branch != "" {
					meta.gitBranch = p.Git.Branch
				}
			}
		case "response_item":
			var p struct {
				Type    string `json:"type"`
				Role    string `json:"role"`
				Content []struct {
					Type string `json:"type"`
					Text string `json:"text"`
				} `json:"content"`
			}
			if json.Unmarshal(raw.Payload, &p) != nil || p.Type != "message" {
				return
			}
			if p.Role != "user" && p.Role != "assistant" {
				return
			}
			var parts []string
			for _, c := range p.Content {
				if c.Type == "input_text" || c.Type == "output_text" || c.Type == "text" {
					if t := strings.TrimSpace(c.Text); t != "" {
						parts = append(parts, t)
					}
				}
			}
			txt := cleanCodexText(strings.Join(parts, "\n"))
			if txt == "" {
				return
			}
			meta.messageCount++
			if p.Role == "user" && firstUser == "" {
				firstUser = truncateRunes(firstLine(txt), 64)
			}
			meta.preview = truncateRunes(collapseSpace(txt), 140)
			if collectMessages {
				msgs = append(msgs, NormalizedMessage{From: p.Role, Engine: "codex", Text: txt, TS: ts})
			}
		}
	})
	meta.title = firstUser
	return meta, msgs, err
}

// --- 3. Antigravity Harvester (Sessions + Brain Markdown Artifacts) ---

func (h *Harvester) harvestAntigravity(ctx context.Context) {
	if h.cfg.AntigravityDir == "" {
		return
	}
	brainRoot := filepath.Join(h.cfg.AntigravityDir, "brain")
	entries, err := os.ReadDir(brainRoot)
	if err != nil {
		return
	}
	for _, ent := range entries {
		if ctx.Err() != nil {
			return
		}
		if !ent.IsDir() || ent.Name() == "tempmediaStorage" {
			continue
		}
		convID := ent.Name()
		convDir := filepath.Join(brainRoot, convID)
		trPath := filepath.Join(convDir, ".system_generated", "logs", "transcript.jsonl")

		// Always index top-level Markdown artifacts inside brain/<id>/*.md!
		mdFiles, _ := filepath.Glob(filepath.Join(convDir, "*.md"))
		wsID := SharedWorkspaceID
		wsPath := h.MirrorDocsDir(SharedWorkspaceID)

		if st, err := os.Stat(trPath); err == nil && !st.IsDir() && st.Size() > 0 {
			mtime := st.ModTime().UnixMilli()
			existing, _ := h.store.GetImportedSessionByFile(trPath)
			if existing != nil && existing.FileMtime == mtime && existing.FileSize == st.Size() {
				wsID = existing.WorkspaceID
			} else {
				meta, _, perr := parseAntigravityTranscript(trPath, false)
				if perr == nil && meta.messageCount > 0 {
					if meta.lastTS == 0 {
						meta.lastTS = mtime
					}
					if meta.cwd != "" {
						ws := h.resolveWorkspace(meta.cwd, meta.lastTS)
						wsID = ws.id
						wsPath = meta.cwd
					}
					_ = h.store.UpsertImportedSession(storage.ImportedSessionRow{
						ID:              stableID("imp", "agy:"+trPath),
						WorkspaceID:     wsID,
						WorkspacePath:   wsPath,
						SourceEngine:    "antigravity",
						NativeSessionID: convID,
						SourceFile:      trPath,
						Title:           fallbackTitle(meta.title, "Antigravity 对话 "+shortID(convID)),
						Preview:         meta.preview,
						MessageCount:    meta.messageCount,
						LastActiveAt:    meta.lastTS,
						FileMtime:       mtime,
						FileSize:        st.Size(),
					})
				}
			}
		}

		for _, md := range mdFiles {
			h.indexDocFile(wsID, "antigravity", convID, md)
		}
	}
}

func parseAntigravityTranscript(path string, collectMessages bool) (parsedMeta, []NormalizedMessage, error) {
	f, err := os.Open(path)
	if err != nil {
		return parsedMeta{}, nil, err
	}
	defer f.Close()

	// path is ~/.gemini/antigravity/brain/<convID>/.system_generated/logs/transcript.jsonl
	convID := filepath.Base(filepath.Dir(filepath.Dir(filepath.Dir(path))))
	meta := parsedMeta{sessionID: convID}
	var msgs []NormalizedMessage
	var firstUser string
	explicitUserCount := 0

	err = streamJSONL(f, func(line []byte) {
		var raw struct {
			Type      string          `json:"type"`
			Source    string          `json:"source"`
			CreatedAt string          `json:"created_at"`
			Content   json.RawMessage `json:"content"`
		}
		if json.Unmarshal(line, &raw) != nil {
			return
		}
		ts := parseISOTime(raw.CreatedAt)
		if ts > meta.lastTS {
			meta.lastTS = ts
		}
		var contentStr string
		if len(raw.Content) > 0 {
			_ = json.Unmarshal(raw.Content, &contentStr)
		}
		contentStr = strings.TrimSpace(contentStr)
		if contentStr == "" {
			return
		}

		switch raw.Type {
		case "USER_INPUT":
			if raw.Source != "" && raw.Source != "USER_EXPLICIT" {
				return
			}
			txt := cleanAntigravityUserText(contentStr)
			if txt == "" {
				return
			}
			explicitUserCount++
			meta.messageCount++
			if firstUser == "" {
				firstUser = truncateRunes(firstLine(txt), 64)
			}
			meta.preview = truncateRunes(collapseSpace(txt), 140)
			if collectMessages {
				msgs = append(msgs, NormalizedMessage{From: "user", Engine: "antigravity", Text: txt, TS: ts})
			}
		case "PLANNER_RESPONSE":
			meta.messageCount++
			meta.preview = truncateRunes(collapseSpace(contentStr), 140)
			if collectMessages {
				msgs = append(msgs, NormalizedMessage{From: "assistant", Engine: "antigravity", Text: contentStr, TS: ts})
			}
		}
	})

	// Filter out internal subagent conversations that never received direct user input
	if explicitUserCount == 0 {
		meta.messageCount = 0
		return meta, nil, err
	}
	meta.title = firstUser
	return meta, msgs, err
}

// --- 4. Workspace Shared Docs Scanner & Non-Destructive Mirror ---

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
		for _, name := range candidates {
			p := filepath.Join(ws.RootPath, name)
			if st, err := os.Stat(p); err == nil && !st.IsDir() && st.Size() > 0 && st.Size() < 512*1024 {
				h.indexDocFile(ws.ID, "workspace", "", p)
			}
		}
		docsDir := filepath.Join(ws.RootPath, "docs")
		if entries, err := os.ReadDir(docsDir); err == nil {
			count := 0
			for _, ent := range entries {
				if count >= 12 {
					break
				}
				if !ent.IsDir() && strings.HasSuffix(strings.ToLower(ent.Name()), ".md") {
					p := filepath.Join(docsDir, ent.Name())
					if st, err := os.Stat(p); err == nil && st.Size() > 0 && st.Size() < 512*1024 {
						h.indexDocFile(ws.ID, "workspace", "", p)
						count++
					}
				}
			}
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

// --- Helpers ---

func streamJSONL(r io.Reader, fn func(line []byte)) error {
	br := bufio.NewReaderSize(r, 64*1024)
	for {
		line, err := br.ReadBytes('\n')
		if len(line) > 0 && len(line) <= maxLineBytes {
			trimmed := strings.TrimSpace(string(line))
			if len(trimmed) > 1 && trimmed[0] == '{' {
				fn([]byte(trimmed))
			}
		}
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
	}
}

func parseISOTime(s string) int64 {
	s = strings.TrimSpace(s)
	if s == "" {
		return 0
	}
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339} {
		if t, err := time.Parse(layout, s); err == nil {
			return t.UnixMilli()
		}
	}
	return 0
}

var (
	reUserReq   = regexp.MustCompile(`(?s)<USER_REQUEST>\s*(.*?)\s*</USER_REQUEST>`)
	reAddMeta   = regexp.MustCompile(`(?s)<ADDITIONAL_METADATA>.*?</ADDITIONAL_METADATA>`)
	reEnvCtx    = regexp.MustCompile(`(?s)<environment_context>.*?</environment_context>`)
	reCmdNotice = regexp.MustCompile(`(?s)<local-command-caveat>.*?</local-command-caveat>`)
)

func cleanAntigravityUserText(s string) string {
	if m := reUserReq.FindStringSubmatch(s); len(m) == 2 {
		s = m[1]
	}
	s = reAddMeta.ReplaceAllString(s, "")
	return strings.TrimSpace(s)
}

func cleanCodexText(s string) string {
	s = reEnvCtx.ReplaceAllString(s, "")
	s = strings.TrimSpace(s)
	if strings.HasPrefix(s, "# AGENTS.md instructions") || strings.HasPrefix(s, "<INSTRUCTIONS>") {
		return ""
	}
	return s
}

func cleanBoilerplate(s string) string {
	s = reCmdNotice.ReplaceAllString(s, "")
	s = strings.TrimSpace(s)
	if strings.HasPrefix(s, "<command-name>") || strings.HasPrefix(s, "<local-command-stdout>") {
		return ""
	}
	return s
}

func extractMarkdownTitle(content, fallback string) string {
	for _, line := range strings.Split(content, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "# ") {
			t := strings.TrimSpace(strings.TrimPrefix(line, "# "))
			if t != "" {
				return truncateRunes(t, 80)
			}
		}
	}
	return fallback
}

func extractDocSummary(content string) string {
	var parts []string
	for _, line := range strings.Split(content, "\n") {
		l := strings.TrimSpace(line)
		if l == "" || strings.HasPrefix(l, "#") || strings.HasPrefix(l, "```") || strings.HasPrefix(l, "---") {
			continue
		}
		l = strings.TrimPrefix(l, "> ")
		l = strings.TrimPrefix(l, "- ")
		parts = append(parts, l)
		if len(parts) >= 3 {
			break
		}
	}
	return truncateRunes(strings.Join(parts, " "), 180)
}

func sanitizeFilename(name string) string {
	var b strings.Builder
	for _, r := range name {
		switch {
		case (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' || r >= 0x4e00:
			b.WriteRune(r)
		case r == ' ' || r == '/' || r == '\\' || r == '.':
			b.WriteRune('-')
		}
	}
	s := strings.Trim(b.String(), "-")
	return truncateRunes(s, 48)
}

func firstLine(s string) string {
	for _, line := range strings.Split(s, "\n") {
		if t := strings.TrimSpace(line); t != "" {
			return t
		}
	}
	return ""
}

func collapseSpace(s string) string {
	return strings.Join(strings.Fields(s), " ")
}

func truncateRunes(s string, max int) string {
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	runes := []rune(s)
	return string(runes[:max]) + "…"
}

func fallbackTitle(t, fb string) string {
	if strings.TrimSpace(t) != "" {
		return strings.TrimSpace(t)
	}
	return fb
}

func shortID(id string) string {
	if len(id) <= 8 {
		return id
	}
	return id[:8]
}

// SortMessagesByTS ensures stable chronological order if needed.
func SortMessagesByTS(msgs []NormalizedMessage) {
	sort.SliceStable(msgs, func(i, j int) bool {
		if msgs[i].TS == 0 || msgs[j].TS == 0 {
			return false
		}
		return msgs[i].TS < msgs[j].TS
	})
}
