package channel

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/musedesk/musedesk/node/internal/protocol"
)

func TestExtractSpokenSummary(t *testing.T) {
	raw := strings.Join([]string{
		"## **核心结论**：订单接口 v2.4.8 已修复，耗时降低到 3.14 秒！",
		"详情请看 [发布报告](https://example.com/report/123) 和 `node/internal/channel/bridge.go:42`。",
		"![screenshot](https://cdn.example.com/img.png)",
		"```go",
		"func secretCodeShouldNotBeRead() { panic(\"boom\") }",
		"```",
		"| 指标 | 数值 |",
		"| --- | --- |",
		"| P99 | 120ms |",
		"goroutine 42 [running]:",
		"panic: runtime error: nil pointer",
		"at handleOrder (/Users/dev/app/order.ts:88:12)",
		"/Users/dev/musedesk/node/internal/channel/voice_tts.go:10",
		"下一步建议观察 10 分钟并通知值班同事。",
		"第四句不应该出现在三句语音摘要里。",
		"<!--MUSEDESK_DETAILS-->",
		"这里是折叠详情里的长篇日志，绝对不能被读出来。",
	}, "\n")

	got := ExtractSpokenSummary(raw, 3, 140)
	if got == "" {
		t.Fatalf("expected non-empty spoken summary")
	}
	for _, forbidden := range []string{
		"secretCodeShouldNotBeRead",
		"https://",
		"example.com",
		"bridge.go",
		"voice_tts.go",
		"goroutine",
		"panic:",
		"P99",
		"第四句",
		"折叠详情",
		"**",
		"##",
		"`",
	} {
		if strings.Contains(got, forbidden) {
			t.Fatalf("spoken summary leaked forbidden token %q: %q", forbidden, got)
		}
	}
	for _, want := range []string{"核心结论", "v2.4.8", "3.14", "发布报告", "下一步建议观察 10 分钟"} {
		if !strings.Contains(got, want) {
			t.Fatalf("spoken summary missing %q: %q", want, got)
		}
	}
	if utf8.RuneCountInString(got) > 140 {
		t.Fatalf("spoken summary exceeded 140 runes: len=%d text=%q", utf8.RuneCountInString(got), got)
	}

	// Verify strict rune cap on long Chinese paragraph.
	longText := strings.Repeat("今天所有测试全部通过并且性能指标达标。", 15)
	capped := ExtractSpokenSummary(longText, 10, 50)
	if n := utf8.RuneCountInString(capped); n == 0 || n > 50 {
		t.Fatalf("expected rune cap <=50, got %d (%q)", n, capped)
	}

	// Code-only / URL-only markdown produces empty spoken text.
	if empty := ExtractSpokenSummary("```\nfmt.Println(1)\n```\nhttps://example.com/a", 3, 140); empty != "" {
		t.Fatalf("expected empty spoken summary for code/url-only markdown, got %q", empty)
	}
}

type stubTTSProvider struct {
	mu       sync.Mutex
	calls    int
	lastText string
	delay    time.Duration
	audio    *SynthesizedAudio
	err      error
}

