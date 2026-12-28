package config

import (
	"fmt"
	"net"
	"net/url"
	"strings"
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
