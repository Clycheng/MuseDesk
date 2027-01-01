package memorymcp

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/storage"
)

type sessionTurn struct {
	From   string
	Engine string
	Text   string
}

func (s *Server) toolSearchSessions(args map[string]any) (string, bool) {
	if s.store == nil {
		return "MuseDesk store unavailable", true
	}
	callerWS, scoped, wsErr := s.resolveCallerWorkspaceScope()
	if wsErr != nil {
		return wsErr.Error(), true
	}
	query := strArg(args, "query")
	project := strArg(args, "project")
	engine := strArg(args, "engine")
	limit := intArg(args, "limit", 8)
	if limit > 20 {
		limit = 20
	}
	scopeArg := ""
	if scoped {
		scopeArg = callerWS
	}
	hits, err := s.store.SearchGlobalSessionsScoped(scopeArg, query, project, engine, limit)
	if err != nil {
		return fmt.Sprintf("search error: %v", err), true
	}
	if len(hits) == 0 {
		return "No matching historical sessions found.", false
	}
	var sb strings.Builder
	fmt.Fprintf(&sb, "Found %d relevant session(s):\n", len(hits))
	for i, h := range hits {
		ts := ""
		if h.LastActiveAt > 0 {
			ts = time.UnixMilli(h.LastActiveAt).Format("2006-01-02 15:04")
		}
		proj := h.WorkspaceName
		if proj == "" && h.WorkspacePath != "" {
			proj = filepath.Base(h.WorkspacePath)
		}
		fmt.Fprintf(&sb, "%d. [%s] id=`%s` | engine=%s | project=%s | turns=%d | updated=%s\n   Title: %s\n",
			i+1, h.Kind, h.ID, h.Engine, proj, h.MessageCount, ts, h.Title)
		if strings.TrimSpace(h.Preview) != "" {
			fmt.Fprintf(&sb, "   Preview: %s\n", truncateRunes(strings.Join(strings.Fields(h.Preview), " "), 160))
		}
	}
	sb.WriteString("\nCall `musedesk_read_session(sessionId, keyword?)` only on the 1-3 sessions actually needed.")
	return sb.String(), false
}

func (s *Server) loadSessionTurns(sid, callerWS string, scoped bool) (title, engine, wsPath string, turns []sessionTurn, errMsg string, isErr bool) {
	// Try MuseDesk-native thread first
	if th, msgs, err := s.store.GetThreadWithMessages(sid, 120); err == nil && th != nil {
		if scoped && !s.isSameWorkspaceScope(callerWS, th.WorkspaceID, th.WorkspacePath) {
			return "", "", "", nil, "403 Forbidden: cross-workspace session access denied", true
		}
		title = th.Name
		if title == "" {
			title = th.ID
		}
		for _, m := range msgs {
			if m.From == "system" || strings.TrimSpace(m.Text) == "" {
				continue
			}
			turns = append(turns, sessionTurn{From: m.From, Engine: m.Engine, Text: m.Text})
		}
		return title, "musedesk", th.WorkspacePath, turns, "", false
	}
	sess, err := s.store.GetImportedSession(sid)
	if err != nil || sess == nil {
		return "", "", "", nil, fmt.Sprintf("Session %q not found.", sid), true
	}
	if scoped && !s.isSameWorkspaceScope(callerWS, sess.WorkspaceID, sess.WorkspacePath) {
		return "", "", "", nil, "403 Forbidden: cross-workspace session access denied", true
	}
	if s.harvester != nil {
		if norm, rerr := s.harvester.ReadSessionMessages(sess, 120); rerr == nil {
			for _, m := range norm {
				if strings.TrimSpace(m.Text) == "" {
					continue
				}
				turns = append(turns, sessionTurn{From: m.From, Engine: m.Engine, Text: m.Text})
			}
		}
	}
	return sess.Title, sess.SourceEngine, sess.WorkspacePath, turns, "", false
}

