package driver

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func (s *pluginCLISession) streamPlainStdout(r io.Reader, turnID string, engineID protocol.EngineID, emitted *atomic.Bool) {
	buf := make([]byte, 4096)
	var pending []byte
	flushChunk := func(rawBytes []byte) {
		if len(rawBytes) == 0 {
			return
		}
		chunk := config.SanitizeSecret(stripANSI(string(rawBytes)), s.secrets...)
		if chunk == "" {
			return
		}
		emitted.Store(true)
		s.emit(protocol.AgentEvent{Kind: "message.delta", TurnID: turnID, Engine: engineID, Delta: chunk})
	}

	for {
		n, err := r.Read(buf)
		if n > 0 {
			pending = append(pending, buf[:n]...)
			safeLen := safePlainStreamPrefixLen(pending)
			if safeLen > 0 {
				flushChunk(pending[:safeLen])
				pending = append(pending[:0], pending[safeLen:]...)
			}
		}
		if err != nil {
			if len(pending) > 0 {
				flushChunk(pending)
			}
			return
		}
	}
}

// safePlainStreamPrefixLen finds the longest safe prefix ending on a complete UTF-8 rune
// boundary and NOT inside a partial ANSI escape sequence (CSI/OSC) split across reads.
func safePlainStreamPrefixLen(b []byte) int {
	limit := validUTF8PrefixLen(b)
	if limit == 0 {
		return 0
	}
	const maxIncompleteANSI = 64
	searchStart := limit - maxIncompleteANSI
	if searchStart < 0 {
		searchStart = 0
	}
	escIdx := bytes.LastIndexByte(b[searchStart:limit], 0x1b)
	if escIdx < 0 {
		return limit
	}
	absEsc := searchStart + escIdx
	if isIncompleteANSISequence(b[absEsc:limit]) {
		return absEsc
	}
	return limit
}

func isIncompleteANSISequence(tail []byte) bool {
	if len(tail) == 0 || tail[0] != 0x1b {
		return false
	}
	if len(tail) == 1 {
		return true
	}
	switch tail[1] {
	case '[':
		for i := 2; i < len(tail); i++ {
			if tail[i] >= 0x40 && tail[i] <= 0x7e {
				return false
			}
		}
		return true
	case ']':
		for i := 2; i < len(tail); i++ {
			if tail[i] == 0x07 || (tail[i] == 0x1b && i+1 < len(tail) && tail[i+1] == '\\') {
				return false
			}
		}
		return true
	default:
		return false
	}
}

// validUTF8PrefixLen returns the longest prefix length ending on a complete UTF-8 rune boundary.
func validUTF8PrefixLen(b []byte) int {
	n := len(b)
	if n == 0 {
		return 0
	}
	checkStart := n - 3
	if checkStart < 0 {
		checkStart = 0
	}
	for i := n - 1; i >= checkStart; i-- {
		if utf8.RuneStart(b[i]) {
			if utf8.FullRune(b[i:]) {
				return n
			}
			return i
		}
	}
	return n
}

func (s *pluginCLISession) streamJSONLStdout(r io.Reader, turnID string, engineID protocol.EngineID, emitted *atomic.Bool, errMu *sync.Mutex, errMsg *string) {
	br := bufio.NewReaderSize(r, 64*1024)
	for {
		line, err := readLineBounded(br, pluginJSONLMaxLine)
		if len(line) > 0 {
			s.handleJSONLLine(line, turnID, engineID, emitted, errMu, errMsg)
		}
		if err != nil {
			return
		}
	}
}

func readLineBounded(br *bufio.Reader, maxBytes int) (string, error) {
	var out bytes.Buffer
	for {
		frag, isPrefix, err := br.ReadLine()
		if len(frag) > 0 && out.Len() < maxBytes {
			rem := maxBytes - out.Len()
			if len(frag) > rem {
				_, _ = out.Write(frag[:rem])
			} else {
				_, _ = out.Write(frag)
			}
		}
		if err != nil || !isPrefix {
			return out.String(), err
		}
	}
}

func extractJSONLErrorMessage(obj map[string]any) string {
	for _, path := range []string{"message", "error.message", "error"} {
		if msg := extractJSONLStringByPath(obj, path); msg != "" {
			return msg
		}
	}
	return ""
}

func (s *pluginCLISession) handleJSONLLine(line string, turnID string, engineID protocol.EngineID, emitted *atomic.Bool, errMu *sync.Mutex, errMsg *string) {
	trimmed := strings.TrimSpace(line)
	if trimmed == "" {
		return
	}

	var obj map[string]any
	if err := json.Unmarshal([]byte(trimmed), &obj); err != nil || obj == nil {
		clean := config.SanitizeSecret(stripANSI(line), s.secrets...)
		if strings.TrimSpace(clean) != "" {
			emitted.Store(true)
			s.emit(protocol.AgentEvent{Kind: "message.delta", TurnID: turnID, Engine: engineID, Delta: clean + "\n"})
		}
		return
	}

	if sid := extractJSONLSessionID(obj); sid != "" {
		s.mu.Lock()
		s.nativeID = sid
		s.mu.Unlock()
	}

	if typ, _ := obj["type"].(string); strings.EqualFold(typ, "error") {
		if msg := extractJSONLErrorMessage(obj); msg != "" {
			errMu.Lock()
			*errMsg = msg
			errMu.Unlock()
		}
	}

	var delta string
	if s.cfg.JSONLTextField != "" {
		delta = extractJSONLStringByPath(obj, s.cfg.JSONLTextField)
	} else {
		delta = extractJSONLDefaultText(obj)
	}
	if delta == "" {
		return
	}
	delta = config.SanitizeSecret(stripANSI(delta), s.secrets...)
	if delta == "" {
		return
	}
	emitted.Store(true)
	s.emit(protocol.AgentEvent{Kind: "message.delta", TurnID: turnID, Engine: engineID, Delta: delta})
}

func extractJSONLSessionID(obj map[string]any) string {
	for _, path := range []string{
		"session_id", "sessionId", "thread_id", "conversation_id",
		"data.session_id", "data.sessionId", "data.thread_id", "data.conversation_id",
	} {
		if val := strings.TrimSpace(extractJSONLStringByPath(obj, path)); val != "" && len(val) <= 128 {
			return val
		}
	}
	return ""
}

func extractJSONLDefaultText(obj map[string]any) string {
	for _, path := range []string{"delta", "delta.text", "delta.content", "text", "content", "message.content", "result"} {
		if val := extractJSONLStringByPath(obj, path); val != "" {
			return val
		}
	}
	return ""
}

func extractJSONLStringByPath(root any, path string) string {
	parts := strings.Split(strings.TrimSpace(path), ".")
	cur := root
	for _, p := range parts {
		if p == "" {
			return ""
		}
		switch node := cur.(type) {
		case map[string]any:
			next, ok := node[p]
			if !ok {
				return ""
			}
			cur = next
		case []any:
			idx, err := strconv.Atoi(p)
			if err != nil || idx < 0 || idx >= len(node) {
				return ""
			}
			cur = node[idx]
		default:
			return ""
		}
	}
	return extractTextValue(cur)
}

func extractTextValue(val any) string {
	switch v := val.(type) {
	case string:
		return v
	case []any:
		var sb strings.Builder
		for _, item := range v {
			m, ok := item.(map[string]any)
			if !ok {
				continue
			}
			if typ, _ := m["type"].(string); typ == "" || typ == "text" || typ == "output_text" {
				if t, ok := m["text"].(string); ok {
					sb.WriteString(t)
				}
			}
		}
		return sb.String()
	default:
		return ""
	}
}
