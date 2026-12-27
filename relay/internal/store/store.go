package store

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

type EngineCapabilities struct {
	SupportsQuota    bool `json:"supportsQuota,omitempty"`
	SupportsTools    bool `json:"supportsTools,omitempty"`
	SupportsThinking bool `json:"supportsThinking,omitempty"`
	SupportsVision   bool `json:"supportsVision,omitempty"`
}

type EngineInfo struct {
	Engine        string              `json:"engine"`
	Installed     bool                `json:"installed"`
	Version       string              `json:"version,omitempty"`
	LoggedIn      bool                `json:"loggedIn"`
	AccountLabel  string              `json:"accountLabel,omitempty"`
	DisplayName   string              `json:"displayName,omitempty"`
	Kind          string              `json:"kind,omitempty"`
	Provider      string              `json:"provider,omitempty"`
	Model         string              `json:"model,omitempty"`
	AccentColor   string              `json:"accentColor,omitempty"`
	ContextWindow int                 `json:"contextWindow,omitempty"`
	Enabled       *bool               `json:"enabled,omitempty"`
	Capabilities  *EngineCapabilities `json:"capabilities,omitempty"`
	Source        string              `json:"source,omitempty"`
}

type Host struct {
	ID                  string       `json:"id"`
	Name                string       `json:"name"`
	Kind                string       `json:"kind"`
	OS                  string       `json:"os"`
	Arch                string       `json:"arch"`
	PublicKey           string       `json:"publicKey"`
	DeviceTokenHash     string       `json:"-"`
	InstanceFingerprint string       `json:"-"`
	Status              string       `json:"status"`
	NodeVersion         string       `json:"nodeVersion,omitempty"`
	Engines             []EngineInfo `json:"engines"`
	LastSeenAt          int64        `json:"lastSeenAt"`
	CreatedAt           int64        `json:"createdAt"`
}

type Skill struct {
	Name        string `json:"name"`
	Source      string `json:"source"`
	Description string `json:"description"`
	Enabled     bool   `json:"enabled"`
	InstalledAt int64  `json:"installedAt"`
}

type PairCode struct {
	Code      string
	ExpiresAt int64
}

// Store persists ONLY self-hosted relay state (hosts, pairing codes, skills).
// Intentionally contains ZERO multi-tenant user accounts, plans, or billing tables.
type Store struct {
	db *sql.DB
}

func Open(dataDir string) (*Store, error) {
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return nil, err
	}
	dbPath := filepath.Join(dataDir, "relay.db")
	db, err := sql.Open("sqlite", fmt.Sprintf("file:%s?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)", dbPath))
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)

	schema := `
CREATE TABLE IF NOT EXISTS hosts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  os TEXT NOT NULL,
  arch TEXT NOT NULL,
  public_key TEXT NOT NULL DEFAULT '',
  device_token_hash TEXT NOT NULL,
  instance_fingerprint TEXT NOT NULL DEFAULT '',
  node_version TEXT NOT NULL DEFAULT '',
  engines_json TEXT NOT NULL DEFAULT '[]',
  last_seen_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS pair_codes (
  code TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS skills (
  name TEXT PRIMARY KEY,
  source TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  installed_at INTEGER NOT NULL
);
`
	if _, err := db.Exec(schema); err != nil {
		_ = db.Close()
		return nil, err
	}
	_, _ = db.Exec(`ALTER TABLE hosts ADD COLUMN node_version TEXT NOT NULL DEFAULT ''`)
	_, _ = db.Exec(`ALTER TABLE hosts ADD COLUMN instance_fingerprint TEXT NOT NULL DEFAULT ''`)
	return &Store{db: db}, nil
}

func (s *Store) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

func HashToken(tok string) string {
	sum := sha256.Sum256([]byte(tok))
	return hex.EncodeToString(sum[:])
}

func RandomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func (s *Store) CreatePairCode() (PairCode, error) {
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	raw := make([]byte, 8)
	_, _ = rand.Read(raw)
	out := make([]byte, 9)
	for i := 0; i < 4; i++ {
		out[i] = alphabet[int(raw[i])%len(alphabet)]
	}
	out[4] = '-'
	for i := 0; i < 4; i++ {
		out[5+i] = alphabet[int(raw[4+i])%len(alphabet)]
	}
	pc := PairCode{
		Code:      string(out),
		ExpiresAt: time.Now().Add(10 * time.Minute).UnixMilli(),
	}
	_, err := s.db.Exec(`INSERT INTO pair_codes(code, expires_at) VALUES(?, ?)`, pc.Code, pc.ExpiresAt)
	return pc, err
}

