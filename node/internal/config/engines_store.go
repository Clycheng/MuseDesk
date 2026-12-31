package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func normalizeEnginesFile(f *EnginesFile) *EnginesFile {
	if f == nil {
		return &EnginesFile{Version: enginesFileVersion, Engines: []CustomEngineConfig{}}
	}
	if f.Version == 0 {
		f.Version = enginesFileVersion
	}
	if f.Engines == nil {
		f.Engines = []CustomEngineConfig{}
	}
	return f
}

// Load reads ~/.musedesk/engines.json. Missing file returns an empty EnginesFile without error.
func (s *EngineConfigStore) Load() (*EnginesFile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.loadLocked()
}

func (s *EngineConfigStore) loadLocked() (*EnginesFile, error) {
	raw, err := os.ReadFile(s.path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return normalizeEnginesFile(nil), nil
		}
		return nil, err
	}
	var f EnginesFile
	if err := json.Unmarshal(raw, &f); err != nil {
		return nil, err
	}
	return normalizeEnginesFile(&f), nil
}

// Save atomically persists engines.json with 0600 permissions.
func (s *EngineConfigStore) Save(f *EnginesFile) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.saveLocked(f)
}

func (s *EngineConfigStore) saveLocked(f *EnginesFile) error {
	dir := filepath.Dir(s.path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(normalizeEnginesFile(f), "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, "engines-*.tmp")
	if err != nil {
		return err
	}
	tmpName, committed := tmp.Name(), false
	defer func() {
		if !committed {
			_ = tmp.Close()
			_ = os.Remove(tmpName)
		}
	}()
	for _, step := range []func() error{
		func() error { return tmp.Chmod(0o600) },
		func() error { _, err := tmp.Write(data); return err },
		tmp.Sync,
		tmp.Close,
		func() error { return os.Rename(tmpName, s.path) },
	} {
		if err := step(); err != nil {
			return err
		}
	}
	committed = true
	return os.Chmod(s.path, 0o600)
}

// Get returns a copy of a stored custom engine by ID.
func (s *EngineConfigStore) Get(id string) (*CustomEngineConfig, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	f, err := s.loadLocked()
	if err != nil {
		return nil, false
	}
	target := strings.ToLower(strings.TrimSpace(id))
	for _, e := range f.Engines {
		if strings.ToLower(e.ID) == target {
			return cloneCustomEngineConfig(e), true
		}
	}
	return nil, false
}

// ListPublic returns all stored custom engines as sanitized PublicEngineConfig DTOs.
func (s *EngineConfigStore) ListPublic() ([]PublicEngineConfig, error) {
	f, err := s.Load()
	if err != nil {
		return nil, err
	}
	out := make([]PublicEngineConfig, 0, len(f.Engines))
	for _, e := range f.Engines {
		out = append(out, e.ToPublic())
	}
	return out, nil
}

func applyExistingEngineFields(next *CustomEngineConfig, req UpsertEngineInput, existing *CustomEngineConfig, now int64) error {
	if existing == nil {
		if req.Kind == protocol.EngineKindPluginCLI {
			next.Env = MergePluginEnv(nil, req.Env, req.RemoveEnvKeys, req.ClearEnv)
		} else if req.ClearAPIKey {
			next.APIKey = ""
		}
		return nil
	}
	if next.CreatedAt = existing.CreatedAt; next.CreatedAt == 0 {
		next.CreatedAt = now
	}
	if req.Kind == protocol.EngineKindPluginCLI {
		next.Env = MergePluginEnv(existing.Env, req.Env, req.RemoveEnvKeys, req.ClearEnv)
		if next.VersionArgs == nil && existing.VersionArgs != nil {
			next.VersionArgs = cloneStringSlice(existing.VersionArgs)
		}
	} else if req.ClearAPIKey {
		if !AllowsEmptyAPIKey(next.Provider, next.BaseURL) {
			return fmt.Errorf("cannot clear apiKey for non-local endpoint")
		}
		next.APIKey = ""
	} else if next.APIKey == "" {
		next.APIKey = existing.APIKey
	}
	if strings.TrimSpace(next.AccentColor) == "" {
		next.AccentColor = existing.AccentColor
	}
	return nil
}

// Upsert validates and creates or updates a custom API engine configuration.
func (s *EngineConfigStore) Upsert(req UpsertEngineInput) (*CustomEngineConfig, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	f, err := s.loadLocked()
	if err != nil {
		return nil, err
	}
	now, targetID, existingIdx := time.Now().UnixMilli(), strings.ToLower(strings.TrimSpace(req.ID)), -1
	for i := range f.Engines {
		if targetID != "" && strings.ToLower(f.Engines[i].ID) == targetID {
			existingIdx = i
			break
		}
	}
	if targetID == "" {
		targetID = generateUniqueSlug(req.Kind, req.Provider, req.DisplayName, f.Engines)
	}
	var existing *CustomEngineConfig
	if existingIdx >= 0 {
		existing = &f.Engines[existingIdx]
		if engineKindFamily(existing.Kind) != engineKindFamily(req.Kind) {
			return nil, fmt.Errorf("cannot change engine kind between api, plugin_cli, and claude_compat")
		}
	}
	next := buildNextEngineConfig(targetID, req, existing, now)
	if err := applyExistingEngineFields(&next, req, existing, now); err != nil {
		return nil, err
	}
	if err := ValidateCustomEngineConfig(&next); err != nil {
		return nil, err
	}
	if existingIdx >= 0 {
		f.Engines[existingIdx] = next
	} else {
		f.Engines = append(f.Engines, next)
	}
	if err := s.saveLocked(f); err != nil {
		return nil, err
	}
	return cloneCustomEngineConfig(next), nil
}

// Delete removes a custom engine by ID and atomically persists engines.json.
func (s *EngineConfigStore) Delete(id string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	target := strings.ToLower(strings.TrimSpace(id))
	if protocol.IsBuiltinEngineID(protocol.EngineID(target)) {
		return false, fmt.Errorf("cannot delete built-in engine %q", target)
	}
	f, err := s.loadLocked()
	if err != nil {
		return false, err
	}
	kept, removed := make([]CustomEngineConfig, 0, len(f.Engines)), false
	for _, e := range f.Engines {
		if strings.ToLower(e.ID) == target {
			removed = true
			continue
		}
		kept = append(kept, e)
	}
	if !removed {
		return false, nil
	}
	f.Engines = kept
	if err := s.saveLocked(f); err != nil {
		return false, err
	}
	return true, nil
}

var slugSanitizeRe = regexp.MustCompile(`[^a-z0-9_-]+`)

func generateUniqueSlug(kind protocol.EngineKind, provider, displayName string, existing []CustomEngineConfig) string {
	taken := make(map[string]bool, len(existing))
	for _, e := range existing {
		taken[strings.ToLower(e.ID)] = true
	}
	defaultSeed, reservedSuffix := "custom-api", "-api"
	switch kind {
	case protocol.EngineKindPluginCLI:
		defaultSeed, reservedSuffix = "custom-cli", "-cli"
	case protocol.EngineKindClaudeCompat:
		defaultSeed, reservedSuffix = "cc-custom", "-cc"
	}
	seed := strings.ToLower(strings.TrimSpace(provider))
	if seed == "" || seed == "custom" || seed == "custom_cli" || seed == "custom_cc" {
		seed = strings.ToLower(strings.TrimSpace(displayName))
	}
	seed = strings.Trim(slugSanitizeRe.ReplaceAllString(seed, "-"), "-_")
	if len(seed) < 2 {
		seed = defaultSeed
	} else if len(seed) > 32 {
		seed = seed[:32]
	}
	if protocol.IsBuiltinEngineID(protocol.EngineID(seed)) {
		seed += reservedSuffix
	}
	if !taken[seed] && protocol.ValidateCustomEngineID(seed) == nil {
		return seed
	}
	for i := 2; i <= 999; i++ {
		cand := fmt.Sprintf("%s-%d", seed, i)
		if len(cand) > 40 {
			cand = fmt.Sprintf("%s-%d", defaultSeed, i)
		}
		if !taken[cand] && protocol.ValidateCustomEngineID(cand) == nil {
			return cand
		}
	}
	return fmt.Sprintf("%s-%d", defaultSeed, time.Now().Unix()%100000)
}
