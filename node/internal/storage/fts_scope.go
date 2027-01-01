package storage

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"
)

func canonicalPathForScope(raw string) string {
	clean := filepath.Clean(strings.TrimSpace(raw))
	if clean == "" || clean == "." {
		return ""
	}
	if abs, err := filepath.Abs(clean); err == nil {
		clean = filepath.Clean(abs)
	}
	if realP, err := filepath.EvalSymlinks(clean); err == nil {
		clean = filepath.Clean(realP)
	}
	return clean
}

func pathScopeRoot(workspaceID string) (string, bool) {
	ws := strings.TrimSpace(workspaceID)
	if !strings.HasPrefix(ws, "path:") {
		return "", false
	}
	root := canonicalPathForScope(strings.TrimPrefix(ws, "path:"))
	return root, root != ""
}

func pathMatchesScopeRoot(candidatePath, scopeRoot string) bool {
	if scopeRoot == "" || strings.TrimSpace(candidatePath) == "" {
		return false
	}
	cand := canonicalPathForScope(candidatePath)
	return cand != "" && (cand == scopeRoot || strings.HasPrefix(cand, scopeRoot+string(filepath.Separator)))
}

func recordMatchesWorkspaceScope(scope, recordWSID, recordPath string) bool {
	sc := strings.TrimSpace(scope)
	if sc == "" || sc == "all" {
		return true
	}
	recID := strings.TrimSpace(recordWSID)
	if IsGeneralWorkspaceID(sc) {
		if IsGeneralWorkspaceID(recID) {
			return true
		}
		if recID == "" {
			return strings.TrimSpace(recordPath) == "" || IsPseudoWorkspace("", recordPath)
		}
		return false
	}
	if root, ok := pathScopeRoot(sc); ok {
		if recID == sc {
			return true
		}
		if recRoot, okRec := pathScopeRoot(recID); okRec {
			return recRoot == root
		}
		if recID == "" {
			return pathMatchesScopeRoot(recordPath, root)
		}
		return false
	}
	return recID == sc
}

func workspaceSQLCondition(col, workspaceID string) (string, []any) {
	ws := strings.TrimSpace(workspaceID)
	if ws == "" || ws == "all" {
		return "", nil
	}
	if IsGeneralWorkspaceID(ws) {
		return fmt.Sprintf("(%s = '' OR %s = ? OR %s = ?)", col, col, col), []any{GeneralWorkspaceID, LegacySharedWSID}
	}
	if strings.HasPrefix(ws, "path:") {
		return fmt.Sprintf("(%s = ? OR %s = '')", col, col), []any{ws}
	}
	return fmt.Sprintf("%s = ?", col), []any{ws}
}

// ResolveEffectiveWorkspaceScope resolves an explicit workspace ID or falls back to
// path-based resolution (never collapsing a real unregistered project directory into __general__).
func (s *Store) ResolveEffectiveWorkspaceScope(wsID, wsPath string) string {
	if id := strings.TrimSpace(wsID); id != "" {
		return NormalizeWorkspaceScope(id)
	}
	return s.ResolveWorkspaceScopeByPath(wsPath)
}

func (s *Store) matchRegisteredWorkspaceByPath(clean, canonical string) string {
	if w, err := s.GetWorkspaceByPath(clean); err == nil && w != nil && strings.TrimSpace(w.ID) != "" {
		return NormalizeWorkspaceScope(w.ID)
	}
	if canonical != clean {
		if w, err := s.GetWorkspaceByPath(canonical); err == nil && w != nil && strings.TrimSpace(w.ID) != "" {
			return NormalizeWorkspaceScope(w.ID)
		}
	}
	list, err := s.ListWorkspaces()
	if err != nil {
		return ""
	}
	bestID, bestLen := "", 0
	for _, w := range list {
		if IsPseudoWorkspace(w.Name, w.RootPath) {
			continue
		}
		root := canonicalPathForScope(w.RootPath)
		if root == "" {
			continue
		}
		if (canonical == root || strings.HasPrefix(canonical, root+string(filepath.Separator))) && len(root) > bestLen {
			bestLen, bestID = len(root), w.ID
		}
	}
	if bestID != "" {
		return NormalizeWorkspaceScope(bestID)
	}
	return ""
}

