package driver

import (
	"fmt"
	"strings"
	"sync"
)

// formatInitialPrompt prepends SystemAppend and/or BootstrapCtx to the first user prompt
// for drivers that do not support a separate CLI system-prompt flag (e.g. Codex app-server,
// Antigravity ACP). When BootstrapCtx already embeds SystemAppend (such as normal chat
// sessions where BuildAntiAmnesiaContext includes the capability primer), SystemAppend is
// not duplicated.
func formatInitialPrompt(systemAppend, bootstrapCtx, text string) string {
	sys := strings.TrimSpace(systemAppend)
	boot := strings.TrimSpace(bootstrapCtx)
	if sys == "" && boot == "" {
		return text
	}
	if boot == "" {
		return "<system_instructions>\n" + sys + "\n</system_instructions>\n\n" + text
	}
	if sys == "" || strings.Contains(boot, sys) {
		return "<shared_context>\n" + boot + "\n</shared_context>\n\n" + text
	}
	return "<system_instructions>\n" + sys + "\n</system_instructions>\n\n<shared_context>\n" + boot + "\n</shared_context>\n\n" + text
}

// boundedTailBuffer is a concurrency-safe io.Writer that retains only the most recent
// maxBytes written (used to capture CLI stderr diagnostics without unbounded memory growth).
type boundedTailBuffer struct {
	mu       sync.Mutex
	maxBytes int
	buf      []byte
}

func newBoundedTailBuffer(maxBytes int) *boundedTailBuffer {
	if maxBytes <= 0 {
		maxBytes = 4096
	}
	return &boundedTailBuffer{maxBytes: maxBytes}
}

func (b *boundedTailBuffer) Write(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if len(p) >= b.maxBytes {
		b.buf = append(b.buf[:0], p[len(p)-b.maxBytes:]...)
		return len(p), nil
	}
	b.buf = append(b.buf, p...)
	if len(b.buf) > b.maxBytes {
		excess := len(b.buf) - b.maxBytes
		copy(b.buf, b.buf[excess:])
		b.buf = b.buf[:b.maxBytes]
	}
	return len(p), nil
}

// TailSummary returns a single-line compact summary of the captured stderr tail.
func (b *boundedTailBuffer) TailSummary(maxRunes int) string {
	if b == nil {
		return ""
	}
	b.mu.Lock()
	raw := string(b.buf)
	b.mu.Unlock()
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	// Pick the last non-empty lines and collapse whitespace for concise diagnostics.
	lines := strings.Split(raw, "\n")
	kept := make([]string, 0, 3)
	for i := len(lines) - 1; i >= 0 && len(kept) < 3; i-- {
		line := strings.TrimSpace(lines[i])
		if line != "" {
			kept = append(kept, line)
		}
	}
	for i, j := 0, len(kept)-1; i < j; i, j = i+1, j-1 {
		kept[i], kept[j] = kept[j], kept[i]
	}
	joined := strings.Join(kept, " | ")
	if maxRunes <= 0 {
		return joined
	}
	rs := []rune(joined)
	if len(rs) <= maxRunes {
		return joined
	}
	return string(rs[:maxRunes-1]) + "…"
}

func wrapStderrContext(err error, stderr *boundedTailBuffer) error {
	if err == nil || stderr == nil {
		return err
	}
	tail := stderr.TailSummary(240)
	if tail == "" {
		return err
	}
	return fmt.Errorf("%w (stderr: %s)", err, tail)
}
