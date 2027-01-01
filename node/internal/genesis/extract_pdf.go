package genesis

import (
	"bytes"
	"compress/zlib"
	"context"
	"io"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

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