// ResolveWorkspaceScopeByPath resolves a filesystem path to a registered workspace ID,
// falling back to GeneralWorkspaceID for pseudo/general directories or path-scoped key.
func (s *Store) ResolveWorkspaceScopeByPath(wsPath string) string {
	clean := filepath.Clean(strings.TrimSpace(wsPath))
	if clean == "" || clean == "." || IsPseudoWorkspace("", clean) {
		return GeneralWorkspaceID
	}
	canonical := canonicalPathForScope(clean)
	if canonical == "" || IsPseudoWorkspace("", canonical) {
		return GeneralWorkspaceID
	}
	if s != nil && s.db != nil {
		if matched := s.matchRegisteredWorkspaceByPath(clean, canonical); matched != "" {
			return matched
		}
	}
	return "path:" + canonical
}

// ResolveThreadWorkspaceScope authoritatively resolves the workspace scope of a MuseDesk thread.
func (s *Store) ResolveThreadWorkspaceScope(threadID string) (string, bool, error) {
	if s == nil || s.db == nil || strings.TrimSpace(threadID) == "" {
		return "", false, nil
	}
	var wsID, wsPath string
	err := s.db.QueryRow(`SELECT COALESCE(workspace_id, ''), COALESCE(workspace_path, '') FROM threads WHERE id = ?`, strings.TrimSpace(threadID)).Scan(&wsID, &wsPath)
	if err != nil {
		if strings.Contains(err.Error(), "no rows") {
			return "", false, nil
		}
		return "", false, err
	}
	if strings.TrimSpace(wsID) != "" {
		return NormalizeWorkspaceScope(wsID), true, nil
	}
	return s.ResolveWorkspaceScopeByPath(wsPath), true, nil
}

// ResolveAgentWorkspaceScope authoritatively resolves the workspace scope of an agent.
func (s *Store) ResolveAgentWorkspaceScope(agentID string) (string, bool, error) {
	if s == nil || s.db == nil || strings.TrimSpace(agentID) == "" {
		return "", false, nil
	}
	var wsPath string
	err := s.db.QueryRow(`SELECT COALESCE(workspace_path, '') FROM agents WHERE id = ?`, strings.TrimSpace(agentID)).Scan(&wsPath)
	if err != nil {
		if strings.Contains(err.Error(), "no rows") {
			return "", false, nil
		}
		return "", false, err
	}
	// Check if agent's DM thread has an explicit workspace_id.
	if ws, ok, _ := s.ResolveThreadWorkspaceScope("dm-" + strings.TrimSpace(agentID)); ok && ws != "" && ws != GeneralWorkspaceID {
		return ws, true, nil
	}
	return s.ResolveWorkspaceScopeByPath(wsPath), true, nil
}

func collectAttachmentBaseNames(raw string, out map[string]bool) {
	var atts []struct {
		LocalPath string `json:"localPath"`
		Path      string `json:"path"`
		Name      string `json:"name"`
	}
	if json.Unmarshal([]byte(raw), &atts) != nil {
		return
	}
	for _, a := range atts {
		for _, v := range []string{a.LocalPath, a.Path, a.Name} {
			if v != "" {
				out[filepath.Base(v)] = true
			}
		}
	}
}

// ListWorkspaceAttachmentPaths collects attachment paths referenced by threads in workspaceID.
func (s *Store) ListWorkspaceAttachmentPaths(workspaceID string) (map[string]bool, error) {
	out := map[string]bool{}
	if s == nil || s.db == nil {
		return out, nil
	}
	wsCond, wsArgs := workspaceSQLCondition("t.workspace_id", workspaceID)
	cond := "m.attachments_json != '' AND m.attachments_json != '[]'"
	if wsCond != "" {
		cond += " AND " + wsCond
	}
	rows, err := s.db.Query(`
SELECT m.attachments_json, COALESCE(t.workspace_id, ''), COALESCE(t.workspace_path, '')
FROM messages m
JOIN threads t ON t.id = m.thread_id
WHERE `+cond, wsArgs...)
	if err != nil {
		return out, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var raw, rowWSID, rowWSPath string
		if rows.Scan(&raw, &rowWSID, &rowWSPath) == nil && raw != "" && raw != "[]" && recordMatchesWorkspaceScope(workspaceID, rowWSID, rowWSPath) {
			collectAttachmentBaseNames(raw, out)
		}
	}
	return out, nil
}
