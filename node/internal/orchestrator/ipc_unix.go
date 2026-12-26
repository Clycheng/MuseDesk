//go:build !windows

package orchestrator

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"net"
	"os"
	"path/filepath"
)

func listenLocalIPC(dataDir string) (net.Listener, string, string, error) {
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return nil, "", "", err
	}
	sockPath := filepath.Join(dataDir, "node-ipc.sock")
	// macOS / BSD sun_path limit is 104 bytes; fall back to a short private /tmp socket
	// when dataDir is deeply nested (e.g. Go test TempDir paths).
	if len(sockPath) > 95 {
		var rnd [8]byte
		_, _ = rand.Read(rnd[:])
		sockPath = filepath.Join("/tmp", fmt.Sprintf("md-ipc-%s.sock", hex.EncodeToString(rnd[:])))
	}
	_ = os.Remove(sockPath)
	ln, err := net.Listen("unix", sockPath)
	if err != nil {
		return nil, "", "", err
	}
	if err := os.Chmod(sockPath, 0o600); err != nil {
		_ = ln.Close()
		_ = os.Remove(sockPath)
		return nil, "", "", err
	}
	return ln, "unix", sockPath, nil
}
