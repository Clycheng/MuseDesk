package channel

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

const (
	defaultTTSTimeout    = 5 * time.Second
	maxTTSAudioBytes     = 2 << 20 // 2 MiB
	defaultMacOSSayVoice = "Tingting"
)

// ErrTTSAudioTooLarge is returned when synthesized audio exceeds the 2 MiB safety cap.
var ErrTTSAudioTooLarge = errors.New("synthesized tts audio exceeds 2 MiB limit")

// SynthesizedAudio holds a locally synthesized audio payload ready for IM delivery.
type SynthesizedAudio struct {
	Data        []byte
	Ext         string // e.g. ".m4a"
	MimeType    string // e.g. "audio/mp4"
	DurationSec int
	Provider    string // "sherpa-onnx" | "macos-say" | "piper" | "espeak-ng"
}

// VoiceSynthesizer converts short spoken text into a local audio clip without paid APIs.
type VoiceSynthesizer interface {
	Synthesize(ctx context.Context, text string) (*SynthesizedAudio, error)
}

// ChainLocalTTSSynthesizer tries local zero-cost TTS providers in priority order
// with a hard synthesis timeout and maximum output size guard.
type ChainLocalTTSSynthesizer struct {
	providers []VoiceSynthesizer
	timeout   time.Duration
	maxBytes  int
}

// NewDefaultLocalTTSSynthesizer builds the default zero-cost local TTS chain:
// Sherpa-ONNX offline neural TTS -> OS built-in/open-source local fallback.
func NewDefaultLocalTTSSynthesizer() *ChainLocalTTSSynthesizer {
	return &ChainLocalTTSSynthesizer{
		providers: []VoiceSynthesizer{
			NewSherpaONNXProvider(),
			NewSystemLocalTTSProvider(),
		},
		timeout:  defaultTTSTimeout,
		maxBytes: maxTTSAudioBytes,
	}
}

// Synthesize generates local audio using the first available zero-cost provider.
func (c *ChainLocalTTSSynthesizer) Synthesize(ctx context.Context, text string) (*SynthesizedAudio, error) {
	cleaned := strings.TrimSpace(text)
	if cleaned == "" {
		return nil, errors.New("empty tts text")
	}
	timeout := c.timeout
	if timeout <= 0 {
		timeout = defaultTTSTimeout
	}
	maxBytes := c.maxBytes
	if maxBytes <= 0 {
		maxBytes = maxTTSAudioBytes
	}
	synthCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	var errs []string
	for _, p := range c.providers {
		if p == nil {
			continue
		}
		if err := synthCtx.Err(); err != nil {
			return nil, fmt.Errorf("tts synthesis aborted: %w", err)
		}
		audio, err := p.Synthesize(synthCtx, cleaned)
		if err != nil {
			errs = append(errs, err.Error())
			continue
		}
		if audio == nil || len(audio.Data) == 0 {
			errs = append(errs, "provider returned empty audio")
			continue
		}
		if len(audio.Data) > maxBytes {
			return nil, fmt.Errorf("%w: %d > %d", ErrTTSAudioTooLarge, len(audio.Data), maxBytes)
		}
		return audio, nil
	}
	if err := synthCtx.Err(); err != nil {
		return nil, fmt.Errorf("tts synthesis timed out: %w", err)
	}
	if len(errs) == 0 {
		return nil, errors.New("no local tts providers configured")
	}
	return nil, errors.New("all local tts providers failed: " + strings.Join(errs, "; "))
}

// SherpaONNXProvider runs local offline sherpa-onnx-offline-tts neural synthesis.
type SherpaONNXProvider struct {
	binPath, modelPath, tokensPath, lexicon, dataDir, dictDir string
	ffmpegBin, ffprobeBin, modelsRoot, tmpRoot                string
}

// NewSherpaONNXProvider creates a SherpaONNXProvider configured via env vars and standard local paths.
func NewSherpaONNXProvider() *SherpaONNXProvider { return &SherpaONNXProvider{} }

