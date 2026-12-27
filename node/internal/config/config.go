package config

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
)

type NodeConfig struct {
	ServerURL        string `json:"serverUrl"`
	HostID           string `json:"hostId"`
	DeviceToken      string `json:"deviceToken"`
	AccountScope     string `json:"accountScope,omitempty"`
	HostName         string `json:"hostName"`
	PublicKeyHex     string `json:"publicKeyHex"`
	PrivateKeyHex    string `json:"privateKeyHex"`
	DefaultWorkspace string `json:"defaultWorkspace"`
}

func BaseDir() (string, error) {
	if override := strings.TrimSpace(os.Getenv("MUSEDESK_HOME")); override != "" {
		return filepath.Abs(filepath.Clean(override))
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".musedesk"), nil
}

func ConfigPath() (string, error) {
	base, err := BaseDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(base, "node.json"), nil
}

func Load() (*NodeConfig, error) {
	p, err := ConfigPath()
	if err != nil {
		return nil, err
	}
	raw, err := os.ReadFile(p)
	if err != nil {
		return nil, err
	}
	var cfg NodeConfig
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return nil, err
	}
	return &cfg, nil
}

func Save(cfg *NodeConfig) error {
	p, err := ConfigPath()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(p), "node-*.tmp")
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
	return os.Rename(tmpName, p)
}

func EnsureKeypair(cfg *NodeConfig) error {
	if cfg.PublicKeyHex != "" && cfg.PrivateKeyHex != "" {
		return nil
	}
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return err
	}
	cfg.PublicKeyHex = "ed25519:" + hex.EncodeToString(pub)
	cfg.PrivateKeyHex = hex.EncodeToString(priv)
	return nil
}

func Exists() bool {
	p, err := ConfigPath()
	if err != nil {
		return false
	}
	_, err = os.Stat(p)
	return err == nil && !errors.Is(err, os.ErrNotExist)
}

func Remove() error {
	p, err := ConfigPath()
	if err != nil {
		return err
	}
	if err := os.Remove(p); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

func HasActiveBinding(cfg *NodeConfig) bool {
	return cfg != nil &&
		strings.TrimSpace(cfg.HostID) != "" &&
		strings.TrimSpace(cfg.DeviceToken) != ""
}
