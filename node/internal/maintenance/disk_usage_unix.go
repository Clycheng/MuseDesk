//go:build !windows

package maintenance

import (
	"os"
	"syscall"
)

func statDiskPartition(path string) (totalBytes, freeBytes int64, err error) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(path, &st); err != nil {
		return 0, 0, err
	}
	bsize := uint64(st.Bsize)
	total := st.Blocks * bsize
	free := st.Bavail * bsize
	return int64(total), int64(free), nil
}

// isFlockHeld probes whether another process currently holds an advisory flock on path.
// wt-gate.sh leaves lock files in /tmp after unlocking, so existence alone is NOT an active lock.
func isFlockHeld(path string) bool {
	f, err := os.OpenFile(path, os.O_RDWR, 0)
	if err != nil {
		return false
	}
	defer func() { _ = f.Close() }()
	if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		return true
	}
	_ = syscall.Flock(int(f.Fd()), syscall.LOCK_UN)
	return false
}
