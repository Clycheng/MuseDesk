package config

import (
	"fmt"
	"path"
	"runtime"
	"strings"
)

var sensitiveDirSegments = []string{
	"/.ssh",
	"/.aws",
	"/.gnupg",
	"/.kube",
	"/.musedesk/data",
	"/.git",
	"/keychains",
}

func isASCIIAlpha(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z')
}

func normalizeSlash(p string) string {
	return strings.ReplaceAll(strings.TrimSpace(p), "\\", "/")
}

func isWindowsDrivePrefix(slashed string) bool {
	return len(slashed) >= 2 && isASCIIAlpha(slashed[0]) && slashed[1] == ':'
}

func crossPlatformBase(p string) string {
	s := normalizeSlash(p)
	if s == "" {
		return ""
	}
	s = strings.TrimRight(s, "/")
	if s == "" {
		return "/"
	}
	if len(s) == 2 && isWindowsDrivePrefix(s) {
		return s
	}
	if idx := strings.LastIndexByte(s, '/'); idx >= 0 {
		return s[idx+1:]
	}
	return s
}

// IsWindowsReservedName returns true if name (ignoring trailing dots/spaces and
// any extension) matches a Windows DOS reserved device name such as CON, PRN,
// AUX, NUL, COM1-COM9, or LPT1-LPT9.
func IsWindowsReservedName(name string) bool {
	trimmed := strings.TrimRight(strings.TrimSpace(name), ". ")
	if trimmed == "" {
		return false
	}
	stem := trimmed
	if idx := strings.IndexByte(stem, '.'); idx >= 0 {
		stem = strings.TrimSpace(stem[:idx])
	}
	if stem == "" {
		return false
	}
	switch strings.ToUpper(stem) {
	case "CON", "PRN", "AUX", "NUL",
		"COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
		"LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9":
		return true
	default:
		return false
	}
}

// ValidateUnsafeWindowsPath rejects dangerous Windows path forms before any
// filesystem access: NUL bytes, UNC shares (\\server\share, //server/share,
// remote file://host/...), device/long-path prefixes (\\?\, \\.\), NTFS
// alternate data streams (non-drive colons), drive-relative paths (C:foo),
// and Windows reserved device names in any path segment.
func ValidateUnsafeWindowsPath(raw string) error {
	if strings.ContainsRune(raw, 0) {
		return fmt.Errorf("path contains NUL byte")
	}
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil
	}

	p := trimmed
	if strings.HasPrefix(strings.ToLower(p), "file://") {
		rest := p[len("file://"):]
		lowRest := strings.ToLower(rest)
		switch {
		case strings.HasPrefix(lowRest, "localhost/"):
			p = rest[len("localhost"):]
		case strings.HasPrefix(rest, "/"):
			p = rest
		case len(rest) >= 3 && isASCIIAlpha(rest[0]) && rest[1] == ':' && (rest[2] == '/' || rest[2] == '\\'):
			p = rest
		default:
			return fmt.Errorf("remote file:// UNC host path is blocked")
		}
		if len(p) >= 4 && p[0] == '/' && isASCIIAlpha(p[1]) && p[2] == ':' && (p[3] == '/' || p[3] == '\\') {
			p = p[1:]
		}
	}

	slashed := normalizeSlash(p)
	if strings.HasPrefix(slashed, "//") {
		return fmt.Errorf("UNC or device prefix path is blocked")
	}

	if isWindowsDrivePrefix(slashed) {
		if len(slashed) == 2 || slashed[2] != '/' {
			return fmt.Errorf("drive-relative Windows path is blocked")
		}
		if strings.Contains(slashed[2:], ":") {
			return fmt.Errorf("NTFS alternate data stream path is blocked")
		}
	} else if strings.Contains(slashed, ":") {
		return fmt.Errorf("colon / NTFS alternate data stream path is blocked")
	}

	parts := strings.Split(slashed, "/")
	for i, seg := range parts {
		if seg == "" {
			continue
		}
		if i == 0 && isWindowsDrivePrefix(seg) {
			continue
		}
		if IsWindowsReservedName(seg) {
			return fmt.Errorf("Windows reserved device name %q is blocked", seg)
		}
	}
	return nil
}

