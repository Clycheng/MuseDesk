package genesis

import (
	"archive/zip"
	"bytes"
	"compress/zlib"
	"context"
	"encoding/binary"
	"encoding/hex"
	"encoding/xml"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

const (
	maxDecompressedXMLBytes = 20 << 20 // 20 MiB zip-bomb / stream decompression cap
	minReadablePDFChars     = 20
)

// ExtractedMaterial holds the extracted text and reporting status for one uploaded file.
type ExtractedMaterial struct {
	FileID   string
	FileName string
	Status   string // "studied" | "skipped"
	Reason   string
	Text     string
}

// ExtractFileText extracts readable UTF-8 text from a local material file without external Go deps.
func ExtractFileText(ctx context.Context, f UploadedFile) ExtractedMaterial {
	res := ExtractedMaterial{
		FileID:   f.FileID,
		FileName: f.FileName,
	}
	ext := strings.ToLower(filepath.Ext(f.FileName))
	var (
		text string
		err  error
	)
	switch ext {
	case ".md", ".txt", ".csv", ".tsv", ".json":
		text, err = extractPlainText(f.Path)
	case ".docx":
		text, err = extractDocxText(f.Path)
	case ".pdf":
		text, err = extractPDFText(ctx, f.Path)
	default:
		res.Status = "skipped"
		res.Reason = "unsupported_extension"
		return res
	}
	if err != nil {
		res.Status = "skipped"
		res.Reason = "extract_failed"
		return res
	}
	cleaned := sanitizeExtractedText(text)
	if ext == ".pdf" && countReadableChars(cleaned) < minReadablePDFChars {
		res.Status = "skipped"
		res.Reason = "no_readable_text"
		return res
	}
	if strings.TrimSpace(cleaned) == "" {
		res.Status = "skipped"
		res.Reason = "empty_text"
		return res
	}
	res.Status = "studied"
	res.Text = cleaned
	return res
}

// SliceMaterials enforces the 18,000 rune total budget across multiple files using head 60% + tail 40%.
func SliceMaterials(materials []ExtractedMaterial, totalBudget int) ([]ExtractedMaterial, string) {
	if totalBudget <= 0 {
		totalBudget = MaxTotalExtractRune
	}
	studiedIdx := make([]int, 0, len(materials))
	for i := range materials {
		if materials[i].Status == "studied" && strings.TrimSpace(materials[i].Text) != "" {
			studiedIdx = append(studiedIdx, i)
		}
	}
	if len(studiedIdx) == 0 {
		return materials, ""
	}

	out := make([]ExtractedMaterial, len(materials))
	copy(out, materials)

	remaining := totalBudget
	var sb strings.Builder
	for pos, idx := range studiedIdx {
		filesLeft := len(studiedIdx) - pos
		perFileBudget := remaining / filesLeft
		if perFileBudget < MinPerFileRune && remaining >= MinPerFileRune {
			perFileBudget = MinPerFileRune
		}
		if perFileBudget > remaining {
			perFileBudget = remaining
		}
		if perFileBudget < 200 {
			perFileBudget = 200
		}
		sliced := sliceHeadTailRunes(out[idx].Text, perFileBudget)
		out[idx].Text = sliced
		used := utf8.RuneCountInString(sliced)
		remaining -= used
		if remaining < 0 {
			remaining = 0
		}
		if sb.Len() > 0 {
			sb.WriteString("\n\n")
		}
		fmt.Fprintf(&sb, "=== File: %s ===\n%s", out[idx].FileName, sliced)
	}
	return out, sb.String()
}

func sliceHeadTailRunes(s string, maxRunes int) string {
	runes := []rune(s)
	if len(runes) <= maxRunes {
		return s
	}
	marker := "\n\n[... 中间篇幅已自动省略，已保留首尾核心内容 ...]\n\n"
	markerLen := utf8.RuneCountInString(marker)
	if maxRunes <= markerLen+20 {
		return string(runes[:maxRunes])
	}
	avail := maxRunes - markerLen
	headLen := (avail * 60) / 100
	tailLen := avail - headLen
	return strings.TrimRight(string(runes[:headLen]), " \t\n") + marker + strings.TrimLeft(string(runes[len(runes)-tailLen:]), " \t\n")
}

func extractPlainText(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	raw, err := io.ReadAll(io.LimitReader(f, MaxSingleFileBytes))
	if err != nil {
		return "", err
	}
	raw = bytes.TrimPrefix(raw, []byte{0xEF, 0xBB, 0xBF})
	return string(raw), nil
}

func extractDocxText(path string) (string, error) {
	zr, err := zip.OpenReader(path)
	if err != nil {
		return "", err
	}
	defer zr.Close()

	var xmlFiles []*zip.File
	for _, f := range zr.File {
		name := strings.ToLower(strings.TrimPrefix(f.Name, "/"))
		if name == "word/document.xml" ||
			(strings.HasPrefix(name, "word/header") && strings.HasSuffix(name, ".xml")) ||
			(strings.HasPrefix(name, "word/footer") && strings.HasSuffix(name, ".xml")) {
			xmlFiles = append(xmlFiles, f)
		}
	}
	if len(xmlFiles) == 0 {
		return "", fmt.Errorf("word/document.xml not found")
	}
	sort.Slice(xmlFiles, func(i, j int) bool {
		// Put document.xml first, headers/footers after.
		ni := strings.ToLower(xmlFiles[i].Name)
		nj := strings.ToLower(xmlFiles[j].Name)
		if ni == "word/document.xml" {
			return true
		}
		if nj == "word/document.xml" {
			return false
		}
		return ni < nj
	})

	var totalRead int64
	var out strings.Builder
	for _, zf := range xmlFiles {
		rc, err := zf.Open()
		if err != nil {
			continue
		}
		limit := int64(maxDecompressedXMLBytes) - totalRead
		if limit <= 0 {
			_ = rc.Close()
			break
		}
		raw, err := io.ReadAll(io.LimitReader(rc, limit))
		_ = rc.Close()
		if err != nil {
			continue
		}
		totalRead += int64(len(raw))
		part := parseWordprocessingML(raw)
		if strings.TrimSpace(part) != "" {
			if out.Len() > 0 {
				out.WriteString("\n\n")
			}
			out.WriteString(part)
		}
	}
	return out.String(), nil
}

func parseWordprocessingML(raw []byte) string {
	dec := xml.NewDecoder(bytes.NewReader(raw))
	var out strings.Builder
	inText := false
	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "t":
				inText = true
			case "tab":
				out.WriteByte('\t')
			case "br", "cr":
				out.WriteByte('\n')
			}
		case xml.EndElement:
			switch t.Name.Local {
			case "t":
				inText = false
			case "p", "tr":
				out.WriteByte('\n')
			case "tc":
				out.WriteByte('\t')
			}
		case xml.CharData:
			if inText {
				out.Write(t)
			}
		}
	}
	return out.String()
}

