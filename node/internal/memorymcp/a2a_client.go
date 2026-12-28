package memorymcp

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// A2AConfig holds immutable per-session caller identity and optional IPC overrides
// for cross-thread agent collaboration.
type A2AConfig struct {
	DataDir           string
	CallerAgentID     string
	CallerThreadID    string
	CallerWorkspaceID string
	IPCNetwork        string
	IPCAddr           string
	IPCToken          string
}

type ipcMetadataFile struct {
	Network string `json:"network"`
	Addr    string `json:"addr"`
	Token   string `json:"token"`
}

type a2aSendPayload struct {
	CallerThreadID  string   `json:"callerThreadId"`
	CallerAgentID   string   `json:"callerAgentId"`
	TargetThreadID  string   `json:"targetThreadId"`
	Content         string   `json:"content"`
	Mode            string   `json:"mode,omitempty"`
	MentionAgentIDs []string `json:"mentionAgentIds,omitempty"`
	ArtifactPaths   []string `json:"artifactPaths,omitempty"`
}

type workflowUpdatePayload struct {
	CallerThreadID   string `json:"callerThreadId"`
	CallerAgentID    string `json:"callerAgentId"`
	Action           string `json:"action"`
	Summary          string `json:"summary"`
	DeliverableTitle string `json:"deliverableTitle,omitempty"`
	DeliverablePath  string `json:"deliverablePath,omitempty"`
	Reason           string `json:"reason,omitempty"`
}

type a2aClient struct {
	cfg A2AConfig
}

func newA2AClient(cfg A2AConfig) *a2aClient {
	return &a2aClient{cfg: cfg}
}

func (c *a2aClient) resolveIdentity() (callerThreadID, callerAgentID string) {
	callerThreadID = strings.TrimSpace(c.cfg.CallerThreadID)
	if callerThreadID == "" {
		callerThreadID = strings.TrimSpace(os.Getenv("MUSEDESK_CALLER_THREAD_ID"))
	}
	callerAgentID = strings.TrimSpace(c.cfg.CallerAgentID)
	if callerAgentID == "" {
		callerAgentID = strings.TrimSpace(os.Getenv("MUSEDESK_CALLER_AGENT_ID"))
	}
	return callerThreadID, callerAgentID
}

func (c *a2aClient) resolveEndpoint() (network, addr, token string, err error) {
	addr = strings.TrimSpace(c.cfg.IPCAddr)
	token = strings.TrimSpace(c.cfg.IPCToken)
	network = strings.TrimSpace(c.cfg.IPCNetwork)

	if addr == "" || token == "" {
		envAddr := strings.TrimSpace(os.Getenv("MUSEDESK_IPC_ADDR"))
		envToken := strings.TrimSpace(os.Getenv("MUSEDESK_IPC_TOKEN"))
		envNet := strings.TrimSpace(os.Getenv("MUSEDESK_IPC_NETWORK"))
		if envAddr != "" && envToken != "" {
			addr = envAddr
			token = envToken
			if network == "" {
				network = envNet
			}
		}
	}

	if (addr == "" || token == "") && strings.TrimSpace(c.cfg.DataDir) != "" {
		metaPath := filepath.Join(c.cfg.DataDir, "node-ipc.json")
		raw, rerr := os.ReadFile(metaPath)
		if rerr != nil {
			return "", "", "", fmt.Errorf("local A2A IPC bridge unavailable (failed to read node-ipc.json: %w)", rerr)
		}
		var meta ipcMetadataFile
		if jerr := json.Unmarshal(raw, &meta); jerr != nil {
			return "", "", "", fmt.Errorf("invalid node-ipc.json: %w", jerr)
		}
		addr = strings.TrimSpace(meta.Addr)
		token = strings.TrimSpace(meta.Token)
		network = strings.TrimSpace(meta.Network)
	}

	if addr == "" || token == "" {
		return "", "", "", fmt.Errorf("local A2A IPC bridge is not configured")
	}
	if network == "" {
		if strings.HasPrefix(addr, "/") || strings.HasSuffix(strings.ToLower(addr), ".sock") {
			network = "unix"
		} else {
			network = "tcp"
		}
	}
	return network, addr, token, nil
}

func newIPCHTTPClient(network, addr string, timeout time.Duration) *http.Client {
	dialer := &net.Dialer{Timeout: 5 * time.Second}
	tr := &http.Transport{
		DisableKeepAlives: true,
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return dialer.DialContext(ctx, network, addr)
		},
	}
	return &http.Client{
		Transport: tr,
		Timeout:   timeout,
	}
}

