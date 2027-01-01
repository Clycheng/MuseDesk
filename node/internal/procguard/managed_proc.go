package procguard

import (
	"fmt"
	"io"
	"os"
	"os/exec"
	"sync"
	"time"
)

const (
	defaultTerminateGrace = 300 * time.Millisecond
	terminateWaitSafety   = 2 * time.Second
)

// StartOptions configures optional explicit OS pipes and termination grace period.
// Using explicit os.Pipe() descriptors guarantees that the independent cmd.Wait()
// reaper goroutine can reap the child PID immediately upon exit without prematurely
// closing parent read ends while buffered stdout/stderr output is still draining.
type StartOptions struct {
	WithStdin   bool
	WithStdout  bool
	WithStderr  bool
	GracePeriod time.Duration
}

// PipeSet holds parent-owned pipe ends created by Start.
type PipeSet struct {
	Stdin  io.WriteCloser
	Stdout io.ReadCloser
	Stderr io.ReadCloser
}

// ManagedProc wraps a started *exec.Cmd with mandatory process-group isolation
// and an independent background reaper goroutine that always calls cmd.Wait().
type ManagedProc struct {
	cmd      *exec.Cmd
	pid      int
	done     chan struct{}
	waitErr  error
	grace    time.Duration
	termOnce sync.Once
	platform platformHandle
}

// Start prepares process-group isolation, wires requested OS pipes, starts cmd,
// and immediately launches an independent reaper goroutine calling cmd.Wait().
func Start(cmd *exec.Cmd, opts ...StartOptions) (*ManagedProc, *PipeSet, error) {
	if cmd == nil {
		return nil, nil, fmt.Errorf("procguard: nil cmd")
	}
	var opt StartOptions
	if len(opts) > 0 {
		opt = opts[0]
	}
	grace := opt.GracePeriod
	if grace <= 0 {
		grace = defaultTerminateGrace
	}

	PrepareProcessGroup(cmd)

	var childEnds []io.Closer
	var parentEnds []io.Closer
	closeAll := func(list []io.Closer) {
		for _, c := range list {
			_ = c.Close()
		}
	}

	pipes := &PipeSet{}
	if opt.WithStdin {
		r, w, err := os.Pipe()
		if err != nil {
			return nil, nil, fmt.Errorf("procguard: stdin pipe: %w", err)
		}
		cmd.Stdin = r
		pipes.Stdin = w
		childEnds = append(childEnds, r)
		parentEnds = append(parentEnds, w)
	}
	if opt.WithStdout {
		r, w, err := os.Pipe()
		if err != nil {
			closeAll(childEnds)
			closeAll(parentEnds)
			return nil, nil, fmt.Errorf("procguard: stdout pipe: %w", err)
		}
		cmd.Stdout = w
		pipes.Stdout = r
		childEnds = append(childEnds, w)
		parentEnds = append(parentEnds, r)
	}
	if opt.WithStderr {
		r, w, err := os.Pipe()
		if err != nil {
			closeAll(childEnds)
			closeAll(parentEnds)
			return nil, nil, fmt.Errorf("procguard: stderr pipe: %w", err)
		}
		cmd.Stderr = w
		pipes.Stderr = r
		childEnds = append(childEnds, w)
		parentEnds = append(parentEnds, r)
	}

	if err := cmd.Start(); err != nil {
		closeAll(childEnds)
		closeAll(parentEnds)
		return nil, nil, err
	}
	// Close child-side pipe ends in parent immediately so EOF triggers cleanly when child tree exits.
	closeAll(childEnds)

	pid := 0
	if cmd.Process != nil {
		pid = cmd.Process.Pid
	}
	p := &ManagedProc{
		cmd:   cmd,
		pid:   pid,
		done:  make(chan struct{}),
		grace: grace,
	}
	p.attachPlatform()

	go func() {
		defer close(p.done)
		p.waitErr = cmd.Wait()
		p.releasePlatform()
	}()

	return p, pipes, nil
}

// PID returns the OS process ID of the started child (0 if nil).
func (p *ManagedProc) PID() int {
	if p == nil {
		return 0
	}
	return p.pid
}

// Cmd returns the underlying *exec.Cmd.
func (p *ManagedProc) Cmd() *exec.Cmd {
	if p == nil {
		return nil
	}
	return p.cmd
}

// Done returns a channel that is closed once the independent reaper's cmd.Wait() completes.
func (p *ManagedProc) Done() <-chan struct{} {
	if p == nil {
		ch := make(chan struct{})
		close(ch)
		return ch
	}
	return p.done
}

// Wait blocks until the independent reaper's cmd.Wait() completes and returns its error.
func (p *ManagedProc) Wait() error {
	if p == nil {
		return nil
	}
	<-p.done
	return p.waitErr
}

// Terminate gracefully signals the entire process tree (SIGTERM -> grace -> SIGKILL on Unix;
// Job Object + taskkill /T /F on Windows) and waits for reaping (bounded to prevent deadlock).
func (p *ManagedProc) Terminate() {
	if p == nil {
		return
	}
	p.termOnce.Do(func() {
		terminatePlatformTree(p.cmd, p.pid, p.done, p.grace, &p.platform)
	})
	select {
	case <-p.done:
	case <-time.After(terminateWaitSafety):
	}
}

// KillImmediate forcefully terminates the entire process tree without a SIGTERM grace window
// and waits for the reaper goroutine to finish.
func (p *ManagedProc) KillImmediate() {
	if p == nil {
		return
	}
	p.termOnce.Do(func() {
		killPlatformTreeImmediate(p.cmd, p.pid, &p.platform)
	})
	select {
	case <-p.done:
	case <-time.After(terminateWaitSafety):
	}
}
