//go:build !linux && !darwin && !windows

package config

func readNativeMachineID() string {
	return ""
}
