package channel

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
)

type WeixinConfig struct {
	Enabled       bool   `json:"enabled"`
	BaseURL       string `json:"baseUrl,omitempty"`
	BotToken      string `json:"botToken,omitempty"`
	BotID         string `json:"botId,omitempty"`
	UserID        string `json:"userId,omitempty"`
	UpdatesCursor string `json:"updatesCursor,omitempty"`
}

type FeishuConfig struct {
	Enabled   bool   `json:"enabled"`
	AppID     string `json:"appId,omitempty"`
	AppSecret string `json:"appSecret,omitempty"`
	Domain    string `json:"domain,omitempty"` // "feishu" (default) | "lark"
}

const (
	DefaultUnreadFallbackSec = 180
	MinUnreadFallbackSec     = 30
	MaxUnreadFallbackSec     = 1800
)

type ChannelsConfig struct {
	DefaultThreadID   string                    `json:"defaultThreadId,omitempty"`
	UnreadFallbackSec *int                      `json:"unreadFallbackSec,omitempty"` // nil => default 180s; 0 => disabled; clamped to 30..1800
	ChatBindings      map[string]string         `json:"chatBindings,omitempty"`      // "weixin:<chatId>" -> threadID
	LastTargets       map[string]OutboundTarget `json:"lastTargets,omitempty"`       // channel kind -> latest active chat for scheduled notifications
	Weixin            WeixinConfig              `json:"weixin"`
	Feishu            FeishuConfig              `json:"feishu"`
}

// EffectiveUnreadFallbackSec returns the normalized timeout in seconds (0 disables fallback).
func (c *ChannelsConfig) EffectiveUnreadFallbackSec() int {
	if c == nil || c.UnreadFallbackSec == nil {
		return DefaultUnreadFallbackSec
	}
	v := *c.UnreadFallbackSec
	if v <= 0 {
		return 0
	}
	if v < MinUnreadFallbackSec {
		return MinUnreadFallbackSec
	}
	if v > MaxUnreadFallbackSec {
		return MaxUnreadFallbackSec
	}
	return v
}

// SetUnreadFallbackSec configures the unread IM fallback delay (0 disables; otherwise clamped to 30..1800s).
func (c *ChannelsConfig) SetUnreadFallbackSec(sec int) {
	if c == nil {
		return
	}
	if sec <= 0 {
		v := 0
		c.UnreadFallbackSec = &v
		return
	}
	if sec < MinUnreadFallbackSec {
		sec = MinUnreadFallbackSec
	}
	if sec > MaxUnreadFallbackSec {
		sec = MaxUnreadFallbackSec
	}
	v := sec
	c.UnreadFallbackSec = &v
}

type ConfigStore struct {
	mu   sync.Mutex
	path string
}

func NewConfigStore(baseDir string) *ConfigStore {
	return &ConfigStore{path: filepath.Join(baseDir, "channels.json")}
}

func (s *ConfigStore) Load() (*ChannelsConfig, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	raw, err := os.ReadFile(s.path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return &ChannelsConfig{ChatBindings: map[string]string{}}, nil
		}
		return nil, err
	}
	var cfg ChannelsConfig
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return nil, err
	}
	if cfg.ChatBindings == nil {
		cfg.ChatBindings = map[string]string{}
	}
	if cfg.LastTargets == nil {
		cfg.LastTargets = map[string]OutboundTarget{}
	}
	return &cfg, nil
}

func (s *ConfigStore) Save(cfg *ChannelsConfig) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.MkdirAll(filepath.Dir(s.path), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(s.path), "channels-*.tmp")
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
	_ = tmp.Sync()
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	return os.Rename(tmpName, s.path)
}
