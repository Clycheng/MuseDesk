package driver

import (
	"strings"
	"testing"
)

func TestParseMacOSProxy(t *testing.T) {
	sample := `<dictionary> {
  HTTPEnable : 1
  HTTPPort : 7897
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 1
  HTTPSPort : 7897
  HTTPSProxy : 127.0.0.1
  SOCKSEnable : 1
  SOCKSPort : 7897
  SOCKSProxy : 127.0.0.1
}`
	got := strings.Join(parseMacOSProxy(sample), "\n")
	for _, want := range []string{
		"HTTP_PROXY=http://127.0.0.1:7897",
		"HTTPS_PROXY=http://127.0.0.1:7897",
		"ALL_PROXY=socks5://127.0.0.1:7897",
		"NO_PROXY=127.0.0.1,localhost,.local",
	} {
		if !strings.Contains(got, want) {
			t.Fatalf("expected %q in parsed proxy env, got:\n%s", want, got)
		}
	}

	disabled := `<dictionary> {
  HTTPEnable : 0
  HTTPSEnable : 0
  SOCKSEnable : 0
}`
	if res := parseMacOSProxy(disabled); len(res) != 0 {
		t.Fatalf("expected empty proxy env when disabled, got %v", res)
	}
}
