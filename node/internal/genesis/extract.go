package genesis

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"unicode"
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
	defer func() { _ = f.Close() }()
	raw, err := io.ReadAll(io.LimitReader(f, MaxSingleFileBytes))
	if err != nil {
		return "", err
	}
	raw = bytes.TrimPrefix(raw, []byte{0xEF, 0xBB, 0xBF})
	return string(raw), nil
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
