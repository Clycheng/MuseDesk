//go:build windows

package orchestrator

import "net"

func listenLocalIPC(_ string) (net.Listener, string, string, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, "", "", err
	}
	return ln, "tcp", ln.Addr().String(), nil
}
