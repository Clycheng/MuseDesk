package config

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

var (
	_, cgnatNet, _ = net.ParseCIDR("100.64.0.0/10")
	_, ulaNet, _   = net.ParseCIDR("fc00::/7")
)

// IsSafePublicIP returns true only for globally routable unicast IP addresses,
// rejecting loopback, private RFC1918/ULA, link-local/cloud-metadata, CGNAT,
// unspecified (0.0.0.0 / ::), and multicast addresses.
func IsSafePublicIP(ip net.IP) bool {
	if ip == nil {
		return false
	}
	if v4 := ip.To4(); v4 != nil {
		ip = v4
	}
	if ip.IsUnspecified() || ip.IsLoopback() || ip.IsPrivate() ||
		ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() ||
		ip.IsMulticast() || ip.IsInterfaceLocalMulticast() {
		return false
	}
	if cgnatNet != nil && cgnatNet.Contains(ip) {
		return false
	}
	if ulaNet != nil && ulaNet.Contains(ip) {
		return false
	}
	if v4 := ip.To4(); v4 != nil && v4[0] == 0 {
		return false
	}
	return true
}

func isAllowedLoopbackHost(host string) bool {
	h := strings.ToLower(strings.TrimSpace(host))
	return h == "localhost" || h == "127.0.0.1" || h == "::1"
}

func isBlockedMetadataHost(host string) bool {
	h := strings.ToLower(strings.TrimRight(strings.TrimSpace(host), "."))
	return h == "metadata.google.internal" ||
		h == "metadata.goog" ||
		h == "metadata" ||
		strings.HasSuffix(h, ".internal")
}

// ValidateClaudeCompatBaseURL validates and normalizes an Anthropic-compatible endpoint URL
// for claude_compat engines. It enforces https:// for remote hosts (http:// allowed only for
// localhost / 127.0.0.1 / ::1), rejects embedded credentials, and blocks private/link-local/
// cloud-metadata IP literals and metadata hostnames.
func ValidateClaudeCompatBaseURL(rawURL string) (string, error) {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return "", fmt.Errorf("baseUrl is required")
	}
	if strings.ContainsAny(trimmed, "\r\n\x00") {
		return "", fmt.Errorf("baseUrl contains forbidden control characters")
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return "", fmt.Errorf("invalid baseUrl: %w", err)
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "https" && scheme != "http" {
		return "", fmt.Errorf("baseUrl must use https:// (or http:// for localhost only)")
	}
	if strings.TrimSpace(u.Host) == "" {
		return "", fmt.Errorf("baseUrl must include a valid host")
	}
	if u.User != nil {
		return "", fmt.Errorf("baseUrl must not embed credentials in URL")
	}
	host := strings.ToLower(strings.TrimSpace(u.Hostname()))
	if host == "" {
		return "", fmt.Errorf("baseUrl must include a valid hostname")
	}
	if isBlockedMetadataHost(host) {
		return "", fmt.Errorf("baseUrl host %q is blocked for security reasons", host)
	}
	isLoopback := isAllowedLoopbackHost(host)
	if scheme == "http" && !isLoopback {
		return "", fmt.Errorf("baseUrl must use https:// for non-local hosts")
	}
	if !isLoopback {
		if ip := net.ParseIP(host); ip != nil && !IsSafePublicIP(ip) {
			return "", fmt.Errorf("baseUrl cannot target private, link-local, or reserved IP %q", host)
		}
	}
	return strings.TrimRight(trimmed, "/"), nil
}

// IPLookupFunc resolves a hostname to IP addresses (defaults to net.DefaultResolver.LookupIPAddr).
type IPLookupFunc func(ctx context.Context, host string) ([]net.IPAddr, error)

// ValidatePublicHostIPs checks that every resolved IP for host is a globally routable public IP.
func ValidatePublicHostIPs(host string, ips []net.IPAddr) error {
	for _, ipAddr := range ips {
		if !IsSafePublicIP(ipAddr.IP) {
			return fmt.Errorf("blocked private or reserved destination IP for host %q", host)
		}
	}
	return nil
}

