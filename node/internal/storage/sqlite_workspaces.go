package storage

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"
)

const workspaceSelectSQL = `SELECT w.id, w.name, w.root_path, w.git_common_dir, COALESCE(w.allowed_roots_json, '[]'), COALESCE(w.default_engine, ''), COALESCE(w.git_author_name, ''), COALESCE(w.git_author_email, ''), COALESCE(w.accent_color, ''), w.last_active_at, (SELECT COUNT(*) FROM imported_sessions s WHERE s.workspace_id = w.id) AS scount, (SELECT COUNT(*) FROM shared_docs d WHERE d.workspace_id = w.id) AS dcount FROM workspaces w`

func (s *Store) UpsertWorkspace(w WorkspaceRow) error {
	if s == nil {
		return nil
	}
	allowedJSON := "[]"
	if len(w.AllowedRoots) > 0 {
		clean := make([]string, 0, len(w.AllowedRoots))
		seen := map[string]bool{}
		for _, r := range w.AllowedRoots {
			p := strings.TrimSpace(r)
			if p != "" && !seen[p] {
				seen[p] = true
				clean = append(clean, p)
			}
		}
		if b, err := json.Marshal(clean); err == nil {
			allowedJSON = string(b)
		}
	}
	_, err := s.db.Exec(`
INSERT INTO workspaces(id, name, root_path, git_common_dir, allowed_roots_json, default_engine, git_author_name, git_author_email, accent_color, last_active_at)
VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  name=CASE WHEN excluded.name != '' THEN excluded.name ELSE workspaces.name END,
  root_path=CASE WHEN excluded.root_path != '' THEN excluded.root_path ELSE workspaces.root_path END,
  git_common_dir=CASE WHEN excluded.git_common_dir != '' THEN excluded.git_common_dir ELSE workspaces.git_common_dir END,
  allowed_roots_json=CASE WHEN excluded.allowed_roots_json != '[]' THEN excluded.allowed_roots_json ELSE workspaces.allowed_roots_json END,
  default_engine=CASE WHEN excluded.default_engine != '' THEN excluded.default_engine ELSE workspaces.default_engine END,
  git_author_name=CASE WHEN excluded.git_author_name != '' THEN excluded.git_author_name ELSE workspaces.git_author_name END,
  git_author_email=CASE WHEN excluded.git_author_email != '' THEN excluded.git_author_email ELSE workspaces.git_author_email END,
  accent_color=CASE WHEN excluded.accent_color != '' THEN excluded.accent_color ELSE workspaces.accent_color END,
  last_active_at=MAX(workspaces.last_active_at, excluded.last_active_at)`,
		w.ID, w.Name, w.RootPath, w.GitCommonDir, allowedJSON,
		strings.TrimSpace(w.DefaultEngine), strings.TrimSpace(w.GitAuthorName),
		strings.TrimSpace(w.GitAuthorEmail), strings.TrimSpace(w.AccentColor), w.LastActiveAt,
	)
	return err
}

// UpdateWorkspaceConfig explicitly updates workspace isolation & identity settings (allowing empty clears).
func (s *Store) UpdateWorkspaceConfig(id, name string, allowedRoots []string, defaultEngine, gitAuthorName, gitAuthorEmail, accentColor string) (*WorkspaceRow, error) {
	if s == nil || strings.TrimSpace(id) == "" {
		return nil, fmt.Errorf("workspace id is required")
	}
	clean := make([]string, 0, len(allowedRoots))
	seen := map[string]bool{}
	for _, r := range allowedRoots {
		p := strings.TrimSpace(r)
		if p != "" && !seen[p] {
			seen[p] = true
			clean = append(clean, p)
		}
	}
	allowedJSON := "[]"
	if b, err := json.Marshal(clean); err == nil {
		allowedJSON = string(b)
	}
	if strings.TrimSpace(name) != "" {
		_, err := s.db.Exec(`
UPDATE workspaces
SET name = ?, allowed_roots_json = ?, default_engine = ?, git_author_name = ?, git_author_email = ?, accent_color = ?
WHERE id = ?`,
			strings.TrimSpace(name), allowedJSON, strings.TrimSpace(defaultEngine),
			strings.TrimSpace(gitAuthorName), strings.TrimSpace(gitAuthorEmail),
			strings.TrimSpace(accentColor), strings.TrimSpace(id),
		)
		if err != nil {
			return nil, err
		}
	} else {
		_, err := s.db.Exec(`
UPDATE workspaces
SET allowed_roots_json = ?, default_engine = ?, git_author_name = ?, git_author_email = ?, accent_color = ?
WHERE id = ?`,
			allowedJSON, strings.TrimSpace(defaultEngine),
			strings.TrimSpace(gitAuthorName), strings.TrimSpace(gitAuthorEmail),
			strings.TrimSpace(accentColor), strings.TrimSpace(id),
		)
		if err != nil {
			return nil, err
		}
	}
	return s.GetWorkspace(id)
}

