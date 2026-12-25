package syncvault

import (
	"bytes"
	"compress/gzip"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os/exec"
	"strings"
	"time"

	"github.com/musedesk/musedesk/node/internal/storage"
)

const (
	VaultVersion     = 1
	VaultAlgorithm   = "PBKDF2-SHA256+AES-256-GCM+GZIP"
	PBKDF2Iterations = 200_000
	SaltBytes        = 16
	KeyBytes         = 32
)

var (
	ErrEmptyPassphrase = errors.New("同步口令不能为空")
	ErrWrongPassphrase = errors.New("同步口令错误或密文已损坏，无法解密")
)

type VaultStats struct {
	Agents      int `json:"agents"`
	Threads     int `json:"threads"`
	Messages    int `json:"messages"`
	Docs        int `json:"docs"`
	Schedules   int `json:"schedules"`
	MemoryItems int `json:"memoryItems"`
}

// VaultEnvelope is the ONLY structure ever sent to or stored on the relay server.
// It contains zero plaintext messages, titles, file paths, or credentials.
type VaultEnvelope struct {
	Version       int        `json:"v"`
	Alg           string     `json:"alg"`
	Iter          int        `json:"iter"`
	SaltB64       string     `json:"saltB64"`
	NonceB64      string     `json:"nonceB64"`
	CiphertextB64 string     `json:"ciphertextB64"`
	SHA256        string     `json:"sha256"`
	SourceHost    string     `json:"sourceHost"`
	UpdatedAt     int64      `json:"updatedAt"`
	Stats         VaultStats `json:"stats"`
}

type SyncedAgent struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	Role           string `json:"role"`
	Engine         string `json:"engine"`
	WorkspacePath  string `json:"workspacePath"`
	GitRemote      string `json:"gitRemote,omitempty"`
	PermissionMode string `json:"permissionMode"`
}

type SyncedThread struct {
	ID            string   `json:"id"`
	Type          string   `json:"type"`
	Name          string   `json:"name,omitempty"`
	AgentID       string   `json:"agentId,omitempty"`
	Members       []string `json:"members,omitempty"`
	LeadAgentID   string   `json:"leadAgentId,omitempty"`
	WorkspacePath string   `json:"workspacePath"`
	GitRemote     string   `json:"gitRemote,omitempty"`
}

type SyncedMessage struct {
	ThreadID        string `json:"threadId"`
	From            string `json:"from"`
	Engine          string `json:"engine,omitempty"`
	Text            string `json:"text"`
	Steps           string `json:"steps,omitempty"`
	AttachmentsJSON string `json:"attachmentsJson,omitempty"`
	CitationsJSON   string `json:"citationsJson,omitempty"`
	TS              int64  `json:"ts"`
}

type SyncedDoc struct {
	ID           string `json:"id"`
	WorkspaceID  string `json:"workspaceId"`
	GitRemote    string `json:"gitRemote,omitempty"`
	SourceEngine string `json:"sourceEngine"`
	Title        string `json:"title"`
	Pinned       bool   `json:"pinned"`
	Summary      string `json:"summary"`
	Content      string `json:"content"`
	UpdatedAt    int64  `json:"updatedAt"`
}

type VaultPayload struct {
	SchemaVersion int                   `json:"schemaVersion"`
	ExportedAt    int64                 `json:"exportedAt"`
	SourceHost    string                `json:"sourceHost"`
	Agents        []SyncedAgent         `json:"agents"`
	Threads       []SyncedThread        `json:"threads"`
	Messages      []SyncedMessage       `json:"messages"`
	Docs          []SyncedDoc           `json:"docs"`
	Schedules     []storage.ScheduleRow `json:"schedules"`
	MemoryItems   []storage.MemoryItem  `json:"memoryItems,omitempty"`
}

// pbkdf2SHA256 implements RFC 2898 PBKDF2-HMAC-SHA256 using only Go stdlib.
func pbkdf2SHA256(password, salt []byte, iter, keyLen int) []byte {
	prf := func(data []byte) []byte {
		mac := hmac.New(sha256.New, password)
		mac.Write(data)
		return mac.Sum(nil)
	}
	hashLen := sha256.Size
	numBlocks := (keyLen + hashLen - 1) / hashLen
	var dk []byte
	var blockBuf [4]byte
	for block := 1; block <= numBlocks; block++ {
		binary.BigEndian.PutUint32(blockBuf[:], uint32(block))
		in := make([]byte, 0, len(salt)+4)
		in = append(in, salt...)
		in = append(in, blockBuf[:]...)
		u := prf(in)
		t := make([]byte, len(u))
		copy(t, u)
		for i := 1; i < iter; i++ {
			u = prf(u)
			for j := range t {
				t[j] ^= u[j]
			}
		}
		dk = append(dk, t...)
	}
	return dk[:keyLen]
}