var (
	pdfStreamRe = regexp.MustCompile(`(?s)stream\r?\n(.*?)\r?\n?endstream`)
	pdfBTETRe   = regexp.MustCompile(`(?s)BT(.*?)ET`)
)

func extractPDFText(ctx context.Context, path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	raw, err := io.ReadAll(io.LimitReader(f, MaxSingleFileBytes))
	_ = f.Close()
	if err != nil {
		return "", err
	}

	// Pure Go extraction of uncompressed and FlateDecode text streams.
	text := extractPDFTextStdlib(raw)
	if countReadableChars(text) >= minReadablePDFChars {
		return text, nil
	}

	// Optional fallback to local pdftotext if installed (5s timeout).
	if bin, lookErr := exec.LookPath("pdftotext"); lookErr == nil && bin != "" {
		tctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		cmd := exec.CommandContext(tctx, bin, "-enc", "UTF-8", path, "-")
		var buf bytes.Buffer
		cmd.Stdout = &buf
		if runErr := cmd.Run(); runErr == nil && countReadableChars(buf.String()) >= minReadablePDFChars {
			return buf.String(), nil
		}
	}
	return text, nil
}

func extractPDFTextStdlib(raw []byte) string {
	var chunks []string
	var totalDecompressed int64

	// Extract directly from raw PDF (for uncompressed content streams).
	if direct := parsePDFTextBlocks(raw); strings.TrimSpace(direct) != "" {
		chunks = append(chunks, direct)
	}

	matches := pdfStreamRe.FindAllSubmatchIndex(raw, -1)
	for _, idx := range matches {
		if len(idx) < 4 {
			continue
		}
		streamBytes := raw[idx[2]:idx[3]]
		if len(streamBytes) == 0 {
			continue
		}
		// Inspect the dictionary immediately preceding "stream" to see if FlateDecode is used.
		dictStart := idx[0] - 512
		if dictStart < 0 {
			dictStart = 0
		}
		header := raw[dictStart:idx[0]]
		var content []byte
		if bytes.Contains(header, []byte("/FlateDecode")) {
			zr, err := zlib.NewReader(bytes.NewReader(streamBytes))
			if err != nil {
				continue
			}
			limit := int64(maxDecompressedXMLBytes) - totalDecompressed
			if limit <= 0 {
				_ = zr.Close()
				break
			}
			dec, err := io.ReadAll(io.LimitReader(zr, limit))
			_ = zr.Close()
			if err != nil && len(dec) == 0 {
				continue
			}
			totalDecompressed += int64(len(dec))
			content = dec
		} else {
			content = streamBytes
		}
		if t := parsePDFTextBlocks(content); strings.TrimSpace(t) != "" {
			chunks = append(chunks, t)
		}
	}
	return strings.Join(chunks, "\n")
}

