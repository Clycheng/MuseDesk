package driver

import (
	"context"
	"fmt"
	"os/exec"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const (
	cliVersionProbeTimeout = 5 * time.Second
	maxModelNameRunes      = 128
)

var probeCLIVersionFn = probeCLIVersionDefault

func probeCLIVersionDefault(ctx context.Context, bin string) (string, bool) {
	if strings.TrimSpace(bin) == "" {
		return "", false
	}
	pctx, cancel := context.WithTimeout(ctx, cliVersionProbeTimeout)
	defer cancel()
	out, err := exec.CommandContext(pctx, bin, "--version").CombinedOutput()
	if err != nil {
		return "", false
	}
	ver := strings.TrimSpace(string(out))
	if ver == "" {
		return "", false
	}
	return ver, true
}

// probeCLIVersion executes `bin --version` under a 5s deadline and returns true
// only when the binary exits cleanly (code 0) with non-empty version output.
// This prevents broken Windows shims or empty files from false-positive detection.
func probeCLIVersion(ctx context.Context, bin string) (string, bool) {
	return probeCLIVersionFn(ctx, bin)
}

// ValidateModelName validates an optional model override passed to a CLI or API engine.
// Empty input returns ("", nil) to fall back to the engine default model.
// Leading dashes, whitespace, quotes, and control characters are rejected to prevent CLI flag injection.
func ValidateModelName(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", nil
	}
	if utf8.RuneCountInString(s) > maxModelNameRunes {
		return "", fmt.Errorf("model name exceeds %d characters", maxModelNameRunes)
	}
	if strings.HasPrefix(s, "-") {
		return "", fmt.Errorf("model name must not start with '-'")
	}
	for _, r := range s {
		if unicode.IsSpace(r) || r < 0x20 || r == 0x7f || r == '"' || r == '\'' || r == '`' || r == '\\' {
			return "", fmt.Errorf("model name contains disallowed character")
		}
	}
	return s, nil
}
