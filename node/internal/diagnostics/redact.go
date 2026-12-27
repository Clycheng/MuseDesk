package diagnostics

import (
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"
)

const (
	RedactedMarker       = "[REDACTED]"
	MaxErrorMessageRunes = 240
)

var (
	secretSKRe        = regexp.MustCompile(`sk-[A-Za-z0-9_-]{8,}`)
	secretGoogleAPIRe = regexp.MustCompile(`AIza[0-9A-Za-z_-]{16,}`)
	secretGitHubRe    = regexp.MustCompile(`gh[pousr]_[A-Za-z0-9_]{12,}`)
	secretSlackRe     = regexp.MustCompile(`xox[baprs]-[A-Za-z0-9-]{10,}`)
	secretAWSRe       = regexp.MustCompile(`AKIA[0-9A-Z]{16}`)
	secretBearerRe    = regexp.MustCompile(`(?i)\bBearer\s+[A-Za-z0-9._~+/=-]{8,}`)
	secretKVRe        = regexp.MustCompile(`(?i)\b(api[_-]?key|access[_-]?token|device[_-]?token|auth[_-]?token|x-api-key|token|secret|password|passwd|private[_-]?key)\s*([:=])\s*("[^"]*"|'[^']*'|[^\s"',;}{]+)`)
	urlUserinfoRe     = regexp.MustCompile(`(?i)(https?|wss?)://([^/\s@]+)@`)

	unixUsersPathRe  = regexp.MustCompile(`/Users/[^/\s"'` + "`" + `,;}{)]+`)
	unixHomePathRe   = regexp.MustCompile(`/home/[^/\s"'` + "`" + `,;}{)]+`)
	winUsersBackRe   = regexp.MustCompile(`[A-Za-z]:\\Users\\[^\\\s"'` + "`" + `,;}{)]+`)
	winUsersSlashRe  = regexp.MustCompile(`[A-Za-z]:/Users/[^/\s"'` + "`" + `,;}{)]+`)
	winUsersJSONBack = regexp.MustCompile(`[A-Za-z]:\\\\Users\\\\[^\\\s"'` + "`" + `,;}{)]+`)
)

// SanitizeServerHost extracts ONLY the hostname from a raw server URL (no scheme, userinfo, path, query, or token).
func SanitizeServerHost(rawURL string) string {
	rawURL = strings.TrimSpace(rawURL)
	if rawURL == "" {
		return ""
	}
	if !strings.Contains(rawURL, "://") {
		rawURL = "https://" + rawURL
	}
	u, err := url.Parse(rawURL)
	if err != nil {
		return ""
	}
	host := strings.TrimSpace(u.Hostname())
	if host == "" {
		return ""
	}
	return host
}

// RedactText enforces the 5 redaction iron rules on arbitrary diagnostic text:
// 1. Redact API keys, Bearer tokens, cloud/VCS tokens, and key=value secret assignments.
// 2. Erase explicitly known runtime secrets (e.g., deviceToken, ipcToken).
// 3. Mask current user home directory & OS username path segments (/Users/<u >, /home/<u>, C:\Users\<u>).
// 4. Strip URL userinfo credentials.
func RedactText(input string, knownSecrets ...string) string {
	if input == "" {
		return ""
	}
	out := input

	// 1. Explicit known secrets first (exact substring wipe).
	for _, secret := range knownSecrets {
		s := strings.TrimSpace(secret)
		if len(s) >= 6 {
			out = strings.ReplaceAll(out, s, RedactedMarker)
		}
	}

	// 2. URL embedded credentials (https://user:pass@host).
	out = urlUserinfoRe.ReplaceAllString(out, `$1://`+RedactedMarker+`@`)

	// 3. Known credential regex families.
	out = secretSKRe.ReplaceAllString(out, RedactedMarker)
	out = secretGoogleAPIRe.ReplaceAllString(out, RedactedMarker)
	out = secretGitHubRe.ReplaceAllString(out, RedactedMarker)
	out = secretSlackRe.ReplaceAllString(out, RedactedMarker)
	out = secretAWSRe.ReplaceAllString(out, RedactedMarker)
	out = secretBearerRe.ReplaceAllString(out, "Bearer "+RedactedMarker)
	out = secretKVRe.ReplaceAllStringFunc(out, func(match string) string {
		parts := secretKVRe.FindStringSubmatch(match)
		if len(parts) < 4 {
			return RedactedMarker
		}
		key := parts[1]
		sep := parts[2]
		val := strings.TrimSpace(parts[3])
		// Keep benign status tokens intact (e.g. apiKeyStatus: "configured" or "none").
		unquoted := strings.Trim(val, `"'`)
		if unquoted == "" || unquoted == RedactedMarker || unquoted == "none" || unquoted == "configured" {
			return match
		}
		if strings.HasPrefix(val, `"`) && strings.HasSuffix(val, `"`) {
			return key + sep + `"` + RedactedMarker + `"`
		}
		if strings.HasPrefix(val, `'`) && strings.HasSuffix(val, `'`) {
			return key + sep + `'` + RedactedMarker + `'`
		}
		return key + sep + RedactedMarker
	})

	// 4. Local privacy paths: current user home dir + generic OS user paths.
	out = RedactPaths(out)
	return out
}

// RedactPaths replaces the current user's home directory and generic OS user home paths
// with ~ (or %USERPROFILE% on Windows-style paths) so no OS username ever leaks.
func RedactPaths(input string) string {
	if input == "" {
		return ""
	}
	out := input
	if home, err := os.UserHomeDir(); err == nil && strings.TrimSpace(home) != "" {
		cleanHome := filepath.Clean(home)
		out = strings.ReplaceAll(out, cleanHome, "~")
		slashHome := filepath.ToSlash(cleanHome)
		if slashHome != cleanHome {
			out = strings.ReplaceAll(out, slashHome, "~")
		}
		// Also handle JSON-escaped backslashes on Windows.
		escapedHome := strings.ReplaceAll(cleanHome, `\`, `\\`)
		if escapedHome != cleanHome {
			out = strings.ReplaceAll(out, escapedHome, `%USERPROFILE%`)
		}
	}
	out = unixUsersPathRe.ReplaceAllString(out, "~")
	out = unixHomePathRe.ReplaceAllString(out, "~")
	out = winUsersJSONBack.ReplaceAllString(out, `%USERPROFILE%`)
	out = winUsersBackRe.ReplaceAllString(out, `%USERPROFILE%`)
	out = winUsersSlashRe.ReplaceAllString(out, `%USERPROFILE%`)
	return out
}

// TruncateRunes trims a string to at most maxRunes UTF-8 runes, appending an ellipsis if truncated.
func TruncateRunes(s string, maxRunes int) string {
	s = strings.TrimSpace(s)
	if maxRunes <= 0 || utf8.RuneCountInString(s) <= maxRunes {
		return s
	}
	runes := []rune(s)
	if maxRunes == 1 {
		return string(runes[:1])
	}
	return string(runes[:maxRunes-1]) + "…"
}

// SanitizeErrorMessage applies all redaction rules, collapses newlines, and clamps to <= 240 runes.
func SanitizeErrorMessage(msg string, knownSecrets ...string) string {
	s := strings.ReplaceAll(msg, "\r\n", " ")
	s = strings.ReplaceAll(s, "\n", " ")
	s = strings.Join(strings.Fields(s), " ")
	s = RedactText(s, knownSecrets...)
	return TruncateRunes(s, MaxErrorMessageRunes)
}
