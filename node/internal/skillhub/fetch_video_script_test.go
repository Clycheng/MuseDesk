package skillhub

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestShortVideoFetchPythonUnitTestsAndNoPersonalPaths(t *testing.T) {
	scriptPath := filepath.Join("official_skills", "short-video-fetch", "scripts", "fetch_video.py")
	raw, err := os.ReadFile(scriptPath)
	if err != nil {
		t.Fatalf("read %s: %v", scriptPath, err)
	}
	text := string(raw)
	if strings.Contains(text, "/Users/") {
		t.Fatalf("%s must not contain hardcoded personal paths", scriptPath)
	}
	if !strings.Contains(text, "def try_douyin_mobile_share(") {
		t.Fatalf("%s missing try_douyin_mobile_share()", scriptPath)
	}

	pyBin, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 not available in PATH")
	}
	testFile := filepath.Join("testdata", "test_fetch_video.py")
	cmd := exec.Command(pyBin, "-B", "-m", "unittest", "-v", testFile)
	cmd.Env = append(os.Environ(), "PYTHONDONTWRITEBYTECODE=1")
	out, runErr := cmd.CombinedOutput()
	if runErr != nil {
		t.Fatalf("python unit tests failed: %v\n%s", runErr, string(out))
	}
}