// DialSafePublicHost resolves host via lookup, validates all resolved IPs are public,
// and dials them sequentially to support dual-stack IPv6->IPv4 fallback.
func DialSafePublicHost(ctx context.Context, dialer *net.Dialer, network, addr string, lookup IPLookupFunc) (net.Conn, error) {
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		return nil, err
	}
	if lookup == nil {
		lookup = net.DefaultResolver.LookupIPAddr
	}
	ips, err := lookup(ctx, host)
	if err != nil || len(ips) == 0 {
		return nil, fmt.Errorf("failed to resolve host %q: %w", host, err)
	}
	if err := ValidatePublicHostIPs(host, ips); err != nil {
		return nil, err
	}
	var lastErr error
	for _, ipAddr := range ips {
		conn, dialErr := dialer.DialContext(ctx, network, net.JoinHostPort(ipAddr.IP.String(), port))
		if dialErr == nil {
			return conn, nil
		}
		lastErr = dialErr
	}
	return nil, lastErr
}

// NormalizeProxyHostPort returns canonical lowercased host:port for a proxy URL.
func NormalizeProxyHostPort(proxyURL *url.URL) string {
	if proxyURL == nil {
		return ""
	}
	host := strings.ToLower(strings.TrimSpace(proxyURL.Hostname()))
	port := strings.TrimSpace(proxyURL.Port())
	if port == "" {
		switch strings.ToLower(proxyURL.Scheme) {
		case "https":
			port = "443"
		case "socks5", "socks5h":
			port = "1080"
		default:
			port = "80"
		}
	}
	if host == "" {
		return ""
	}
	return net.JoinHostPort(host, port)
}

// NewSafeProbeTransport creates an HTTP transport for claude_compat probing that:
//   - when an environment proxy applies: pre-validates target DNS (if resolvable locally)
//     against private/metadata IPs, and allows dialing ONLY the configured proxy host:port;
//   - when connecting directly: validates every resolved IP via IsSafePublicIP and dials
//     sequentially for dual-stack IPv6->IPv4 fallback (unless allowLoopback is true).
func NewSafeProbeTransport(
	req *http.Request,
	allowLoopback bool,
	lookup IPLookupFunc,
	proxyFn func(*http.Request) (*url.URL, error),
) (*http.Transport, error) {
	if lookup == nil {
		lookup = net.DefaultResolver.LookupIPAddr
	}
	if proxyFn == nil {
		proxyFn = http.ProxyFromEnvironment
	}
	dialer := &net.Dialer{Timeout: 8 * time.Second, KeepAlive: 15 * time.Second}
	proxyURL, err := proxyFn(req)
	if err != nil {
		return nil, fmt.Errorf("invalid proxy configuration: %w", err)
	}
	tr := &http.Transport{}
	if proxyURL != nil {
		if !allowLoopback {
			targetHost := req.URL.Hostname()
			if ips, lookupErr := lookup(req.Context(), targetHost); lookupErr == nil && len(ips) > 0 {
				if err := ValidatePublicHostIPs(targetHost, ips); err != nil {
					return nil, err
				}
			}
		}
		expectedProxyAddr := NormalizeProxyHostPort(proxyURL)
		tr.Proxy = http.ProxyURL(proxyURL)
		tr.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
			h, p, splitErr := net.SplitHostPort(addr)
			if splitErr != nil || net.JoinHostPort(strings.ToLower(h), p) != expectedProxyAddr {
				return nil, fmt.Errorf("blocked unexpected direct dial %q while proxy is active", addr)
			}
			return dialer.DialContext(ctx, network, addr)
		}
		return tr, nil
	}
	tr.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		if allowLoopback {
			return dialer.DialContext(ctx, network, addr)
		}
		return DialSafePublicHost(ctx, dialer, network, addr, lookup)
	}
	return tr, nil
}