// Seal compresses and encrypts a VaultPayload with PBKDF2-HMAC-SHA256 + AES-256-GCM.
func Seal(payload VaultPayload, passphrase string) (*VaultEnvelope, error) {
	pass := strings.TrimSpace(passphrase)
	if pass == "" {
		return nil, ErrEmptyPassphrase
	}
	if payload.SchemaVersion == 0 {
		payload.SchemaVersion = VaultVersion
	}
	if payload.ExportedAt == 0 {
		payload.ExportedAt = time.Now().UnixMilli()
	}

	rawJSON, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	var gzBuf bytes.Buffer
	gzw, err := gzip.NewWriterLevel(&gzBuf, gzip.BestCompression)
	if err != nil {
		return nil, err
	}
	if _, err := gzw.Write(rawJSON); err != nil {
		_ = gzw.Close()
		return nil, err
	}
	if err := gzw.Close(); err != nil {
		return nil, err
	}

	salt := make([]byte, SaltBytes)
	if _, err := io.ReadFull(rand.Reader, salt); err != nil {
		return nil, err
	}
	key := pbkdf2SHA256([]byte(pass), salt, PBKDF2Iterations, KeyBytes)

	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, err
	}

	ciphertext := gcm.Seal(nil, nonce, gzBuf.Bytes(), []byte("musedesk-e2ee-vault-v1"))
	sum := sha256.Sum256(ciphertext)

	return &VaultEnvelope{
		Version:       VaultVersion,
		Alg:           VaultAlgorithm,
		Iter:          PBKDF2Iterations,
		SaltB64:       base64.StdEncoding.EncodeToString(salt),
		NonceB64:      base64.StdEncoding.EncodeToString(nonce),
		CiphertextB64: base64.StdEncoding.EncodeToString(ciphertext),
		SHA256:        hex.EncodeToString(sum[:]),
		SourceHost:    payload.SourceHost,
		UpdatedAt:     payload.ExportedAt,
		Stats: VaultStats{
			Agents:      len(payload.Agents),
			Threads:     len(payload.Threads),
			Messages:    len(payload.Messages),
			Docs:        len(payload.Docs),
			Schedules:   len(payload.Schedules),
			MemoryItems: len(payload.MemoryItems),
		},
	}, nil
}

// Open decrypts and decompresses a VaultEnvelope using the user's passphrase.
func Open(env *VaultEnvelope, passphrase string) (*VaultPayload, error) {
	if env == nil || env.CiphertextB64 == "" {
		return nil, fmt.Errorf("云端暂无加密备份")
	}
	pass := strings.TrimSpace(passphrase)
	if pass == "" {
		return nil, ErrEmptyPassphrase
	}
	salt, err := base64.StdEncoding.DecodeString(env.SaltB64)
	if err != nil || len(salt) < 8 {
		return nil, ErrWrongPassphrase
	}
	nonce, err := base64.StdEncoding.DecodeString(env.NonceB64)
	if err != nil || len(nonce) == 0 {
		return nil, ErrWrongPassphrase
	}
	ciphertext, err := base64.StdEncoding.DecodeString(env.CiphertextB64)
	if err != nil || len(ciphertext) == 0 {
		return nil, ErrWrongPassphrase
	}

	iter := env.Iter
	if iter <= 0 {
		iter = PBKDF2Iterations
	}
	key := pbkdf2SHA256([]byte(pass), salt, iter, KeyBytes)
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	if len(nonce) != gcm.NonceSize() {
		return nil, ErrWrongPassphrase
	}

	gzData, err := gcm.Open(nil, nonce, ciphertext, []byte("musedesk-e2ee-vault-v1"))
	if err != nil {
		return nil, ErrWrongPassphrase
	}

	gzr, err := gzip.NewReader(bytes.NewReader(gzData))
	if err != nil {
		return nil, fmt.Errorf("解压记忆包失败: %w", err)
	}
	defer gzr.Close()
	rawJSON, err := io.ReadAll(io.LimitReader(gzr, 64<<20))
	if err != nil {
		return nil, fmt.Errorf("读取解压数据失败: %w", err)
	}

	var payload VaultPayload
	if err := json.Unmarshal(rawJSON, &payload); err != nil {
		return nil, fmt.Errorf("解析记忆包失败: %w", err)
	}
	return &payload, nil
}

// NormalizeGitRemote converts SSH/HTTPS git remote URLs into a canonical lowercase repo key
// (e.g. "git@github.com:Clycheng/MuseDesk.git" -> "github.com/clycheng/musedesk") so
// projects match cleanly across macOS, Linux, and different user home folders.
func NormalizeGitRemote(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	s = strings.TrimSuffix(s, ".git")
	s = strings.TrimSuffix(s, "/")
	if strings.HasPrefix(s, "git@") {
		s = strings.TrimPrefix(s, "git@")
		s = strings.Replace(s, ":", "/", 1)
	} else {
		for _, pfx := range []string{"https://", "http://", "ssh://git@", "ssh://"} {
			if strings.HasPrefix(s, pfx) {
				s = strings.TrimPrefix(s, pfx)
				break
			}
		}
		if at := strings.Index(s, "@"); at >= 0 && at < strings.Index(s, "/") {
			s = s[at+1:]
		}
	}
	return strings.ToLower(strings.TrimSpace(s))
}

// DetectGitRemote reads `git config --get remote.origin.url` for dir (best-effort, fast).
func DetectGitRemote(dir string) string {
	dir = strings.TrimSpace(dir)
	if dir == "" {
		return ""
	}
	cmd := exec.Command("git", "-C", dir, "config", "--get", "remote.origin.url")
	out, err := cmd.Output()
	if err != nil {
		return ""
	}
	return NormalizeGitRemote(string(out))
}
