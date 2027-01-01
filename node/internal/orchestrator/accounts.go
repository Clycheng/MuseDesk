package orchestrator

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

const DefaultAccountID = "default"

type AccountProfile struct {
	ID        string            `json:"id"`
	Engine    protocol.EngineID `json:"engine"`
	Name      string            `json:"name"`
	ConfigDir string            `json:"configDir,omitempty"`
	IsDefault bool              `json:"isDefault,omitempty"`
	CreatedAt int64             `json:"createdAt,omitempty"`
}

type AccountQuotaCache struct {
	LoggedIn     bool    `json:"loggedIn"`
	AccountLabel string  `json:"accountLabel,omitempty"`
	PlanLabel    string  `json:"planLabel,omitempty"`
	UsedPercent  float64 `json:"usedPercent"`
	HasQuota     bool    `json:"hasQuota"`
	ResetsAt     string  `json:"resetsAt,omitempty"`
	ProbedAt     int64   `json:"probedAt,omitempty"`
}

type AccountView struct {
	ID           string            `json:"id"`
	Engine       protocol.EngineID `json:"engine"`
	Name         string            `json:"name"`
	ConfigDir    string            `json:"configDir,omitempty"`
	IsDefault    bool              `json:"isDefault"`
	Active       bool              `json:"active"`
	LoggedIn     bool              `json:"loggedIn"`
	AccountLabel string            `json:"accountLabel,omitempty"`
	PlanLabel    string            `json:"planLabel,omitempty"`
	UsedPercent  float64           `json:"usedPercent"`
	HasQuota     bool              `json:"hasQuota"`
	ResetsAt     string            `json:"resetsAt,omitempty"`
	LoginCmd     string            `json:"loginCmd"`
	ProbedAt     int64             `json:"probedAt,omitempty"`
	CreatedAt    int64             `json:"createdAt,omitempty"`
}

type accountsFile struct {
	AutoRotate     bool              `json:"autoRotate"`
	ActiveByEngine map[string]string `json:"activeByEngine"`
	Accounts       []AccountProfile  `json:"accounts"`
}

type accountPool struct {
	mu          sync.Mutex
	filePath    string
	profilesDir string
	cfg         accountsFile
	quotas      map[string]*AccountQuotaCache // "<engine>:<accountId>" -> latest probe
}

func newAccountPool(dataDir string) *accountPool {
	baseDir := filepath.Dir(dataDir)
	p := &accountPool{
		filePath:    filepath.Join(baseDir, "accounts.json"),
		profilesDir: filepath.Join(baseDir, "profiles"),
		cfg: accountsFile{
			AutoRotate:     true,
			ActiveByEngine: map[string]string{},
			Accounts:       []AccountProfile{},
		},
		quotas: map[string]*AccountQuotaCache{},
	}
	p.load()
	return p
}

func accountCacheKey(engine protocol.EngineID, id string) string {
	if id == "" {
		id = DefaultAccountID
	}
	return string(engine) + ":" + id
}

func (p *accountPool) load() {
	raw, err := os.ReadFile(p.filePath)
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			return
		}
		return
	}
	var loaded accountsFile
	if json.Unmarshal(raw, &loaded) != nil {
		return
	}
	if loaded.ActiveByEngine == nil {
		loaded.ActiveByEngine = map[string]string{}
	}
	p.cfg = loaded
}

func (p *accountPool) saveLocked() error {
	if err := os.MkdirAll(filepath.Dir(p.filePath), 0o700); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(p.cfg, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(p.filePath), "accounts-*.tmp")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	_ = tmp.Chmod(0o600)
	if _, err := tmp.Write(raw); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	_ = tmp.Sync()
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return os.Rename(tmpPath, p.filePath)
}

func defaultProfileFor(engine protocol.EngineID) AccountProfile {
	return AccountProfile{
		ID:        DefaultAccountID,
		Engine:    engine,
		Name:      "默认账号",
		IsDefault: true,
	}
}

func envOverridesForProfile(prof AccountProfile) (map[string]string, bool) {
	if prof.IsDefault || prof.ID == "" || prof.ID == DefaultAccountID || strings.TrimSpace(prof.ConfigDir) == "" {
		return nil, false
	}
	switch prof.Engine {
	case protocol.EngineClaude:
		return map[string]string{"CLAUDE_CONFIG_DIR": prof.ConfigDir}, false
	case protocol.EngineCodex:
		return map[string]string{"CODEX_HOME": prof.ConfigDir}, false
	case protocol.EngineAntigravity:
		return map[string]string{"HOME": prof.ConfigDir}, true
	default:
		return nil, false
	}
}

func loginCommandForProfile(prof AccountProfile) string {
	if prof.IsDefault || prof.ID == "" || prof.ID == DefaultAccountID || strings.TrimSpace(prof.ConfigDir) == "" {
		switch prof.Engine {
		case protocol.EngineClaude:
			return "claude login"
		case protocol.EngineCodex:
			return "codex login"
		default:
			return "agy auth login"
		}
	}
	switch prof.Engine {
	case protocol.EngineClaude:
		return fmt.Sprintf("CLAUDE_CONFIG_DIR=%q claude login", prof.ConfigDir)
	case protocol.EngineCodex:
		return fmt.Sprintf("CODEX_HOME=%q codex login", prof.ConfigDir)
	default:
		return fmt.Sprintf("HOME=%q agy --no-server auth login", prof.ConfigDir)
	}
}

func extractWorstBucket(q *protocol.EngineQuota) (used float64, hasQuota bool, resetsAt string) {
	if q == nil || len(q.Buckets) == 0 {
		return 0, false, ""
	}
	worst := -1.0
	for _, b := range q.Buckets {
		if b.UsedPercent > worst {
			worst = b.UsedPercent
			if b.ResetsAt != nil {
				resetsAt = *b.ResetsAt
			}
		}
	}
	if worst < 0 {
		return 0, false, ""
	}
	return worst, true, resetsAt
}
