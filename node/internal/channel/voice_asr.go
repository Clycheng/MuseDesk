package channel

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"strings"
	"time"
)

const (
	// MaxWeixinVoiceBytes caps inbound WeChat voice download & ASR payload size (2 MiB).
	MaxWeixinVoiceBytes = 2 << 20
	// MaxWeixinVoiceSeconds caps inbound WeChat voice duration (60s).
	MaxWeixinVoiceSeconds = 60

	// VoiceSafetyGuardPrefix is prepended to all voice-originated agent turns so agents
	// strictly treat voice input as read-only / planning / delegation without silent side effects.
	VoiceSafetyGuardPrefix = "[语音输入安全红线] 本条指令来自语音输入，仅限查进度、派活与起草方案；严禁免确认直接执行写盘、合并、删数据、扣款或改权限操作，任何副作用必须先发起审批卡或要求用户发文字二次确认。\n\n"

	// VoiceApprovalRefusedNotice is returned when a user tries to approve a pending permission via voice.
	VoiceApprovalRefusedNotice = "🛡️ 安全红线：语音输入禁止直接放行权限审批，请手动发送文字「允许」或前往网页端点击确认。"
	// VoiceTooLongNotice is returned when a WeChat voice clip exceeds MaxWeixinVoiceSeconds.
	VoiceTooLongNotice = "🎤 语音超过 60 秒上限，请分段发送或改用文字。"
	// VoiceTooLargeNotice is returned when a WeChat voice clip exceeds MaxWeixinVoiceBytes.
	VoiceTooLargeNotice = "🎤 语音文件超过 2 MB 上限，请分段发送或改用文字。"
	// VoiceFallbackFailedNotice is returned when voice ASR fails gracefully.
	VoiceFallbackFailedNotice = "🎤 收到你的语音，但语音转写暂时失败，请再发一次或改发文字。"

	defaultASRModel   = "whisper-1"
	asrHTTPTimeout    = 25 * time.Second
	maxASRResponseLen = 1 << 20
)

// VoiceTranscriber converts raw voice audio bytes into plain text.
type VoiceTranscriber interface {
	Transcribe(ctx context.Context, audioBytes []byte, filename string) (string, error)
}

// OpenAICompatVoiceTranscriber calls an OpenAI-compatible /v1/audio/transcriptions endpoint.
type OpenAICompatVoiceTranscriber struct {
	endpointURL string
	apiKey      string
	model       string
	httpClient  *http.Client
}

// NewOpenAICompatVoiceTranscriber constructs an OpenAI-compatible HTTP multipart ASR client.
func NewOpenAICompatVoiceTranscriber(endpointURL, apiKey, model string) *OpenAICompatVoiceTranscriber {
	m := strings.TrimSpace(model)
	if m == "" {
		m = defaultASRModel
	}
	return &OpenAICompatVoiceTranscriber{
		endpointURL: strings.TrimSpace(endpointURL),
		apiKey:      strings.TrimSpace(apiKey),
		model:       m,
		httpClient:  &http.Client{Timeout: asrHTTPTimeout},
	}
}

// NewEnvVoiceTranscriber initializes an OpenAICompatVoiceTranscriber from MUSEDESK_ASR_* env vars.
// Returns nil when MUSEDESK_ASR_URL is unset so unconfigured nodes degrade cleanly.
func NewEnvVoiceTranscriber() VoiceTranscriber {
	endpoint := strings.TrimSpace(os.Getenv("MUSEDESK_ASR_URL"))
	if endpoint == "" {
		return nil
	}
	return NewOpenAICompatVoiceTranscriber(
		endpoint,
		os.Getenv("MUSEDESK_ASR_API_KEY"),
		os.Getenv("MUSEDESK_ASR_MODEL"),
	)
}

func redactASRSecret(msg, secret string) string {
	s := strings.TrimSpace(secret)
	if s == "" || msg == "" {
		return msg
	}
	return strings.ReplaceAll(msg, s, "[REDACTED]")
}