func selectSessionTurnWindow(turns []sessionTurn, keyword string, maxTurns int) []sessionTurn {
	if maxTurns <= 0 || len(turns) <= maxTurns {
		return turns
	}
	if keyword == "" {
		return turns[len(turns)-maxTurns:]
	}
	kwLow := strings.ToLower(keyword)
	matchIdx := -1
	for i := len(turns) - 1; i >= 0; i-- {
		if strings.Contains(strings.ToLower(turns[i].Text), kwLow) {
			matchIdx = i
			break
		}
	}
	if matchIdx < 0 {
		return turns[len(turns)-maxTurns:]
	}
	start := matchIdx - maxTurns/2
	if start < 0 {
		start = 0
	}
	end := start + maxTurns
	if end > len(turns) {
		end = len(turns)
		start = end - maxTurns
		if start < 0 {
			start = 0
		}
	}
	return turns[start:end]
}

func (s *Server) toolReadSession(args map[string]any) (string, bool) {
	if s.store == nil {
		return "MuseDesk store unavailable", true
	}
	callerWS, scoped, wsErr := s.resolveCallerWorkspaceScope()
	if wsErr != nil {
		return wsErr.Error(), true
	}
	sid := strArg(args, "sessionId")
	if sid == "" {
		return "sessionId is required", true
	}
	keyword := strings.ToLower(strArg(args, "keyword"))
	maxTurns := intArg(args, "maxTurns", 14)
	if maxTurns > 40 {
		maxTurns = 40
	}

	title, engine, wsPath, turns, errMsg, isErr := s.loadSessionTurns(sid, callerWS, scoped)
	if isErr {
		return errMsg, true
	}
	if len(turns) == 0 {
		return fmt.Sprintf("Session %q (%s) has no readable messages.", title, sid), false
	}

	selected := selectSessionTurnWindow(turns, keyword, maxTurns)

	var sb strings.Builder
	fmt.Fprintf(&sb, "# Session: %s (`%s`, engine=%s, workspace=%s)\n", title, sid, engine, wsPath)
	fmt.Fprintf(&sb, "Showing %d of %d turns:\n\n", len(selected), len(turns))
	const totalBudget = 9000
	written := 0
	for _, t := range selected {
		role := t.From
		if role != "user" && t.Engine != "" {
			role = "assistant(" + t.Engine + ")"
		}
		body := truncateRunes(strings.TrimSpace(t.Text), 900)
		entry := fmt.Sprintf("[%s]: %s\n\n", role, body)
		if written+len(entry) > totalBudget {
			sb.WriteString("...(truncated to stay token-efficient)\n")
			break
		}
		sb.WriteString(entry)
		written += len(entry)
	}
	return sb.String(), false
}

func (s *Server) appendWorkspaceAttachments(sb *strings.Builder, callerWS string, scoped bool, query string) int {
	attDir := filepath.Join(s.dataDir, "attachments")
	entries, err := os.ReadDir(attDir)
	if err != nil || len(entries) == 0 {
		return 0
	}
	var allowedAtts map[string]bool
	if scoped {
		allowedAtts, _ = s.store.ListWorkspaceAttachmentPaths(callerWS)
	}
	qLow := strings.ToLower(query)
	var matchedAtts []string
	for i := len(entries) - 1; i >= 0 && len(matchedAtts) < 8; i-- {
		e := entries[i]
		if e.IsDir() || (scoped && !allowedAtts[e.Name()]) {
			continue
		}
		if qLow == "" || strings.Contains(strings.ToLower(e.Name()), qLow) {
			matchedAtts = append(matchedAtts, filepath.Join(attDir, e.Name()))
		}
	}
	if len(matchedAtts) == 0 {
		return 0
	}
	sb.WriteString("\nUploaded attachments / screenshots:\n")
	for _, p := range matchedAtts {
		fmt.Fprintf(sb, "- `%s`\n", p)
	}
	return len(matchedAtts)
}