func (s *stubTTSProvider) Synthesize(ctx context.Context, text string) (*SynthesizedAudio, error) {
	s.mu.Lock()
	s.calls++
	s.lastText = text
	delay := s.delay
	audio := s.audio
	err := s.err
	s.mu.Unlock()

	if delay > 0 {
		select {
		case <-time.After(delay):
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	if err != nil {
		return nil, err
	}
	return audio, nil
}

func TestChainLocalTTSSynthesizerFallbackTimeoutAndSizeCap(t *testing.T) {
	// 1. Primary fails -> fallback succeeds.
	primary := &stubTTSProvider{err: errors.New("sherpa binary missing")}
	fallback := &stubTTSProvider{audio: &SynthesizedAudio{
		Data:        []byte("fake-m4a-bytes"),
		Ext:         ".m4a",
		MimeType:    "audio/mp4",
		DurationSec: 4,
		Provider:    "macos-say",
	}}
	chain := &ChainLocalTTSSynthesizer{
		providers: []VoiceSynthesizer{primary, fallback},
		timeout:   2 * time.Second,
		maxBytes:  maxTTSAudioBytes,
	}
	res, err := chain.Synthesize(context.Background(), "测试语音摘要")
	if err != nil {
		t.Fatalf("expected fallback success, got err: %v", err)
	}
	if res.Provider != "macos-say" || string(res.Data) != "fake-m4a-bytes" {
		t.Fatalf("unexpected audio result: %+v", res)
	}
	if primary.calls != 1 || fallback.calls != 1 {
		t.Fatalf("expected 1 call each, got primary=%d fallback=%d", primary.calls, fallback.calls)
	}

	// 2. Hard timeout aborts slow synthesis cleanly.
	slow := &stubTTSProvider{delay: 2 * time.Second, audio: &SynthesizedAudio{Data: []byte("late")}}
	timeoutChain := &ChainLocalTTSSynthesizer{
		providers: []VoiceSynthesizer{slow},
		timeout:   80 * time.Millisecond,
		maxBytes:  maxTTSAudioBytes,
	}
	start := time.Now()
	if _, err := timeoutChain.Synthesize(context.Background(), "超时测试"); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected context.DeadlineExceeded, got %v", err)
	}
	if elapsed := time.Since(start); elapsed > time.Second {
		t.Fatalf("timeout took too long: %v", elapsed)
	}

	// 3. Output > 2 MiB rejected with ErrTTSAudioTooLarge.
	oversized := &stubTTSProvider{audio: &SynthesizedAudio{Data: bytes.Repeat([]byte("X"), maxTTSAudioBytes+1)}}
	sizeChain := &ChainLocalTTSSynthesizer{
		providers: []VoiceSynthesizer{oversized},
		timeout:   time.Second,
		maxBytes:  maxTTSAudioBytes,
	}
	if _, err := sizeChain.Synthesize(context.Background(), "超大文件测试"); !errors.Is(err, ErrTTSAudioTooLarge) {
		t.Fatalf("expected ErrTTSAudioTooLarge, got %v", err)
	}
}

func writeFakeExecutable(t *testing.T, dir, name, script string) string {
	t.Helper()
	p := filepath.Join(dir, name)
	if err := os.WriteFile(p, []byte(script), 0o755); err != nil {
		t.Fatalf("write fake executable %s: %v", name, err)
	}
	return p
}

func TestLocalTTSProvidersArgvSafetyTempCleanupAndLinuxFallbacks(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell script test stubs require POSIX")
	}
	binDir := t.TempDir()
	argvLog := filepath.Join(binDir, "argv.log")

	fakeFFmpeg := writeFakeExecutable(t, binDir, "ffmpeg", `#!/bin/sh
out=""
for arg in "$@"; do out="$arg"; done
printf "FAKE_M4A_CONTENT_OK" > "$out"
`)
	fakeFFprobe := writeFakeExecutable(t, binDir, "ffprobe", `#!/bin/sh
printf "6.2\n"
`)

	// 1. SherpaONNXProvider auto-discovers model + tokens, passes "--" before leading-dash text, cleans temp dir.
	modelsRoot := t.TempDir()
	subModelDir := filepath.Join(modelsRoot, "vits-zh")
	if err := os.MkdirAll(subModelDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(subModelDir, "model.onnx"), []byte("onnx"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(subModelDir, "tokens.txt"), []byte("tok"), 0o600); err != nil {
		t.Fatal(err)
	}
	fakeSherpa := writeFakeExecutable(t, binDir, "sherpa-onnx-offline-tts", `#!/bin/sh
log="`+argvLog+`"
: > "$log"
wav=""
for arg in "$@"; do
  printf "%s\n" "$arg" >> "$log"
  case "$arg" in
    --output-filename=*) wav="${arg#--output-filename=}" ;;
  esac
done
printf "RIFF_WAV" > "$wav"
`)
	sherpaTmp := t.TempDir()
	sherpa := &SherpaONNXProvider{
		binPath:    fakeSherpa,
		modelsRoot: modelsRoot,
		ffmpegBin:  fakeFFmpeg,
		ffprobeBin: fakeFFprobe,
		tmpRoot:    sherpaTmp,
	}
	leadingDashText := "-v --help 你好世界"
	audio, err := sherpa.Synthesize(context.Background(), leadingDashText)
	if err != nil {
		t.Fatalf("SherpaONNXProvider failed: %v", err)
	}
	if audio.Provider != "sherpa-onnx" || audio.Ext != ".m4a" || audio.MimeType != "audio/mp4" || audio.DurationSec != 7 {
		t.Fatalf("unexpected sherpa audio metadata: %+v", audio)
	}
	loggedArgs, _ := os.ReadFile(argvLog)
	if !strings.Contains(string(loggedArgs), "--\n"+leadingDashText+"\n") {
		t.Fatalf("expected '--' separator before leading-dash text, got argv:\n%s", string(loggedArgs))
	}
	if entries, _ := os.ReadDir(sherpaTmp); len(entries) != 0 {
		t.Fatalf("sherpa temp dir leaked %d entries", len(entries))
	}

	// 2. SystemLocalTTSProvider on darwin passes "--" before leading-dash text, falls back to rune duration when ffprobe fails, cleans temp dir.
	sayLog := filepath.Join(binDir, "say.log")
	fakeSay := writeFakeExecutable(t, binDir, "say", `#!/bin/sh
log="`+sayLog+`"
: > "$log"
out=""
prev=""
for arg in "$@"; do
  printf "%s\n" "$arg" >> "$log"
  if [ "$prev" = "-o" ]; then out="$arg"; fi
  prev="$arg"
done
printf "AIFF_DATA" > "$out"
`)
	missingFFprobe := writeFakeExecutable(t, binDir, "ffprobe-fail", "#!/bin/sh\nexit 1\n")
	sysTmp := t.TempDir()
	macProv := &SystemLocalTTSProvider{
		goos:       "darwin",
		sayBin:     fakeSay,
		ffmpegBin:  fakeFFmpeg,
		ffprobeBin: missingFFprobe,
		tmpRoot:    sysTmp,
	}
	macAudio, err := macProv.Synthesize(context.Background(), "-f --evil 测试语音长度估算测试语音长度估算")
	if err != nil {
		t.Fatalf("SystemLocalTTSProvider darwin failed: %v", err)
	}
	if macAudio.Provider != "macos-say" || macAudio.DurationSec < 2 || macAudio.DurationSec > 30 {
		t.Fatalf("unexpected macos-say audio: %+v", macAudio)
	}
	sayArgs, _ := os.ReadFile(sayLog)
	if !strings.Contains(string(sayArgs), "-v\nTingting\n") || !strings.Contains(string(sayArgs), "--\n-f --evil 测试语音长度估算测试语音长度估算\n") {
		t.Fatalf("unexpected say argv:\n%s", string(sayArgs))
	}
	if entries, _ := os.ReadDir(sysTmp); len(entries) != 0 {
		t.Fatalf("darwin temp dir leaked %d entries", len(entries))
	}

	// 3. SystemLocalTTSProvider on linux uses piper (stdin) when model exists, and falls back to espeak-ng otherwise.
	piperModel := filepath.Join(binDir, "zh.onnx")
	_ = os.WriteFile(piperModel, []byte("piper-model"), 0o600)
	fakePiper := writeFakeExecutable(t, binDir, "piper", `#!/bin/sh
out=""
prev=""
for arg in "$@"; do
  if [ "$prev" = "--output_file" ]; then out="$arg"; fi
  prev="$arg"
done
cat > "$out"
`)
	linuxPiper := &SystemLocalTTSProvider{
		goos:       "linux",
		piperBin:   fakePiper,
		piperModel: piperModel,
		ffmpegBin:  fakeFFmpeg,
		ffprobeBin: fakeFFprobe,
		tmpRoot:    sysTmp,
	}
	pAudio, err := linuxPiper.Synthesize(context.Background(), "Linux Piper 测试")
	if err != nil || pAudio.Provider != "piper" {
		t.Fatalf("linux piper failed: audio=%+v err=%v", pAudio, err)
	}

	fakeEspeak := writeFakeExecutable(t, binDir, "espeak-ng", `#!/bin/sh
out=""
prev=""
for arg in "$@"; do
  if [ "$prev" = "-w" ]; then out="$arg"; fi
  prev="$arg"
done
printf "ESPEAK_WAV" > "$out"
`)
	linuxEspeak := &SystemLocalTTSProvider{
		goos:       "linux",
		espeakBin:  fakeEspeak,
		ffmpegBin:  fakeFFmpeg,
		ffprobeBin: fakeFFprobe,
		tmpRoot:    sysTmp,
	}
	eAudio, err := linuxEspeak.Synthesize(context.Background(), "-x espeak 测试")
	if err != nil || eAudio.Provider != "espeak-ng" {
		t.Fatalf("linux espeak-ng failed: audio=%+v err=%v", eAudio, err)
	}
	if entries, _ := os.ReadDir(sysTmp); len(entries) != 0 {
		t.Fatalf("linux temp dir leaked %d entries", len(entries))
	}

	// 4. Real local smoke test on macOS when /usr/bin/say and ffmpeg are installed.
	if runtime.GOOS == "darwin" {
		if _, err := exec.LookPath("ffmpeg"); err == nil && fileExists("/usr/bin/say") {
			realTmp := t.TempDir()
			realProv := &SystemLocalTTSProvider{goos: "darwin", tmpRoot: realTmp}
			ctx, cancel := context.WithTimeout(context.Background(), defaultTTSTimeout)
			defer cancel()
			realAudio, rerr := realProv.Synthesize(ctx, "测试通过")
			if rerr != nil {
				t.Fatalf("real macos say + ffmpeg synthesis failed: %v", rerr)
			}
			if len(realAudio.Data) == 0 || len(realAudio.Data) > maxTTSAudioBytes || realAudio.Ext != ".m4a" {
				t.Fatalf("unexpected real m4a output: len=%d ext=%q", len(realAudio.Data), realAudio.Ext)
			}
			if entries, _ := os.ReadDir(realTmp); len(entries) != 0 {
				t.Fatalf("real synthesis temp dir leaked %d entries", len(entries))
			}
		}
	}
}

type voiceCaptureAdapter struct {
	mu           sync.Mutex
	events       []string
	texts        []string
	mediaNames   []string
	mediaMimes   []string
	mediaSizes   []int
	expCalls     int
	expErr       error
	expDurations []int
}

func (a *voiceCaptureAdapter) Kind() ChannelKind { return KindWeixin }
func (a *voiceCaptureAdapter) Status() ChannelStatus {
	return ChannelStatus{Kind: KindWeixin, Enabled: true, Configured: true, State: StateConnected}
}
func (a *voiceCaptureAdapter) Start(context.Context, func(InboundMessage)) error { return nil }
func (a *voiceCaptureAdapter) Stop()                                             {}

func (a *voiceCaptureAdapter) SendText(_ context.Context, _ OutboundTarget, _, text string) error {
	a.mu.Lock()
	a.events = append(a.events, "text")
	a.texts = append(a.texts, text)
	a.mu.Unlock()
	return nil
}

func (a *voiceCaptureAdapter) SendMedia(_ context.Context, _ OutboundTarget, filePath, name, mimeType string) error {
	data, err := os.ReadFile(filePath)
	if err != nil {
		return err
	}
	a.mu.Lock()
	a.events = append(a.events, "media:"+name)
	a.mediaNames = append(a.mediaNames, name)
	a.mediaMimes = append(a.mediaMimes, mimeType)
	a.mediaSizes = append(a.mediaSizes, len(data))
	a.mu.Unlock()
	return nil
}

func (a *voiceCaptureAdapter) SendVoiceExperimental(_ context.Context, _ OutboundTarget, filePath string, durationSec int) error {
	if _, err := os.ReadFile(filePath); err != nil {
		return err
	}
	a.mu.Lock()
	a.expCalls++
	a.expDurations = append(a.expDurations, durationSec)
	err := a.expErr
	if err == nil {
		a.events = append(a.events, "voice_exp")
	}
	a.mu.Unlock()
	return err
}

func completeTurn(b *Bridge, threadID, delta string) {
	b.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: threadID,
		Body:     map[string]any{"kind": protocol.EventKindMessageDelta, "delta": delta},
	})
	b.ObserveEnvelope(protocol.Envelope{
		Type:     protocol.EnvelopeTypeAgentEvent,
		ThreadID: threadID,
		Body:     map[string]any{"kind": protocol.EventKindTurnCompleted},
	})
}

