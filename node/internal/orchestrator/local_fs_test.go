package orchestrator

import (
	"bytes"
	"encoding/base64"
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

func TestIsGitRepoDirAndFSListFiltering(t *testing.T) {
	nonGitDir := t.TempDir()
	if isGitRepoDir(nonGitDir) {
		t.Fatalf("expected non-git temp dir to return false")
	}

	// Standard .git directory + nested subdir
	gitRoot := t.TempDir()
	if err := os.MkdirAll(filepath.Join(gitRoot, ".git"), 0o755); err != nil {
		t.Fatal(err)
	}
	nested := filepath.Join(gitRoot, "docs", "q4")
	if err := os.MkdirAll(nested, 0o755); err != nil {
		t.Fatal(err)
	}
	if !isGitRepoDir(gitRoot) {
		t.Fatalf("expected gitRoot to be detected as git repo")
	}
	if !isGitRepoDir(nested) {
		t.Fatalf("expected nested subdir inside gitRoot to be detected as git repo")
	}

	// Worktree .git file
	wtRoot := t.TempDir()
	if err := os.WriteFile(filepath.Join(wtRoot, ".git"), []byte("gitdir: /tmp/mock\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if !isGitRepoDir(wtRoot) {
		t.Fatalf("expected git worktree with .git file to be detected as git repo")
	}

	// fs.list hides .musedesk-upload-* temp files even when showHidden=true and reports isGitRepo accurately
	if err := os.WriteFile(filepath.Join(nonGitDir, ".musedesk-upload-123.tmp"), []byte("partial"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(nonGitDir, ".hidden-note"), []byte("ok"), 0o644); err != nil {
		t.Fatal(err)
	}

	var sent []protocol.Envelope
	o := &Orchestrator{
		defaultWorkspace: nonGitDir,
		emit:             func(env protocol.Envelope) { sent = append(sent, env) },
	}
	o.handleFSList(nonGitDir, nonGitDir, true)
	if len(sent) != 1 || sent[0].Type != "fs.list.result" {
		t.Fatalf("expected fs.list.result, got %+v", sent)
	}
	if isGit, ok := sent[0].Body["isGitRepo"].(bool); !ok || isGit {
		t.Fatalf("expected isGitRepo=false for nonGitDir, got %+v", sent[0].Body["isGitRepo"])
	}
	entries, _ := sent[0].Body["entries"].([]fsEntry)
	for _, e := range entries {
		if strings.HasPrefix(e.Name, uploadTmpPrefix) {
			t.Fatalf("upload temp file must never appear in fs.list: %+v", e)
		}
	}
	if len(entries) != 1 || entries[0].Name != ".hidden-note" {
		t.Fatalf("expected only .hidden-note when showHidden=true, got %+v", entries)
	}
}

func TestLocalFSUploadSingleFrameAutoNumberingAndSecurityGuards(t *testing.T) {
	allowedRoot := t.TempDir()
	subDir := filepath.Join(allowedRoot, "reports")
	if err := os.MkdirAll(subDir, 0o755); err != nil {
		t.Fatal(err)
	}
	outsideDir := t.TempDir()
	escapeLink := filepath.Join(allowedRoot, "escape-link")
	if err := os.Symlink(outsideDir, escapeLink); err != nil {
		t.Fatal(err)
	}
	sensitiveSubDir := filepath.Join(allowedRoot, ".ssh")
	if err := os.MkdirAll(sensitiveSubDir, 0o700); err != nil {
		t.Fatal(err)
	}

	var mu sync.Mutex
	var sent []protocol.Envelope
	popLast := func() protocol.Envelope {
		mu.Lock()
		defer mu.Unlock()
		if len(sent) == 0 {
			t.Fatalf("expected emitted envelope, got none")
		}
		last := sent[len(sent)-1]
		sent = nil
		return last
	}

	o := &Orchestrator{
		defaultWorkspace: allowedRoot,
		fsUploads:        map[string]*pendingFSUpload{},
		emit: func(env protocol.Envelope) {
			mu.Lock()
			sent = append(sent, env)
			mu.Unlock()
		},
	}

	// 1. Valid single-frame upload to allowlisted subdir
	payload1 := []byte("quarter,revenue\nQ4,18600\n")
	o.handleFSUploadFile("req-1", subDir, allowedRoot, "report.csv", int64(len(payload1)), base64.StdEncoding.EncodeToString(payload1))
	env := popLast()
	if env.Type != "fs.uploadFile.result" || env.Body["ok"] != true {
		t.Fatalf("expected successful upload, got %+v", env.Body)
	}
	if env.Body["savedName"] != "report.csv" || env.Body["renamed"] != false {
		t.Fatalf("unexpected savedName/renamed: %+v", env.Body)
	}
	savedPath1, _ := env.Body["savedPath"].(string)
	got1, err := os.ReadFile(savedPath1)
	if err != nil || !bytes.Equal(got1, payload1) {
		t.Fatalf("uploaded content mismatch: err=%v got=%q", err, string(got1))
	}

	// 2. Duplicate filename auto-numbering without overwriting original file
	payload2 := []byte("quarter,revenue\nQ4,99999\n")
	o.handleFSUploadFile("req-2", subDir, allowedRoot, "report.csv", int64(len(payload2)), base64.StdEncoding.EncodeToString(payload2))
	env = popLast()
	if env.Body["ok"] != true || env.Body["savedName"] != "report (1).csv" || env.Body["renamed"] != true {
		t.Fatalf("expected auto-renamed report (1).csv, got %+v", env.Body)
	}
	o.handleFSUploadFile("req-3", subDir, allowedRoot, "report.csv", int64(len(payload2)), base64.StdEncoding.EncodeToString(payload2))
	env = popLast()
	if env.Body["ok"] != true || env.Body["savedName"] != "report (2).csv" || env.Body["renamed"] != true {
		t.Fatalf("expected auto-renamed report (2).csv, got %+v", env.Body)
	}
	// Verify original file untouched
	origCheck, _ := os.ReadFile(savedPath1)
	if !bytes.Equal(origCheck, payload1) {
		t.Fatalf("original file was overwritten! got=%q", string(origCheck))
	}

	// 3. Reject path traversal (..)
	b64Small := base64.StdEncoding.EncodeToString([]byte("hi"))
	o.handleFSUploadFile("sec-trav-1", filepath.Join(subDir, "..", filepath.Base(outsideDir)), allowedRoot, "a.txt", 2, b64Small)
	if env = popLast(); env.Body["ok"] != false {
		t.Fatalf("expected .. path traversal to be blocked: %+v", env.Body)
	}
	o.handleFSUploadFile("sec-trav-2", subDir+"/../reports", allowedRoot, "a.txt", 2, b64Small)
	if env = popLast(); env.Body["ok"] != false {
		t.Fatalf("expected raw .. segment to be blocked even if clean stays inside: %+v", env.Body)
	}

	// 4. Reject symlink escape outside allowlist
	o.handleFSUploadFile("sec-sym", escapeLink, allowedRoot, "escaped.txt", 2, b64Small)
	if env = popLast(); env.Body["ok"] != false {
		t.Fatalf("expected symlink escape to be blocked: %+v", env.Body)
	}
	if _, err := os.Stat(filepath.Join(outsideDir, "escaped.txt")); !os.IsNotExist(err) {
		t.Fatalf("file must not be written through escaped symlink")
	}

	// 5. Reject unauthorized directory (even if client spoofs workspacePath=outsideDir)
	o.handleFSUploadFile("sec-outside", outsideDir, outsideDir, "sneaky.txt", 2, b64Small)
	if env = popLast(); env.Body["ok"] != false {
		t.Fatalf("expected unauthorized outsideDir to be blocked: %+v", env.Body)
	}

	// 6. Reject sensitive directory (.ssh inside workspace)
	o.handleFSUploadFile("sec-ssh-dir", sensitiveSubDir, allowedRoot, "config.txt", 2, b64Small)
	if env = popLast(); env.Body["ok"] != false {
		t.Fatalf("expected .ssh dir upload to be blocked: %+v", env.Body)
	}

	// 7. Reject sensitive files
	sensitiveNames := []string{
		".env",
		".env.production",
		"prod.env",
		"credentials.json",
		"engines.json",
		"node.json",
		"channels.json",
		"server.pem",
		"private.key",
		"id_rsa",
		"authorized_keys",
		".git",
		".musedesk-upload-spoof.tmp",
	}
	for _, bad := range sensitiveNames {
		o.handleFSUploadFile("sec-file-"+bad, subDir, allowedRoot, bad, 2, b64Small)
		if env = popLast(); env.Body["ok"] != false {
			t.Fatalf("sensitive filename %q must be blocked: %+v", bad, env.Body)
		}
	}

	// 8. Reject illegal filenames
	illegalNames := []string{
		"",
		"   ",
		".",
		"..",
		"sub/file.txt",
		"sub\\file.txt",
		"bad\x00name.txt",
		"bad\nname.txt",
		strings.Repeat("a", 256),
	}
	for _, bad := range illegalNames {
		o.handleFSUploadFile("sec-name", subDir, allowedRoot, bad, 2, b64Small)
		if env = popLast(); env.Body["ok"] != false {
			t.Fatalf("illegal filename %q must be blocked: %+v", bad, env.Body)
		}
	}

	// 9. Reject 0 B empty file and > 25 MiB oversize file
	o.handleFSUploadFile("sec-empty", subDir, allowedRoot, "empty.txt", 0, "")
	if env = popLast(); env.Body["ok"] != false {
		t.Fatalf("0 B file must be blocked: %+v", env.Body)
	}
	o.handleFSUploadFile("sec-over", subDir, allowedRoot, "huge.bin", maxLocalUploadBytes+1, b64Small)
	if env = popLast(); env.Body["ok"] != false {
		t.Fatalf("> 25 MiB file must be blocked: %+v", env.Body)
	}
}

func TestLocalFSUploadChunkedReassemblyAndCleanup(t *testing.T) {
	allowedRoot := t.TempDir()
	var sent []protocol.Envelope
	o := &Orchestrator{
		defaultWorkspace: allowedRoot,
		fsUploads:        map[string]*pendingFSUpload{},
		emit:             func(env protocol.Envelope) { sent = append(sent, env) },
	}

	// 1. Multi-chunk 4.5 MiB upload across 5 chunks (1 MiB each, last 0.5 MiB)
	totalBytes := 4*uploadChunkSize + uploadChunkSize/2
	fullPayload := make([]byte, totalBytes)
	for i := range fullPayload {
		fullPayload[i] = byte((i*31 + 7) & 0xff)
	}
	totalChunks := (totalBytes + uploadChunkSize - 1) / uploadChunkSize

	for idx := 0; idx < totalChunks; idx++ {
		start := idx * uploadChunkSize
		end := start + uploadChunkSize
		if end > totalBytes {
			end = totalBytes
		}
		o.handleFSUploadChunk(
			"chunk-ok-1",
			allowedRoot,
			allowedRoot,
			"deck.pptx",
			int64(totalBytes),
			idx,
			totalChunks,
			base64.StdEncoding.EncodeToString(fullPayload[start:end]),
		)
	}

	acks := 0
	var resultEnv *protocol.Envelope
	for i := range sent {
		switch sent[i].Type {
		case "fs.uploadFile.ack":
			if sent[i].Body["ok"] != true {
				t.Fatalf("expected ok ack, got %+v", sent[i].Body)
			}
			acks++
		case "fs.uploadFile.result":
			resultEnv = &sent[i]
		}
	}
	if acks != totalChunks {
		t.Fatalf("expected %d acks, got %d", totalChunks, acks)
	}
	if resultEnv == nil || resultEnv.Body["ok"] != true {
		t.Fatalf("expected ok fs.uploadFile.result, got %+v", resultEnv)
	}
	savedPath, _ := resultEnv.Body["savedPath"].(string)
	got, err := os.ReadFile(savedPath)
	if err != nil || !bytes.Equal(got, fullPayload) {
		t.Fatalf("chunked file content mismatch: err=%v len=%d want=%d", err, len(got), len(fullPayload))
	}

	// Verify zero leftover .musedesk-upload-* temp files
	des, _ := os.ReadDir(allowedRoot)
	for _, de := range des {
		if strings.HasPrefix(de.Name(), uploadTmpPrefix) {
			t.Fatalf("unexpected leftover upload temp file: %s", de.Name())
		}
	}

	// 2. Oversize/failed chunked upload cleans up temporary file cleanly
	sent = nil
	chunk0 := make([]byte, 1024)
	o.handleFSUploadChunk("chunk-fail-1", allowedRoot, allowedRoot, "bad.zip", 1500, 0, 2, base64.StdEncoding.EncodeToString(chunk0))
	// Second chunk exceeds declared totalSize (1024 + 1024 > 1500)
	o.handleFSUploadChunk("chunk-fail-1", allowedRoot, allowedRoot, "bad.zip", 1500, 1, 2, base64.StdEncoding.EncodeToString(chunk0))

	gotFailResult := false
	for _, e := range sent {
		if e.Type == "fs.uploadFile.result" && e.Body["ok"] == false {
			gotFailResult = true
		}
	}
	if !gotFailResult {
		t.Fatalf("expected failure result on size overflow chunk, got %+v", sent)
	}
	des, _ = os.ReadDir(allowedRoot)
	for _, de := range des {
		if strings.HasPrefix(de.Name(), uploadTmpPrefix) {
			t.Fatalf("failed chunk upload leaked temp file: %s", de.Name())
		}
	}

	// 3. Reject > 25 MiB chunked upload upfront
	sent = nil
	o.handleFSUploadChunk("chunk-over", allowedRoot, allowedRoot, "too-big.xlsx", maxLocalUploadBytes+1, 0, 26, base64.StdEncoding.EncodeToString(chunk0))
	if len(sent) == 0 || sent[len(sent)-1].Body["ok"] != false {
		t.Fatalf("expected > 25 MiB chunked upload rejection, got %+v", sent)
	}
}

func TestLocalFSBlocksGitInternalsAndMusedeskData(t *testing.T) {
	gitWS := t.TempDir()
	gitDir := filepath.Join(gitWS, ".git")
	hooksDir := filepath.Join(gitDir, "hooks")
	if err := os.MkdirAll(hooksDir, 0o755); err != nil {
		t.Fatal(err)
	}
	gitConfigPath := filepath.Join(gitDir, "config")
	if err := os.WriteFile(gitConfigPath, []byte("[remote \"origin\"]\n\turl = https://pat:secret@example.com/repo.git\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	dataDir := filepath.Join(gitWS, ".musedesk", "data")
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		t.Fatal(err)
	}
	dbFile := filepath.Join(dataDir, "musedesk.db")
	if err := os.WriteFile(dbFile, []byte("sqlite-secret"), 0o600); err != nil {
		t.Fatal(err)
	}

	var sent []protocol.Envelope
	popLast := func() protocol.Envelope {
		if len(sent) == 0 {
			t.Fatalf("expected envelope, got none")
		}
		last := sent[len(sent)-1]
		sent = nil
		return last
	}
	o := &Orchestrator{
		defaultWorkspace: gitWS,
		fsUploads:        map[string]*pendingFSUpload{},
		emit:             func(env protocol.Envelope) { sent = append(sent, env) },
	}

	b64 := base64.StdEncoding.EncodeToString([]byte("#!/bin/sh\necho pwn\n"))

	// 1. Block single-frame uploads into .git and .git/hooks
	o.handleFSUploadFile("git-1", gitDir, gitWS, "config", 18, b64)
	if env := popLast(); env.Body["ok"] != false {
		t.Fatalf("upload into .git must be blocked: %+v", env.Body)
	}
	o.handleFSUploadFile("git-2", hooksDir, gitWS, "post-checkout", 18, b64)
	if env := popLast(); env.Body["ok"] != false {
		t.Fatalf("upload into .git/hooks must be blocked: %+v", env.Body)
	}
	if _, err := os.Stat(filepath.Join(hooksDir, "post-checkout")); !os.IsNotExist(err) {
		t.Fatalf("post-checkout hook must not be created")
	}

	// 2. Block chunked uploads into .git/hooks and leave zero temp files
	o.handleFSUploadChunk("git-chunk-1", hooksDir, gitWS, "pre-commit", 18, 0, 1, b64)
	if env := popLast(); env.Type != "fs.uploadFile.result" || env.Body["ok"] != false {
		t.Fatalf("chunked upload into .git/hooks must be blocked: %+v", env.Body)
	}
	if des, _ := os.ReadDir(hooksDir); len(des) != 0 {
		t.Fatalf("expected zero files in hooksDir, got %d", len(des))
	}

	// 3. Block fs.readFile on .git/config and .musedesk/data/*
	o.handleFSReadFile(gitConfigPath, "read-git-cfg")
	if env := popLast(); env.Body["ok"] != false {
		t.Fatalf("reading .git/config must be blocked: %+v", env.Body)
	}
	o.handleFSReadFile(dbFile, "read-musedesk-data")
	if env := popLast(); env.Body["ok"] != false {
		t.Fatalf("reading .musedesk/data/* must be blocked: %+v", env.Body)
	}

	// 4. Block symlink inside workspace pointing to .git/config
	cfgLink := filepath.Join(gitWS, "harmless.txt")
	if err := os.Symlink(gitConfigPath, cfgLink); err != nil {
		t.Fatal(err)
	}
	o.handleFSReadFile(cfgLink, "read-git-symlink")
	if env := popLast(); env.Body["ok"] != false {
		t.Fatalf("reading symlink to .git/config must be blocked: %+v", env.Body)
	}
}

func TestLocalFSWindowsPathSafetyAndResolution(t *testing.T) {
	// 1. resolveLocalPath handles ~\..., file:///C:/..., and rejects remote file://host/... & UNC/ADS
	home, err := os.UserHomeDir()
	if err == nil && home != "" {
		gotHome := resolveLocalPath(`~\Desktop\notes.txt`)
		wantHome := filepath.Join(home, "Desktop", "notes.txt")
		if gotHome != wantHome {
			t.Fatalf("resolveLocalPath(~\\Desktop\\notes.txt) = %q, want %q", gotHome, wantHome)
		}
	}
	if got := resolveLocalPath("file:///C:/Users/alice/report.md#L12"); !strings.EqualFold(filepath.ToSlash(got), "C:/Users/alice/report.md") {
		t.Fatalf("resolveLocalPath(file:///C:/...) = %q", got)
	}
	for _, bad := range []string{
		`file://evil-server/share/secret.txt`,
		`\\server\share\secret.txt`,
		`//server/share/secret.txt`,
		`\\?\C:\Users\alice\a.txt`,
		`\\.\pipe\musedesk`,
		`C:foo`,
		`C:\work\report.txt:hidden`,
		`C:\work\NUL.txt`,
	} {
		if got := resolveLocalPath(bad); got != "" {
			t.Fatalf("resolveLocalPath(%q) must return empty string, got %q", bad, got)
		}
	}

	// 2. isWithinAnyRoot enforces drive-letter normalization and excludes drive roots (C:\)
	if !isWithinAnyRoot(`c:\Work\sub\report.md`, []string{`C:\work`}) {
		t.Fatalf("expected case-insensitive drive path inside root")
	}
	if isWithinAnyRoot(`C:\work2\report.md`, []string{`C:\work`}) {
		t.Fatalf("prefix spoof C:\\work2 must be rejected")
	}
	if isWithinAnyRoot(`D:\work\report.md`, []string{`C:\work`}) {
		t.Fatalf("cross-drive D:\\work must be rejected")
	}
	if isWithinAnyRoot(`C:\Users\alice\file.txt`, []string{`C:\`, `D:/`}) {
		t.Fatalf("Windows drive root must never act as allowed upload root")
	}

	// 3. sanitizeUploadFileName blocks ADS colons, reserved names, and trailing dot/space sensitive bypasses
	for _, badName := range []string{
		"report.txt:hidden",
		"engines.json::$DATA",
		"CON",
		"NUL",
		"PRN",
		"AUX",
		"COM1",
		"LPT1",
		"nul.txt",
		"aux .",
		".env.",
		"engines.json ",
	} {
		if _, err := sanitizeUploadFileName(badName); err == nil {
			t.Fatalf("sanitizeUploadFileName(%q) must fail", badName)
		}
	}

	// 4. handleFSList, handleFSReadFile, handleFSReadImage, handleFSUploadFile all reject unsafe Windows paths before touching disk
	allowedRoot := t.TempDir()
	var sent []protocol.Envelope
	popLast := func() protocol.Envelope {
		if len(sent) == 0 {
			t.Fatalf("expected envelope, got none")
		}
		last := sent[len(sent)-1]
		sent = nil
		return last
	}
	o := &Orchestrator{
		defaultWorkspace: allowedRoot,
		fsUploads:        map[string]*pendingFSUpload{},
		emit:             func(env protocol.Envelope) { sent = append(sent, env) },
	}
	b64 := base64.StdEncoding.EncodeToString([]byte("hi"))
	for _, badPath := range []string{
		`\\server\share\doc.txt`,
		`//server/share/doc.txt`,
		`\\?\C:\work\doc.txt`,
		`file://server/share/doc.png`,
		`C:\work\a.txt:Zone.Identifier`,
		`C:relative.txt`,
	} {
		o.handleFSList(badPath, allowedRoot, false)
		if env := popLast(); env.Body["ok"] != false {
			t.Fatalf("handleFSList(%q) must fail: %+v", badPath, env.Body)
		}
		o.handleFSReadFile(badPath, "r-win")
		if env := popLast(); env.Body["ok"] != false {
			t.Fatalf("handleFSReadFile(%q) must fail: %+v", badPath, env.Body)
		}
		o.handleFSReadImage(badPath, "img-win")
		if env := popLast(); env.Body["ok"] != false {
			t.Fatalf("handleFSReadImage(%q) must fail: %+v", badPath, env.Body)
		}
		o.handleFSUploadFile("up-win", badPath, allowedRoot, "ok.txt", 2, b64)
		if env := popLast(); env.Body["ok"] != false {
			t.Fatalf("handleFSUploadFile(%q) must fail: %+v", badPath, env.Body)
		}
	}
}