func scanWorkspaceRow(scanner interface{ Scan(dest ...any) error }) (WorkspaceRow, error) {
	var w WorkspaceRow
	var allowedJSON string
	err := scanner.Scan(
		&w.ID, &w.Name, &w.RootPath, &w.GitCommonDir,
		&allowedJSON, &w.DefaultEngine, &w.GitAuthorName, &w.GitAuthorEmail, &w.AccentColor,
		&w.LastActiveAt, &w.SessionCount, &w.DocCount,
	)
	if err != nil {
		return w, err
	}
	if strings.TrimSpace(allowedJSON) != "" && allowedJSON != "[]" {
		_ = json.Unmarshal([]byte(allowedJSON), &w.AllowedRoots)
	}
	return w, nil
}

func (s *Store) GetWorkspace(id string) (*WorkspaceRow, error) {
	if s == nil || strings.TrimSpace(id) == "" {
		return nil, nil
	}
	row := s.db.QueryRow(workspaceSelectSQL+` WHERE w.id = ?`, strings.TrimSpace(id))
	w, err := scanWorkspaceRow(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &w, nil
}

func (s *Store) GetWorkspaceByPath(rootPath string) (*WorkspaceRow, error) {
	if s == nil || strings.TrimSpace(rootPath) == "" {
		return nil, nil
	}
	clean := filepath.Clean(strings.TrimSpace(rootPath))
	row := s.db.QueryRow(workspaceSelectSQL+` WHERE w.root_path = ?`, clean)
	w, err := scanWorkspaceRow(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &w, nil
}

func (s *Store) ListWorkspaces() ([]WorkspaceRow, error) {
	out := make([]WorkspaceRow, 0)
	if s == nil {
		return out, nil
	}
	rows, err := s.db.Query(workspaceSelectSQL + ` ORDER BY w.last_active_at DESC, scount DESC, w.name ASC`)
	if err != nil {
		return out, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		if w, err := scanWorkspaceRow(rows); err == nil {
			out = append(out, w)
		}
	}
	return out, nil
}

// IsPseudoWorkspace identifies synthetic scratch/task folders auto-created by Claude Desktop
// or Codex App (e.g. "Codex 任务区", "Claude 临时工作区", ~/.musedesk/general) so project
// pickers stay clean while their historical sessions remain 100% searchable globally.
func IsPseudoWorkspace(name, rootPath string) bool {
	n := strings.TrimSpace(name)
	p := filepath.ToSlash(strings.ToLower(strings.TrimSpace(rootPath)))
	if n == "Codex 任务区" || n == "Claude 临时工作区" || n == "通用工作区" {
		return true
	}
	if strings.Contains(p, "/documents/codex") ||
		strings.Contains(p, "/claude/scratch-workspaces") ||
		strings.Contains(p, "/.musedesk/general") ||
		strings.Contains(p, "/private/tmp/claude-") {
		return true
	}
	return false
}

// ListRealWorkspaces returns logical project workspaces excluding synthetic scratch dirs.
func (s *Store) ListRealWorkspaces() ([]WorkspaceRow, error) {
	all, err := s.ListWorkspaces()
	if err != nil {
		return all, err
	}
	out := make([]WorkspaceRow, 0, len(all))
	for _, w := range all {
		if IsPseudoWorkspace(w.Name, w.RootPath) {
			continue
		}
		out = append(out, w)
	}
	return out, nil
}

func (s *Store) GetImportedSessionByFile(sourceFile string) (*ImportedSessionRow, error) {
	if s == nil {
		return nil, nil
	}
	var r ImportedSessionRow
	err := s.db.QueryRow(`
SELECT id, workspace_id, workspace_path, source_engine, native_session_id, source_file, title, preview, git_branch, message_count, last_active_at, file_mtime, file_size, adopted_thread_id
FROM imported_sessions WHERE source_file = ?`, sourceFile).Scan(
		&r.ID, &r.WorkspaceID, &r.WorkspacePath, &r.SourceEngine, &r.NativeSessionID, &r.SourceFile,
		&r.Title, &r.Preview, &r.GitBranch, &r.MessageCount, &r.LastActiveAt, &r.FileMtime, &r.FileSize, &r.AdoptedThreadID,
	)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &r, nil
}

func (s *Store) GetImportedSession(id string) (*ImportedSessionRow, error) {
	if s == nil {
		return nil, nil
	}
	var r ImportedSessionRow
	err := s.db.QueryRow(`
SELECT s.id, s.workspace_id, COALESCE(w.name, ''), s.workspace_path, s.source_engine, s.native_session_id, s.source_file, s.title, s.preview, s.git_branch, s.message_count, s.last_active_at, s.file_mtime, s.file_size, s.adopted_thread_id
FROM imported_sessions s
LEFT JOIN workspaces w ON w.id = s.workspace_id
WHERE s.id = ?`, id).Scan(
		&r.ID, &r.WorkspaceID, &r.WorkspaceName, &r.WorkspacePath, &r.SourceEngine, &r.NativeSessionID, &r.SourceFile,
		&r.Title, &r.Preview, &r.GitBranch, &r.MessageCount, &r.LastActiveAt, &r.FileMtime, &r.FileSize, &r.AdoptedThreadID,
	)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &r, nil
}

func (s *Store) UpsertImportedSession(r ImportedSessionRow) error {
	if s == nil {
		return nil
	}
	_, err := s.db.Exec(`
INSERT INTO imported_sessions(
  id, workspace_id, workspace_path, source_engine, native_session_id, source_file,
  title, preview, git_branch, message_count, last_active_at, file_mtime, file_size, adopted_thread_id
)
VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(source_file) DO UPDATE SET
  workspace_id=excluded.workspace_id,
  workspace_path=excluded.workspace_path,
  source_engine=excluded.source_engine,
  native_session_id=excluded.native_session_id,
  title=excluded.title,
  preview=excluded.preview,
  git_branch=excluded.git_branch,
  message_count=excluded.message_count,
  last_active_at=excluded.last_active_at,
  file_mtime=excluded.file_mtime,
  file_size=excluded.file_size`,
		r.ID, r.WorkspaceID, r.WorkspacePath, r.SourceEngine, r.NativeSessionID, r.SourceFile,
		r.Title, r.Preview, r.GitBranch, r.MessageCount, r.LastActiveAt, r.FileMtime, r.FileSize, r.AdoptedThreadID,
	)
	if err == nil && s.hasFTS {
		s.upsertFTS("session", r.ID, s.ResolveEffectiveWorkspaceScope(r.WorkspaceID, r.WorkspacePath), r.Title, r.Preview+" "+r.GitBranch+" "+r.WorkspacePath)
	}
	return err
}

func (s *Store) MarkSessionAdopted(sessionID, threadID string) error {
	if s == nil {
		return nil
	}
	_, err := s.db.Exec(`UPDATE imported_sessions SET adopted_thread_id = ? WHERE id = ?`, threadID, sessionID)
	return err
}

func (s *Store) ListImportedSessions(workspaceID, engine, query string, limit int) ([]ImportedSessionRow, error) {
	out := make([]ImportedSessionRow, 0)
	if s == nil {
		return out, nil
	}
	if limit <= 0 || limit > 300 {
		limit = 120
	}
	conds := []string{"1=1"}
	args := []any{}
	if workspaceID != "" && workspaceID != "all" {
		conds = append(conds, "s.workspace_id = ?")
		args = append(args, workspaceID)
	}
	if engine != "" && engine != "all" {
		conds = append(conds, "s.source_engine = ?")
		args = append(args, engine)
	}
	q := strings.TrimSpace(query)
	if q != "" {
		like := "%" + q + "%"
		conds = append(conds, "(s.title LIKE ? OR s.preview LIKE ? OR s.workspace_path LIKE ? OR s.git_branch LIKE ? OR COALESCE(w.name,'') LIKE ?)")
		args = append(args, like, like, like, like, like)
	}
	args = append(args, limit)
	sqlText := fmt.Sprintf(`
SELECT s.id, s.workspace_id, COALESCE(w.name, ''), s.workspace_path, s.source_engine, s.native_session_id, s.source_file,
       s.title, s.preview, s.git_branch, s.message_count, s.last_active_at, s.file_mtime, s.file_size, s.adopted_thread_id
FROM imported_sessions s
LEFT JOIN workspaces w ON w.id = s.workspace_id
WHERE %s
ORDER BY s.last_active_at DESC
LIMIT ?`, strings.Join(conds, " AND "))

	rows, err := s.db.Query(sqlText, args...)
	if err != nil {
		return out, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var r ImportedSessionRow
		if err := rows.Scan(
			&r.ID, &r.WorkspaceID, &r.WorkspaceName, &r.WorkspacePath, &r.SourceEngine, &r.NativeSessionID, &r.SourceFile,
			&r.Title, &r.Preview, &r.GitBranch, &r.MessageCount, &r.LastActiveAt, &r.FileMtime, &r.FileSize, &r.AdoptedThreadID,
		); err == nil {
			out = append(out, r)
		}
	}
	return out, nil
}
