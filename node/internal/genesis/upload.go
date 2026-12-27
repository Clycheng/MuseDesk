package genesis

import (
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
)

var (
	safeGenesisIDRe = regexp.MustCompile(`^[a-zA-Z0-9_-]{4,64}$`)
	safeFileIDRe    = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)
)

var allowedExtensions = map[string]bool{
	".md":   true,
	".txt":  true,
	".csv":  true,
	".tsv":  true,
	".json": true,
	".docx": true,
	".pdf":  true,
}

// IsAllowedExtension reports whether a file extension is accepted for local genesis study.
func IsAllowedExtension(ext string) bool {
	return allowedExtensions[strings.ToLower(strings.TrimSpace(ext))]
}

// ValidateGenesisID checks that a genesis session ID is strictly safe for directory naming.
func ValidateGenesisID(id string) error {
	if !safeGenesisIDRe.MatchString(id) {
		return fmt.Errorf("invalid genesisId %q", id)
	}
	if config.IsWindowsReservedName(id) {
		return fmt.Errorf("reserved genesisId %q", id)
	}
	return nil
}

// ValidateFileID checks that a file ID is strictly safe for filename prefixing.
func ValidateFileID(id string) error {
	if !safeFileIDRe.MatchString(id) {
		return fmt.Errorf("invalid fileId %q", id)
	}
	if config.IsWindowsReservedName(id) {
		return fmt.Errorf("reserved fileId %q", id)
	}
	return nil
}

// SanitizeUploadFileName strips path separators and validates extension and Windows safety rules.
func SanitizeUploadFileName(raw string) (string, error) {
	cleaned := strings.TrimSpace(raw)
	if cleaned == "" {
		return "", errors.New("empty fileName")
	}
	if err := config.ValidateUnsafeWindowsPath(cleaned); err != nil {
		return "", err
	}
	// Strip both Unix and Windows path separators.
	cleaned = strings.ReplaceAll(cleaned, "\\", "/")
	base := filepath.Base(cleaned)
	if base == "" || base == "." || base == ".." || strings.ContainsAny(base, `/\:*?"<>|`) {
		return "", fmt.Errorf("unsafe fileName %q", raw)
	}
	if config.IsWindowsReservedName(base) {
		return "", fmt.Errorf("reserved fileName %q", raw)
	}
	ext := strings.ToLower(filepath.Ext(base))
	if !IsAllowedExtension(ext) {
		return "", fmt.Errorf("unsupported file extension %q", ext)
	}
	return base, nil
}

// UploadChunkInput represents one chunk received from `agent.genesis.uploadChunk`.
type UploadChunkInput struct {
	GenesisID   string
	FileID      string
	FileName    string
	TotalSize   int64
	ChunkIndex  int
	TotalChunks int
	DataBase64  string
}

// UploadAckResult is emitted back in `agent.genesis.uploadAck`.
type UploadAckResult struct {
	OK            bool   `json:"ok"`
	GenesisID     string `json:"genesisId"`
	FileID        string `json:"fileId"`
	ChunkIndex    int    `json:"chunkIndex"`
	ReceivedBytes int64  `json:"receivedBytes"`
	Done          bool   `json:"done"`
	Error         string `json:"error,omitempty"`
}

type uploadFileState struct {
	fileID      string
	fileName    string
	path        string
	totalSize   int64
	totalChunks int
	nextChunk   int
	written     int64
	done        bool
}

type uploadBucket struct {
	genesisID  string
	dirPath    string
	files      map[string]*uploadFileState
	fileOrder  []string
	totalBytes int64
	updatedAt  time.Time
}

// UploadManager receives chunked local genesis material files under a strict 0700 temp directory.
type UploadManager struct {
	mu      sync.Mutex
	baseDir string
	ttl     time.Duration
	buckets map[string]*uploadBucket
}

// NewUploadManager creates a new UploadManager rooted at baseDir (e.g. ~/.musedesk/tmp/genesis).
func NewUploadManager(baseDir string) *UploadManager {
	return &UploadManager{
		baseDir: baseDir,
		ttl:     15 * time.Minute,
		buckets: make(map[string]*uploadBucket),
	}
}