// IsFilesystemRoot returns true if p represents Unix "/" or a Windows drive root
// such as "C:\", "D:/", or "C:".
func IsFilesystemRoot(p string) bool {
	slashed := normalizeSlash(p)
	if slashed == "" {
		return false
	}
	if slashed == "/" {
		return true
	}
	trimmed := strings.TrimRight(slashed, "/")
	if trimmed == "" {
		return true
	}
	return len(trimmed) == 2 && isWindowsDrivePrefix(trimmed)
}

// IsWithinRootCrossPlatform reports whether target is equal to or strictly inside
// root, normalizing slashes and Windows drive-letter/path casing across all host
// operating systems while rejecting unsafe paths, prefix spoofing (C:\work2 vs
// C:\work), and cross-drive escapes (D:\work vs C:\work).
func IsWithinRootCrossPlatform(target, root string) bool {
	if strings.TrimSpace(target) == "" || strings.TrimSpace(root) == "" {
		return false
	}
	if ValidateUnsafeWindowsPath(target) != nil || ValidateUnsafeWindowsPath(root) != nil {
		return false
	}
	ts := normalizeSlash(target)
	rs := normalizeSlash(root)
	tDrive := isWindowsDrivePrefix(ts)
	rDrive := isWindowsDrivePrefix(rs)

	if tDrive || rDrive {
		if !tDrive || !rDrive || len(ts) < 3 || ts[2] != '/' || len(rs) < 3 || rs[2] != '/' {
			return false
		}
		if strings.ToLower(ts[:1]) != strings.ToLower(rs[:1]) {
			return false
		}
		tRest := strings.ToLower(path.Clean(ts[2:]))
		rRest := strings.ToLower(path.Clean(rs[2:]))
		if rRest == "/" {
			return strings.HasPrefix(tRest, "/")
		}
		return tRest == rRest || strings.HasPrefix(tRest, rRest+"/")
	}

	if !strings.HasPrefix(ts, "/") || !strings.HasPrefix(rs, "/") {
		return false
	}
	tClean := path.Clean(ts)
	rClean := path.Clean(rs)
	if runtime.GOOS == "windows" {
		tClean = strings.ToLower(tClean)
		rClean = strings.ToLower(rClean)
	}
	if rClean == "/" {
		return strings.HasPrefix(tClean, "/")
	}
	return tClean == rClean || strings.HasPrefix(tClean, rClean+"/")
}

// IsSensitiveDir returns true if cleanPath is inside or equal to a sensitive
// local directory such as .git, .ssh, .musedesk/data, or cloud credential stores.
func IsSensitiveDir(cleanPath string) bool {
	slashed := strings.TrimRight(strings.ToLower(normalizeSlash(cleanPath)), "/")
	if slashed == "" {
		return false
	}
	parts := strings.Split(slashed, "/")
	for i, seg := range parts {
		if i == 0 && isWindowsDrivePrefix(seg) {
			continue
		}
		parts[i] = strings.TrimRight(strings.TrimSpace(seg), ". ")
	}
	norm := strings.Join(parts, "/")
	for _, seg := range sensitiveDirSegments {
		if strings.HasSuffix(norm, seg) || strings.Contains(norm, seg+"/") {
			return true
		}
	}
	return false
}

