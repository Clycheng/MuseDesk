package driver

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/musedesk/musedesk/node/internal/config"
	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestBuildClaudeCompatEnvIsolationAndHostKeyStrip(t *testing.T) {
	t.Setenv("ANTHROPIC_API_KEY", "sk-ant-host-native-should-be-stripped")
	t.Setenv("MY_DEEPSEEK_KEY", "sk-deepseek-resolved-123456")

	cfg := config.CustomEngineConfig{
		ID:          "cc-deepseek",
		DisplayName: "DeepSeek CC",
		Kind:        protocol.EngineKindClaudeCompat,
		Provider:    "deepseek_cc",
		BaseURL:     "https://api.deepseek.com/anthropic/",
		Model:       "deepseek-chat",
		APIKey:      "$MY_DEEPSEEK_KEY",
		Enabled:     true,
	}

	overrides, secrets, missing := buildClaudeCompatEnv(cfg, map[string]string{
		"GIT_AUTHOR_NAME": "Clycheng",
	})
	if missing != "" {
		t.Fatalf("expected no missing env var, got %q", missing)
	}
	if overrides["GIT_AUTHOR_NAME"] != "Clycheng" {
		t.Fatalf("expected caller override preserved, got %+v", overrides)
	}
	if overrides["ANTHROPIC_BASE_URL"] != "https://api.deepseek.com/anthropic" ||
		overrides["ANTHROPIC_AUTH_TOKEN"] != "sk-deepseek-resolved-123456" ||
		overrides["ANTHROPIC_API_KEY"] != "" ||
		overrides["ANTHROPIC_MODEL"] != "deepseek-chat" ||
		overrides["ANTHROPIC_DEFAULT_SONNET_MODEL"] != "deepseek-chat" ||
		overrides["ANTHROPIC_DEFAULT_HAIKU_MODEL"] != "deepseek-chat" ||
		overrides["ANTHROPIC_SMALL_FAST_MODEL"] != "deepseek-chat" ||
		overrides["CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC"] != "1" {
		t.Fatalf("unexpected overrides: %+v", overrides)
	}
	if len(secrets) == 0 {
		t.Fatalf("expected resolved secret in redact list")
	}

	finalEnv := BuildEngineEnvWithOverrides(overrides)
	hasAuthToken := false
	for _, kv := range finalEnv {
		if strings.HasPrefix(kv, "ANTHROPIC_API_KEY=") {
			t.Fatalf("SECURITY VIOLATION: host ANTHROPIC_API_KEY leaked into subprocess env: %q", kv)
		}
		if kv == "ANTHROPIC_AUTH_TOKEN=sk-deepseek-resolved-123456" {
			hasAuthToken = true
		}
	}
	if !hasAuthToken {
		t.Fatalf("expected ANTHROPIC_AUTH_TOKEN in final subprocess env")
	}
}

func TestClaudeCompatDetectWithoutAnthropicOAuthAndZeroHomeTouch(t *testing.T) {
	fakeHome := t.TempDir()
	t.Setenv("HOME", fakeHome)

	origFind := findClaudeBinForCompat
	origVer := probeClaudeVersionForCompat
	findClaudeBinForCompat = func() string { return "/usr/local/bin/claude" }
	probeClaudeVersionForCompat = func(_ context.Context, _ string) string { return "1.0.99 (Claude Code)" }
	t.Cleanup(func() {
		findClaudeBinForCompat = origFind
		probeClaudeVersionForCompat = origVer
	})

	drv := NewClaudeCompatDriver(config.CustomEngineConfig{
		ID:            "cc-kimi",
		DisplayName:   "Kimi CC",
		Kind:          protocol.EngineKindClaudeCompat,
		Provider:      "kimi_cc",
		BaseURL:       "https://api.moonshot.cn/anthropic",
		Model:         "kimi-k2-turbo-preview",
		APIKey:        "sk-kimi-secret-abcdef12",
		ContextWindow: 256000,
		Enabled:       true,
	})
	st, err := drv.Detect(context.Background())
	if err != nil {
		t.Fatalf("Detect error: %v", err)
	}
	if !st.Installed || !st.LoggedIn || st.Kind != protocol.EngineKindClaudeCompat || st.Engine != "cc-kimi" {
		t.Fatalf("expected installed+ready claude_compat status without OAuth, got %+v", st)
	}
	if st.Version == nil || *st.Version != "1.0.99 (Claude Code)" {
		t.Fatalf("expected version populated, got %+v", st.Version)
	}
	if _, err := os.Stat(filepath.Join(fakeHome, ".claude")); !os.IsNotExist(err) {
		t.Fatalf("Detect must NEVER create or touch ~/.claude")
	}
}