func (s *Server) toolSearchDocs(args map[string]any) (string, bool) {
	if s.store == nil {
		return "MuseDesk store unavailable", true
	}
	callerWS, scoped, wsErr := s.resolveCallerWorkspaceScope()
	if wsErr != nil {
		return wsErr.Error(), true
	}
	query := strArg(args, "query")
	ws := strArg(args, "workspace")
	listScope := "all"
	if scoped {
		listScope = callerWS
	}
	docs, err := s.store.ListSharedDocs(listScope, query)
	if err != nil {
		return fmt.Sprintf("doc search error: %v", err), true
	}
	wsLow := strings.ToLower(ws)
	var sb strings.Builder
	count := 0
	for _, d := range docs {
		if wsLow != "" && !strings.Contains(strings.ToLower(d.WorkspaceID+" "+d.WorkspaceName), wsLow) {
			continue
		}
		p := d.MirrorPath
		if p == "" {
			p = d.SourcePath
		}
		pin := ""
		if d.Pinned {
			pin = "[PINNED] "
		}
		fmt.Fprintf(&sb, "- %s%s (engine=%s, path=`%s`): %s\n", pin, d.Title, d.SourceEngine, p, truncateRunes(d.Summary, 140))
		count++
		if count >= 12 {
			break
		}
	}
	count += s.appendWorkspaceAttachments(&sb, callerWS, scoped, query)
	if count == 0 {
		return "No matching shared docs or attachments found.", false
	}
	return sb.String(), false
}

func (s *Server) toolListSkills(args map[string]any) (string, bool) {
	if s.skills == nil {
		return "SkillHub unavailable", true
	}
	qLow := strings.ToLower(strArg(args, "query"))
	list := s.skills.ListForAgent(s.a2aCfg.CallerAgentID)
	var sb strings.Builder
	count := 0
	for _, sk := range list {
		if !sk.Enabled {
			continue
		}
		if qLow != "" && !strings.Contains(strings.ToLower(sk.Name+" "+sk.DisplayName+" "+sk.Description), qLow) {
			continue
		}
		label := sk.Name
		if sk.DisplayName != "" {
			label = fmt.Sprintf("%s (%s)", sk.Name, sk.DisplayName)
		}
		fmt.Fprintf(&sb, "- **%s** [%s]: %s (path=`%s`)\n", label, sk.Source, sk.Description, filepath.Join(sk.Path, "SKILL.md"))
		count++
	}
	if count == 0 {
		return "No matching installed global skills found.", false
	}
	sb.WriteString("\nCall `musedesk_read_skill(name)` to load full instructions before executing a matching skill.")
	return sb.String(), false
}

func (s *Server) toolReadSkill(args map[string]any) (string, bool) {
	if s.skills == nil {
		return "SkillHub unavailable", true
	}
	name := strArg(args, "name")
	content, mdPath, extras, err := s.skills.ReadSkillContentForAgent(s.a2aCfg.CallerAgentID, name)
	if err != nil {
		return fmt.Sprintf("Failed to read skill %q: %v", name, err), true
	}
	if s.store != nil {
		callerWS, _, _ := s.resolveCallerWorkspaceScope()
		_ = s.store.RecordEvolutionTelemetry(storage.EvolutionTelemetryEvent{
			WorkspaceID: callerWS, Kind: storage.EvolutionKindSkillRead, SubjectID: name, Outcome: "read",
		})
	}
	var sb strings.Builder
	fmt.Fprintf(&sb, "# Global Skill: %s\nPath: `%s`\n", name, mdPath)
	if len(extras) > 0 {
		sb.WriteString("Companion files in skill directory: " + strings.Join(extras, ", ") + "\n")
	}
	sb.WriteString("\n---\n\n")
	sb.WriteString(truncateRunes(content, 16000))
	return sb.String(), false
}