func TestBridgeWeixinVoiceReplyCommandsOrderingAndDegradation(t *testing.T) {
	t.Setenv("MUSEDESK_WEIXIN_VOICE_NATIVE_EXPERIMENTAL", "")
	backend := &fakeBackend{
		threads: []ThreadInfo{
			{ID: "th_voice", Type: "dm", Name: "研发助手", AgentID: "ag_1", Engine: "claude"},
		},
	}
	bridge := NewBridge(t.TempDir(), backend, nil)
	adp := &voiceCaptureAdapter{}
	synth := &stubTTSProvider{audio: &SynthesizedAudio{
		Data:        []byte("M4A_AUDIO_PAYLOAD"),
		Ext:         ".m4a",
		MimeType:    "audio/mp4",
		DurationSec: 5,
		Provider:    "macos-say",
	}}
	bridge.mu.Lock()
	bridge.adapters[KindWeixin] = adp
	bridge.mu.Unlock()
	bridge.SetVoiceSynthesizer(synth)

	// 1. Default mode "auto": inbound voice triggers text FIRST, then .m4a audio card.
	replyBody := "结论：已完成语音模块接入。\n<!--MUSEDESK_DETAILS-->\n" + strings.Repeat("详细堆栈和代码实现日志。", 12)
	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_1", Text: "看下进展", ContextToken: "ct1", IsVoice: true})
	completeTurn(bridge, "th_voice", replyBody)

	waitForCondition(t, 2*time.Second, func() bool {
		adp.mu.Lock()
		defer adp.mu.Unlock()
		return len(adp.events) >= 2
	})
	adp.mu.Lock()
	if adp.events[0] != "text" || adp.events[1] != "media:语音摘要-5s.m4a" {
		t.Fatalf("expected text first then .m4a card, got events=%+v", adp.events)
	}
	if adp.mediaMimes[0] != "audio/mp4" || adp.mediaSizes[0] != len("M4A_AUDIO_PAYLOAD") {
		t.Fatalf("unexpected media metadata: mime=%v size=%v", adp.mediaMimes, adp.mediaSizes)
	}
	if !strings.Contains(adp.texts[0], "展开") {
		t.Fatalf("expected primary text summary with expand footer, got: %q", adp.texts[0])
	}
	adp.mu.Unlock()

	synth.mu.Lock()
	spokenSent := synth.lastText
	synth.mu.Unlock()
	if strings.Contains(spokenSent, "详细堆栈") || !strings.Contains(spokenSent, "已完成语音模块接入") {
		t.Fatalf("expected spoken summary stripped of details, got: %q", spokenSent)
	}

	// 2. Default mode "auto": text inbound does NOT trigger TTS.
	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_1", Text: "纯文字提问", ContextToken: "ct2", IsVoice: false})
	completeTurn(bridge, "th_voice", "收到，纯文字回复。")
	waitForCondition(t, 2*time.Second, func() bool {
		adp.mu.Lock()
		defer adp.mu.Unlock()
		return len(adp.texts) >= 2
	})
	time.Sleep(60 * time.Millisecond)
	synth.mu.Lock()
	if synth.calls != 1 {
		t.Fatalf("expected no TTS on text inbound in auto mode, calls=%d", synth.calls)
	}
	synth.mu.Unlock()

	// 3. Explicit Chinese toggle commands (never forwarded to orchestrator).
	backend.mu.Lock()
	dispatchedBefore := len(backend.dispatched)
	backend.mu.Unlock()

	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_1", Text: "语音回复开", ContextToken: "ct3"})
	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_1", Text: "语音回复关", ContextToken: "ct3"})
	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_1", Text: "语音回复自动", ContextToken: "ct3"})
	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_1", Text: "开启语音回复", ContextToken: "ct3"})

	backend.mu.Lock()
	if len(backend.dispatched) != dispatchedBefore {
		t.Fatalf("voice toggle commands must not forward to orchestrator: before=%d after=%d", dispatchedBefore, len(backend.dispatched))
	}
	backend.mu.Unlock()

	adp.mu.Lock()
	tail := adp.texts[len(adp.texts)-4:]
	adp.mu.Unlock()
	if tail[0] != VoiceReplyOnNotice || tail[1] != VoiceReplyOffNotice || tail[2] != VoiceReplyAutoNotice || tail[3] != VoiceReplyOnNotice {
		t.Fatalf("unexpected voice command confirmation notices: %+v", tail)
	}

	// 4. In "always" mode (from 开启语音回复 above), even text inbound triggers .m4a audio card.
	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_1", Text: "文字消息也要语音", ContextToken: "ct4", IsVoice: false})
	completeTurn(bridge, "th_voice", "始终语音模式测试成功。")
	waitForCondition(t, 2*time.Second, func() bool {
		adp.mu.Lock()
		defer adp.mu.Unlock()
		return len(adp.mediaNames) >= 2
	})

	// 5. Silent degradation on TTS error: primary text reply still delivered without error spam.
	synth.mu.Lock()
	synth.err = errors.New("ffmpeg missing")
	callsBeforeErr := synth.calls
	synth.mu.Unlock()
	adp.mu.Lock()
	textsBeforeErr := len(adp.texts)
	mediaBeforeErr := len(adp.mediaNames)
	adp.mu.Unlock()

	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_1", Text: "测试降级", ContextToken: "ct5", IsVoice: true})
	completeTurn(bridge, "th_voice", "即使本地 TTS 失败，文字回复依然完整送达。")
	waitForCondition(t, 2*time.Second, func() bool {
		adp.mu.Lock()
		textDone := len(adp.texts) > textsBeforeErr
		adp.mu.Unlock()
		synth.mu.Lock()
		ttsAttempted := synth.calls > callsBeforeErr
		synth.mu.Unlock()
		return textDone && ttsAttempted
	})
	adp.mu.Lock()
	if len(adp.texts) != textsBeforeErr+1 || len(adp.mediaNames) != mediaBeforeErr {
		t.Fatalf("expected silent degradation (text only, no extra error reply): texts=%d media=%d", len(adp.texts), len(adp.mediaNames))
	}
	adp.mu.Unlock()

	// 6. Mode "off" suppresses voice even on inbound voice.
	synth.mu.Lock()
	synth.err = nil
	callsBeforeOff := synth.calls
	synth.mu.Unlock()
	adp.mu.Lock()
	textsBeforeOff := len(adp.texts)
	adp.mu.Unlock()
	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_1", Text: "关闭语音回复", ContextToken: "ct6"})
	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_1", Text: "发语音但已关", ContextToken: "ct6", IsVoice: true})
	completeTurn(bridge, "th_voice", "已关闭语音回复测试。")
	waitForCondition(t, 2*time.Second, func() bool {
		adp.mu.Lock()
		defer adp.mu.Unlock()
		if len(adp.texts) <= textsBeforeOff {
			return false
		}
		for _, txt := range adp.texts[textsBeforeOff:] {
			if strings.Contains(txt, "已关闭语音回复测试。") {
				return true
			}
		}
		return false
	})
	time.Sleep(40 * time.Millisecond)
	synth.mu.Lock()
	if synth.calls != callsBeforeOff {
		t.Fatalf("expected off mode to skip TTS completely, before=%d after=%d", callsBeforeOff, synth.calls)
	}
	synth.mu.Unlock()

	// 7. Experimental native voice_item switch with automatic fallback to file_item on failure.
	t.Setenv("MUSEDESK_WEIXIN_VOICE_NATIVE_EXPERIMENTAL", "1")
	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_1", Text: "语音回复开", ContextToken: "ct7"})
	adp.mu.Lock()
	adp.expErr = errors.New("ilink rejected voice_item")
	mediaBeforeExp := len(adp.mediaNames)
	adp.mu.Unlock()

	bridge.handleInbound(InboundMessage{Channel: KindWeixin, ChatID: "wx_1", Text: "实验开关回退测试", ContextToken: "ct7"})
	completeTurn(bridge, "th_voice", "实验原生语音失败时自动回退文件卡片。")
	waitForCondition(t, 2*time.Second, func() bool {
		adp.mu.Lock()
		defer adp.mu.Unlock()
		return adp.expCalls >= 1 && len(adp.mediaNames) > mediaBeforeExp
	})
}