func TestClaudeSessionEngineIDOverrideAndSecretRedaction(t *testing.T) {
	inR, inW := io.Pipe()
	outR, outW := io.Pipe()
	defer func() {
		_ = inR.Close()
		_ = inW.Close()
		_ = outR.Close()
		_ = outW.Close()
	}()

	secret := "sk-compat-top-secret-987654321"
	nativeDrv := NewClaudeDriver()
	sess := NewClaudePipeSession(nativeDrv, inW, outR, SessionOptions{
		EngineIDOverride: protocol.EngineID("cc-deepseek"),
		RedactSecrets:    []string{secret},
	})
	defer func() { _ = sess.Close() }()

	// Drain stdin and emit an error result containing the raw secret.
	go func() {
		buf := make([]byte, 4096)
		_, _ = inR.Read(buf)
		line, _ := json.Marshal(map[string]any{
			"type":     "result",
			"is_error": true,
			"result":   "upstream auth failed for token " + secret + " and Bearer " + secret,
		})
		_, _ = outW.Write(append(line, '\n'))
	}()

	if err := sess.SendPrompt(context.Background(), "hello"); err != nil {
		t.Fatalf("SendPrompt: %v", err)
	}

	var startedEv, errEv, doneEv protocol.AgentEvent
	timeout := time.After(3 * time.Second)
	for doneEv.Kind == "" {
		select {
		case ev := <-sess.Events():
			switch ev.Kind {
			case "turn.started":
				startedEv = ev
			case "error":
				errEv = ev
			case "turn.completed":
				doneEv = ev
			}
		case <-timeout:
			t.Fatalf("timed out waiting for claude pipe session events")
		}
	}

	if startedEv.Engine != "cc-deepseek" || errEv.Engine != "cc-deepseek" || doneEv.Engine != "cc-deepseek" {
		t.Fatalf("expected all events tagged with cc-deepseek, got started=%q err=%q done=%q", startedEv.Engine, errEv.Engine, doneEv.Engine)
	}
	if nativeDrv.todayMessages.Load() != 0 {
		t.Fatalf("native Claude todayMessages must not increment for claude_compat session, got %d", nativeDrv.todayMessages.Load())
	}
	if strings.Contains(errEv.Message, secret) || !strings.Contains(errEv.Message, "[REDACTED]") {
		t.Fatalf("SECURITY VIOLATION: error event leaked secret or missed redaction: %q", errEv.Message)
	}
}

