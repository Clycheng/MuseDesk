package harvester

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/storage"
)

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
		st, mtime, skip := h.shouldSkipUnchangedFile(f)
		if skip {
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

type claudeTranscriptAcc struct {
	meta            parsedMeta
	msgs            []NormalizedMessage
	customTitle     string
	firstUser       string
	collectMessages bool
}

func applyClaudeTranscriptLine(acc *claudeTranscriptAcc, line []byte) {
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
		acc.meta.sessionID = raw.SessionID
	}
	if raw.CWD != "" {
		acc.meta.cwd = raw.CWD
	}
	if raw.GitBranch != "" && raw.GitBranch != "HEAD" {
		acc.meta.gitBranch = raw.GitBranch
	}
	ts := parseISOTime(raw.Timestamp)
	if ts > acc.meta.lastTS {
		acc.meta.lastTS = ts
	}
	switch raw.Type {
	case "custom-title":
		if t := strings.TrimSpace(raw.CustomTitle); t != "" {
			acc.customTitle = t
		}
	case "user":
		if raw.IsSidechain || len(raw.Message) == 0 {
			return
		}
		txt := cleanBoilerplate(extractClaudeMessageText(raw.Message, false))
		if txt == "" {
			return
		}
		acc.meta.messageCount++
		if acc.firstUser == "" {
			acc.firstUser = truncateRunes(firstLine(txt), 64)
		}
		acc.meta.preview = truncateRunes(collapseSpace(txt), 140)
		if acc.collectMessages {
			acc.msgs = append(acc.msgs, NormalizedMessage{From: "user", Engine: "claude", Text: txt, TS: ts})
		}
	case "assistant":
		if raw.IsSidechain || len(raw.Message) == 0 {
			return
		}
		txt := extractClaudeMessageText(raw.Message, true)
		if txt == "" {
			return
		}
		acc.meta.messageCount++
		acc.meta.preview = truncateRunes(collapseSpace(txt), 140)
		if acc.collectMessages {
			acc.msgs = append(acc.msgs, NormalizedMessage{From: "assistant", Engine: "claude", Text: txt, TS: ts})
		}
	}
}

func parseClaudeTranscript(path string, collectMessages bool) (parsedMeta, []NormalizedMessage, error) {
	f, err := os.Open(path)
	if err != nil {
		return parsedMeta{}, nil, err
	}
	defer func() { _ = f.Close() }()

	acc := claudeTranscriptAcc{
		meta:            parsedMeta{sessionID: strings.TrimSuffix(filepath.Base(path), ".jsonl")},
		collectMessages: collectMessages,
	}
	err = streamJSONL(f, func(line []byte) {
		applyClaudeTranscriptLine(&acc, line)
	})
	if acc.customTitle != "" {
		acc.meta.title = truncateRunes(acc.customTitle, 72)
	} else {
		acc.meta.title = acc.firstUser
	}
	return acc.meta, acc.msgs, err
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
