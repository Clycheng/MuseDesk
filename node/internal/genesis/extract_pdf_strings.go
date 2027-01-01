package genesis

import (
	"bytes"
	"encoding/binary"
	"encoding/hex"
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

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
			i = readPDFLiteralEscape(data, i, &buf)
			continue
		}
		buf.WriteByte(ch)
		i++
	}
	return decodePDFStringBytes(buf.Bytes()), i
}

func readPDFLiteralEscape(data []byte, i int, buf *bytes.Buffer) int {
	next := data[i+1]
	switch next {
	case 'n':
		buf.WriteByte('\n')
		return i + 2
	case 'r':
		buf.WriteByte('\r')
		return i + 2
	case 't':
		buf.WriteByte('\t')
		return i + 2
	case 'b':
		buf.WriteByte('\b')
		return i + 2
	case 'f':
		buf.WriteByte('\f')
		return i + 2
	case '(', ')', '\\':
		buf.WriteByte(next)
		return i + 2
	case '\r':
		nextIdx := i + 2
		if nextIdx < len(data) && data[nextIdx] == '\n' {
			nextIdx++
		}
		return nextIdx
	case '\n':
		return i + 2
	default:
		if next >= '0' && next <= '7' {
			end := i + 2
			for end < len(data) && end < i+4 && data[end] >= '0' && data[end] <= '7' {
				end++
			}
			if val, err := strconv.ParseInt(string(data[i+1:end]), 8, 32); err == nil {
				buf.WriteByte(byte(val))
			}
			return end
		}
		buf.WriteByte(next)
		return i + 2
	}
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