func TestTestClaudeCompatEngineProbeRedirectAndRedaction(t *testing.T) {
	origFind := findClaudeBinForCompat
	origVer := probeClaudeVersionForCompat
	findClaudeBinForCompat = func() string { return "/usr/local/bin/claude" }
	probeClaudeVersionForCompat = func(_ context.Context, _ string) string { return "1.0.99" }
	t.Cleanup(func() {
		findClaudeBinForCompat = origFind
		probeClaudeVersionForCompat = origVer
	})

	secret := "sk-probe-secret-abcdef12345"

	// 1. Successful localhost probe verifies headers and returns latency/version/path.
	okSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/messages" || r.Header.Get("x-api-key") != secret || r.Header.Get("Authorization") != "Bearer "+secret {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"id":"msg_1","type":"message"}`))
	}))
	defer okSrv.Close()

	res, err := TestClaudeCompatEngine(context.Background(), config.CustomEngineConfig{
		ID:          "cc-local",
		DisplayName: "Local CC",
		Kind:        protocol.EngineKindClaudeCompat,
		Provider:    "custom_cc",
		BaseURL:     okSrv.URL,
		Model:       "deepseek-chat",
		APIKey:      secret,
	})
	if err != nil {
		t.Fatalf("expected successful probe, got err=%v", err)
	}
	if res.Version != "1.0.99" || res.ResolvedPath != "/usr/local/bin/claude" || res.LatencyMs < 0 {
		t.Fatalf("unexpected probe result: %+v", res)
	}

	// 2. 302 redirect to metadata IP MUST be blocked (CheckRedirect returns ErrUseLastResponse).
	redirSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "http://169.254.169.254/latest/meta-data/", http.StatusFound)
	}))
	defer redirSrv.Close()

	if _, err := TestClaudeCompatEngine(context.Background(), config.CustomEngineConfig{
		ID:          "cc-redir",
		DisplayName: "Redir CC",
		Kind:        protocol.EngineKindClaudeCompat,
		Provider:    "custom_cc",
		BaseURL:     redirSrv.URL,
		Model:       "deepseek-chat",
		APIKey:      secret,
	}); err == nil || !strings.Contains(err.Error(), "302") {
		t.Fatalf("expected 302 redirect rejection error, got %v", err)
	}

	// 3. Upstream error echoing secret MUST be redacted.
	errSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte("invalid token: " + secret))
	}))
	defer errSrv.Close()

	if _, err := TestClaudeCompatEngine(context.Background(), config.CustomEngineConfig{
		ID:          "cc-err",
		DisplayName: "Err CC",
		Kind:        protocol.EngineKindClaudeCompat,
		Provider:    "custom_cc",
		BaseURL:     errSrv.URL,
		Model:       "deepseek-chat",
		APIKey:      secret,
	}); err == nil || strings.Contains(err.Error(), secret) || !strings.Contains(err.Error(), "[REDACTED]") {
		t.Fatalf("expected redacted probe error, got %v", err)
	}
}

func TestTestClaudeCompatEngineNonLoopbackDNSRebindingBlocked(t *testing.T) {
	origFind := findClaudeBinForCompat
	origVer := probeClaudeVersionForCompat
	origLookup := lookupCompatHostIPs
	origProxy := compatProxyFunc
	findClaudeBinForCompat = func() string { return "/usr/local/bin/claude" }
	probeClaudeVersionForCompat = func(_ context.Context, _ string) string { return "1.0.99" }
	compatProxyFunc = func(_ *http.Request) (*url.URL, error) { return nil, nil }
	t.Cleanup(func() {
		findClaudeBinForCompat = origFind
		probeClaudeVersionForCompat = origVer
		lookupCompatHostIPs = origLookup
		compatProxyFunc = origProxy
	})

	for _, evilIP := range []string{"169.254.169.254", "10.0.0.1", "127.0.0.1"} {
		ip := net.ParseIP(evilIP)
		lookupCompatHostIPs = func(_ context.Context, _ string) ([]net.IPAddr, error) {
			return []net.IPAddr{{IP: ip}}, nil
		}
		_, err := TestClaudeCompatEngine(context.Background(), config.CustomEngineConfig{
			ID:          "cc-rebind",
			DisplayName: "Rebind CC",
			Kind:        protocol.EngineKindClaudeCompat,
			Provider:    "custom_cc",
			BaseURL:     "https://rebind.example.com/anthropic",
			Model:       "deepseek-chat",
			APIKey:      "sk-test-secret-rebind",
		})
		if err == nil || !strings.Contains(err.Error(), "blocked private or reserved destination IP") {
			t.Fatalf("expected DNS rebinding SSRF block for %s, got err=%v", evilIP, err)
		}
	}
}

