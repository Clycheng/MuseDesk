package channel

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/md5"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
)

const (
	defaultWeixinCDNBase = "https://novac2c.cdn.weixin.qq.com"
	maxChannelMediaBytes = 12 << 20 // 12 MiB
)

var ErrMediaTooLarge = errors.New("weixin media exceeds size limit")

func weixinBaseInfo() map[string]any {
	return map[string]any{"channel_version": weixinChannelVersion, "bot_agent": "MuseDesk"}
}

func checkILinkAPIResponse(raw []byte) error {
	if len(bytes.TrimSpace(raw)) == 0 {
		return nil
	}
	var res struct {
		Ret     int    `json:"ret"`
		ErrCode int    `json:"errcode"`
		ErrMsg  string `json:"errmsg"`
	}
	if err := json.Unmarshal(raw, &res); err != nil {
		return nil
	}
	if res.Ret != 0 || res.ErrCode != 0 {
		msg := strings.TrimSpace(res.ErrMsg)
		if msg == "" {
			msg = fmt.Sprintf("ilink api error ret=%d errcode=%d", res.Ret, res.ErrCode)
		}
		return errors.New(msg)
	}
	return nil
}

func aesECBEncryptPKCS7(plain, key []byte) ([]byte, error) {
	if len(key) != 16 {
		return nil, errors.New("aes-128 key must be 16 bytes")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	padLen := aes.BlockSize - (len(plain) % aes.BlockSize)
	padded := make([]byte, len(plain)+padLen)
	copy(padded, plain)
	for i := len(plain); i < len(padded); i++ {
		padded[i] = byte(padLen)
	}
	out := make([]byte, len(padded))
	for off := 0; off < len(padded); off += aes.BlockSize {
		block.Encrypt(out[off:off+aes.BlockSize], padded[off:off+aes.BlockSize])
	}
	return out, nil
}

func aesECBDecryptPKCS7(ciphertext, key []byte) ([]byte, error) {
	if len(key) != 16 {
		return nil, errors.New("aes-128 key must be 16 bytes")
	}
	if len(ciphertext) == 0 || len(ciphertext)%aes.BlockSize != 0 {
		return nil, errors.New("invalid ciphertext block length")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	plain := make([]byte, len(ciphertext))
	for off := 0; off < len(ciphertext); off += aes.BlockSize {
		block.Decrypt(plain[off:off+aes.BlockSize], ciphertext[off:off+aes.BlockSize])
	}
	padLen := int(plain[len(plain)-1])
	if padLen <= 0 || padLen > aes.BlockSize || padLen > len(plain) {
		return nil, errors.New("invalid pkcs7 padding")
	}
	for i := len(plain) - padLen; i < len(plain); i++ {
		if int(plain[i]) != padLen {
			return nil, errors.New("corrupted pkcs7 padding")
		}
	}
	return plain[:len(plain)-padLen], nil
}

func decodeILinkAESKey(rawKey string) ([]byte, error) {
	s := strings.TrimSpace(rawKey)
	if s == "" {
		return nil, errors.New("empty aes key")
	}
	if b, err := hex.DecodeString(s); err == nil && len(b) == 16 {
		return b, nil
	}
	if b, err := base64.StdEncoding.DecodeString(s); err == nil {
		if len(b) == 16 {
			return b, nil
		}
		// Some iLink payloads base64-encode the 32-char hex string
		if hb, herr := hex.DecodeString(strings.TrimSpace(string(b))); herr == nil && len(hb) == 16 {
			return hb, nil
		}
	}
	return nil, errors.New("unsupported iLink aes key encoding")
}

func isChannelImageExt(name, mime string) bool {
	if strings.HasPrefix(strings.ToLower(mime), "image/") {
		return true
	}
	switch strings.ToLower(filepath.Ext(name)) {
	case ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp":
		return true
	default:
		return false
	}
}

func (w *WeixinAdapter) cdnBaseURL() string {
	w.mu.RLock()
	base := w.cdnBase
	w.mu.RUnlock()
	if strings.TrimSpace(base) != "" {
		return strings.TrimRight(base, "/")
	}
	return defaultWeixinCDNBase
}

// downloadAndDecryptMedia fetches an inbound WeChat image/file from Tencent CDN and decrypts it locally.
func (w *WeixinAdapter) downloadAndDecryptMedia(ctx context.Context, encryptQueryParam, aesKeyRaw string) ([]byte, error) {
	return w.downloadAndDecryptMediaWithLimit(ctx, encryptQueryParam, aesKeyRaw, maxChannelMediaBytes)
}

// downloadAndDecryptMediaWithLimit enforces an explicit maxBytes cap before buffering
// the full CDN response into memory, rejecting oversized payloads early.
func (w *WeixinAdapter) downloadAndDecryptMediaWithLimit(ctx context.Context, encryptQueryParam, aesKeyRaw string, maxBytes int64) ([]byte, error) {
	if strings.TrimSpace(encryptQueryParam) == "" {
		return nil, errors.New("missing encrypt_query_param")
	}
	if maxBytes <= 0 {
		maxBytes = maxChannelMediaBytes
	}
	u := w.cdnBaseURL() + "/c2c/download?encrypted_query_param=" + url.QueryEscape(encryptQueryParam)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	resp, err := w.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("weixin cdn download http %d", resp.StatusCode)
	}
	if resp.ContentLength > maxBytes {
		return nil, fmt.Errorf("%w: content-length %d > %d", ErrMediaTooLarge, resp.ContentLength, maxBytes)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
	if err != nil {
		return nil, err
	}
	if int64(len(raw)) > maxBytes {
		return nil, fmt.Errorf("%w: downloaded payload exceeds %d bytes", ErrMediaTooLarge, maxBytes)
	}
	if strings.TrimSpace(aesKeyRaw) == "" {
		return raw, nil
	}
	key, err := decodeILinkAESKey(aesKeyRaw)
	if err != nil {
		return nil, err
	}
	plain, err := aesECBDecryptPKCS7(raw, key)
	if err != nil {
		return nil, err
	}
	if int64(len(plain)) > maxBytes {
		return nil, fmt.Errorf("%w: decrypted payload exceeds %d bytes", ErrMediaTooLarge, maxBytes)
	}
	return plain, nil
}

// SendMedia encrypts a local image or file with AES-128-ECB, uploads it to Tencent's iLink CDN
// via /ilink/bot/getuploadurl, and sends an image_item (type=2) or file_item (type=4) back to WeChat.
func (w *WeixinAdapter) SendMedia(ctx context.Context, target OutboundTarget, filePath, name, mimeType string) error {
	if name == "" {
		name = filepath.Base(filePath)
	}
	isImg := isChannelImageExt(name, mimeType)
	mediaType := 3 // 3 = file
	if isImg {
		mediaType = 1 // 1 = image
	}
	return w.uploadAndSendMediaItem(ctx, target, filePath, mediaType, maxChannelMediaBytes, func(mediaObj map[string]any, plainLen, encLen int) map[string]any {
		if isImg {
			return map[string]any{
				"type": 2,
				"image_item": map[string]any{
					"media":    mediaObj,
					"mid_size": encLen,
				},
			}
		}
		return map[string]any{
			"type": 4,
			"file_item": map[string]any{
				"media":     mediaObj,
				"file_name": name,
				"len":       fmt.Sprintf("%d", plainLen),
			},
		}
	})
}

// SendVoiceExperimental encrypts a local audio file and sends an experimental native
// iLink voice_item (media_type=4, item type=3, encode_type=6). Callers should guard
// this behind MUSEDESK_WEIXIN_VOICE_NATIVE_EXPERIMENTAL=1 and fall back to SendMedia.
func (w *WeixinAdapter) SendVoiceExperimental(ctx context.Context, target OutboundTarget, filePath string, durationSec int) error {
	if durationSec < 1 {
		durationSec = 1
	}
	return w.uploadAndSendMediaItem(ctx, target, filePath, 4, maxTTSAudioBytes, func(mediaObj map[string]any, plainLen, _ int) map[string]any {
		return map[string]any{
			"type": 3,
			"voice_item": map[string]any{
				"media":           mediaObj,
				"encode_type":     6,
				"bits_per_sample": 16,
				"sample_rate":     24000,
				"playtime":        durationSec * 1000,
				"voice_length":    plainLen,
			},
		}
	})
}

func (w *WeixinAdapter) uploadAndSendMediaItem(
	ctx context.Context,
	target OutboundTarget,
	filePath string,
	mediaType int,
	maxBytes int64,
	buildItem func(mediaObj map[string]any, plainLen, encLen int) map[string]any,
) error {
	w.mu.RLock()
	base := normalizedBaseURL(w.cfg.BaseURL)
	token := w.cfg.BotToken
	ctxTok := target.ContextToken
	if ctxTok == "" {
		ctxTok = w.ctxTokens[target.ChatID]
	}
	w.mu.RUnlock()

	if token == "" || target.ChatID == "" {
		return errors.New("weixin channel not configured or missing chat target")
	}
	info, err := os.Stat(filePath)
	if err != nil || info.IsDir() || info.Size() <= 0 || info.Size() > maxBytes {
		return fmt.Errorf("media file missing or exceeds %d byte limit", maxBytes)
	}
	plain, err := os.ReadFile(filePath)
	if err != nil {
		return err
	}

	var fileKeyBytes, aesKeyBytes [16]byte
	_, _ = rand.Read(fileKeyBytes[:])
	_, _ = rand.Read(aesKeyBytes[:])
	fileKeyHex := hex.EncodeToString(fileKeyBytes[:])
	aesKeyHex := hex.EncodeToString(aesKeyBytes[:])
	rawMD5 := md5.Sum(plain)

	encrypted, err := aesECBEncryptPKCS7(plain, aesKeyBytes[:])
	if err != nil {
		return err
	}

	uploadParam, err := w.requestILinkUploadParam(ctx, base, token, map[string]any{
		"base_info":     weixinBaseInfo(),
		"filekey":       fileKeyHex,
		"media_type":    mediaType,
		"to_user_id":    target.ChatID,
		"rawsize":       len(plain),
		"rawfilemd5":    hex.EncodeToString(rawMD5[:]),
		"filesize":      len(encrypted),
		"no_need_thumb": true,
		"aeskey":        aesKeyHex,
	})
	if err != nil {
		return err
	}
	encParam, err := w.uploadToWeixinCDN(ctx, uploadParam, fileKeyHex, encrypted)
	if err != nil {
		return err
	}
	mediaObj := map[string]any{
		"encrypt_query_param": encParam,
		"aes_key":             base64.StdEncoding.EncodeToString([]byte(aesKeyHex)),
		"encrypt_type":        1,
	}
	return w.sendILinkMediaItem(ctx, base, token, target.ChatID, ctxTok, buildItem(mediaObj, len(plain), len(encrypted)))
}

func (w *WeixinAdapter) requestILinkUploadParam(ctx context.Context, base, token string, payload map[string]any) (string, error) {
	upReqBody, _ := json.Marshal(payload)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/ilink/bot/getuploadurl", bytes.NewReader(upReqBody))
	if err != nil {
		return "", err
	}
	w.setHeaders(req, token)
	resp, err := w.httpClient.Do(req)
	if err != nil {
		return "", err
	}
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	_ = resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("ilink getuploadurl http %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	var upResp struct {
		Ret         int    `json:"ret"`
		ErrMsg      string `json:"errmsg"`
		UploadParam string `json:"upload_param"`
	}
	if err := json.Unmarshal(raw, &upResp); err != nil {
		return "", err
	}
	if upResp.UploadParam == "" {
		if upResp.ErrMsg != "" {
			return "", errors.New(upResp.ErrMsg)
		}
		return "", errors.New("ilink getuploadurl returned empty upload_param")
	}
	return upResp.UploadParam, nil
}

func (w *WeixinAdapter) uploadToWeixinCDN(ctx context.Context, uploadParam, fileKeyHex string, encrypted []byte) (string, error) {
	cdnURL := fmt.Sprintf("%s/c2c/upload?encrypted_query_param=%s&filekey=%s",
		w.cdnBaseURL(), url.QueryEscape(uploadParam), url.QueryEscape(fileKeyHex))
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, cdnURL, bytes.NewReader(encrypted))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/octet-stream")
	resp, err := w.httpClient.Do(req)
	if err != nil {
		return "", err
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<20))
	_ = resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("weixin cdn upload http %d", resp.StatusCode)
	}
	if encParam := strings.TrimSpace(resp.Header.Get("x-encrypted-param")); encParam != "" {
		return encParam, nil
	}
	return uploadParam, nil
}

func (w *WeixinAdapter) sendILinkMediaItem(ctx context.Context, base, token, toUserID, ctxTok string, item map[string]any) error {
	sendBody, _ := json.Marshal(map[string]any{
		"base_info": weixinBaseInfo(),
		"msg": map[string]any{
			"from_user_id":  "",
			"to_user_id":    toUserID,
			"client_id":     randomClientID(),
			"message_type":  2,
			"message_state": 2,
			"context_token": ctxTok,
			"item_list":     []map[string]any{item},
		},
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/ilink/bot/sendmessage", bytes.NewReader(sendBody))
	if err != nil {
		return err
	}
	w.setHeaders(req, token)
	resp, err := w.httpClient.Do(req)
	if err != nil {
		return err
	}
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	_ = resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("ilink sendmessage media http %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	if apiErr := checkILinkAPIResponse(raw); apiErr != nil {
		return fmt.Errorf("ilink sendmessage media failed: %w", apiErr)
	}
	return nil
}
