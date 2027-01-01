//go:build linux

package procguard

import (
	"os"
	"path/filepath"
	"strconv"
	"syscall"

	"golang.org/x/sys/unix"
)

// SampleNProc reads soft RLIMIT_NPROC and counts /proc/<pid> entries owned by current UID
// without spawning any subprocess (safe even near process-table exhaustion).
func SampleNProc() NProcSnapshot {
	var rl unix.Rlimit
	if err := unix.Getrlimit(unix.RLIMIT_NPROC, &rl); err != nil || rl.Cur == 0 || rl.Cur == unix.RLIM_INFINITY {
		return NProcSnapshot{Supported: false}
	}
	entries, err := os.ReadDir("/proc")
	if err != nil {
		return NProcSnapshot{Limit: int(rl.Cur), Supported: false}
	}
	uid := uint32(os.Getuid())
	cur := 0
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		if _, convErr := strconv.Atoi(entry.Name()); convErr != nil {
			continue
		}
		fi, statErr := os.Stat(filepath.Join("/proc", entry.Name()))
		if statErr != nil {
			continue
		}
		if st, ok := fi.Sys().(*syscall.Stat_t); ok && st.Uid == uid {
			cur++
		}
	}
	lim := int(rl.Cur)
	return NProcSnapshot{
		Current:   cur,
		Limit:     lim,
		Ratio:     float64(cur) / float64(lim),
		Supported: true,
	}
}