// IsSensitiveFilename returns true if a file basename represents a credential,
// private key, env file, local MuseDesk secret/database store, or Windows
// reserved device name (stripping trailing dots/spaces to prevent Windows
// normalization bypasses).
func IsSensitiveFilename(base string) bool {
	if IsWindowsReservedName(base) {
		return true
	}
	low := strings.ToLower(strings.TrimRight(strings.TrimSpace(base), ". "))
	if low == "" {
		return false
	}
	if low == ".env" || strings.HasPrefix(low, ".env.") || strings.HasSuffix(low, ".env") {
		return true
	}
	switch low {
	case "engines.json", "node.json", "channels.json", "credentials.json",
		"node-ipc.json", "node-ipc.sock",
		"node.db", "node.db-wal", "node.db-shm",
		".netrc", ".npmrc", ".pypirc",
		"id_rsa", "id_ed25519", "id_ecdsa", "id_dsa",
		"authorized_keys", "known_hosts", ".git":
		return true
	}
	ext := strings.ToLower(path.Ext(low))
	switch ext {
	case ".pem", ".key", ".p12", ".pfx", ".kdbx", ".jks":
		return true
	}
	return false
}

// IsSensitiveLocalPath returns true if cleanPath targets any sensitive file,
// secret store (including ~/.musedesk/engines.json), private key, or sensitive directory.
func IsSensitiveLocalPath(cleanPath string) bool {
	if IsSensitiveFilename(crossPlatformBase(cleanPath)) {
		return true
	}
	low := strings.TrimRight(strings.ToLower(normalizeSlash(cleanPath)), "/")
	if strings.HasSuffix(low, "/.musedesk/engines.json") {
		return true
	}
	return IsSensitiveDir(cleanPath)
}

func extractOSUserHome(raw string) (kind string, drive string, user string, isRootOnly bool, ok bool) {
	s := normalizeSlash(raw)
	if s == "" {
		return "", "", "", false, false
	}
	if isWindowsDrivePrefix(s) {
		if len(s) < 3 || s[2] != '/' {
			return "", "", "", false, false
		}
		drv := strings.ToLower(s[:1])
		cleanRest := path.Clean("/" + strings.TrimPrefix(s[2:], "/"))
		trimmed := strings.TrimPrefix(cleanRest, "/")
		if trimmed == "" {
			return "", "", "", false, false
		}
		parts := strings.Split(trimmed, "/")
		if !strings.EqualFold(parts[0], "users") {
			return "", "", "", false, false
		}
		if len(parts) == 1 || strings.TrimSpace(parts[1]) == "" {
			return "win", drv, "", true, true
		}
		return "win", drv, parts[1], false, true
	}
	if !strings.HasPrefix(s, "/") {
		return "", "", "", false, false
	}
	clean := path.Clean(s)
	trimmed := strings.TrimPrefix(clean, "/")
	if trimmed == "" {
		return "", "", "", false, false
	}
	parts := strings.Split(trimmed, "/")
	switch {
	case strings.EqualFold(parts[0], "users"):
		if len(parts) == 1 || strings.TrimSpace(parts[1]) == "" {
			return "darwin", "", "", true, true
		}
		return "darwin", "", parts[1], false, true
	case parts[0] == "home":
		if len(parts) == 1 || strings.TrimSpace(parts[1]) == "" {
			return "linux", "", "", true, true
		}
		return "linux", "", parts[1], false, true
	default:
		return "", "", "", false, false
	}
}

// IsOtherOSUserHome returns true when targetPath lies inside another OS user's
// home directory (e.g. /Users/<other>, /home/<other>, or C:/Users/<other>) or
// directly targets the shared user root (/Users, /home, C:/Users) relative to currentHome.
func IsOtherOSUserHome(targetPath, currentHome string) bool {
	tKind, tDrive, tUser, tRootOnly, tOK := extractOSUserHome(targetPath)
	if !tOK {
		return false
	}
	if tRootOnly {
		return true
	}
	cKind, cDrive, cUser, cRootOnly, cOK := extractOSUserHome(currentHome)
	if !cOK || cRootOnly {
		return true
	}
	if tKind != cKind {
		return true
	}
	if tKind == "win" && tDrive != cDrive {
		return true
	}
	return !strings.EqualFold(tUser, cUser)
}
