package orchestrator

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestAutopilotConstitutionIO_ReadTruncatedSaveAndConflict(t *testing.T) {
	dataDir, wsDir := t.TempDir(), t.TempDir()
	var mu sync.Mutex
	var events []map[string]any

	o := New("h_io_15a", dataDir, wsDir, nil, nil, func(env protocol.Envelope) {
		if env.Type == protocol.EnvelopeTypeRuntimeAutopilotConstitution {
			mu.Lock()
			cp := make(map[string]any, len(env.Body))
			for k, v := range env.Body {
				cp[k] = v
			}
			events = append(events, cp)
			mu.Unlock()
		}
	})
	defer func() { _ = o.Close() }()

	a1 := o.CreateAgent("负责人", "Lead", protocol.EngineClaude, wsDir)
	a2 := o.CreateAgent("研发", "Dev", protocol.EngineClaude, wsDir)
	grp := o.CreateGroup("在线宪法群", []string{a1.ID, a2.ID}, a1.ID, wsDir)

	// 1) Read missing EVOLUTION.md returns found=false without error.
	p0 := o.ReadAutopilotConstitution(grp.ID, "")
	if p0.Found || p0.ErrorCode != "" || p0.ConstitutionPath != "EVOLUTION.md" {
		t.Fatalf("expected missing EVOLUTION.md cleanly, got %+v", p0)
	}

	// 2) Seed EVOLUTION.md and read via wire envelope; verify content/sha256/sizeBytes.
	v1 := "# 产品宪法 v1\n纯本地优先。\n"
	if err := os.WriteFile(filepath.Join(wsDir, "EVOLUTION.md"), []byte(v1), 0o644); err != nil {
		t.Fatalf("write v1: %v", err)
	}
	o.handleIncomingRuntime(context.Background(), protocol.Envelope{
		Type: protocol.EnvelopeTypeRuntimeReadAutopilotConstitution,
		Body: map[string]any{"threadId": grp.ID},
	})
	mu.Lock()
	evRead := events[len(events)-1]
	mu.Unlock()
	sha1, _ := evRead["sha256"].(string)
	if evRead["found"] != true || evRead["content"] != v1 || len(sha1) != 64 || evRead["truncated"] != false {
		t.Fatalf("unexpected wire read payload: %+v", evRead)
	}

	// 3) Save with matching expectedSha256 atomically updates disk and returns new sha256.
	v2 := "# 产品宪法 v2\n新增安全红线。\n"
	pSave := o.SaveAutopilotConstitution(grp.ID, "EVOLUTION.md", v2, sha1)
	if !pSave.Saved || pSave.ErrorCode != "" || pSave.SHA256 == sha1 || len(pSave.SHA256) != 64 {
		t.Fatalf("expected atomic save success with new sha256, got %+v", pSave)
	}
	diskV2, _ := os.ReadFile(filepath.Join(wsDir, "EVOLUTION.md"))
	if string(diskV2) != v2 {
		t.Fatalf("disk content mismatch after save: %q", string(diskV2))
	}

	// 4) External edit -> stale expectedSha256 MUST return conflict with latest content/sha256 and NOT overwrite disk.
	vExt := "# 外部 IDE 修改版\n不可被旧端静默覆盖。\n"
	if err := os.WriteFile(filepath.Join(wsDir, "EVOLUTION.md"), []byte(vExt), 0o644); err != nil {
		t.Fatalf("write external edit: %v", err)
	}
	pConflict := o.SaveAutopilotConstitution(grp.ID, "EVOLUTION.md", "旧客户端覆盖尝试", pSave.SHA256)
	if pConflict.Saved || pConflict.ErrorCode != protocol.ErrCodeConstitutionConflict || pConflict.Content != vExt || pConflict.SHA256 != sha256HexBytes([]byte(vExt)) {
		t.Fatalf("expected conflict with latest disk snapshot, got %+v", pConflict)
	}
	diskStillExt, _ := os.ReadFile(filepath.Join(wsDir, "EVOLUTION.md"))
	if string(diskStillExt) != vExt {
		t.Fatalf("conflict write clobbered external edit: %q", string(diskStillExt))
	}

	// 5) Oversized (>32 KiB) file returns truncated=true on read and refuses save with errorCode=truncated.
	bigText := strings.Repeat("宪", protocol.MaxAutopilotConstitutionBytes) // > 96 KiB UTF-8
	if err := os.WriteFile(filepath.Join(wsDir, "BIG.md"), []byte(bigText), 0o644); err != nil {
		t.Fatalf("write BIG.md: %v", err)
	}
	pBig := o.ReadAutopilotConstitution(grp.ID, "BIG.md")
	if !pBig.Found || !pBig.Truncated || pBig.SHA256 != "" || pBig.SizeBytes <= protocol.MaxAutopilotConstitutionBytes {
		t.Fatalf("expected truncated read for BIG.md, got %+v", pBig)
	}
	pBigSave := o.SaveAutopilotConstitution(grp.ID, "BIG.md", "尝试截断覆盖", "")
	if pBigSave.Saved || pBigSave.ErrorCode != protocol.ErrCodeConstitutionTruncated {
		t.Fatalf("expected truncated refusal on save, got %+v", pBigSave)
	}
}

