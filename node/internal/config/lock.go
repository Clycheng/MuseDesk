package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

var errInstanceLockBusy = errors.New("instance lock already held")

// LockMeta holds diagnostic metadata written into <baseDir>/node.lock while the
// OS-level exclusive lock is held.
type LockMeta struct {
	PID       int    `json:"pid"`
	Command   string `json:"command"`
	HostID    string `json:"hostId,omitempty"`
	StartedAt int64  `json:"startedAt"`
}

// InstanceLockError is returned when another musedesk-node process already owns
// the exclusive lock for the same baseDir.
type InstanceLockError struct {
	BaseDir  string
	LockPath string
	Holder   *LockMeta
}

func (e *InstanceLockError) Error() string {
	if e == nil {
		return "another musedesk-node instance is already running"
	}
	if e.Holder != nil && e.Holder.PID > 0 {
		cmd := strings.TrimSpace(e.Holder.Command)
		if cmd == "" {
			cmd = "unknown"
		}
		if hostID := strings.TrimSpace(e.Holder.HostID); hostID != "" {
			return fmt.Sprintf(
				"another musedesk-node instance is already running for %s (pid=%d, command=%s, hostId=%s); stop the running instance before retrying",
				e.BaseDir, e.Holder.PID, cmd, hostID,
			)
		}
		return fmt.Sprintf(
			"another musedesk-node instance is already running for %s (pid=%d, command=%s); stop the running instance before retrying",
			e.BaseDir, e.Holder.PID, cmd,
		)
	}
	return fmt.Sprintf(
		"another musedesk-node instance is already running for %s (lock: %s); stop the running instance before retrying",
		e.BaseDir, e.LockPath,
	)
}

// InstanceLock represents an OS-enforced non-blocking exclusive lock on
// <baseDir>/node.lock. The lock file itself is intentionally never removed on
// release so Unix flock callers never race on distinct inodes.
type InstanceLock struct {
	mu       sync.Mutex
	file     *os.File
	path     string
	baseDir  string
	released bool
}

// AcquireInstanceLock acquires a non-blocking exclusive OS lock on
// <baseDir>/node.lock and records diagnostic metadata about the current process.
func AcquireInstanceLock(baseDir, command, hostID string) (*InstanceLock, error) {
	trimmed := strings.TrimSpace(baseDir)
	if trimmed == "" {
		return nil, fmt.Errorf("baseDir is required for instance lock")
	}
	absBase, err := filepath.Abs(filepath.Clean(trimmed))
	if err != nil {
		return nil, fmt.Errorf("resolve lock baseDir: %w", err)
	}
	if err := os.MkdirAll(absBase, 0o700); err != nil {
		return nil, fmt.Errorf("create lock baseDir: %w", err)
	}

	lockPath := filepath.Join(absBase, "node.lock")
	f, err := os.OpenFile(lockPath, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, fmt.Errorf("open lock file %s: %w", lockPath, err)
	}

	if err := tryLockFile(f); err != nil {
		_ = f.Close()
		if errors.Is(err, errInstanceLockBusy) {
			return nil, &InstanceLockError{
				BaseDir:  absBase,
				LockPath: lockPath,
				Holder:   readLockMeta(lockPath),
			}
		}
		return nil, fmt.Errorf("lock %s: %w", lockPath, err)
	}

	l := &InstanceLock{
		file:    f,
		path:    lockPath,
		baseDir: absBase,
	}
	if err := l.writeMetaLocked(command, hostID); err != nil {
		_ = l.Release()
		return nil, fmt.Errorf("write lock metadata %s: %w", lockPath, err)
	}
	return l, nil
}

// UpdateMeta refreshes the diagnostic JSON metadata while continuing to hold
// the exclusive lock (e.g. when `pair` hands off its lock to `startDaemon`).
func (l *InstanceLock) UpdateMeta(command, hostID string) error {
	if l == nil {
		return nil
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.released || l.file == nil {
		return fmt.Errorf("instance lock already released")
	}
	return l.writeMetaLocked(command, hostID)
}

// Release releases the OS lock and closes the underlying file handle.
// It is idempotent and safe to call from both BeforeUpgradeRestart and defer.
func (l *InstanceLock) Release() error {
	if l == nil {
		return nil
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.released {
		return nil
	}
	l.released = true
	if l.file == nil {
		return nil
	}
	unlockErr := unlockFile(l.file)
	closeErr := l.file.Close()
	l.file = nil
	if unlockErr != nil {
		return unlockErr
	}
	return closeErr
}

// Path returns the absolute path of the lock file.
func (l *InstanceLock) Path() string {
	if l == nil {
		return ""
	}
	return l.path
}

func (l *InstanceLock) writeMetaLocked(command, hostID string) error {
	meta := LockMeta{
		PID:       os.Getpid(),
		Command:   strings.TrimSpace(command),
		HostID:    strings.TrimSpace(hostID),
		StartedAt: time.Now().UnixMilli(),
	}
	raw, err := json.Marshal(meta)
	if err != nil {
		return err
	}
	raw = append(raw, '\n')
	if _, err := l.file.Seek(0, io.SeekStart); err != nil {
		return err
	}
	if err := l.file.Truncate(0); err != nil {
		return err
	}
	if _, err := l.file.Write(raw); err != nil {
		return err
	}
	return l.file.Sync()
}

func readLockMeta(lockPath string) *LockMeta {
	f, err := os.Open(lockPath)
	if err != nil {
		return nil
	}
	defer f.Close()
	raw, err := io.ReadAll(io.LimitReader(f, 4096))
	if err != nil || len(raw) == 0 {
		return nil
	}
	var meta LockMeta
	if err := json.Unmarshal(raw, &meta); err != nil || meta.PID <= 0 {
		return nil
	}
	return &meta
}

// ProbeInstanceLock checks without blocking or creating/mutating any file whether
// another musedesk-node process currently holds <baseDir>/node.lock.
func ProbeInstanceLock(baseDir string) (running bool, holder *LockMeta) {
	trimmed := strings.TrimSpace(baseDir)
	if trimmed == "" {
		return false, nil
	}
	absBase, err := filepath.Abs(filepath.Clean(trimmed))
	if err != nil {
		return false, nil
	}
	lockPath := filepath.Join(absBase, "node.lock")
	if _, err := os.Stat(lockPath); err != nil {
		return false, nil
	}
	f, err := os.OpenFile(lockPath, os.O_RDWR, 0o600)
	if err != nil {
		return false, nil
	}
	if err := tryLockFile(f); err != nil {
		_ = f.Close()
		if errors.Is(err, errInstanceLockBusy) {
			return true, readLockMeta(lockPath)
		}
		return false, nil
	}
	_ = unlockFile(f)
	_ = f.Close()
	return false, nil
}
