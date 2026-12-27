package diagnostics

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	_ "modernc.org/sqlite"
)

const (
	SchemaVersion   = 1
	MaxRecentErrors = 20
)

type EngineItem struct {
	ID           string `json:"id"`
	DisplayName  string `json:"displayName,omitempty"`
	Kind         string `json:"kind"`
	Installed    bool   `json:"installed"`
	Ready        bool   `json:"ready"`
	Enabled      bool   `json:"enabled"`
	Version      string `json:"version,omitempty"`
	Model        string `json:"model,omitempty"`
	APIKeyStatus string `json:"apiKeyStatus,omitempty"`
	EnvKeyCount  int    `json:"envKeyCount,omitempty"`
}

type RecentError struct {
	TS        int64  `json:"ts"`
	Component string `json:"component"`
	Code      string `json:"code,omitempty"`
	Message   string `json:"message"`
}

type Runtime struct {
	AgentCount             int   `json:"agentCount"`
	ThreadCount            int   `json:"threadCount"`
	ActiveSessionCount     int   `json:"activeSessionCount"`
	EvictedIdleSessions    int64 `json:"evictedIdleSessions"`
	ActiveWorkflowCount    int   `json:"activeWorkflowCount"`
	PausedRelayCheckpoints int   `json:"pausedRelayCheckpoints"`
	SQLiteSizeBytes        int64 `json:"sqliteSizeBytes"`
	SQLiteWritable         bool  `json:"sqliteWritable"`
}

type Report struct {
	SchemaVersion int           `json:"schemaVersion"`
	GeneratedAt   string        `json:"generatedAt"`
	Source        string        `json:"source"`
	NodeVersion   string        `json:"nodeVersion"`
	OS            string        `json:"os"`
	Arch          string        `json:"arch"`
	GoVersion     string        `json:"goVersion"`
	UptimeSec     int64         `json:"uptimeSec"`
	ServerHost    string        `json:"serverHost,omitempty"`
	Engines       []EngineItem  `json:"engines"`
	Runtime       Runtime       `json:"runtime"`
	RecentErrors  []RecentError `json:"recentErrors"`
}

// ErrorRing is a thread-safe fixed-capacity ring buffer of redacted recent error entries.
type ErrorRing struct {
	mu      sync.Mutex
	max     int
	entries []RecentError
}

func NewErrorRing(max int) *ErrorRing {
	if max <= 0 {
		max = MaxRecentErrors
	}
	return &ErrorRing{
		max:     max,
		entries: make([]RecentError, 0, max),
	}
}

// Record sanitizes and appends an error entry to the ring buffer.
func (r *ErrorRing) Record(component, code, message string, knownSecrets ...string) {
	if r == nil {
		return
	}
	cleanMsg := SanitizeErrorMessage(message, knownSecrets...)
	if cleanMsg == "" {
		return
	}
	comp := strings.TrimSpace(component)
	if comp == "" {
		comp = "node"
	}
	entry := RecentError{
		TS:        time.Now().UnixMilli(),
		Component: comp,
		Code:      strings.TrimSpace(code),
		Message:   cleanMsg,
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if len(r.entries) >= r.max {
		copy(r.entries, r.entries[1:])
		r.entries[len(r.entries)-1] = entry
		return
	}
	r.entries = append(r.entries, entry)
}

// Snapshot returns a non-nil copy of recorded recent errors in chronological order.
func (r *ErrorRing) Snapshot() []RecentError {
	if r == nil {
		return []RecentError{}
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]RecentError, len(r.entries))
	copy(out, r.entries)
	return out
}

// SQLiteStats holds read-only metadata collected from node.db without reading any message or memory text.
type SQLiteStats struct {
	SizeBytes              int64
	Writable               bool
	AgentCount             int
	ThreadCount            int
	ActiveWorkflowCount    int
	PausedRelayCheckpoints int
}

