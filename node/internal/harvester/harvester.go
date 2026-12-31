package harvester

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	SharedWorkspaceID   = "ws_shared"
	SharedWorkspaceName = "全局共享知识库"
	maxLineBytes        = 4 * 1024 * 1024 // Skip pathological multi-MB inline image/blob lines safely
)

// Config locates local client directories (read-only) and MuseDesk's mirror root.
type Config struct {
	HomeDir         string
	DataDir         string
	ClaudeDir       string
	CodexDir        string
	AntigravityDir  string
	AntigravityDirs []string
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
	cfg.AntigravityDirs = resolveAntigravityDirs(cfg)
	if cfg.AntigravityDir == "" && len(cfg.AntigravityDirs) > 0 {
		cfg.AntigravityDir = cfg.AntigravityDirs[0]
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

// shouldSkipUnchangedFile checks whether a transcript file is missing/empty or already indexed at the same mtime and size.
func (h *Harvester) shouldSkipUnchangedFile(path string) (os.FileInfo, int64, bool) {
	st, err := os.Stat(path)
	if err != nil || st.IsDir() || st.Size() == 0 {
		return nil, 0, true
	}
	mtime := st.ModTime().UnixMilli()
	if existing, _ := h.store.GetImportedSessionByFile(path); existing != nil && existing.FileMtime == mtime && existing.FileSize == st.Size() {
		return st, mtime, true
	}
	return st, mtime, false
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
