package channel

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

var weixinQRPollHTTPTimeout = 40 * time.Second

type WeixinQRCode struct {
	QRCode     string `json:"qrcode"`
	QRImageURL string `json:"qrcodeImgUrl"`
	BaseURL    string `json:"baseUrl"`
}

type WeixinQRStatus struct {
	Status      string `json:"status"` // "wait" | "scaned" | "confirmed" | "expired"
	BotToken    string `json:"botToken,omitempty"`
	ILinkBotID  string `json:"ilinkBotId,omitempty"`
	ILinkUserID string `json:"ilinkUserId,omitempty"`
	BaseURL     string `json:"baseUrl,omitempty"`
}

// FetchWeixinQRCode initiates the official Tencent iLink personal WeChat ClawBot QR login flow.
func FetchWeixinQRCode(ctx context.Context, baseURL string) (*WeixinQRCode, error) {
	base := normalizedBaseURL(baseURL)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/ilink/bot/get_bot_qrcode?bot_type=3", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("iLink-App-ClientVersion", "1")
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("request weixin qr failed: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("weixin qr http %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	var out struct {
		QRCode           string `json:"qrcode"`
		QRCodeImgContent string `json:"qrcode_img_content"`
		ErrMsg           string `json:"errmsg"`
		Ret              int    `json:"ret"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, fmt.Errorf("decode weixin qr response: %w", err)
	}
	if out.QRCode == "" {
		if out.ErrMsg != "" {
			return nil, errors.New(out.ErrMsg)
		}
		return nil, errors.New("empty qrcode returned by iLink server")
	}
	return &WeixinQRCode{
		QRCode:     out.QRCode,
		QRImageURL: out.QRCodeImgContent,
		BaseURL:    base,
	}, nil
}

// PollWeixinQRStatus checks whether the user scanned & confirmed the ClawBot QR code in WeChat.
// Tencent iLink holds this long-poll for ~30-35s; normal timeout returns status="wait" rather than an error.
func PollWeixinQRStatus(ctx context.Context, baseURL, qrcode string) (*WeixinQRStatus, error) {
	base := normalizedBaseURL(baseURL)
	endpoint := base + "/ilink/bot/get_qrcode_status?qrcode=" + url.QueryEscape(strings.TrimSpace(qrcode))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("iLink-App-ClientVersion", "1")
	client := &http.Client{Timeout: weixinQRPollHTTPTimeout}
	resp, err := client.Do(req)
	if err != nil {
		if !errors.Is(err, context.Canceled) {
			var netErr net.Error
			if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
				return &WeixinQRStatus{Status: "wait", BaseURL: base}, nil
			}
		}
		return nil, fmt.Errorf("poll weixin qr status failed: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("weixin qr status http %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	var res struct {
		Status      string `json:"status"`
		BotToken    string `json:"bot_token"`
		ILinkBotID  string `json:"ilink_bot_id"`
		ILinkUserID string `json:"ilink_user_id"`
		BaseURL     string `json:"baseurl"`
	}
	if err := json.Unmarshal(raw, &res); err != nil {
		return nil, fmt.Errorf("decode qr status: %w", err)
	}
	if res.Status == "" {
		res.Status = "wait"
	}
	return &WeixinQRStatus{
		Status:      res.Status,
		BotToken:    res.BotToken,
		ILinkBotID:  res.ILinkBotID,
		ILinkUserID: res.ILinkUserID,
		BaseURL:     normalizedBaseURL(res.BaseURL),
	}, nil
}
