package server

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/musedesk/musedesk/relay/internal/store"
)

const maxOSSSyncVaultBytes = 20 << 20 // 20 MiB ciphertext limit

type ossVaultRecord struct {
	SHA256     string          `json:"sha256"`
	SourceHost string          `json:"sourceHost"`
	SizeBytes  int             `json:"sizeBytes"`
	UpdatedAt  int64           `json:"updatedAt"`
	Stats      map[string]any  `json:"stats"`
	Envelope   json.RawMessage `json:"envelope"`
}

func (s *Server) syncVaultPath() string {
	dir := s.cfg.DataDir
	if strings.TrimSpace(dir) == "" {
		dir = "."
	}
	return filepath.Join(dir, "sync_vault.enc.json")
}

func (s *Server) isVaultRequestAuthorized(c *gin.Context) bool {
	// 1. Paired host device token auth (X-Host-ID + Bearer deviceToken)
	hostID := strings.TrimSpace(c.GetHeader("X-Host-ID"))
	if hostID == "" {
		hostID = strings.TrimSpace(c.Query("hostId"))
	}
	if hostID != "" {
		tok := strings.TrimSpace(strings.TrimPrefix(c.GetHeader("Authorization"), "Bearer "))
		if host, err := s.store.GetHost(hostID); err == nil && host != nil &&
			subtle.ConstantTimeCompare([]byte(store.HashToken(tok)), []byte(host.DeviceTokenHash)) == 1 {
			return true
		}
		return false
	}
	// 2. Self-hosted access token / NoAuth
	return s.cfg.NoAuth || s.isTokenValid(s.extractToken(c))
}

func (s *Server) handleGetSyncVault(c *gin.Context) {
	if !s.isVaultRequestAuthorized(c) {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "unauthorized", "message": "valid host token or access token required"})
		return
	}
	raw, err := os.ReadFile(s.syncVaultPath())
	if err != nil {
		if os.IsNotExist(err) {
			c.JSON(http.StatusOK, gin.H{"exists": false})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "read_failed"})
		return
	}
	var rec ossVaultRecord
	if err := json.Unmarshal(raw, &rec); err != nil {
		c.JSON(http.StatusOK, gin.H{"exists": false})
		return
	}
	if c.Query("meta") == "1" || c.Query("meta") == "true" {
		c.JSON(http.StatusOK, gin.H{
			"exists":     true,
			"sha256":     rec.SHA256,
			"sourceHost": rec.SourceHost,
			"sizeBytes":  rec.SizeBytes,
			"updatedAt":  rec.UpdatedAt,
			"stats":      rec.Stats,
		})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"exists":     true,
		"sha256":     rec.SHA256,
		"sourceHost": rec.SourceHost,
		"sizeBytes":  rec.SizeBytes,
		"updatedAt":  rec.UpdatedAt,
		"stats":      rec.Stats,
		"envelope":   rec.Envelope,
	})
}

func (s *Server) handlePutSyncVault(c *gin.Context) {
	if !s.isVaultRequestAuthorized(c) {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "unauthorized", "message": "valid host token or access token required"})
		return
	}
	bodyBytes, err := io.ReadAll(io.LimitReader(c.Request.Body, maxOSSSyncVaultBytes+1))
	if err != nil || len(bodyBytes) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid_body"})
		return
	}
	if len(bodyBytes) > maxOSSSyncVaultBytes {
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "vault_too_large"})
		return
	}
	var env struct {
		V             int            `json:"v"`
		Alg           string         `json:"alg"`
		SaltB64       string         `json:"saltB64"`
		NonceB64      string         `json:"nonceB64"`
		CiphertextB64 string         `json:"ciphertextB64"`
		SHA256        string         `json:"sha256"`
		SourceHost    string         `json:"sourceHost"`
		UpdatedAt     int64          `json:"updatedAt"`
		Stats         map[string]any `json:"stats"`
	}
	if err := json.Unmarshal(bodyBytes, &env); err != nil || env.V <= 0 || env.Alg == "" || env.SaltB64 == "" || env.NonceB64 == "" || env.CiphertextB64 == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid_envelope"})
		return
	}
	sum := env.SHA256
	if sum == "" {
		h := sha256.Sum256(bodyBytes)
		sum = hex.EncodeToString(h[:])
	}
	updatedAt := env.UpdatedAt
	if updatedAt <= 0 {
		updatedAt = time.Now().UnixMilli()
	}
	rec := ossVaultRecord{
		SHA256:     sum,
		SourceHost: strings.TrimSpace(env.SourceHost),
		SizeBytes:  len(bodyBytes),
		UpdatedAt:  updatedAt,
		Stats:      env.Stats,
		Envelope:   json.RawMessage(bodyBytes),
	}
	out, _ := json.Marshal(rec)
	p := s.syncVaultPath()
	_ = os.MkdirAll(filepath.Dir(p), 0o700)
	if err := os.WriteFile(p, out, 0o600); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "write_failed"})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"ok":         true,
		"sha256":     rec.SHA256,
		"sourceHost": rec.SourceHost,
		"sizeBytes":  rec.SizeBytes,
		"updatedAt":  rec.UpdatedAt,
		"stats":      rec.Stats,
	})
}

func (s *Server) handleDeleteSyncVault(c *gin.Context) {
	if !s.isVaultRequestAuthorized(c) {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
		return
	}
	_ = os.Remove(s.syncVaultPath())
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
