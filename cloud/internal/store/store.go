package store

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

var (
	ErrNotFound         = errors.New("not found")
	ErrAlreadyExists    = errors.New("already exists")
	ErrInvalidPairCode  = errors.New("pairing code is invalid, used, or expired")
	ErrHostLimitReached = errors.New("plan host limit reached")
)

type Plan struct {
	Tier     string `json:"tier"`
	MaxHosts int    `json:"maxHosts"`
}

type User struct {
	ID           string `json:"id"`
	Email        string `json:"email"`
	DisplayName  string `json:"displayName"`
	PasswordHash string `json:"passwordHash"`
	Plan         Plan   `json:"plan"`
	CreatedAt    int64  `json:"createdAt"`
}

type EngineInfo struct {
	Engine       string `json:"engine"`
	Installed    bool   `json:"installed"`
	Version      string `json:"version,omitempty"`
	LoggedIn     bool   `json:"loggedIn"`
	AccountLabel string `json:"accountLabel,omitempty"`
}

type Host struct {
	ID              string       `json:"id"`
	UserID          string       `json:"userId"`
	Name            string       `json:"name"`
	Kind            string       `json:"kind"`
	OS              string       `json:"os"`
	Arch            string       `json:"arch"`
	PublicKey       string       `json:"publicKey"`
	DeviceTokenHash string       `json:"deviceTokenHash"`
	Engines         []EngineInfo `json:"engines"`
	CreatedAt       int64        `json:"createdAt"`
	LastSeenAt      int64        `json:"lastSeenAt"`
}

type PairCode struct {
	Code      string `json:"code"`
	UserID    string `json:"userId"`
	ExpiresAt int64  `json:"expiresAt"`
	Used      bool   `json:"used"`
}

type Skill struct {
	Name        string `json:"name"`
	Source      string `json:"source"`
	Description string `json:"description"`
	Enabled     bool   `json:"enabled"`
	AddedAt     int64  `json:"addedAt"`
}

type stateFile struct {
	Users     map[string]*User            `json:"users"`
	Hosts     map[string]*Host            `json:"hosts"`
	PairCodes map[string]*PairCode        `json:"pairCodes"`
	Skills    map[string]map[string]*Skill `json:"skills"`
}

// Store provides thread-safe, crash-atomic persistence backed by a local state file.
type Store struct {
	mu       sync.RWMutex
	filePath string
	state    stateFile
}

func Open(dataDir string) (*Store, error) {
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return nil, err
	}
	s := &Store{
		filePath: filepath.Join(dataDir, "state.json"),
		state: stateFile{
			Users:     map[string]*User{},
			Hosts:     map[string]*Host{},
			PairCodes: map[string]*PairCode{},
			Skills:    map[string]map[string]*Skill{},
		},
	}
	raw, err := os.ReadFile(s.filePath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return s, nil
		}
		return nil, err
	}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &s.state); err != nil {
			return nil, err
		}
		if s.state.Users == nil {
			s.state.Users = map[string]*User{}
		}
		if s.state.Hosts == nil {
			s.state.Hosts = map[string]*Host{}
		}
		if s.state.PairCodes == nil {
			s.state.PairCodes = map[string]*PairCode{}
		}
		if s.state.Skills == nil {
			s.state.Skills = map[string]map[string]*Skill{}
		}
	}
	return s, nil
}

func (s *Store) persistLocked() error {
	data, err := json.MarshalIndent(s.state, "", "  ")
	if err != nil {
		return err
	}
	dir := filepath.Dir(s.filePath)
	tmp, err := os.CreateTemp(dir, "state-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	return os.Rename(tmpName, s.filePath)
}

func (s *Store) UserCount() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return len(s.state.Users)
}

func (s *Store) CreateUser(u *User) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	email := strings.ToLower(strings.TrimSpace(u.Email))
	for _, existing := range s.state.Users {
		if existing.Email == email {
			return ErrAlreadyExists
		}
	}
	cp := *u
	cp.Email = email
	if cp.Plan.Tier == "" {
		cp.Plan = Plan{Tier: "personal", MaxHosts: 5}
	}
	s.state.Users[cp.ID] = &cp
	return s.persistLocked()
}

func (s *Store) GetUserByEmail(email string) (*User, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	norm := strings.ToLower(strings.TrimSpace(email))
	for _, u := range s.state.Users {
		if u.Email == norm {
			cp := *u
			return &cp, nil
		}
	}
	return nil, ErrNotFound
}

func (s *Store) GetUserByID(id string) (*User, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	u, ok := s.state.Users[id]
	if !ok {
		return nil, ErrNotFound
	}
	cp := *u
	return &cp, nil
}