func TestWeixinAdapterSendVoiceExperimentalPayload(t *testing.T) {
	var mu sync.Mutex
	var uploadReq map[string]any
	var sendReq map[string]any
	var uploadedCipher []byte

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ilink/bot/getuploadurl":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			mu.Lock()
			uploadReq = body
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"ret": 0, "upload_param": "up_voice_param"})
		case "/c2c/upload":
			raw, _ := io.ReadAll(r.Body)
			mu.Lock()
			uploadedCipher = raw
			mu.Unlock()
			w.Header().Set("x-encrypted-param", "enc_voice_param_final")
			w.WriteHeader(http.StatusOK)
		case "/ilink/bot/sendmessage":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			mu.Lock()
			sendReq = body
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"ret": 0})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	adapter := NewWeixinAdapter(WeixinConfig{
		Enabled:  true,
		BotToken: "tok_exp_voice",
		BaseURL:  srv.URL,
	}, nil)
	adapter.cdnBase = srv.URL

	tmpDir := t.TempDir()
	audioBytes := []byte("MOCK_SILK_OR_M4A_VOICE_BYTES_12345")
	audioFile := filepath.Join(tmpDir, "语音摘要-7s.m4a")
	if err := os.WriteFile(audioFile, audioBytes, 0o600); err != nil {
		t.Fatal(err)
	}

	target := OutboundTarget{Channel: KindWeixin, ChatID: "wx_user@im.wechat", ContextToken: "ctx_v1"}
	if err := adapter.SendVoiceExperimental(context.Background(), target, audioFile, 7); err != nil {
		t.Fatalf("SendVoiceExperimental failed: %v", err)
	}

	mu.Lock()
	defer mu.Unlock()
	if got, _ := uploadReq["media_type"].(float64); int(got) != 4 {
		t.Fatalf("expected getuploadurl media_type=4, got %+v", uploadReq)
	}
	if len(uploadedCipher) == 0 {
		t.Fatalf("expected encrypted audio uploaded to CDN")
	}
	aesKeyHex, _ := uploadReq["aeskey"].(string)
	key, err := decodeILinkAESKey(aesKeyHex)
	if err != nil {
		t.Fatalf("decode aeskey failed: %v", err)
	}
	plain, err := aesECBDecryptPKCS7(uploadedCipher, key)
	if err != nil || !bytes.Equal(plain, audioBytes) {
		t.Fatalf("decrypted CDN payload mismatch: plain=%q err=%v", string(plain), err)
	}

	msgObj, _ := sendReq["msg"].(map[string]any)
	items, _ := msgObj["item_list"].([]any)
	if len(items) != 1 {
		t.Fatalf("expected 1 item in sendmessage, got %+v", sendReq)
	}
	item0, _ := items[0].(map[string]any)
	if gotType, _ := item0["type"].(float64); int(gotType) != 3 {
		t.Fatalf("expected voice item type=3, got %+v", item0)
	}
	vi, _ := item0["voice_item"].(map[string]any)
	if encType, _ := vi["encode_type"].(float64); int(encType) != 6 {
		t.Fatalf("expected voice_item encode_type=6, got %+v", vi)
	}
	if pt, _ := vi["playtime"].(float64); int(pt) != 7000 {
		t.Fatalf("expected voice_item playtime=7000, got %+v", vi)
	}
	media, _ := vi["media"].(map[string]any)
	if media["encrypt_query_param"] != "enc_voice_param_final" {
		t.Fatalf("expected encrypt_query_param='enc_voice_param_final', got %+v", media)
	}

	// Oversized audio (> 2 MiB) rejected locally before upload.
	bigFile := filepath.Join(tmpDir, "big.m4a")
	if err := os.WriteFile(bigFile, make([]byte, maxTTSAudioBytes+1), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := adapter.SendVoiceExperimental(context.Background(), target, bigFile, 10); err == nil {
		t.Fatalf("expected oversized voice file to be rejected")
	}
}
