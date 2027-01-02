package connector

import (
	"context"
	"errors"
	"fmt"
	"log"
	"math/rand/v2"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/gorilla/websocket"
)

type dialHTTPError struct {
	target     string
	statusCode int
	err        error
}

func (e *dialHTTPError) Error() string {
	return fmt.Sprintf("dial %s: HTTP %d (%v)", e.target, e.statusCode, e.err)
}

func (e *dialHTTPError) Unwrap() error {
	return e.err
}

func (c *Connector) wsURL() (string, error) {
	u, err := url.Parse(strings.TrimRight(c.cfg.ServerURL, "/"))
	if err != nil {
		return "", err
	}
	switch u.Scheme {
	case "https":
		u.Scheme = "wss"
	case "http", "":
		u.Scheme = "ws"
	}
	u.Path = "/ws/host"
	q := u.Query()
	q.Set("hostId", c.cfg.HostID)
	u.RawQuery = q.Encode()
	return u.String(), nil
}

func (c *Connector) newDialer(useEnvProxy bool) *websocket.Dialer {
	handshakeTimeout := c.handshakeTimeout
	if handshakeTimeout <= 0 {
		handshakeTimeout = defaultHandshakeTimeout
	}
	netDialer := &net.Dialer{
		Timeout:   handshakeTimeout,
		KeepAlive: defaultTCPKeepAlive,
	}
	d := &websocket.Dialer{
		HandshakeTimeout: handshakeTimeout,
		NetDialContext:   netDialer.DialContext,
	}
	if useEnvProxy {
		pf := c.proxyFunc
		if pf == nil {
			pf = http.ProxyFromEnvironment
		}
		d.Proxy = pf
	}
	return d
}

func (c *Connector) dialRelay(ctx context.Context, target string, hdr http.Header) (*websocket.Conn, *http.Response, error) {
	u, parseErr := url.Parse(target)
	hasEnvProxy := false
	pf := c.proxyFunc
	if pf == nil {
		pf = http.ProxyFromEnvironment
	}
	if parseErr == nil {
		probeReq := &http.Request{URL: &url.URL{Scheme: "https", Host: u.Host}}
		if u.Scheme == "ws" {
			probeReq.URL.Scheme = "http"
		}
		if proxyURL, err := pf(probeReq); err == nil && proxyURL != nil {
			hasEnvProxy = true
		}
	}

	conn, resp, err := c.newDialer(true).DialContext(ctx, target, hdr)
	if err == nil || !hasEnvProxy || ctx.Err() != nil {
		return conn, resp, err
	}
	// If an HTTP proxy returned an auth/HTTP status response from the relay itself, do not mask it.
	if resp != nil && resp.StatusCode >= 400 && resp.StatusCode < 500 && resp.StatusCode != http.StatusProxyAuthRequired {
		return nil, resp, err
	}

	// Fallback to a direct dial (still honoring OS/TUN routing) when local proxy port stalls or drops.
	log.Printf("relay dial via env proxy failed (%v); retrying direct dial...", err)
	directConn, directResp, directErr := c.newDialer(false).DialContext(ctx, target, hdr)
	if directErr == nil {
		return directConn, directResp, nil
	}
	return nil, resp, err
}

func jitterDuration(d time.Duration) time.Duration {
	if d <= 0 {
		return d
	}
	// Apply ±20% jitter (multiplier in [0.8, 1.2)).
	factor := 0.8 + rand.Float64()*0.4
	out := time.Duration(float64(d) * factor)
	if out <= 0 {
		return time.Millisecond
	}
	return out
}

func isCloseMessageTooBig(err error) bool {
	if websocket.IsCloseError(err, websocket.CloseMessageTooBig) {
		return true
	}
	var ce *websocket.CloseError
	return errors.As(err, &ce) && ce.Code == websocket.CloseMessageTooBig
}

func isAuthDialError(err error) bool {
	var he *dialHTTPError
	return errors.As(err, &he) && (he.statusCode == http.StatusUnauthorized || he.statusCode == http.StatusForbidden)
}