func parsePDFTextBlocks(data []byte) string {
	blocks := pdfBTETRe.FindAllSubmatch(data, -1)
	if len(blocks) == 0 {
		return ""
	}
	var out strings.Builder
	for _, m := range blocks {
		if len(m) < 2 {
			continue
		}
		block := m[1]
		var line strings.Builder
		i := 0
		for i < len(block) {
			switch block[i] {
			case '(':
				s, next := readPDFLiteralString(block, i)
				line.WriteString(s)
				i = next
			case '<':
				if i+1 < len(block) && block[i+1] == '<' {
					i += 2
					continue
				}
				s, next := readPDFHexString(block, i)
				line.WriteString(s)
				i = next
			case 'T':
				if i+1 < len(block) && (block[i+1] == 'd' || block[i+1] == 'D' || block[i+1] == '*') {
					line.WriteByte('\n')
					i += 2
					continue
				}
				i++
			default:
				i++
			}
		}
		if strings.TrimSpace(line.String()) != "" {
			if out.Len() > 0 {
				out.WriteByte('\n')
			}
			out.WriteString(line.String())
		}
	}
	return out.String()
}

func readPDFLiteralString(data []byte, start int) (string, int) {
	var buf bytes.Buffer
	depth := 0
	i := start
	for i < len(data) {
		ch := data[i]
		if ch == '(' {
			if depth > 0 {
				buf.WriteByte('(')
			}
			depth++
			i++
			continue
		}
		if ch == ')' {
			depth--
			i++
			if depth <= 0 {
				break
			}
			buf.WriteByte(')')
			continue
		}
		if ch == '\\' && i+1 < len(data) {
			next := data[i+1]
			switch next {
			case 'n':
				buf.WriteByte('\n')
				i += 2
			case 'r':
				buf.WriteByte('\r')
				i += 2
			case 't':
				buf.WriteByte('\t')
				i += 2
			case 'b':
				buf.WriteByte('\b')
				i += 2
			case 'f':
				buf.WriteByte('\f')
				i += 2
			case '(', ')', '\\':
				buf.WriteByte(next)
				i += 2
			case '\r':
				i += 2
				if i < len(data) && data[i] == '\n' {
					i++
				}
			case '\n':
				i += 2
			default:
				if next >= '0' && next <= '7' {
					end := i + 2
					for end < len(data) && end < i+4 && data[end] >= '0' && data[end] <= '7' {
						end++
					}
					if val, err := strconv.ParseInt(string(data[i+1:end]), 8, 32); err == nil {
						buf.WriteByte(byte(val))
					}
					i = end
				} else {
					buf.WriteByte(next)
					i += 2
				}
			}
			continue
		}
		buf.WriteByte(ch)
		i++
	}
	return decodePDFStringBytes(buf.Bytes()), i
}

func readPDFHexString(data []byte, start int) (string, int) {
	end := bytes.IndexByte(data[start+1:], '>')
	if end < 0 {
		return "", len(data)
	}
	hexPart := data[start+1 : start+1+end]
	var clean []byte
	for _, b := range hexPart {
		if (b >= '0' && b <= '9') || (b >= 'a' && b <= 'f') || (b >= 'A' && b <= 'F') {
			clean = append(clean, b)
		}
	}
	if len(clean)%2 == 1 {
		clean = append(clean, '0')
	}
	raw, err := hex.DecodeString(string(clean))
	if err != nil {
		return "", start + 2 + end
	}
	return decodePDFStringBytes(raw), start + 2 + end
}

func decodePDFStringBytes(raw []byte) string {
	if len(raw) >= 2 && raw[0] == 0xFE && raw[1] == 0xFF {
		// UTF-16BE with BOM
		body := raw[2:]
		u16 := make([]uint16, 0, len(body)/2)
		for i := 0; i+1 < len(body); i += 2 {
			u16 = append(u16, binary.BigEndian.Uint16(body[i:i+2]))
		}
		return string(utf16.Decode(u16))
	}
	if utf8.Valid(raw) {
		return string(raw)
	}
	// Fallback Latin-1 decode.
	var sb strings.Builder
	for _, b := range raw {
		sb.WriteRune(rune(b))
	}
	return sb.String()
}

func sanitizeExtractedText(s string) string {
	s = strings.ReplaceAll(s, "\x00", "")
	s = strings.ReplaceAll(s, "\r\n", "\n")
	s = strings.ReplaceAll(s, "\r", "\n")
	s = strings.ToValidUTF8(s, "")
	lines := strings.Split(s, "\n")
	cleaned := make([]string, 0, len(lines))
	blankRun := 0
	for _, line := range lines {
		t := strings.TrimRight(line, " \t")
		if strings.TrimSpace(t) == "" {
			blankRun++
			if blankRun <= 1 {
				cleaned = append(cleaned, "")
			}
			continue
		}
		blankRun = 0
		cleaned = append(cleaned, t)
	}
	return strings.TrimSpace(strings.Join(cleaned, "\n"))
}

func countReadableChars(s string) int {
	n := 0
	for _, r := range s {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || unicode.In(r, unicode.Han) {
			n++
		}
	}
	return n
}
