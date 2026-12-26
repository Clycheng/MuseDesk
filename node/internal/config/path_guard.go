package config

import (
	"path/filepath"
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

// IsSensitiveDir returns true if cleanPath is inside or equal to a sensitive
// local directory such as .git, .ssh, .musedesk/data, or cloud credential stores.
func IsSensitiveDir(cleanPath string) bool {
	low := strings.TrimRight(strings.ToLower(filepath.ToSlash(cleanPath)), "/")
	for _, seg := range sensitiveDirSegments {
		if strings.HasSuffix(low, seg) || strings.Contains(low, seg+"/") {
			return true
		}
	}
	return false
}

// IsSensitiveFilename returns true if a file basename represents a credential,
// private key, env file, or local MuseDesk secret/database store.
func IsSensitiveFilename(base string) bool {
	low := strings.ToLower(strings.TrimSpace(base))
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
	ext := strings.ToLower(filepath.Ext(low))
	switch ext {
	case ".pem", ".key", ".p12", ".pfx", ".kdbx", ".jks":
		return true
	}
	return false
}

// IsSensitiveLocalPath returns true if cleanPath targets any sensitive file,
// secret store (including ~/.musedesk/engines.json), private key, or sensitive directory.
func IsSensitiveLocalPath(cleanPath string) bool {
	low := strings.TrimRight(strings.ToLower(filepath.ToSlash(cleanPath)), "/")
	if IsSensitiveFilename(filepath.Base(cleanPath)) {
		return true
	}
	if strings.HasSuffix(low, "/.musedesk/engines.json") {
		return true
	}
	return IsSensitiveDir(cleanPath)
}
