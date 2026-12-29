package driver

import (
	"os"
	"reflect"
	"testing"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestBuildAgyACPArgs(t *testing.T) {
	t.Run("normal session omits isolated flags", func(t *testing.T) {
		got := buildAgyACPArgs(SessionOptions{})
		want := []string{"acp", "--disable-telemetry"}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("buildAgyACPArgs(normal) = %v, want %v", got, want)
		}
	})

	t.Run("isolated session places --no-server before acp and disables default customizations after acp", func(t *testing.T) {
		got := buildAgyACPArgs(SessionOptions{IsolatedServer: true})
		want := []string{"--no-server", "acp", "--disable-telemetry", "--include-default-customizations=false"}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("buildAgyACPArgs(isolated) = %v, want %v", got, want)
		}
	})

	t.Run("normal session with auto permission and extra dirs", func(t *testing.T) {
		got := buildAgyACPArgs(SessionOptions{
			Permission: protocol.PermissionAuto,
			ExtraDirs:  []string{"/tmp/a", "  ", "/tmp/b"},
		})
		want := []string{
			"acp",
			"--disable-telemetry",
			"--dangerously-skip-permissions",
			"--add-dir", "/tmp/a",
			"--add-dir", "/tmp/b",
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("buildAgyACPArgs(normal+opts) = %v, want %v", got, want)
		}
	})

	t.Run("isolated session with auto permission and extra dirs", func(t *testing.T) {
		got := buildAgyACPArgs(SessionOptions{
			IsolatedServer: true,
			Permission:     protocol.PermissionAuto,
			ExtraDirs:      []string{"/tmp/extra"},
		})
		want := []string{
			"--no-server",
			"acp",
			"--disable-telemetry",
			"--include-default-customizations=false",
			"--dangerously-skip-permissions",
			"--add-dir", "/tmp/extra",
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("buildAgyACPArgs(isolated+opts) = %v, want %v", got, want)
		}
	})
}

func TestAgySessionCloseRemovesIsolatedTempDir(t *testing.T) {
	tmpDir, err := os.MkdirTemp("", "musedesk-agy-iso-test-*")
	if err != nil {
		t.Fatalf("MkdirTemp failed: %v", err)
	}
	s := &agySession{
		isolatedTempDir: tmpDir,
		done:            make(chan struct{}),
	}
	if err := s.Close(); err != nil {
		t.Fatalf("Close failed: %v", err)
	}
	if _, statErr := os.Stat(tmpDir); !os.IsNotExist(statErr) {
		t.Fatalf("expected isolated temp dir %q to be removed, stat err=%v", tmpDir, statErr)
	}
	// Closing a second time must remain safe and idempotent.
	if err := s.Close(); err != nil {
		t.Fatalf("second Close failed: %v", err)
	}
}