func TestAutopilotConstitutionIO_SecurityGuardsAndConcurrentRace(t *testing.T) {
	dataDir, wsDir, outsideDir := t.TempDir(), t.TempDir(), t.TempDir()
	o := New("h_io_sec", dataDir, wsDir, nil, nil, nil)
	defer func() { _ = o.Close() }()

	a1 := o.CreateAgent("负责人", "Lead", protocol.EngineClaude, wsDir)
	a2 := o.CreateAgent("研发", "Dev", protocol.EngineClaude, wsDir)
	grp := o.CreateGroup("安全并发群", []string{a1.ID, a2.ID}, a1.ID, wsDir)

	// 1) Reject traversal, absolute, sensitive paths, invalid UTF-8, and >32 KiB payloads.
	for _, bad := range []string{"../escape.md", "/etc/passwd", ".env", ".git/config", ".ssh/id_rsa", ".musedesk/data/node.db"} {
		if pr := o.ReadAutopilotConstitution(grp.ID, bad); pr.ErrorCode != protocol.ErrCodeConstitutionInvalidPath {
			t.Fatalf("expected invalid_path on read(%q), got %+v", bad, pr)
		}
		if ps := o.SaveAutopilotConstitution(grp.ID, bad, "x", ""); ps.ErrorCode != protocol.ErrCodeConstitutionInvalidPath {
			t.Fatalf("expected invalid_path on save(%q), got %+v", bad, ps)
		}
	}
	if ps := o.SaveAutopilotConstitution(grp.ID, "EVOLUTION.md", string([]byte{0xff, 0xfe, 0xfd}), ""); ps.ErrorCode != protocol.ErrCodeConstitutionInvalidUTF8 {
		t.Fatalf("expected invalid_utf8 on save, got %+v", ps)
	}
	if ps := o.SaveAutopilotConstitution(grp.ID, "EVOLUTION.md", strings.Repeat("a", protocol.MaxAutopilotConstitutionBytes+1), ""); ps.ErrorCode != protocol.ErrCodeConstitutionTooLarge {
		t.Fatalf("expected too_large on save, got %+v", ps)
	}

	// 2) Reject target symlink and ancestor symlink escape on both read and save.
	outsideSecret := filepath.Join(outsideDir, "secret.md")
	_ = os.WriteFile(outsideSecret, []byte("OUTSIDE"), 0o600)
	if err := os.Symlink(outsideSecret, filepath.Join(wsDir, "LINK.md")); err == nil {
		if pr := o.ReadAutopilotConstitution(grp.ID, "LINK.md"); pr.ErrorCode != protocol.ErrCodeConstitutionInvalidPath {
			t.Fatalf("expected invalid_path on symlink read, got %+v", pr)
		}
		if ps := o.SaveAutopilotConstitution(grp.ID, "LINK.md", "CLOBBER", sha256HexBytes([]byte("OUTSIDE"))); ps.ErrorCode != protocol.ErrCodeConstitutionInvalidPath {
			t.Fatalf("expected invalid_path on symlink save, got %+v", ps)
		}
		stillOutside, _ := os.ReadFile(outsideSecret)
		if string(stillOutside) != "OUTSIDE" {
			t.Fatalf("symlink target was modified: %q", string(stillOutside))
		}
	}
	if err := os.Symlink(outsideDir, filepath.Join(wsDir, "escdir")); err == nil {
		if ps := o.SaveAutopilotConstitution(grp.ID, "escdir/EVOLUTION.md", "CLOBBER", ""); ps.ErrorCode != protocol.ErrCodeConstitutionInvalidPath {
			t.Fatalf("expected invalid_path on ancestor symlink save, got %+v", ps)
		}
	}

	// 3) Concurrent read + optimistic-lock save race check (-race).
	if p := o.SaveAutopilotConstitution(grp.ID, "EVOLUTION.md", "# base\n", ""); !p.Saved {
		t.Fatalf("initial save failed: %+v", p)
	}
	var wg sync.WaitGroup
	for g := 0; g < 6; g++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			for k := 0; k < 10; k++ {
				cur := o.ReadAutopilotConstitution(grp.ID, "EVOLUTION.md")
				if cur.Found && cur.SHA256 != "" {
					_ = o.SaveAutopilotConstitution(grp.ID, "EVOLUTION.md", fmt.Sprintf("# g=%d k=%d\n", id, k), cur.SHA256)
				}
			}
		}(g)
	}
	wg.Wait()
}
