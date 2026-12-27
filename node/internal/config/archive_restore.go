package config

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// ArchiveEntry describes a single validated archive directory under <baseDir>/archive/.
type ArchiveEntry struct {
	Name        string     `json:"name"`
	Path        string     `json:"path"`
	ModTime     time.Time  `json:"modTime"`
	SizeBytes   int64      `json:"sizeBytes"`
	HasNodeDB   bool       `json:"hasNodeDb"`
	NodeDBBytes int64      `json:"nodeDbBytes"`
	Owner       *DataOwner `json:"owner,omitempty"`
}

// RestoreResult describes the outcome of atomically restoring an archive into <baseDir>/data.
type RestoreResult struct {
	RestoredFrom string
	RestoredPath string
	BackupName   string
	BackupPath   string
}

// ValidateArchiveName enforces that name is a safe single-segment directory name
// with no path separators, NUL bytes, dot-prefix, or traversal segments.
func ValidateArchiveName(name string) error {
	if name == "" {
		return fmt.Errorf("archive name is required")
	}
	if strings.ContainsAny(name, `/\`+"\x00") {
		return fmt.Errorf("invalid archive name %q: path separators and NUL bytes are not allowed", name)
	}
	if name == "." || name == ".." || strings.HasPrefix(name, ".") {
		return fmt.Errorf("invalid archive name %q: dot-prefixed or relative names are not allowed", name)
	}
	if filepath.Base(name) != name || filepath.Clean(name) != name {
		return fmt.Errorf("invalid archive name %q: must be a single clean directory name", name)
	}
	return nil
}

func dirSizeNoSymlinks(root string) int64 {
	var total int64
	var walk func(dir string)
	walk = func(dir string) {
		entries, err := os.ReadDir(dir)
		if err != nil {
			return
		}
		for _, entry := range entries {
			p := filepath.Join(dir, entry.Name())
			info, err := os.Lstat(p)
			if err != nil || info.Mode()&os.ModeSymlink != 0 {
				continue
			}
			if info.IsDir() {
				walk(p)
			} else if info.Mode().IsRegular() {
				total += info.Size()
			}
		}
	}
	walk(root)
	return total
}

func buildArchiveEntry(name, entryPath string, info os.FileInfo) ArchiveEntry {
	ent := ArchiveEntry{
		Name:      name,
		Path:      entryPath,
		ModTime:   info.ModTime(),
		SizeBytes: dirSizeNoSymlinks(entryPath),
	}
	if dbInfo, err := os.Lstat(filepath.Join(entryPath, "node.db")); err == nil && dbInfo.Mode().IsRegular() {
		ent.HasNodeDB = true
		ent.NodeDBBytes = dbInfo.Size()
	}
	if owner, err := LoadDataOwner(entryPath); err == nil && owner != nil {
		ent.Owner = owner
	}
	return ent
}

// ListArchives enumerates valid non-symlink archive subdirectories under <baseDir>/archive/,
// sorted newest-first by ModTime (with descending Name tiebreaker).
func ListArchives(baseDir string) ([]ArchiveEntry, error) {
	trimmed := strings.TrimSpace(baseDir)
	if trimmed == "" {
		return nil, fmt.Errorf("baseDir is required")
	}
	absBase, err := filepath.Abs(filepath.Clean(trimmed))
	if err != nil {
		return nil, fmt.Errorf("resolve baseDir: %w", err)
	}
	archiveRoot := filepath.Join(absBase, "archive")
	rootInfo, err := os.Lstat(archiveRoot)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, fmt.Errorf("inspect archive root: %w", err)
	}
	if rootInfo.Mode()&os.ModeSymlink != 0 || !rootInfo.IsDir() {
		return nil, fmt.Errorf("archive root %s is not a regular directory", archiveRoot)
	}

	entries, err := os.ReadDir(archiveRoot)
	if err != nil {
		return nil, fmt.Errorf("read archive directory: %w", err)
	}
	out := make([]ArchiveEntry, 0, len(entries))
	for _, entry := range entries {
		name := entry.Name()
		if ValidateArchiveName(name) != nil {
			continue
		}
		fullPath := filepath.Join(archiveRoot, name)
		info, lerr := os.Lstat(fullPath)
		if lerr != nil || info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
			continue
		}
		out = append(out, buildArchiveEntry(name, fullPath, info))
	}
	sort.Slice(out, func(i, j int) bool {
		if !out[i].ModTime.Equal(out[j].ModTime) {
			return out[i].ModTime.After(out[j].ModTime)
		}
		return out[i].Name > out[j].Name
	})
	return out, nil
}

// ResolveArchiveTarget resolves and strictly validates the archive target for restore,
// rejecting path traversal, symlinks, symlink escapes, and empty archives.
func ResolveArchiveTarget(baseDir, name string, latest bool) (*ArchiveEntry, error) {
	name = strings.TrimSpace(name)
	if name != "" && latest {
		return nil, fmt.Errorf("cannot specify both an archive name and --latest")
	}
	if name == "" && !latest {
		return nil, fmt.Errorf("archive name or --latest is required")
	}

	trimmed := strings.TrimSpace(baseDir)
	if trimmed == "" {
		return nil, fmt.Errorf("baseDir is required")
	}
	absBase, err := filepath.Abs(filepath.Clean(trimmed))
	if err != nil {
		return nil, fmt.Errorf("resolve baseDir: %w", err)
	}
	archiveRoot := filepath.Join(absBase, "archive")
	rootInfo, err := os.Lstat(archiveRoot)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, fmt.Errorf("no archive directory found at %s", archiveRoot)
		}
		return nil, fmt.Errorf("inspect archive root: %w", err)
	}
	if rootInfo.Mode()&os.ModeSymlink != 0 || !rootInfo.IsDir() {
		return nil, fmt.Errorf("archive root %s is not a regular directory (symlinks are not allowed)", archiveRoot)
	}

	if latest {
		entries, err := ListArchives(absBase)
		if err != nil {
			return nil, err
		}
		if len(entries) == 0 {
			return nil, fmt.Errorf("no archived data directories found in %s", archiveRoot)
		}
		// Pick the newest archive that actually contains user data (skipping empty stray dirs).
		name = ""
		for _, cand := range entries {
			if ok, herr := HasUserData(cand.Path); herr == nil && ok {
				name = cand.Name
				break
			}
		}
		if name == "" {
			return nil, fmt.Errorf("no non-empty archived data directories found in %s", archiveRoot)
		}
	}

	if err := ValidateArchiveName(name); err != nil {
		return nil, err
	}
	targetDir := filepath.Join(archiveRoot, name)
	targetInfo, err := os.Lstat(targetDir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, fmt.Errorf("archive %q not found in %s", name, archiveRoot)
		}
		return nil, fmt.Errorf("inspect archive %q: %w", name, err)
	}
	if targetInfo.Mode()&os.ModeSymlink != 0 {
		return nil, fmt.Errorf("archive %q is a symlink and cannot be restored", name)
	}
	if !targetInfo.IsDir() {
		return nil, fmt.Errorf("archive %q is not a directory", name)
	}

	evalRoot, err := filepath.EvalSymlinks(archiveRoot)
	if err != nil {
		return nil, fmt.Errorf("resolve archive root: %w", err)
	}
	evalTarget, err := filepath.EvalSymlinks(targetDir)
	if err != nil {
		return nil, fmt.Errorf("resolve archive target %q: %w", name, err)
	}
	prefix := evalRoot + string(filepath.Separator)
	if !strings.HasPrefix(evalTarget, prefix) {
		return nil, fmt.Errorf("archive %q resolves outside %s", name, archiveRoot)
	}

	hasData, err := HasUserData(targetDir)
	if err != nil {
		return nil, fmt.Errorf("inspect archive contents: %w", err)
	}
	if !hasData {
		return nil, fmt.Errorf("archive %q is empty and contains no user data", name)
	}

	ent := buildArchiveEntry(name, targetDir, targetInfo)
	return &ent, nil
}

// RestoreArchive atomically replaces <baseDir>/data with the validated archive directory,
// backing up any non-empty existing <baseDir>/data to archive/pre-restore-<YYYYMMDD-HHMMSS>
// first and rolling back automatically if the final rename fails.
// Callers MUST hold <baseDir>/node.lock before invoking RestoreArchive.
func RestoreArchive(baseDir, archiveName string, now time.Time) (*RestoreResult, error) {
	return restoreArchiveWithRename(baseDir, archiveName, now, os.Rename)
}

func restoreArchiveWithRename(
	baseDir, archiveName string,
	now time.Time,
	renameFn func(oldpath, newpath string) error,
) (*RestoreResult, error) {
	if renameFn == nil {
		renameFn = os.Rename
	}
	trimmed := strings.TrimSpace(baseDir)
	if trimmed == "" {
		return nil, fmt.Errorf("baseDir is required")
	}
	absBase, err := filepath.Abs(filepath.Clean(trimmed))
	if err != nil {
		return nil, fmt.Errorf("resolve baseDir: %w", err)
	}

	entry, err := ResolveArchiveTarget(absBase, archiveName, false)
	if err != nil {
		return nil, err
	}

	dataDir := filepath.Join(absBase, "data")
	archiveRoot := filepath.Join(absBase, "archive")

	if info, lerr := os.Lstat(dataDir); lerr == nil {
		if info.Mode()&os.ModeSymlink != 0 {
			return nil, fmt.Errorf("refusing to restore: %s is a symlink", dataDir)
		}
	} else if !errors.Is(lerr, os.ErrNotExist) {
		return nil, fmt.Errorf("inspect %s: %w", dataDir, lerr)
	}

	hasCurrent, err := HasUserData(dataDir)
	if err != nil {
		return nil, fmt.Errorf("inspect current data directory: %w", err)
	}

	backupName := ""
	backupPath := ""
	if hasCurrent {
		baseBackup := fmt.Sprintf("pre-restore-%s", now.Format("20060102-150405"))
		candidate := filepath.Join(archiveRoot, baseBackup)
		candidateName := baseBackup
		for seq := 1; ; seq++ {
			_, statErr := os.Lstat(candidate)
			if errors.Is(statErr, os.ErrNotExist) {
				break
			}
			if statErr != nil {
				return nil, fmt.Errorf("allocate pre-restore backup dir: %w", statErr)
			}
			if seq > 10000 {
				return nil, fmt.Errorf("could not allocate unique pre-restore backup directory")
			}
			candidateName = fmt.Sprintf("%s-%d", baseBackup, seq)
			candidate = filepath.Join(archiveRoot, candidateName)
		}
		if err := renameFn(dataDir, candidate); err != nil {
			return nil, fmt.Errorf("backup current data directory to %s: %w", candidate, err)
		}
		_ = os.Chmod(candidate, 0o700)
		backupName = candidateName
		backupPath = candidate
	} else {
		// Remove empty directory (or orphaned .owner-only dir) so os.Rename succeeds atomically on all OSes.
		if _, lerr := os.Lstat(dataDir); lerr == nil {
			if err := os.RemoveAll(dataDir); err != nil {
				return nil, fmt.Errorf("remove empty data directory before restore: %w", err)
			}
		}
	}

	if err := renameFn(entry.Path, dataDir); err != nil {
		if backupPath != "" {
			if rbErr := os.Rename(backupPath, dataDir); rbErr != nil {
				return nil, fmt.Errorf("restore archive %q failed (%w); rollback from %s also failed (%v)", entry.Name, err, backupPath, rbErr)
			}
			return nil, fmt.Errorf("restore archive %q failed (%w); previous data directory was restored automatically", entry.Name, err)
		}
		return nil, fmt.Errorf("restore archive %q failed: %w", entry.Name, err)
	}
	_ = os.Chmod(dataDir, 0o700)

	return &RestoreResult{
		RestoredFrom: entry.Name,
		RestoredPath: dataDir,
		BackupName:   backupName,
		BackupPath:   backupPath,
	}, nil
}
