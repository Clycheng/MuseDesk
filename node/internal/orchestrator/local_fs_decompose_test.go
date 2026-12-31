package orchestrator

import (
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

func TestResolveLocalPathAndFileMimeMapping(t *testing.T) {
	if got := resolveLocalPath("file://localhost/tmp/demo.go#L12"); got != filepath.Clean("/tmp/demo.go") {
		t.Fatalf("expected /tmp/demo.go, got %q", got)
	}
	if got := resolveLocalPath("file://evil.example/etc/passwd"); got != "" {
		t.Fatalf("non-local file URI must be rejected, got %q", got)
	}
	if got := resolveLocalPath(`\\evil-host\share\secret.txt`); got != "" {
		t.Fatalf("UNC path must be rejected, got %q", got)
	}

	cases := map[string]string{
		"doc.pdf":     "application/pdf",
		"pack.tgz":    "application/gzip",
		"data.json":   "application/json",
		"table.csv":   "text/csv; charset=utf-8",
		"readme.md":   "text/markdown; charset=utf-8",
		"main.go":     "text/plain; charset=utf-8",
		"clip.mp4":    "video/mp4",
		"song.mp3":    "audio/mpeg",
		"report.docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
		"blob.bin":    "application/octet-stream",
	}
	for name, want := range cases {
		if got := fileMimeFromExt(name); got != want {
			t.Fatalf("fileMimeFromExt(%q) = %q, want %q", name, got, want)
		}
	}
}

func TestUploadNameTraversalAndUniqueAllocation(t *testing.T) {
	if !hasPathTraversalSegment("file:///tmp/../etc/passwd") || !hasPathTraversalSegment(`C:\work\..\secret`) {
		t.Fatal("expected traversal segments to be detected")
	}
	if hasPathTraversalSegment("/tmp/normal/file..name.txt") {
		t.Fatal("double dot inside filename must not be flagged as traversal segment")
	}
	for _, bad := range []string{"", ".", "..", "a/b.txt", `a\b.txt`, "a:b.txt", "bad\x01.txt", "CON", "con.txt", ".env"} {
		if _, err := sanitizeUploadFileName(bad); err == nil {
			t.Fatalf("sanitizeUploadFileName(%q) should fail", bad)
		}
	}

	dir := t.TempDir()
	p1, n1, ren1, f1, err := allocateUniqueUploadFile(dir, "report.txt")
	if err != nil || ren1 || n1 != "report.txt" {
		t.Fatalf("first allocation failed: path=%q name=%q renamed=%v err=%v", p1, n1, ren1, err)
	}
	_ = f1.Close()
	if st, serr := os.Stat(p1); serr != nil || st.Mode().Perm() != 0o600 {
		t.Fatalf("expected 0600 mode on allocated upload, stat=%v err=%v", st, serr)
	}

	p2, n2, ren2, f2, err := allocateUniqueUploadFile(dir, "report.txt")
	if err != nil || !ren2 || n2 != "report (1).txt" || p2 == p1 {
		t.Fatalf("second allocation should auto-rename: path=%q name=%q renamed=%v err=%v", p2, n2, ren2, err)
	}
	_ = f2.Close()
}

func TestUploadSessionCleanupAndAbortRace(t *testing.T) {
	dir := t.TempDir()
	o := &Orchestrator{fsUploads: map[string]*pendingFSUpload{}}
	now := time.Now()
	var tmpPaths []string

	for i := 0; i < 8; i++ {
		f, err := os.CreateTemp(dir, uploadTmpPrefix+"*.tmp")
		if err != nil {
			t.Fatalf("CreateTemp: %v", err)
		}
		tmpPaths = append(tmpPaths, f.Name())
		updated := now
		if i%2 == 0 {
			updated = now.Add(-(uploadSessionTTL + time.Minute))
		}
		o.fsUploads[fmt.Sprintf("req-%d", i)] = &pendingFSUpload{
			requestID: fmt.Sprintf("req-%d", i),
			tmpPath:   f.Name(),
			file:      f,
			updatedAt: updated,
		}
	}

	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			o.fsUploadsMu.Lock()
			if idx%2 == 0 {
				o.cleanupExpiredUploadsLocked(now)
			} else {
				o.abortUploadSessionLocked(fmt.Sprintf("req-%d", idx))
			}
			o.fsUploadsMu.Unlock()
		}(i)
	}
	wg.Wait()

	o.fsUploadsMu.Lock()
	remaining := len(o.fsUploads)
	o.fsUploadsMu.Unlock()
	if remaining != 0 {
		t.Fatalf("expected all upload sessions cleared, remaining=%d", remaining)
	}
	for _, p := range tmpPaths {
		if _, err := os.Stat(p); !os.IsNotExist(err) {
			t.Fatalf("temp upload file %q should have been removed", p)
		}
	}
}