func (s *Store) ConsumePairCode(code string) (bool, error) {
	var exp int64
	err := s.db.QueryRow(`SELECT expires_at FROM pair_codes WHERE code = ?`, code).Scan(&exp)
	if err == sql.ErrNoRows {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	_, _ = s.db.Exec(`DELETE FROM pair_codes WHERE code = ?`, code)
	return time.Now().UnixMilli() <= exp, nil
}

func (s *Store) SaveHost(h Host) error {
	engJSON, _ := json.Marshal(h.Engines)
	nv := strings.TrimSpace(h.NodeVersion)
	fp := strings.TrimSpace(h.InstanceFingerprint)
	_, err := s.db.Exec(`
INSERT INTO hosts(id, name, kind, os, arch, public_key, device_token_hash, instance_fingerprint, node_version, engines_json, last_seen_at, created_at)
VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  name=excluded.name,
  kind=excluded.kind,
  os=excluded.os,
  arch=excluded.arch,
  public_key=excluded.public_key,
  device_token_hash=excluded.device_token_hash,
  instance_fingerprint=CASE WHEN excluded.instance_fingerprint <> '' THEN excluded.instance_fingerprint ELSE hosts.instance_fingerprint END,
  node_version=CASE WHEN excluded.node_version <> '' THEN excluded.node_version ELSE hosts.node_version END,
  engines_json=excluded.engines_json,
  last_seen_at=excluded.last_seen_at`,
		h.ID, h.Name, h.Kind, h.OS, h.Arch, h.PublicKey, h.DeviceTokenHash, fp, nv, string(engJSON), h.LastSeenAt, h.CreatedAt,
	)
	return err
}

func (s *Store) ListHosts() ([]Host, error) {
	out := make([]Host, 0)
	rows, err := s.db.Query(`SELECT id, name, kind, os, arch, public_key, device_token_hash, instance_fingerprint, node_version, engines_json, last_seen_at, created_at FROM hosts ORDER BY created_at ASC`)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var h Host
		var engJSON string
		if rows.Scan(&h.ID, &h.Name, &h.Kind, &h.OS, &h.Arch, &h.PublicKey, &h.DeviceTokenHash, &h.InstanceFingerprint, &h.NodeVersion, &engJSON, &h.LastSeenAt, &h.CreatedAt) == nil {
			_ = json.Unmarshal([]byte(engJSON), &h.Engines)
			if h.Engines == nil {
				h.Engines = []EngineInfo{}
			}
			out = append(out, h)
		}
	}
	return out, nil
}

func (s *Store) GetHost(id string) (*Host, error) {
	var h Host
	var engJSON string
	err := s.db.QueryRow(`SELECT id, name, kind, os, arch, public_key, device_token_hash, instance_fingerprint, node_version, engines_json, last_seen_at, created_at FROM hosts WHERE id = ?`, id).
		Scan(&h.ID, &h.Name, &h.Kind, &h.OS, &h.Arch, &h.PublicKey, &h.DeviceTokenHash, &h.InstanceFingerprint, &h.NodeVersion, &engJSON, &h.LastSeenAt, &h.CreatedAt)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal([]byte(engJSON), &h.Engines)
	if h.Engines == nil {
		h.Engines = []EngineInfo{}
	}
	return &h, nil
}

func (s *Store) UpdateHostEngines(id string, engines []EngineInfo) error {
	return s.UpdateHostCapabilities(id, engines, "")
}

func (s *Store) UpdateHostCapabilities(id string, engines []EngineInfo, nodeVersion string) error {
	engJSON, _ := json.Marshal(engines)
	nv := strings.TrimSpace(nodeVersion)
	if nv != "" {
		_, err := s.db.Exec(`UPDATE hosts SET engines_json = ?, node_version = ?, last_seen_at = ? WHERE id = ?`, string(engJSON), nv, time.Now().UnixMilli(), id)
		return err
	}
	_, err := s.db.Exec(`UPDATE hosts SET engines_json = ?, last_seen_at = ? WHERE id = ?`, string(engJSON), time.Now().UnixMilli(), id)
	return err
}

func (s *Store) DeleteHost(id string) error {
	_, err := s.db.Exec(`DELETE FROM hosts WHERE id = ?`, id)
	return err
}

func (s *Store) ListSkills() ([]Skill, error) {
	out := make([]Skill, 0)
	rows, err := s.db.Query(`SELECT name, source, description, enabled, installed_at FROM skills ORDER BY installed_at DESC`)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var sk Skill
		var en int
		if rows.Scan(&sk.Name, &sk.Source, &sk.Description, &en, &sk.InstalledAt) == nil {
			sk.Enabled = en != 0
			out = append(out, sk)
		}
	}
	return out, nil
}

func (s *Store) UpsertSkill(sk Skill) error {
	en := 0
	if sk.Enabled {
		en = 1
	}
	_, err := s.db.Exec(`
INSERT INTO skills(name, source, description, enabled, installed_at)
VALUES(?, ?, ?, ?, ?)
ON CONFLICT(name) DO UPDATE SET
  source=excluded.source,
  description=excluded.description,
  enabled=excluded.enabled`,
		sk.Name, sk.Source, sk.Description, en, sk.InstalledAt,
	)
	return err
}

func (s *Store) ToggleSkill(name string, enabled bool) (*Skill, error) {
	en := 0
	if enabled {
		en = 1
	}
	if _, err := s.db.Exec(`UPDATE skills SET enabled = ? WHERE name = ?`, en, name); err != nil {
		return nil, err
	}
	var sk Skill
	var e int
	err := s.db.QueryRow(`SELECT name, source, description, enabled, installed_at FROM skills WHERE name = ?`, name).
		Scan(&sk.Name, &sk.Source, &sk.Description, &e, &sk.InstalledAt)
	if err != nil {
		return nil, err
	}
	sk.Enabled = e != 0
	return &sk, nil
}

func (s *Store) DeleteSkill(name string) error {
	_, err := s.db.Exec(`DELETE FROM skills WHERE name = ?`, name)
	return err
}