func (p *SherpaONNXProvider) resolveConfig() (bin, model, tokens, lexicon, dataDir, dictDir string, err error) {
	bin = firstNonEmpty(p.binPath, os.Getenv("MUSEDESK_SHERPA_TTS_BIN"))
	if bin == "" {
		if bin, err = exec.LookPath("sherpa-onnx-offline-tts"); err != nil {
			return "", "", "", "", "", "", errors.New("sherpa-onnx-offline-tts binary not found")
		}
	}
	model = firstNonEmpty(p.modelPath, os.Getenv("MUSEDESK_SHERPA_TTS_MODEL"))
	if model == "" {
		root := strings.TrimSpace(p.modelsRoot)
		if root == "" {
			if home, herr := os.UserHomeDir(); herr == nil {
				root = filepath.Join(home, ".musedesk", "models", "sherpa-tts")
			}
		}
		model = findFirstONNXModel(root)
	}
	if model == "" || !fileExists(model) {
		return "", "", "", "", "", "", errors.New("sherpa-onnx tts model not found")
	}
	dir := filepath.Dir(model)
	tokens = pickSibling(firstNonEmpty(p.tokensPath, os.Getenv("MUSEDESK_SHERPA_TTS_TOKENS")), dir, "tokens.txt", false)
	lexicon = pickSibling(firstNonEmpty(p.lexicon, os.Getenv("MUSEDESK_SHERPA_TTS_LEXICON")), dir, "lexicon.txt", false)
	dataDir = pickSibling(firstNonEmpty(p.dataDir, os.Getenv("MUSEDESK_SHERPA_TTS_DATA_DIR")), dir, "espeak-ng-data", true)
	dictDir = pickSibling(firstNonEmpty(p.dictDir, os.Getenv("MUSEDESK_SHERPA_TTS_DICT_DIR")), dir, "dict", true)
	return bin, model, tokens, lexicon, dataDir, dictDir, nil
}

// Synthesize generates local neural speech via sherpa-onnx-offline-tts and encodes it to .m4a.
func (p *SherpaONNXProvider) Synthesize(ctx context.Context, text string) (*SynthesizedAudio, error) {
	bin, model, tokens, lexicon, dataDir, dictDir, err := p.resolveConfig()
	if err != nil {
		return nil, err
	}
	ffmpeg, err := resolveBinary(p.ffmpegBin, "ffmpeg")
	if err != nil {
		return nil, fmt.Errorf("sherpa-onnx requires ffmpeg: %w", err)
	}
	tmpDir, err := os.MkdirTemp(p.tmpRoot, "musedesk-sherpa-tts-*")
	if err != nil {
		return nil, err
	}
	defer func() { _ = os.RemoveAll(tmpDir) }()

	wavPath, m4aPath := filepath.Join(tmpDir, "speech.wav"), filepath.Join(tmpDir, "speech.m4a")
	args := []string{"--vits-model=" + model, "--output-filename=" + wavPath}
	for _, opt := range [][2]string{
		{"--vits-tokens=", tokens},
		{"--vits-lexicon=", lexicon},
		{"--vits-data-dir=", dataDir},
		{"--vits-dict-dir=", dictDir},
	} {
		if opt[1] != "" {
			args = append(args, opt[0]+opt[1])
		}
	}
	args = append(args, "--", text)
	if err := runCommandNoShell(ctx, bin, "", args...); err != nil {
		return nil, fmt.Errorf("sherpa-onnx failed: %w", err)
	}
	return encodeToM4A(ctx, ffmpeg, p.ffprobeBin, wavPath, m4aPath, text, "sherpa-onnx")
}

// SystemLocalTTSProvider uses zero-dependency OS/open-source local speech synthesis:
// macOS `/usr/bin/say`, Linux `piper`, or Linux `espeak-ng`, encoded to `.m4a` via ffmpeg.
type SystemLocalTTSProvider struct {
	goos, sayBin, sayVoice, piperBin, piperModel, espeakBin string
	ffmpegBin, ffprobeBin, tmpRoot                          string
}

