//go:build darwin

package procguard

import (
	"os"

	"golang.org/x/sys/unix"
)

// SampleNProc reads soft RLIMIT_NPROC and current UID process count via macOS sysctl
// without spawning any subprocess (safe even near process-table exhaustion).
func SampleNProc() NProcSnapshot {
	var rl unix.Rlimit
	if err := unix.Getrlimit(unix.RLIMIT_NPROC, &rl); err != nil || rl.Cur == 0 || rl.Cur == unix.RLIM_INFINITY {
		return NProcSnapshot{Supported: false}
	}
	procs, err := unix.SysctlKinfoProcSlice("kern.proc.uid", os.Getuid())
	if err != nil {
		return NProcSnapshot{Limit: int(rl.Cur), Supported: false}
	}
	cur := len(procs)
	lim := int(rl.Cur)
	return NProcSnapshot{
		Current:   cur,
		Limit:     lim,
		Ratio:     float64(cur) / float64(lim),
		Supported: true,
	}
}