// SessionDir returns the isolated temp directory path for a validated genesisId.
func (m *UploadManager) SessionDir(genesisID string) (string, error) {
	if err := ValidateGenesisID(genesisID); err != nil {
		return "", err
	}
	return filepath.Join(m.baseDir, genesisID), nil
}

// AppendChunk validates quotas/security and appends one chunk to the session's local temp file.
func (m *UploadManager) AppendChunk(in UploadChunkInput) UploadAckResult {
	ack := UploadAckResult{
		GenesisID:  in.GenesisID,
		FileID:     in.FileID,
		ChunkIndex: in.ChunkIndex,
	}
	if err := ValidateGenesisID(in.GenesisID); err != nil {
		ack.Error = err.Error()
		return ack
	}
	if err := ValidateFileID(in.FileID); err != nil {
		ack.Error = err.Error()
		return ack
	}
	safeName, err := SanitizeUploadFileName(in.FileName)
	if err != nil {
		ack.Error = err.Error()
		return ack
	}
	if in.TotalSize <= 0 || in.TotalSize > MaxSingleFileBytes {
		ack.Error = fmt.Sprintf("file size %d exceeds limit (%d bytes)", in.TotalSize, MaxSingleFileBytes)
		return ack
	}
	if in.TotalChunks <= 0 || in.TotalChunks > 32 || in.ChunkIndex < 0 || in.ChunkIndex >= in.TotalChunks {
		ack.Error = "invalid chunk index or totalChunks"
		return ack
	}
	raw, err := base64.StdEncoding.DecodeString(in.DataBase64)
	if err != nil {
		ack.Error = "invalid base64 chunk payload"
		return ack
	}
	if len(raw) == 0 && in.TotalSize > 0 {
		ack.Error = "empty chunk payload"
		return ack
	}
	if len(raw) > MaxChunkRawBytes {
		ack.Error = fmt.Sprintf("chunk size %d exceeds %d bytes", len(raw), MaxChunkRawBytes)
		return ack
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	m.sweepExpiredLocked(time.Now())

	bucket := m.buckets[in.GenesisID]
	if bucket == nil {
		dirPath := filepath.Join(m.baseDir, in.GenesisID)
		if err := os.MkdirAll(dirPath, 0o700); err != nil {
			ack.Error = fmt.Sprintf("create temp dir: %v", err)
			return ack
		}
		_ = os.Chmod(dirPath, 0o700)
		bucket = &uploadBucket{
			genesisID: in.GenesisID,
			dirPath:   dirPath,
			files:     make(map[string]*uploadFileState),
			updatedAt: time.Now(),
		}
		m.buckets[in.GenesisID] = bucket
	}
	bucket.updatedAt = time.Now()

	st := bucket.files[in.FileID]
	if st == nil {
		if in.ChunkIndex != 0 {
			ack.Error = "first chunk must have chunkIndex 0"
			return ack
		}
		if len(bucket.files) >= MaxFilesCount {
			ack.Error = fmt.Sprintf("too many files (max %d)", MaxFilesCount)
			return ack
		}
		if bucket.totalBytes+in.TotalSize > MaxTotalFilesBytes {
			ack.Error = fmt.Sprintf("total upload size exceeds %d bytes", MaxTotalFilesBytes)
			return ack
		}
		filePath := filepath.Join(bucket.dirPath, in.FileID+"_"+safeName)
		st = &uploadFileState{
			fileID:      in.FileID,
			fileName:    safeName,
			path:        filePath,
			totalSize:   in.TotalSize,
			totalChunks: in.TotalChunks,
			nextChunk:   0,
		}
		bucket.files[in.FileID] = st
		bucket.fileOrder = append(bucket.fileOrder, in.FileID)
	}

	if st.done {
		ack.Error = "file upload already completed"
		return ack
	}
	if in.ChunkIndex != st.nextChunk {
		ack.Error = fmt.Sprintf("unexpected chunkIndex %d (expected %d)", in.ChunkIndex, st.nextChunk)
		return ack
	}
	if st.written+int64(len(raw)) > MaxSingleFileBytes || bucket.totalBytes+int64(len(raw)) > MaxTotalFilesBytes {
		ack.Error = "upload size limit exceeded"
		return ack
	}

	flags := os.O_CREATE | os.O_WRONLY
	if in.ChunkIndex == 0 {
		flags |= os.O_TRUNC
	} else {
		flags |= os.O_APPEND
	}
	f, err := os.OpenFile(st.path, flags, 0o600)
	if err != nil {
		ack.Error = fmt.Sprintf("open temp file: %v", err)
		return ack
	}
	n, werr := f.Write(raw)
	cerr := f.Close()
	if werr != nil {
		ack.Error = fmt.Sprintf("write temp file: %v", werr)
		return ack
	}
	if cerr != nil {
		ack.Error = fmt.Sprintf("close temp file: %v", cerr)
		return ack
	}

	st.written += int64(n)
	bucket.totalBytes += int64(n)
	st.nextChunk++
	if st.nextChunk >= st.totalChunks {
		st.done = true
	}

	ack.OK = true
	ack.ReceivedBytes = st.written
	ack.Done = st.done
	return ack
}

// ResolveFiles returns completed uploaded files for genesisID, optionally filtered by fileIDs order.
func (m *UploadManager) ResolveFiles(genesisID string, fileIDs []string) []UploadedFile {
	m.mu.Lock()
	defer m.mu.Unlock()
	bucket := m.buckets[genesisID]
	if bucket == nil {
		return nil
	}
	var order []string
	if len(fileIDs) > 0 {
		seen := make(map[string]struct{}, len(fileIDs))
		for _, id := range fileIDs {
			if _, ok := seen[id]; ok {
				continue
			}
			seen[id] = struct{}{}
			order = append(order, id)
		}
	} else {
		order = append([]string(nil), bucket.fileOrder...)
		sort.Strings(order)
	}

	out := make([]UploadedFile, 0, len(order))
	for _, id := range order {
		st := bucket.files[id]
		if st == nil || !st.done {
			continue
		}
		out = append(out, UploadedFile{
			FileID:   st.fileID,
			FileName: st.fileName,
			Path:     st.path,
			Size:     st.written,
		})
	}
	return out
}

// Cleanup removes the temp directory and in-memory state for a genesis session.
func (m *UploadManager) Cleanup(genesisID string) {
	m.mu.Lock()
	bucket := m.buckets[genesisID]
	delete(m.buckets, genesisID)
	m.mu.Unlock()

	if bucket != nil && bucket.dirPath != "" {
		_ = os.RemoveAll(bucket.dirPath)
		return
	}
	if dir, err := m.SessionDir(genesisID); err == nil {
		_ = os.RemoveAll(dir)
	}
}

// CleanupAll removes all tracked temp upload directories (called on orchestrator close).
func (m *UploadManager) CleanupAll() {
	m.mu.Lock()
	dirs := make([]string, 0, len(m.buckets))
	for id, b := range m.buckets {
		dirs = append(dirs, b.dirPath)
		delete(m.buckets, id)
	}
	m.mu.Unlock()
	for _, d := range dirs {
		if d != "" {
			_ = os.RemoveAll(d)
		}
	}
}

func (m *UploadManager) sweepExpiredLocked(now time.Time) {
	for id, b := range m.buckets {
		if now.Sub(b.updatedAt) > m.ttl {
			_ = os.RemoveAll(b.dirPath)
			delete(m.buckets, id)
		}
	}
}

// CleanupStaleTempDirs removes stale session subdirectories left behind by previous crashes.
func CleanupStaleTempDirs(baseTmpDir string, maxAge time.Duration) error {
	if strings.TrimSpace(baseTmpDir) == "" {
		return nil
	}
	entries, err := os.ReadDir(baseTmpDir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	cutoff := time.Now().Add(-maxAge)
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		if info.ModTime().Before(cutoff) {
			_ = os.RemoveAll(filepath.Join(baseTmpDir, entry.Name()))
		}
	}
	return nil
}
