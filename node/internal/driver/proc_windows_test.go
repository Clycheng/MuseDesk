//go:build windows

package driver

func testProcessAliveAndForceKill(_ int) bool {
	return false
}
