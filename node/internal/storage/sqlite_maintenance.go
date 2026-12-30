package storage

import (
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

var attachmentRefPattern = regexp.MustCompile(`(?i)[a-z0-9._-]+\.(?:png|jpe?g|webp|gif|pdf|txt|md|json|csv|mp3|wav|m4a|ogg|webm|mp4|mov|zip|log)`)

type storedAttachmentRef struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Path      string `json:"path"`
	LocalPath string `json:"localPath"`
}

// DBPath returns the SQLite database file path for this store.
func (s *Store) DBPath() string {
	if s == nil {
		return ""
	}
	return s.dbPath
}

// CheckpointWAL executes PRAGMA wal_checkpoint(TRUNCATE) and reports -wal sizes before/after.
// If the database is busy (e.g., offline CLI running while daemon writes), it returns busy=true, err=nil.
func (s *Store) CheckpointWAL() (beforeBytes, afterBytes int64, busy bool, err error) {
	if s == nil || s.db == nil {
		return 0, 0, false, nil
	}
	walPath := s.dbPath + "-wal"
	if info, statErr := os.Stat(walPath); statErr == nil {
		beforeBytes = info.Size()
	}

	var busyFlag, logFrames, checkpointed int
	scanErr := s.db.QueryRow(`PRAGMA wal_checkpoint(TRUNCATE)`).Scan(&busyFlag, &logFrames, &checkpointed)
	if scanErr != nil {
		lower := strings.ToLower(scanErr.Error())
		if strings.Contains(lower, "busy") || strings.Contains(lower, "locked") {
			return beforeBytes, beforeBytes, true, nil
		}
		return beforeBytes, beforeBytes, false, scanErr
	}

	if info, statErr := os.Stat(walPath); statErr == nil {
		afterBytes = info.Size()
	}
	return beforeBytes, afterBytes, busyFlag != 0, nil
}

// ListRegisteredCWDs returns distinct non-empty workspace_path values referenced by
// registered agents or threads so offline L1 worktree GC honors Gate 4 protection.
func (s *Store) ListRegisteredCWDs() ([]string, error) {
	if s == nil || s.db == nil {
		return nil, os.ErrInvalid
	}
	rows, err := s.db.Query(`
SELECT DISTINCT workspace_path FROM agents WHERE TRIM(workspace_path) != ''
UNION
SELECT DISTINCT workspace_path FROM threads WHERE TRIM(workspace_path) != ''`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var cwds []string
	for rows.Next() {
		var p string
		if scanErr := rows.Scan(&p); scanErr != nil {
			return nil, scanErr
		}
		if trimmed := strings.TrimSpace(p); trimmed != "" {
			cwds = append(cwds, trimmed)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return cwds, nil
}

// ListReferencedAttachmentNames collects every attachment filename/path/id referenced by
// existing messages (attachments_json, text, and steps) so L3 orphan cleanup NEVER deletes live attachments.
func (s *Store) ListReferencedAttachmentNames() (map[string]bool, error) {
	refs := make(map[string]bool)
	if s == nil || s.db == nil {
		return refs, nil
	}
	rows, err := s.db.Query(`SELECT COALESCE(attachments_json, '[]'), text, COALESCE(steps, '') FROM messages`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	for rows.Next() {
		var attJSON, text, steps string
		if scanErr := rows.Scan(&attJSON, &text, &steps); scanErr != nil {
			return nil, scanErr
		}
		collectAttachmentJSONRefs(attJSON, refs)
		collectAttachmentTokens(text, refs)
		collectAttachmentTokens(steps, refs)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return refs, nil
}

func collectAttachmentJSONRefs(raw string, refs map[string]bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" || raw == "[]" {
		return
	}
	var items []storedAttachmentRef
	if err := json.Unmarshal([]byte(raw), &items); err != nil {
		// Fail-safe fallback: still scan raw JSON string for filenames if schema differs.
		collectAttachmentTokens(raw, refs)
		return
	}
	for _, it := range items {
		for _, candidate := range []string{it.Path, it.LocalPath, it.Name} {
			if base := strings.ToLower(filepath.Base(strings.TrimSpace(candidate))); base != "" && base != "." && base != "/" {
				refs[base] = true
			}
		}
		if id := strings.ToLower(strings.TrimSpace(it.ID)); id != "" {
			refs[id] = true
			if name := strings.ToLower(filepath.Base(strings.TrimSpace(it.Name))); name != "" && name != "." {
				refs[id+"-"+name] = true
			}
		}
	}
}

func collectAttachmentTokens(raw string, refs map[string]bool) {
	if raw == "" {
		return
	}
	for _, m := range attachmentRefPattern.FindAllString(raw, -1) {
		base := strings.ToLower(filepath.Base(strings.TrimSpace(m)))
		if base != "" {
			refs[base] = true
		}
	}
}