func (c *a2aClient) listTargets(ctx context.Context, query string, includeGroups bool) (string, error) {
	callerThreadID, callerAgentID := c.resolveIdentity()
	network, addr, token, err := c.resolveEndpoint()
	if err != nil {
		return "", err
	}
	q := url.Values{}
	if callerThreadID != "" {
		q.Set("callerThreadId", callerThreadID)
	}
	if callerAgentID != "" {
		q.Set("callerAgentId", callerAgentID)
	}
	if strings.TrimSpace(query) != "" {
		q.Set("query", strings.TrimSpace(query))
	}
	if includeGroups {
		q.Set("includeGroups", "true")
	} else {
		q.Set("includeGroups", "false")
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://musedesk.local/internal/a2a/targets?"+q.Encode(), nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+token)

	client := newIPCHTTPClient(network, addr, 15*time.Second)
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("A2A targets request failed: %w", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 512*1024))
	if err != nil {
		return "", err
	}
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("A2A targets returned HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return strings.TrimSpace(string(body)), nil
}

func (c *a2aClient) sendMessage(ctx context.Context, targetThreadID, content, mode string, mentionAgentIDs, artifactPaths []string) (string, int, error) {
	callerThreadID, callerAgentID := c.resolveIdentity()
	if callerThreadID == "" || callerAgentID == "" {
		return "", 0, fmt.Errorf("caller identity is not bound to this MCP session")
	}
	network, addr, token, err := c.resolveEndpoint()
	if err != nil {
		return "", 0, err
	}

	payload := a2aSendPayload{
		CallerThreadID:  callerThreadID,
		CallerAgentID:   callerAgentID,
		TargetThreadID:  targetThreadID,
		Content:         content,
		Mode:            mode,
		MentionAgentIDs: mentionAgentIDs,
		ArtifactPaths:   artifactPaths,
	}
	rawBody, err := json.Marshal(payload)
	if err != nil {
		return "", 0, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://musedesk.local/internal/a2a/send", bytes.NewReader(rawBody))
	if err != nil {
		return "", 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)

	client := newIPCHTTPClient(network, addr, 12*time.Minute)
	resp, err := client.Do(req)
	if err != nil {
		return "", 0, fmt.Errorf("A2A send request failed: %w", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 512*1024))
	if err != nil {
		return "", resp.StatusCode, err
	}
	return strings.TrimSpace(string(body)), resp.StatusCode, nil
}

func (c *a2aClient) workflowUpdate(ctx context.Context, action, summary, deliverableTitle, deliverablePath, reason string) (string, int, error) {
	callerThreadID, callerAgentID := c.resolveIdentity()
	if callerThreadID == "" || callerAgentID == "" {
		return "", 0, fmt.Errorf("caller identity is not bound to this MCP session")
	}
	network, addr, token, err := c.resolveEndpoint()
	if err != nil {
		return "", 0, err
	}
	payload := workflowUpdatePayload{
		CallerThreadID:   callerThreadID,
		CallerAgentID:    callerAgentID,
		Action:           action,
		Summary:          summary,
		DeliverableTitle: deliverableTitle,
		DeliverablePath:  deliverablePath,
		Reason:           reason,
	}
	rawBody, err := json.Marshal(payload)
	if err != nil {
		return "", 0, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://musedesk.local/internal/workflow/update", bytes.NewReader(rawBody))
	if err != nil {
		return "", 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)

	client := newIPCHTTPClient(network, addr, 30*time.Second)
	resp, err := client.Do(req)
	if err != nil {
		return "", 0, fmt.Errorf("workflow update request failed: %w", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 512*1024))
	if err != nil {
		return "", resp.StatusCode, err
	}
	return strings.TrimSpace(string(body)), resp.StatusCode, nil
}

func (c *a2aClient) checkAdminStatus(ctx context.Context) (bool, error) {
	_, callerAgentID := c.resolveIdentity()
	if callerAgentID == "" {
		return false, nil
	}
	network, addr, token, err := c.resolveEndpoint()
	if err != nil {
		return false, err
	}
	q := url.Values{}
	q.Set("callerAgentId", callerAgentID)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://musedesk.local/internal/admin/status?"+q.Encode(), nil)
	if err != nil {
		return false, err
	}
	req.Header.Set("Authorization", "Bearer "+token)

	client := newIPCHTTPClient(network, addr, 5*time.Second)
	resp, err := client.Do(req)
	if err != nil {
		return false, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return false, fmt.Errorf("admin status returned HTTP %d", resp.StatusCode)
	}
	var parsed struct {
		IsPlatformAdmin bool `json:"isPlatformAdmin"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 64*1024)).Decode(&parsed); err != nil {
		return false, err
	}
	return parsed.IsPlatformAdmin, nil
}

func (c *a2aClient) adminListResources(ctx context.Context, scopes []string, query string) (string, int, error) {
	callerThreadID, callerAgentID := c.resolveIdentity()
	if callerAgentID == "" {
		return `{"ok":false,"status":"blocked_not_admin","message":"caller agent identity is not bound to this MCP session"}`, http.StatusForbidden, nil
	}
	network, addr, token, err := c.resolveEndpoint()
	if err != nil {
		return "", 0, err
	}
	q := url.Values{}
	if callerThreadID != "" {
		q.Set("callerThreadId", callerThreadID)
	}
	q.Set("callerAgentId", callerAgentID)
	if len(scopes) > 0 {
		q.Set("scopes", strings.Join(scopes, ","))
	}
	if strings.TrimSpace(query) != "" {
		q.Set("query", strings.TrimSpace(query))
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://musedesk.local/internal/admin/resources?"+q.Encode(), nil)
	if err != nil {
		return "", 0, err
	}
	req.Header.Set("Authorization", "Bearer "+token)

	client := newIPCHTTPClient(network, addr, 15*time.Second)
	resp, err := client.Do(req)
	if err != nil {
		return "", 0, fmt.Errorf("admin resources request failed: %w", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 512*1024))
	if err != nil {
		return "", resp.StatusCode, err
	}
	return strings.TrimSpace(string(body)), resp.StatusCode, nil
}

func (c *a2aClient) adminApplyPlan(ctx context.Context, rawArgs json.RawMessage) (string, int, error) {
	callerThreadID, callerAgentID := c.resolveIdentity()
	if callerThreadID == "" || callerAgentID == "" {
		return `{"ok":false,"status":"blocked_not_admin","message":"caller identity is not bound to this MCP session"}`, http.StatusForbidden, nil
	}
	network, addr, token, err := c.resolveEndpoint()
	if err != nil {
		return "", 0, err
	}
	planRaw := rawArgs
	if len(bytes.TrimSpace(planRaw)) == 0 {
		planRaw = json.RawMessage(`{}`)
	}
	wrapper := struct {
		CallerThreadID string          `json:"callerThreadId"`
		CallerAgentID  string          `json:"callerAgentId"`
		Plan           json.RawMessage `json:"plan"`
	}{
		CallerThreadID: callerThreadID,
		CallerAgentID:  callerAgentID,
		Plan:           planRaw,
	}
	rawBody, err := json.Marshal(wrapper)
	if err != nil {
		return "", 0, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://musedesk.local/internal/admin/apply-plan", bytes.NewReader(rawBody))
	if err != nil {
		return "", 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)

	client := newIPCHTTPClient(network, addr, 12*time.Minute)
	resp, err := client.Do(req)
	if err != nil {
		return "", 0, fmt.Errorf("admin apply-plan request failed: %w", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 512*1024))
	if err != nil {
		return "", resp.StatusCode, err
	}
	return strings.TrimSpace(string(body)), resp.StatusCode, nil
}

func (c *a2aClient) adminGenesisCall(ctx context.Context, path string, rawArgs json.RawMessage) (string, int, error) {
	callerThreadID, callerAgentID := c.resolveIdentity()
	if callerThreadID == "" || callerAgentID == "" {
		return `{"ok":false,"status":"blocked_not_admin","message":"caller identity is not bound to this MCP session"}`, http.StatusForbidden, nil
	}
	network, addr, token, err := c.resolveEndpoint()
	if err != nil {
		return "", 0, err
	}
	payloadRaw := rawArgs
	if len(bytes.TrimSpace(payloadRaw)) == 0 {
		payloadRaw = json.RawMessage(`{}`)
	}
	wrapper := struct {
		CallerThreadID string          `json:"callerThreadId"`
		CallerAgentID  string          `json:"callerAgentId"`
		Payload        json.RawMessage `json:"payload"`
	}{
		CallerThreadID: callerThreadID,
		CallerAgentID:  callerAgentID,
		Payload:        payloadRaw,
	}
	rawBody, err := json.Marshal(wrapper)
	if err != nil {
		return "", 0, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://musedesk.local"+path, bytes.NewReader(rawBody))
	if err != nil {
		return "", 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)

	client := newIPCHTTPClient(network, addr, 30*time.Second)
	resp, err := client.Do(req)
	if err != nil {
		return "", 0, fmt.Errorf("admin genesis IPC request failed: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 512*1024))
	if err != nil {
		return "", resp.StatusCode, err
	}
	return strings.TrimSpace(string(body)), resp.StatusCode, nil
}
