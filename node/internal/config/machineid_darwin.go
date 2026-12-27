//go:build darwin

package config

import (
	"context"
	"os/exec"
	"time"
)

func readNativeMachineID() string {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "/usr/sbin/ioreg", "-rd1", "-c", "IOPlatformExpertDevice").Output()
	if err != nil {
		return ""
	}
	return parseDarwinIOPlatformUUID(string(out))
}