// CollectSQLiteStats inspects node.db file size, writability, and safe aggregate counts.
// It NEVER queries message text, memory contents, or secret fields.
func CollectSQLiteStats(dataDir string) SQLiteStats {
	var st SQLiteStats
	dataDir = strings.TrimSpace(dataDir)
	if dataDir == "" {
		return st
	}
	dbPath := filepath.Join(dataDir, "node.db")
	for _, suffix := range []string{"", "-wal", "-shm"} {
		if info, err := os.Stat(dbPath + suffix); err == nil && !info.IsDir() {
			st.SizeBytes += info.Size()
		}
	}
	// Check writability without mutating database contents.
	if f, err := os.OpenFile(dbPath, os.O_RDWR, 0); err == nil {
		st.Writable = true
		_ = f.Close()
	} else if os.IsNotExist(err) {
		// If DB does not exist yet, check whether dataDir is writable via a temp probe file.
		if tmp, terr := os.CreateTemp(dataDir, ".diag-probe-*"); terr == nil {
			name := tmp.Name()
			_ = tmp.Close()
			_ = os.Remove(name)
			st.Writable = true
		}
		return st
	}

	dsn := fmt.Sprintf("file:%s?mode=ro&_pragma=busy_timeout(2000)", dbPath)
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return st
	}
	defer db.Close()
	db.SetMaxOpenConns(1)

	_ = db.QueryRow(`SELECT COUNT(*) FROM agents`).Scan(&st.AgentCount)
	_ = db.QueryRow(`SELECT COUNT(*) FROM threads`).Scan(&st.ThreadCount)

	// Aggregate workflow & paused relay checkpoint counts safely (backward compatible if columns absent).
	if rows, err := db.Query(`SELECT COALESCE(workflow_json, '') FROM threads WHERE workflow_json != ''`); err == nil {
		for rows.Next() {
			var wfRaw string
			if rows.Scan(&wfRaw) == nil && strings.TrimSpace(wfRaw) != "" {
				var wf struct {
					Status string `json:"status"`
				}
				if json.Unmarshal([]byte(wfRaw), &wf) == nil {
					if wf.Status == "running" || wf.Status == "waiting_approval" || wf.Status == "blocked" {
						st.ActiveWorkflowCount++
					}
				}
			}
		}
		_ = rows.Close()
	}
	if rows, err := db.Query(`SELECT COALESCE(relay_checkpoint_json, '') FROM threads WHERE relay_checkpoint_json != ''`); err == nil {
		for rows.Next() {
			var cpRaw string
			if rows.Scan(&cpRaw) == nil && strings.TrimSpace(cpRaw) != "" {
				var cp struct {
					Status string `json:"status"`
				}
				if json.Unmarshal([]byte(cpRaw), &cp) == nil && cp.Status == "paused" {
					st.PausedRelayCheckpoints++
				}
			}
		}
		_ = rows.Close()
	}
	return st
}

// SanitizeReport enforces all 5 redaction rules across every field of a Report in-place and guarantees non-nil slices.
func SanitizeReport(rep *Report, knownSecrets ...string) *Report {
	if rep == nil {
		return nil
	}
	cp := *rep
	cp.SchemaVersion = SchemaVersion
	if strings.TrimSpace(cp.GeneratedAt) == "" {
		cp.GeneratedAt = time.Now().UTC().Format(time.RFC3339)
	}
	cp.NodeVersion = RedactText(cp.NodeVersion, knownSecrets...)
	cp.ServerHost = SanitizeServerHost(cp.ServerHost)

	engines := make([]EngineItem, 0, len(rep.Engines))
	for _, e := range rep.Engines {
		e.ID = RedactText(e.ID, knownSecrets...)
		e.DisplayName = RedactText(e.DisplayName, knownSecrets...)
		e.Version = RedactText(e.Version, knownSecrets...)
		e.Model = RedactText(e.Model, knownSecrets...)
		if e.APIKeyStatus != "" && e.APIKeyStatus != "configured" && e.APIKeyStatus != "none" {
			e.APIKeyStatus = "none"
		}
		engines = append(engines, e)
	}
	cp.Engines = engines

	errs := make([]RecentError, 0, len(rep.RecentErrors))
	start := 0
	if len(rep.RecentErrors) > MaxRecentErrors {
		start = len(rep.RecentErrors) - MaxRecentErrors
	}
	for _, item := range rep.RecentErrors[start:] {
		item.Component = RedactText(item.Component, knownSecrets...)
		item.Code = RedactText(item.Code, knownSecrets...)
		item.Message = SanitizeErrorMessage(item.Message, knownSecrets...)
		errs = append(errs, item)
	}
	cp.RecentErrors = errs
	return &cp
}

// MarshalRedactedJSON sanitizes the report, marshals pretty JSON, and runs a final second-pass redaction sweep
// over the serialized JSON output as the 5th redaction iron rule.
func MarshalRedactedJSON(rep *Report, knownSecrets ...string) ([]byte, error) {
	clean := SanitizeReport(rep, knownSecrets...)
	raw, err := json.MarshalIndent(clean, "", "  ")
	if err != nil {
		return nil, err
	}
	// Second-pass sweep on serialized JSON string (preserves valid JSON because all replacements are plain ASCII tokens).
	swept := RedactText(string(raw), knownSecrets...)
	if !json.Valid([]byte(swept)) {
		return raw, nil
	}
	return []byte(swept), nil
}

// WriteAtomic0600 atomically writes data to targetPath with strict 0600 permissions.
func WriteAtomic0600(targetPath string, data []byte) error {
	cleanPath := filepath.Clean(targetPath)
	dir := filepath.Dir(cleanPath)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".musedesk-diag-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := func() {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
	}
	if err := tmp.Chmod(0o600); err != nil {
		cleanup()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		cleanup()
		return err
	}
	if err := tmp.Sync(); err != nil {
		cleanup()
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	if err := os.Rename(tmpName, cleanPath); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	_ = os.Chmod(cleanPath, 0o600)
	return nil
}
