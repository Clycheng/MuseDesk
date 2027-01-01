//go:build !darwin && !linux

package procguard

// SampleNProc returns Supported=false on platforms without Unix RLIMIT_NPROC.
func SampleNProc() NProcSnapshot {
	return NProcSnapshot{Supported: false}
}
