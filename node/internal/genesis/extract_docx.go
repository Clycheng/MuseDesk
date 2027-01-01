package genesis

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
	"sort"
	"strings"
)

func extractDocxText(path string) (string, error) {
	zr, err := zip.OpenReader(path)
	if err != nil {
		return "", err
	}
	defer func() { _ = zr.Close() }()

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
