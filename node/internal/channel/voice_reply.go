package channel

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	voiceReplyModeAuto   = "auto"
	voiceReplyModeAlways = "always"
	voiceReplyModeOff    = "off"

	// VoiceReplyOnNotice confirms enabling always-on WeChat local TTS audio card replies.
	VoiceReplyOnNotice = "🎙️ 已开启微信语音回复（每条回复将附发 3 行本地合成 .m4a 语音卡片，零付费 API；发「语音回复关」可关闭）。"
	// VoiceReplyOffNotice confirms disabling WeChat voice replies.
	VoiceReplyOffNotice = "🔇 已关闭微信语音回复（已恢复纯文字回复）。"
	// VoiceReplyAutoNotice confirms switching back to auto voice replies (triggered only on voice input).
	VoiceReplyAutoNotice = "🎙️ 已切回自动语音回复（仅当你发微信语音时附发语音卡片）。"
)

// ExperimentalVoiceSender is optionally implemented by channel adapters that support
// experimental native voice_item delivery behind an explicit env opt-in flag.
type ExperimentalVoiceSender interface {
	SendVoiceExperimental(ctx context.Context, target OutboundTarget, filePath string, durationSec int) error
}

// SetVoiceSynthesizer replaces the Bridge's local TTS synthesizer (useful for tests).
func (b *Bridge) SetVoiceSynthesizer(synth VoiceSynthesizer) {
	b.mu.Lock()
	b.voiceSynth = synth
	b.mu.Unlock()
}

func (b *Bridge) getVoiceReplyMode(key string) string {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.voiceModes == nil {
		return voiceReplyModeAuto
	}
	if mode := b.voiceModes[key]; mode != "" {
		return mode
	}
	return voiceReplyModeAuto
}

func (b *Bridge) setVoiceReplyMode(key, mode string) {
	b.mu.Lock()
	if b.voiceModes == nil {
		b.voiceModes = map[string]string{}
	}
	b.voiceModes[key] = mode
	b.mu.Unlock()
}

// handleVoiceReplyCommand handles exact Chinese voice-reply preference commands
// without forwarding them to the AI orchestrator.
func (b *Bridge) handleVoiceReplyCommand(target OutboundTarget, key, text string) bool {
	if target.Channel != KindWeixin {
		return false
	}
	switch strings.TrimSpace(text) {
	case "语音回复开", "开启语音回复":
		b.setVoiceReplyMode(key, voiceReplyModeAlways)
		b.sendReply(target, "MuseDesk 语音回复", VoiceReplyOnNotice)
		return true
	case "语音回复关", "关闭语音回复":
		b.setVoiceReplyMode(key, voiceReplyModeOff)
		b.sendReply(target, "MuseDesk 语音回复", VoiceReplyOffNotice)
		return true
	case "语音回复自动":
		b.setVoiceReplyMode(key, voiceReplyModeAuto)
		b.sendReply(target, "MuseDesk 语音回复", VoiceReplyAutoNotice)
		return true
	default:
		return false
	}
}

func (b *Bridge) shouldSendVoiceReply(target OutboundTarget, voiceOrigin bool) bool {
	if target.Channel != KindWeixin {
		return false
	}
	switch b.getVoiceReplyMode(chatKey(target.Channel, target.ChatID)) {
	case voiceReplyModeAlways:
		return true
	case voiceReplyModeOff:
		return false
	default:
		return voiceOrigin
	}
}

// sendVoiceSummaryReply synthesizes a concise 3-sentence local TTS audio card and
// uploads it to WeChat. Any synthesis or upload failure degrades silently (slog.Warn only).
func (b *Bridge) sendVoiceSummaryReply(target OutboundTarget, rawReplyText string) {
	spoken := ExtractSpokenSummary(rawReplyText, defaultSpokenMaxSentences, defaultSpokenMaxRunes)
	if spoken == "" {
		return
	}
	b.mu.Lock()
	synth := b.voiceSynth
	adapter := b.adapters[target.Channel]
	b.mu.Unlock()
	if synth == nil || adapter == nil {
		return
	}

	synthCtx, synthCancel := context.WithTimeout(context.Background(), defaultTTSTimeout)
	audio, err := synth.Synthesize(synthCtx, spoken)
	synthCancel()
	if err != nil {
		slog.Warn("channel local tts synthesis failed", "channel", target.Channel, "err", err)
		return
	}
	if audio == nil || len(audio.Data) == 0 || len(audio.Data) > maxTTSAudioBytes {
		slog.Warn("channel local tts returned invalid audio payload", "channel", target.Channel)
		return
	}

	dur := audio.DurationSec
	if dur <= 0 {
		dur = estimateSpokenDurationSec(spoken)
	}
	ext := strings.TrimSpace(audio.Ext)
	if ext == "" {
		ext = ".m4a"
	}
	mime := strings.TrimSpace(audio.MimeType)
	if mime == "" {
		mime = "audio/mp4"
	}

	tmpDir, err := os.MkdirTemp("", "musedesk-voice-card-*")
	if err != nil {
		slog.Warn("channel tts temp dir failed", "err", err)
		return
	}
	defer func() { _ = os.RemoveAll(tmpDir) }()

	fileName := fmt.Sprintf("语音摘要-%ds%s", dur, ext)
	audioPath := filepath.Join(tmpDir, fileName)
	if err := os.WriteFile(audioPath, audio.Data, 0o600); err != nil {
		slog.Warn("channel tts write temp file failed", "err", err)
		return
	}

	upCtx, upCancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer upCancel()

	if strings.TrimSpace(os.Getenv("MUSEDESK_WEIXIN_VOICE_NATIVE_EXPERIMENTAL")) == "1" {
		if expSender, ok := adapter.(ExperimentalVoiceSender); ok {
			if err := expSender.SendVoiceExperimental(upCtx, target, audioPath, dur); err == nil {
				return
			} else {
				slog.Warn("weixin experimental voice_item failed, falling back to file_item", "err", err)
			}
		}
	}

	if err := adapter.SendMedia(upCtx, target, audioPath, fileName, mime); err != nil {
		slog.Warn("channel send voice summary media failed", "channel", target.Channel, "err", err)
	}
}
