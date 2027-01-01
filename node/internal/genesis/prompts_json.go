package genesis

import (
	"encoding/json"
	"fmt"
	"strings"
)

// extractJSONObject locates the best valid JSON object from a model response.
// It handles bare JSON, markdown fenced blocks (including JSON strings that
// contain embedded triple-backtick blocks or braces), surrounding prose, and
// multiple JSON objects (preferring the largest valid object in bytes).
func extractJSONObject(raw string) ([]byte, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return nil, fmt.Errorf("empty model response")
	}
	if s[0] == '{' {
		if b := []byte(s); json.Valid(b) {
			return b, nil
		}
	}

	seen := make(map[string]struct{})
	var best []byte
	addCandidate := func(cand []byte) {
		if len(cand) == 0 || cand[0] != '{' || !json.Valid(cand) {
			return
		}
		key := string(cand)
		if _, exists := seen[key]; exists {
			return
		}
		seen[key] = struct{}{}
		if len(cand) > len(best) {
			best = cand
		}
	}

	for _, block := range extractFencedBlocks(s) {
		trimmed := strings.TrimSpace(block)
		if strings.HasPrefix(trimmed, "{") && json.Valid([]byte(trimmed)) {
			addCandidate([]byte(trimmed))
			continue
		}
		cands, _, _ := scanBalancedJSONObjects(block)
		for _, c := range cands {
			addCandidate(c)
		}
	}

	cands, sawOpen, sawInvalid := scanBalancedJSONObjects(s)
	for _, c := range cands {
		addCandidate(c)
	}
	if len(best) > 0 {
		return best, nil
	}
	if !sawOpen {
		return nil, fmt.Errorf("no JSON object found in response")
	}
	if sawInvalid {
		return nil, fmt.Errorf("extracted block is not valid JSON")
	}
	return nil, fmt.Errorf("unterminated JSON object in response")
}

// extractFencedBlocks returns bodies of cleanly paired markdown ``` ... ``` blocks.
// Closing fences must occupy their own line so inline triple-backticks inside
// single-line JSON string literals never truncate a fenced JSON block.
func extractFencedBlocks(s string) []string {
	lines := strings.Split(s, "\n")
	var blocks []string
	inFence := false
	var buf []string
	for _, line := range lines {
		trimmed := strings.TrimSpace(strings.TrimSuffix(line, "\r"))
		if !inFence {
			if strings.HasPrefix(trimmed, "```") {
				inFence = true
				buf = buf[:0]
			}
			continue
		}
		if trimmed == "```" {
			blocks = append(blocks, strings.Join(buf, "\n"))
			inFence = false
			buf = buf[:0]
			continue
		}
		buf = append(buf, line)
	}
	return blocks
}

// scanBalancedJSONObjects scans s for valid top-level balanced {...} JSON objects,
// accurately tracking JSON string literals and backslash escapes.
func scanBalancedJSONObjects(s string) (valid [][]byte, sawOpen bool, sawInvalid bool) {
	lastClose := strings.LastIndexByte(s, '}')
	for i := 0; i < len(s); i++ {
		if s[i] != '{' {
			continue
		}
		sawOpen = true
		if lastClose < i {
			break
		}
		end, closed := findBalancedObjectEnd(s, i)
		if !closed {
			continue
		}
		candidate := []byte(s[i : end+1])
		if json.Valid(candidate) {
			valid = append(valid, candidate)
			i = end
		} else {
			sawInvalid = true
		}
	}
	return valid, sawOpen, sawInvalid
}

// findBalancedObjectEnd finds the closing '}' index matching s[start] == '{'.
func findBalancedObjectEnd(s string, start int) (int, bool) {
	depth := 0
	inStr := false
	escaped := false
	for i := start; i < len(s); i++ {
		ch := s[i]
		if inStr {
			if escaped {
				escaped = false
				continue
			}
			if ch == '\\' {
				escaped = true
				continue
			}
			if ch == '"' {
				inStr = false
			}
			continue
		}
		switch ch {
		case '"':
			inStr = true
		case '{':
			depth++
		case '}':
			depth--
			if depth == 0 {
				return i, true
			}
		}
	}
	return -1, false
}
