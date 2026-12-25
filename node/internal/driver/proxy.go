package driver

import (
	"context"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"time"
)

// BuildEngineEnv returns process env vars for spawning local AI engine CLIs
// (agy, codex, claude). If explicit HTTP_PROXY/HTTPS_PROXY vars are already set,
// they are preserved; otherwise on macOS it auto-reads `scutil --proxy` so users
// running Clash / FlClash / Surge system proxies never hit geo/location 400 errors.
func BuildEngineEnv() []string {
	env := os.Environ()
	if hasProxyEnv(env) || runtime.GOOS != "darwin" {
		return env
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "scutil", "--proxy").Output()
	if err != nil || len(out) == 0 {
		return env
	}
	extra := parseMacOSProxy(string(out))
	if len(extra) == 0 {
		return env
	}
	return append(env, extra...)
}

// BuildEngineEnvWithOverrides returns BuildEngineEnv() with per-account profile
// environment overrides (e.g. CLAUDE_CONFIG_DIR, CODEX_HOME, HOME) applied cleanly
// without duplicate keys so multiple accounts of the same engine run in strict isolation.
func BuildEngineEnvWithOverrides(overrides map[string]string) []string {
	base := BuildEngineEnv()
	if len(overrides) == 0 {
		return base
	}
	overrideKeys := make(map[string]bool, len(overrides))
	for k := range overrides {
		overrideKeys[k] = true
	}
	out := make([]string, 0, len(base)+len(overrides))
	for _, kv := range base {
		idx := strings.IndexByte(kv, '=')
		if idx > 0 && overrideKeys[kv[:idx]] {
			continue
		}
		out = append(out, kv)
	}
	for k, v := range overrides {
		if strings.TrimSpace(k) != "" && v != "" {
			out = append(out, k+"="+v)
		}
	}
	return out
}

func hasProxyEnv(env []string) bool {
	for _, kv := range env {
		idx := strings.IndexByte(kv, '=')
		if idx <= 0 {
			continue
		}
		k := strings.ToUpper(kv[:idx])
		v := strings.TrimSpace(kv[idx+1:])
		if v == "" {
			continue
		}
		if k == "HTTPS_PROXY" || k == "HTTP_PROXY" || k == "ALL_PROXY" {
			return true
		}
	}
	return false
}

func parseMacOSProxy(scutilOut string) []string {
	vals := map[string]string{}
	for _, line := range strings.Split(scutilOut, "\n") {
		parts := strings.SplitN(line, ":", 2)
		if len(parts) != 2 {
			continue
		}
		k := strings.TrimSpace(parts[0])
		v := strings.TrimSpace(parts[1])
		if k != "" && v != "" {
			vals[k] = v
		}
	}

	httpURL := ""
	if vals["HTTPEnable"] == "1" && vals["HTTPProxy"] != "" && vals["HTTPPort"] != "" {
		httpURL = "http://" + vals["HTTPProxy"] + ":" + vals["HTTPPort"]
	}
	httpsURL := ""
	if vals["HTTPSEnable"] == "1" && vals["HTTPSProxy"] != "" && vals["HTTPSPort"] != "" {
		httpsURL = "http://" + vals["HTTPSProxy"] + ":" + vals["HTTPSPort"]
	}
	socksURL := ""
	if vals["SOCKSEnable"] == "1" && vals["SOCKSProxy"] != "" && vals["SOCKSPort"] != "" {
		socksURL = "socks5://" + vals["SOCKSProxy"] + ":" + vals["SOCKSPort"]
	}
	if httpsURL == "" && httpURL != "" {
		httpsURL = httpURL
	}
	if httpURL == "" && httpsURL != "" {
		httpURL = httpsURL
	}
	if httpURL == "" && httpsURL == "" && socksURL == "" {
		return nil
	}

	var out []string
	if httpURL != "" {
		out = append(out, "HTTP_PROXY="+httpURL, "http_proxy="+httpURL)
	}
	if httpsURL != "" {
		out = append(out, "HTTPS_PROXY="+httpsURL, "https_proxy="+httpsURL)
	}
	if socksURL != "" {
		out = append(out, "ALL_PROXY="+socksURL, "all_proxy="+socksURL)
	} else if httpsURL != "" {
		out = append(out, "ALL_PROXY="+httpsURL, "all_proxy="+httpsURL)
	}
	noProxy := "127.0.0.1,localhost,.local"
	out = append(out, "NO_PROXY="+noProxy, "no_proxy="+noProxy)
	return out
}