// Transcribe uploads audioBytes to the configured OpenAI-compatible transcription API.
func (t *OpenAICompatVoiceTranscriber) Transcribe(ctx context.Context, audioBytes []byte, filename string) (string, error) {
	if t == nil || t.endpointURL == "" {
		return "", errors.New("voice transcriber endpoint not configured")
	}
	if len(audioBytes) == 0 {
		return "", errors.New("empty voice audio payload")
	}
	if len(audioBytes) > MaxWeixinVoiceBytes {
		return "", fmt.Errorf("voice audio exceeds %d byte limit", MaxWeixinVoiceBytes)
	}
	fname := strings.TrimSpace(filename)
	if fname == "" {
		fname = "wechat-voice.silk"
	}

	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, err := writer.CreateFormFile("file", fname)
	if err != nil {
		return "", fmt.Errorf("create asr multipart file: %w", err)
	}
	if _, err := part.Write(audioBytes); err != nil {
		return "", fmt.Errorf("write asr audio bytes: %w", err)
	}
	if err := writer.WriteField("model", t.model); err != nil {
		return "", fmt.Errorf("write asr model field: %w", err)
	}
	if err := writer.Close(); err != nil {
		return "", fmt.Errorf("close asr multipart body: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, t.endpointURL, &body)
	if err != nil {
		return "", errors.New(redactASRSecret(fmt.Sprintf("build asr request: %v", err), t.apiKey))
	}
	req.Header.Set("Content-Type", writer.FormDataContentType())
	if t.apiKey != "" {
		req.Header.Set("Authorization", "Bearer "+t.apiKey)
	}

	client := t.httpClient
	if client == nil {
		client = &http.Client{Timeout: asrHTTPTimeout}
	}
	resp, err := client.Do(req)
	if err != nil {
		return "", errors.New(redactASRSecret(fmt.Sprintf("asr request failed: %v", err), t.apiKey))
	}
	defer func() { _ = resp.Body.Close() }()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxASRResponseLen))
	if err != nil {
		return "", errors.New(redactASRSecret(fmt.Sprintf("read asr response: %v", err), t.apiKey))
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		redacted := redactASRSecret(strings.TrimSpace(string(raw)), t.apiKey)
		runes := []rune(redacted)
		if len(runes) > 240 {
			redacted = string(runes[:240])
		}
		return "", errors.New(redactASRSecret(fmt.Sprintf("asr http %d: %s", resp.StatusCode, redacted), t.apiKey))
	}

	var parsed struct {
		Text string `json:"text"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return "", errors.New(redactASRSecret(fmt.Sprintf("decode asr json: %v", err), t.apiKey))
	}
	text := strings.TrimSpace(parsed.Text)
	if text == "" {
		return "", errors.New("asr returned empty transcript")
	}
	return text, nil
}

// normalizeVoiceDurationSeconds normalizes WeChat play_time / voice_length fields.
// Values > 1000 are interpreted as milliseconds and rounded up to whole seconds.
func normalizeVoiceDurationSeconds(playTime, voiceLength int) int {
	raw := playTime
	if raw <= 0 {
		raw = voiceLength
	}
	if raw <= 0 {
		return 0
	}
	if raw > 1000 {
		return (raw + 999) / 1000
	}
	return raw
}

// isVoiceApprovalAttempt detects affirmative permission approval phrases from voice transcripts,
// stripping trailing punctuation frequently inserted by ASR engines (e.g. "允许。").
func isVoiceApprovalAttempt(text string) bool {
	cleaned := strings.TrimSpace(text)
	cleaned = strings.TrimRight(cleaned, "。.！!，,？?、；; ")
	cleaned = strings.TrimSpace(cleaned)
	if cleaned == "" {
		return false
	}
	lower := strings.ToLower(cleaned)
	switch lower {
	case "y", "yes", "1", "ok", "approve", "allow":
		return true
	}
	switch cleaned {
	case "允许", "同意", "批准", "通过", "确认允许", "放行":
		return true
	}
	return false
}