func (s *Store) CreatePairCode(code, userID string, ttl time.Duration) (*PairCode, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().Unix()
	// Prune expired codes on write
	for k, pc := range s.state.PairCodes {
		if pc.Used || pc.ExpiresAt < now {
			delete(s.state.PairCodes, k)
		}
	}
	pc := &PairCode{
		Code:      strings.ToUpper(code),
		UserID:    userID,
		ExpiresAt: time.Now().Add(ttl).Unix(),
		Used:      false,
	}
	s.state.PairCodes[pc.Code] = pc
	if err := s.persistLocked(); err != nil {
		return nil, err
	}
	cp := *pc
	return &cp, nil
}

// ClaimPairCode validates and consumes a pairing code and registers the host atomically.
func (s *Store) ClaimPairCode(code string, h *Host) (*Host, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	norm := strings.ToUpper(strings.TrimSpace(code))
	pc, ok := s.state.PairCodes[norm]
	if !ok || pc.Used || time.Now().Unix() > pc.ExpiresAt {
		return nil, ErrInvalidPairCode
	}
	user, ok := s.state.Users[pc.UserID]
	if !ok {
		return nil, ErrNotFound
	}
	count := 0
	for _, existing := range s.state.Hosts {
		if existing.UserID == user.ID {
			count++
		}
	}
	if user.Plan.MaxHosts > 0 && count >= user.Plan.MaxHosts {
		return nil, ErrHostLimitReached
	}
	pc.Used = true
	cp := *h
	cp.UserID = user.ID
	now := time.Now().UnixMilli()
	cp.CreatedAt = now
	cp.LastSeenAt = now
	s.state.Hosts[cp.ID] = &cp
	if err := s.persistLocked(); err != nil {
		return nil, err
	}
	out := cp
	return &out, nil
}

func (s *Store) ListHostsByUser(userID string) []*Host {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []*Host
	for _, h := range s.state.Hosts {
		if h.UserID == userID {
			cp := *h
			out = append(out, &cp)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt < out[j].CreatedAt })
	return out
}

func (s *Store) GetHost(hostID string) (*Host, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	h, ok := s.state.Hosts[hostID]
	if !ok {
		return nil, ErrNotFound
	}
	cp := *h
	return &cp, nil
}

func (s *Store) VerifyHostToken(hostID, tokenHash string) (*Host, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	h, ok := s.state.Hosts[hostID]
	if !ok {
		return nil, ErrNotFound
	}
	if subtle.ConstantTimeCompare([]byte(h.DeviceTokenHash), []byte(tokenHash)) != 1 {
		return nil, ErrNotFound
	}
	cp := *h
	return &cp, nil
}

func (s *Store) UpdateHostCapabilities(hostID string, engines []EngineInfo) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	h, ok := s.state.Hosts[hostID]
	if !ok {
		return ErrNotFound
	}
	h.Engines = engines
	h.LastSeenAt = time.Now().UnixMilli()
	return s.persistLocked()
}

func (s *Store) TouchHost(hostID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if h, ok := s.state.Hosts[hostID]; ok {
		h.LastSeenAt = time.Now().UnixMilli()
	}
}

func (s *Store) DeleteHost(userID, hostID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	h, ok := s.state.Hosts[hostID]
	if !ok || h.UserID != userID {
		return ErrNotFound
	}
	delete(s.state.Hosts, hostID)
	return s.persistLocked()
}

func (s *Store) ListSkills(userID string) []*Skill {
	s.mu.RLock()
	defer s.mu.RUnlock()
	m := s.state.Skills[userID]
	out := make([]*Skill, 0, len(m))
	for _, sk := range m {
		cp := *sk
		out = append(out, &cp)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].AddedAt > out[j].AddedAt })
	return out
}

func (s *Store) UpsertSkill(userID string, sk *Skill) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.state.Skills[userID] == nil {
		s.state.Skills[userID] = map[string]*Skill{}
	}
	cp := *sk
	if cp.AddedAt == 0 {
		cp.AddedAt = time.Now().UnixMilli()
	}
	s.state.Skills[userID][cp.Name] = &cp
	return s.persistLocked()
}

func (s *Store) SetSkillEnabled(userID, name string, enabled bool) (*Skill, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	m := s.state.Skills[userID]
	if m == nil || m[name] == nil {
		return nil, ErrNotFound
	}
	m[name].Enabled = enabled
	if err := s.persistLocked(); err != nil {
		return nil, err
	}
	cp := *m[name]
	return &cp, nil
}

func (s *Store) DeleteSkill(userID, name string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	m := s.state.Skills[userID]
	if m == nil || m[name] == nil {
		return ErrNotFound
	}
	delete(m, name)
	return s.persistLocked()
}