// NewSystemLocalTTSProvider creates a platform-aware zero-cost fallback TTS provider.
func NewSystemLocalTTSProvider() *SystemLocalTTSProvider {
	return &SystemLocalTTSProvider{goos: runtime.GOOS}
}

// Synthesize generates local audio via macOS say or Linux piper/espeak-ng.
func (p *SystemLocalTTSProvider) Synthesize(ctx context.Context, text string) (*SynthesizedAudio, error) {
	goos := firstNonEmpty(p.goos, runtime.GOOS)
	ffmpeg, err := resolveBinary(p.ffmpegBin, "ffmpeg")
	if err != nil {
		return nil, fmt.Errorf("system local tts requires ffmpeg: %w", err)
	}
	tmpDir, err := os.MkdirTemp(p.tmpRoot, "musedesk-sys-tts-*")
	if err != nil {
		return nil, err
	}
	defer func() { _ = os.RemoveAll(tmpDir) }()

	switch goos {
	case "darwin":
		return p.synthesizeDarwin(ctx, ffmpeg, tmpDir, text)
	case "linux":
		return p.synthesizeLinux(ctx, ffmpeg, tmpDir, text)
	default:
		return nil, fmt.Errorf("unsupported local tts os: %s", goos)
	}
}

func (p *SystemLocalTTSProvider) synthesizeDarwin(ctx context.Context, ffmpeg, tmpDir, text string) (*SynthesizedAudio, error) {
	sayBin := strings.TrimSpace(p.sayBin)
	if sayBin == "" {
		sayBin = "/usr/bin/say"
	}
	if !fileExists(sayBin) {
		var err error
		if sayBin, err = exec.LookPath("say"); err != nil {
			return nil, errors.New("macos say binary not found")
		}
	}
	voice := firstNonEmpty(p.sayVoice, os.Getenv("MUSEDESK_MACOS_SAY_VOICE"))
	if voice == "" {
		voice = defaultMacOSSayVoice
	}
	aiffPath := filepath.Join(tmpDir, "speech.aiff")
	m4aPath := filepath.Join(tmpDir, "speech.m4a")
	// Always pass "--" before text so leading "-" cannot be parsed as CLI flags.
	if err := runCommandNoShell(ctx, sayBin, "", "-v", voice, "-o", aiffPath, "--", text); err != nil {
		if ctx.Err() != nil {
			return nil, fmt.Errorf("macos say failed: %w", err)
		}
		if fallbackErr := runCommandNoShell(ctx, sayBin, "", "-o", aiffPath, "--", text); fallbackErr != nil {
			return nil, fmt.Errorf("macos say failed: %w", err)
		}
	}
	return encodeToM4A(ctx, ffmpeg, p.ffprobeBin, aiffPath, m4aPath, text, "macos-say")
}

func (p *SystemLocalTTSProvider) synthesizeLinux(ctx context.Context, ffmpeg, tmpDir, text string) (*SynthesizedAudio, error) {
	wavPath := filepath.Join(tmpDir, "speech.wav")
	m4aPath := filepath.Join(tmpDir, "speech.m4a")
	piperModel := firstNonEmpty(p.piperModel, os.Getenv("MUSEDESK_PIPER_MODEL"))
	if piperModel != "" && fileExists(piperModel) {
		if piperBin, err := resolveBinary(firstNonEmpty(p.piperBin, os.Getenv("MUSEDESK_PIPER_BIN")), "piper"); err == nil {
			if err := runCommandNoShell(ctx, piperBin, text, "--model", piperModel, "--output_file", wavPath); err == nil {
				return encodeToM4A(ctx, ffmpeg, p.ffprobeBin, wavPath, m4aPath, text, "piper")
			}
		}
	}
	espeakBin, err := resolveBinary(firstNonEmpty(p.espeakBin, os.Getenv("MUSEDESK_ESPEAK_BIN")), "espeak-ng")
	if err != nil {
		return nil, errors.New("neither piper nor espeak-ng available on linux")
	}
	if err := runCommandNoShell(ctx, espeakBin, "", "-v", "zh", "-w", wavPath, "--", text); err != nil {
		return nil, fmt.Errorf("espeak-ng failed: %w", err)
	}
	return encodeToM4A(ctx, ffmpeg, p.ffprobeBin, wavPath, m4aPath, text, "espeak-ng")
}

