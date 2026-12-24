package orchestrator

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestLocalFSListAndReadImageZeroStorage(t *testing.T) {
	dir := t.TempDir()
	sub := filepath.Join(dir, "mockups")
	if err := os.MkdirAll(sub, 0o755); err != nil {
		t.Fatal(err)
	}
	imgBytes := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDRfake-png-bytes")
	imgPath := filepath.Join(dir, "hero.png")
	if err := os.WriteFile(imgPath, imgBytes, 0o644); err != nil {
		t.Fatal(err)
	}
	secretPath := filepath.Join(dir, ".env")
	if err := os.WriteFile(secretPath, []byte("SECRET=123"), 0o600); err != nil {
		t.Fatal(err)
	}
	notePath := filepath.Join(dir, "notes.txt")
	if err := os.WriteFile(notePath, []byte("hello"), 0o644); err != nil {
		t.Fatal(err)
	}

	var mu sync.Mutex
	var sent []protocol.Envelope
	o := &Orchestrator{
		defaultWorkspace: dir,
		emit: func(env protocol.Envelope) {
			mu.Lock()
			sent = append(sent, env)
			mu.Unlock()
		},
	}

	// 1. fs.list returns subdir + hero.png (hides .env by default)
	o.handleFSList(dir, dir, false)
	mu.Lock()
	if len(sent) != 1 || sent[0].Type != "fs.list.result" {
		t.Fatalf("expected fs.list.result, got %+v", sent)
	}
	if ok, _ := sent[0].Body["ok"].(bool); !ok {
		t.Fatalf("fs.list failed: %+v", sent[0].Body)
	}
	entries, _ := sent[0].Body["entries"].([]fsEntry)
	if len(entries) != 3 { // mockups dir, hero.png, notes.txt (.env hidden)
		t.Fatalf("expected 3 visible entries, got %d: %+v", len(entries), entries)
	}
	if !entries[0].IsDir || entries[0].Name != "mockups" {
		t.Fatalf("expected dir first, got %+v", entries[0])
	}
	if !entries[1].IsImage || entries[1].Name != "hero.png" {
		t.Fatalf("expected image second, got %+v", entries[1])
	}
	sent = nil
	mu.Unlock()

	// 2. fs.readImage streams valid PNG directly from disk with zero copying
	o.handleFSReadImage("file://"+imgPath, "req_1")
	mu.Lock()
	if len(sent) != 1 || sent[0].Type != "fs.readImage.result" {
		t.Fatalf("expected fs.readImage.result, got %+v", sent)
	}
	if ok, _ := sent[0].Body["ok"].(bool); !ok {
		t.Fatalf("fs.readImage failed: %+v", sent[0].Body)
	}
	dataUrl, _ := sent[0].Body["dataUrl"].(string)
	if !strings.HasPrefix(dataUrl, "data:image/png;base64,") {
		t.Fatalf("unexpected dataUrl: %s", dataUrl)
	}
	sent = nil
	mu.Unlock()

	// 3. fs.readImage strictly rejects non-image files (.env and .txt)
	o.handleFSReadImage(secretPath, "req_2")
	o.handleFSReadImage(notePath, "req_3")
	mu.Lock()
	if len(sent) != 2 {
		t.Fatalf("expected 2 rejections, got %d", len(sent))
	}
	for _, env := range sent {
		if ok, _ := env.Body["ok"].(bool); ok {
			t.Fatalf("non-image should never be readable: %+v", env.Body)
		}
	}
	mu.Unlock()

	// 4. fs.readFile streams text/markdown/pdf on demand while strictly blocking .env / private keys
	sent = nil
	pdfPath := filepath.Join(dir, "spec.pdf")
	if err := os.WriteFile(pdfPath, []byte("%PDF-1.4 mock"), 0o644); err != nil {
		t.Fatal(err)
	}
	o.handleFSReadFile(notePath, "f_1")
	o.handleFSReadFile(pdfPath, "f_2")
	o.handleFSReadFile(secretPath, "f_3")
	mu.Lock()
	if len(sent) != 3 {
		t.Fatalf("expected 3 fs.readFile results, got %d", len(sent))
	}
	if ok, _ := sent[0].Body["ok"].(bool); !ok || sent[0].Body["textContent"] != "hello" {
		t.Fatalf("expected text file preview, got %+v", sent[0].Body)
	}
	if ok, _ := sent[1].Body["ok"].(bool); !ok || !strings.HasPrefix(sent[1].Body["dataUrl"].(string), "data:application/pdf;base64,") {
		t.Fatalf("expected pdf dataUrl, got %+v", sent[1].Body)
	}
	if ok, _ := sent[2].Body["ok"].(bool); ok {
		t.Fatalf(".env must be blocked by secret guard: %+v", sent[2].Body)
	}
	mu.Unlock()

	// Sanity: no extra temp files created in dir
	_ = time.Now()
	if des, _ := os.ReadDir(dir); len(des) != 5 {
		t.Fatalf("zero-storage violated: unexpected extra files in dir (%d)", len(des))
	}
}
