package genesis

import (
	"archive/zip"
	"bytes"
	"compress/zlib"
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func writeTempZip(t *testing.T, dir, name string, entries map[string]string) string {
	t.Helper()
	p := filepath.Join(dir, name)
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for k, v := range entries {
		w, err := zw.Create(k)
		if err != nil {
			t.Fatalf("zip create %s: %v", k, err)
		}
		_, _ = w.Write([]byte(v))
	}
	_ = zw.Close()
	if err := os.WriteFile(p, buf.Bytes(), 0o600); err != nil {
		t.Fatalf("write zip: %v", err)
	}
	return p
}

func TestExtractFileTextPlainDocxPDFAndErrors(t *testing.T) {
	dir := t.TempDir()
	ctx := context.Background()

	if m := ExtractFileText(ctx, UploadedFile{FileID: "1", FileName: "img.png", Path: "/nonexistent"}); m.Status != "skipped" || m.Reason != "unsupported_extension" {
		t.Fatalf("unsupported ext = %+v", m)
	}
	if m := ExtractFileText(ctx, UploadedFile{FileID: "2", FileName: "missing.txt", Path: filepath.Join(dir, "nope.txt")}); m.Status != "skipped" || m.Reason != "extract_failed" {
		t.Fatalf("missing txt = %+v", m)
	}
	bomPath := filepath.Join(dir, "bom.md")
	_ = os.WriteFile(bomPath, append([]byte{0xEF, 0xBB, 0xBF}, []byte("Hello\r\n\r\n\r\n世界\x00")...), 0o600)
	if m := ExtractFileText(ctx, UploadedFile{FileID: "3", FileName: "bom.md", Path: bomPath}); m.Status != "studied" || m.Text != "Hello\n\n世界" {
		t.Fatalf("bom md = %+v", m)
	}
	emptyPath := filepath.Join(dir, "empty.txt")
	_ = os.WriteFile(emptyPath, []byte("   \r\n\t "), 0o600)
	if m := ExtractFileText(ctx, UploadedFile{FileID: "4", FileName: "empty.txt", Path: emptyPath}); m.Status != "skipped" || m.Reason != "empty_text" {
		t.Fatalf("empty txt = %+v", m)
	}

	docxOK := writeTempZip(t, dir, "ok.docx", map[string]string{
		"word/header1.xml":  `<w:hdr><w:p><w:r><w:t>HeaderText</w:t></w:r></w:p></w:hdr>`,
		"word/document.xml": `<w:document><w:body><w:p><w:r><w:t>MainBody</w:t></w:r><w:br/><w:r><w:t>Line2</w:t></w:r></w:p></w:body></w:document>`,
	})
	if m := ExtractFileText(ctx, UploadedFile{FileID: "5", FileName: "ok.docx", Path: docxOK}); m.Status != "studied" || !strings.HasPrefix(m.Text, "MainBody\nLine2") || !strings.Contains(m.Text, "HeaderText") {
		t.Fatalf("docx ok = %+v", m)
	}
	docxBad := writeTempZip(t, dir, "bad.docx", map[string]string{"other.xml": "<x/>"})
	if m := ExtractFileText(ctx, UploadedFile{FileID: "6", FileName: "bad.docx", Path: docxBad}); m.Status != "skipped" || m.Reason != "extract_failed" {
		t.Fatalf("docx missing document.xml = %+v", m)
	}

	var flate bytes.Buffer
	zw := zlib.NewWriter(&flate)
	_, _ = zw.Write([]byte("BT (Compressed PDF readable text 1234567890) Tj ET"))
	_ = zw.Close()
	pdfPath := filepath.Join(dir, "flate.pdf")
	pdfRaw := append([]byte("%PDF-1.4\n1 0 obj << /Filter /FlateDecode >>\nstream\n"), flate.Bytes()...)
	pdfRaw = append(pdfRaw, []byte("\nendstream\nendobj\n")...)
	_ = os.WriteFile(pdfPath, pdfRaw, 0o600)
	if m := ExtractFileText(ctx, UploadedFile{FileID: "7", FileName: "flate.pdf", Path: pdfPath}); m.Status != "studied" || !strings.Contains(m.Text, "Compressed PDF readable text") {
		t.Fatalf("flate pdf = %+v", m)
	}

	scanPath := filepath.Join(dir, "scan.pdf")
	_ = os.WriteFile(scanPath, []byte("%PDF-1.4\nBT (hi) Tj ET"), 0o600)
	if m := ExtractFileText(ctx, UploadedFile{FileID: "8", FileName: "scan.pdf", Path: scanPath}); m.Status != "skipped" || m.Reason != "no_readable_text" {
		t.Fatalf("scanned pdf = %+v", m)
	}
}

func TestPDFStringsSliceMaterialsAndConcurrency(t *testing.T) {
	rawLit := []byte(`(a(b)\n\101\)c)rest`)
	lit, next := readPDFLiteralString(rawLit, 0)
	if lit != "a(b)\nA)c" || string(rawLit[next:]) != "rest" {
		t.Fatalf("readPDFLiteralString = (%q, %d, rest=%q)", lit, next, string(rawLit[next:]))
	}
	hexStr, _ := readPDFHexString([]byte(`<FEFF4F60597D>`), 0)
	if hexStr != "你好" {
		t.Fatalf("UTF-16BE hex decode = %q", hexStr)
	}
	if latin := decodePDFStringBytes([]byte{0xE9}); latin != "é" {
		t.Fatalf("Latin-1 fallback = %q", latin)
	}
	if got := countReadableChars("abc123中文!@#"); got != 8 {
		t.Fatalf("countReadableChars = %d", got)
	}

	longText := strings.Repeat("甲", 150) + strings.Repeat("中", 200) + strings.Repeat("乙", 150)
	mats := []ExtractedMaterial{{FileName: "a.md", Status: "studied", Text: longText}}
	sliced, summary := SliceMaterials(mats, 220)
	if len(sliced) != 1 || !strings.Contains(sliced[0].Text, "中间篇幅已自动省略") || !strings.HasPrefix(summary, "=== File: a.md ===") {
		t.Fatalf("SliceMaterials unexpected: %+v summary=%q", sliced, summary)
	}

	var wg sync.WaitGroup
	for range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_ = sanitizeExtractedText("a\r\n\r\n\r\nb")
			_, _ = SliceMaterials(mats, 220)
		}()
	}
	wg.Wait()
}