func encodeToM4A(ctx context.Context, ffmpegBin, ffprobeBin, inputPath, outputPath, text, provider string) (*SynthesizedAudio, error) {
	err := runCommandNoShell(ctx, ffmpegBin, "",
		"-y", "-hide_banner", "-loglevel", "error", "-i", inputPath,
		"-c:a", "aac", "-b:a", "48k", "-ac", "1", "-ar", "24000", "-movflags", "+faststart", outputPath,
	)
	if err != nil {
		return nil, fmt.Errorf("ffmpeg encode m4a failed: %w", err)
	}
	st, err := os.Stat(outputPath)
	if err != nil || st.Size() <= 0 {
		return nil, errors.New("ffmpeg produced empty m4a file")
	}
	if st.Size() > maxTTSAudioBytes {
		return nil, fmt.Errorf("%w: %d > %d", ErrTTSAudioTooLarge, st.Size(), maxTTSAudioBytes)
	}
	data, err := os.ReadFile(outputPath)
	if err != nil {
		return nil, err
	}
	return &SynthesizedAudio{
		Data: data, Ext: ".m4a", MimeType: "audio/mp4",
		DurationSec: probeAudioDurationSec(ctx, ffprobeBin, outputPath, text),
		Provider:    provider,
	}, nil
}

func probeAudioDurationSec(ctx context.Context, ffprobeBin, audioPath, text string) int {
	if bin, err := resolveBinary(ffprobeBin, "ffprobe"); err == nil {
		cmd := exec.CommandContext(ctx, bin, "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", audioPath)
		var out bytes.Buffer
		cmd.Stdout = &out
		if cmd.Run() == nil {
			if sec, perr := strconv.ParseFloat(strings.TrimSpace(out.String()), 64); perr == nil && sec > 0 {
				if rounded := int(math.Ceil(sec)); rounded >= 1 {
					return rounded
				}
			}
		}
	}
	return estimateSpokenDurationSec(text)
}

func runCommandNoShell(ctx context.Context, bin, stdin string, args ...string) error {
	cmd := exec.CommandContext(ctx, bin, args...)
	if stdin != "" {
		cmd.Stdin = strings.NewReader(stdin)
	}
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		if detail := strings.TrimSpace(stderr.String()); detail != "" {
			return fmt.Errorf("%w: %s", err, detail)
		}
		return err
	}
	return nil
}

func resolveBinary(override, fallbackName string) (string, error) {
	if s := strings.TrimSpace(override); s != "" {
		return s, nil
	}
	return exec.LookPath(fallbackName)
}

func firstNonEmpty(a, b string) string {
	if s := strings.TrimSpace(a); s != "" {
		return s
	}
	return strings.TrimSpace(b)
}

func pathExists(path string, wantDir bool) bool {
	st, err := os.Stat(path)
	return err == nil && st.IsDir() == wantDir
}

func fileExists(path string) bool { return pathExists(path, false) }

func pickSibling(current, dir, name string, wantDir bool) string {
	if current != "" {
		return current
	}
	if cand := filepath.Join(dir, name); pathExists(cand, wantDir) {
		return cand
	}
	return ""
}

func findFirstONNXModel(root string) string {
	if root == "" || !pathExists(root, true) {
		return ""
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return ""
	}
	var subDirs []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(strings.ToLower(e.Name()), ".onnx") {
			return filepath.Join(root, e.Name())
		}
		if e.IsDir() {
			subDirs = append(subDirs, filepath.Join(root, e.Name()))
		}
	}
	for _, sub := range subDirs {
		if subEntries, serr := os.ReadDir(sub); serr == nil {
			for _, se := range subEntries {
				if !se.IsDir() && strings.HasSuffix(strings.ToLower(se.Name()), ".onnx") {
					return filepath.Join(sub, se.Name())
				}
			}
		}
	}
	return ""
}