func TestTestClaudeCompatEngineHTTPSProxyAllowsLocalProxyAndBlocksPrivateTarget(t *testing.T) {
	origFind := findClaudeBinForCompat
	origVer := probeClaudeVersionForCompat
	origLookup := lookupCompatHostIPs
	origProxy := compatProxyFunc
	findClaudeBinForCompat = func() string { return "/usr/local/bin/claude" }
	probeClaudeVersionForCompat = func(_ context.Context, _ string) string { return "1.0.99" }
	t.Cleanup(func() {
		findClaudeBinForCompat = origFind
		probeClaudeVersionForCompat = origVer
		lookupCompatHostIPs = origLookup
		compatProxyFunc = origProxy
	})

	// Spin up a minimal local HTTP CONNECT proxy on 127.0.0.1 simulating Clash/Surge HTTPS_PROXY.
	var proxyConnectSeen atomic.Int32
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen proxy: %v", err)
	}
	defer func() { _ = ln.Close() }()
	go func() {
		for {
			conn, acceptErr := ln.Accept()
			if acceptErr != nil {
				return
			}
			go func(c net.Conn) {
				defer func() { _ = c.Close() }()
				br := bufio.NewReader(c)
				line, _ := br.ReadString('\n')
				if strings.HasPrefix(line, "CONNECT ") {
					proxyConnectSeen.Add(1)
					_, _ = c.Write([]byte("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 14\r\n\r\nproxy-reached!"))
				}
			}(conn)
		}
	}()

	proxyURL, _ := url.Parse("http://" + ln.Addr().String())
	compatProxyFunc = func(_ *http.Request) (*url.URL, error) { return proxyURL, nil }

	// 1. Public target domain (resolving to public IP) MUST be allowed to dial local 127.0.0.1 proxy
	// and must NOT fail with "blocked private or reserved destination IP for host 127.0.0.1".
	lookupCompatHostIPs = func(_ context.Context, _ string) ([]net.IPAddr, error) {
		return []net.IPAddr{{IP: net.ParseIP("93.184.216.34")}}, nil
	}
	_, err = TestClaudeCompatEngine(context.Background(), config.CustomEngineConfig{
		ID:          "cc-proxy-ok",
		DisplayName: "Proxy CC",
		Kind:        protocol.EngineKindClaudeCompat,
		Provider:    "deepseek_cc",
		BaseURL:     "https://api.deepseek.com/anthropic",
		Model:       "deepseek-chat",
		APIKey:      "sk-proxy-secret-1234",
	})
	if proxyConnectSeen.Load() == 0 {
		t.Fatalf("expected probe to dial local 127.0.0.1 HTTPS_PROXY, got err=%v", err)
	}
	if err != nil && strings.Contains(err.Error(), "blocked private or reserved destination IP") {
		t.Fatalf("local HTTPS_PROXY must not be misclassified as SSRF: %v", err)
	}

	// 2. Target domain resolving to private/metadata IP MUST STILL be blocked BEFORE dialing proxy.
	beforeCount := proxyConnectSeen.Load()
	lookupCompatHostIPs = func(_ context.Context, _ string) ([]net.IPAddr, error) {
		return []net.IPAddr{{IP: net.ParseIP("169.254.169.254")}}, nil
	}
	_, err = TestClaudeCompatEngine(context.Background(), config.CustomEngineConfig{
		ID:          "cc-proxy-ssrf",
		DisplayName: "Proxy SSRF CC",
		Kind:        protocol.EngineKindClaudeCompat,
		Provider:    "custom_cc",
		BaseURL:     "https://rebind-via-proxy.example.com/anthropic",
		Model:       "deepseek-chat",
		APIKey:      "sk-proxy-secret-1234",
	})
	if err == nil || !strings.Contains(err.Error(), "blocked private or reserved destination IP") {
		t.Fatalf("expected private target IP blocked even under HTTPS_PROXY, got err=%v", err)
	}
	if proxyConnectSeen.Load() != beforeCount {
		t.Fatalf("proxy must not be dialed when target domain resolves to metadata/private IP")
	}
}
