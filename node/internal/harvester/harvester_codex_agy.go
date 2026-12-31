package harvester

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"

	"github.com/musedesk/musedesk/node/internal/storage"
)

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
		st, mtime, skip := h.shouldSkipUnchangedFile(f)
		if skip {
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

type codexTranscriptAcc struct {
	meta            parsedMeta
	msgs            []NormalizedMessage
	firstUser       string
	collectMessages bool
}

func applyCodexSessionMeta(meta *parsedMeta, payload json.RawMessage) {
	var p struct {
		ID  string `json:"id"`
		CWD string `json:"cwd"`
		Git *struct {
			Branch string `json:"branch"`
		} `json:"git"`
	}
	if json.Unmarshal(payload, &p) != nil {
		return
	}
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

func applyCodexTranscriptLine(acc *codexTranscriptAcc, line []byte) {
	var raw struct {
		Type      string          `json:"type"`
		Timestamp string          `json:"timestamp"`
		Payload   json.RawMessage `json:"payload"`
	}
	if json.Unmarshal(line, &raw) != nil {
		return
	}
	ts := parseISOTime(raw.Timestamp)
	if ts > acc.meta.lastTS {
		acc.meta.lastTS = ts
	}
	switch raw.Type {
	case "session_meta":
		applyCodexSessionMeta(&acc.meta, raw.Payload)
	case "response_item":
		var p struct {
			Type    string `json:"type"`
			Role    string `json:"role"`
			Content []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
		}
		if json.Unmarshal(raw.Payload, &p) != nil || p.Type != "message" || (p.Role != "user" && p.Role != "assistant") {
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
		acc.meta.messageCount++
		if p.Role == "user" && acc.firstUser == "" {
			acc.firstUser = truncateRunes(firstLine(txt), 64)
		}
		acc.meta.preview = truncateRunes(collapseSpace(txt), 140)
		if acc.collectMessages {
			acc.msgs = append(acc.msgs, NormalizedMessage{From: p.Role, Engine: "codex", Text: txt, TS: ts})
		}
	}
}

func parseCodexTranscript(path string, collectMessages bool) (parsedMeta, []NormalizedMessage, error) {
	f, err := os.Open(path)
	if err != nil {
		return parsedMeta{}, nil, err
	}
	defer func() { _ = f.Close() }()

	acc := codexTranscriptAcc{
		meta:            parsedMeta{sessionID: strings.TrimSuffix(filepath.Base(path), ".jsonl")},
		collectMessages: collectMessages,
	}
	err = streamJSONL(f, func(line []byte) {
		applyCodexTranscriptLine(&acc, line)
	})
	acc.meta.title = acc.firstUser
	return acc.meta, acc.msgs, err
}

func (h *Harvester) harvestAntigravity(ctx context.Context) {
	for _, rootDir := range h.cfg.AntigravityDirs {
		if ctx.Err() != nil {
			return
		}
		h.harvestAntigravityDir(ctx, rootDir)
	}
}

type agyTranscriptAcc struct {
	meta               parsedMeta
	msgs               []NormalizedMessage
	firstUser          string
	explicitUserCount  int
	isMuseDeskInternal bool
	collectMessages    bool
}

func applyAntigravityTranscriptLine(acc *agyTranscriptAcc, line []byte) {
	if acc.isMuseDeskInternal {
		return
	}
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
	if ts > acc.meta.lastTS {
		acc.meta.lastTS = ts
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
		if acc.explicitUserCount == 0 && isMuseDeskInternalAntigravityInput(contentStr) {
			acc.isMuseDeskInternal = true
			return
		}
		txt := cleanAntigravityUserText(contentStr)
		if txt == "" {
			return
		}
		acc.explicitUserCount++
		acc.meta.messageCount++
		if acc.firstUser == "" {
			acc.firstUser = truncateRunes(firstLine(txt), 64)
		}
		acc.meta.preview = truncateRunes(collapseSpace(txt), 140)
		if acc.collectMessages {
			acc.msgs = append(acc.msgs, NormalizedMessage{From: "user", Engine: "antigravity", Text: txt, TS: ts})
		}
	case "PLANNER_RESPONSE":
		acc.meta.messageCount++
		acc.meta.preview = truncateRunes(collapseSpace(contentStr), 140)
		if acc.collectMessages {
			acc.msgs = append(acc.msgs, NormalizedMessage{From: "assistant", Engine: "antigravity", Text: contentStr, TS: ts})
		}
	}
}

func parseAntigravityTranscript(path string, collectMessages bool) (parsedMeta, []NormalizedMessage, error) {
	f, err := os.Open(path)
	if err != nil {
		return parsedMeta{}, nil, err
	}
	defer func() { _ = f.Close() }()

	// path is ~/.gemini/antigravity/brain/<convID>/.system_generated/logs/transcript.jsonl
	convID := filepath.Base(filepath.Dir(filepath.Dir(filepath.Dir(path))))
	acc := agyTranscriptAcc{
		meta:            parsedMeta{sessionID: convID},
		collectMessages: collectMessages,
	}
	err = streamJSONL(f, func(line []byte) {
		applyAntigravityTranscriptLine(&acc, line)
	})
	// Filter out MuseDesk-internal ACP/Genesis sessions and internal subagent conversations.
	if acc.isMuseDeskInternal || acc.explicitUserCount == 0 {
		acc.meta.messageCount = 0
		return acc.meta, nil, err
	}
	acc.meta.title = acc.firstUser
	return acc.meta, acc.msgs, err
}
