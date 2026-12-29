import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Radio, ShieldCheck, Square, Volume2, VolumeX, X } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { useVoiceSummaryTTS } from '@/features/voice/useVoiceSummaryTTS';
import { useWalkieTalkie } from '@/features/voice/useWalkieTalkie';
import {
  detectNewlyCompletedAgentMessage,
  extractVoiceSummary,
  type ThreadTailSnapshot,
} from '@/features/voice/voiceSummary';
import type { Thread } from '@/types/musedesk';

export interface WalkieTalkieToolbarButtonProps {
  active: boolean;
  recording: boolean;
  speaking: boolean;
  onToggle: () => void;
}

export function WalkieTalkieToolbarButton({
  active,
  recording,
  speaking,
  onToggle,
}: WalkieTalkieToolbarButtonProps) {
  const { pick } = useT();
  return (
    <button
      type="button"
      data-testid="walkie-mode-toggle"
      aria-pressed={active}
      onClick={onToggle}
      title={pick(
        active ? '退出对讲模式' : '开启语音对讲模式（按住说话，高危操作需点击确认）',
        active ? 'Exit walkie-talkie mode' : 'Open walkie-talkie mode (hold to talk, confirmations required)',
      )}
      className={`inline-flex min-h-[40px] min-w-[40px] items-center justify-center gap-1 rounded-full px-2.5 text-xs font-semibold transition sm:min-h-[34px] sm:min-w-0 ${
        recording
          ? 'bg-red-500 text-white shadow-sm'
          : active || speaking
            ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/35'
            : 'bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]'
      }`}
    >
      {recording ? <Radio size={14} className="animate-pulse" /> : <Mic size={14} />}
      <span className="hidden sm:inline">{pick('对讲', 'Voice')}</span>
    </button>
  );
}

export interface WalkieTalkieButtonProps {
  modeActive: boolean;
  supported: boolean;
  recording: boolean;
  cancelling: boolean;
  interimTranscript: string;
  error: string | null;
  ttsSupported: boolean;
  ttsSpeaking: boolean;
  autoReadEnabled: boolean;
  onToggleAutoRead: () => void;
  onStopTTS: () => void;
  onStartTalking: (clientY?: number) => void;
  onUpdatePointerY: (clientY: number) => void;
  onStopTalking: () => void;
  onCancelTalking: () => void;
  onToggleTalking: () => void;
  onCloseMode: () => void;
}

export function WalkieTalkieButton({
  modeActive,
  supported,
  recording,
  cancelling,
  interimTranscript,
  error,
  ttsSupported,
  ttsSpeaking,
  autoReadEnabled,
  onToggleAutoRead,
  onStopTTS,
  onStartTalking,
  onUpdatePointerY,
  onStopTalking,
  onCancelTalking,
  onToggleTalking,
  onCloseMode,
}: WalkieTalkieButtonProps) {
  const { pick } = useT();
  const pointerActiveRef = useRef(false);

  if (!modeActive && !ttsSpeaking) {
    return null;
  }

  return (
    <div
      data-testid="walkie-panel"
      className="mb-2 flex flex-col gap-2 rounded-2xl border border-[var(--sep)]/80 bg-[var(--fill)]/70 px-3 py-2.5"
    >
      {ttsSpeaking && (
        <button
          type="button"
          data-testid="tts-interrupt-pill"
          onClick={(e) => {
            e.stopPropagation();
            onStopTTS();
          }}
          className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full bg-amber-500/18 px-3.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-500/26 dark:bg-amber-500/22 dark:text-amber-200"
        >
          <Square size={12} className="fill-current" />
          <span>{pick('正在播报摘要 · 点此打断播报', 'Speaking summary · Tap to interrupt')}</span>
        </button>
      )}

      {modeActive && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              data-testid="voice-security-badge"
              className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/18 dark:text-emerald-300"
            >
              <ShieldCheck size={12} />
              <span>
                {pick(
                  '语音安全保护中（高危操作需点击确认）',
                  'Voice safety active (confirmations required)',
                )}
              </span>
            </span>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="voice-autoread-toggle"
                aria-pressed={autoReadEnabled}
                disabled={!ttsSupported}
                onClick={onToggleAutoRead}
                title={
                  ttsSupported
                    ? pick('新回复完成后自动播报前 3 行摘要', 'Auto-read 3-line summary of new replies')
                    : pick('当前浏览器不支持语音播报', 'Speech synthesis unsupported in this browser')
                }
                className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition ${
                  autoReadEnabled
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'bg-[var(--surface-solid)]/80 text-[var(--ink-2)] hover:bg-[var(--fill-strong)]'
                } disabled:opacity-50`}
              >
                {autoReadEnabled ? <Volume2 size={12} /> : <VolumeX size={12} />}
                <span>{pick('自动播报', 'Auto-read')}</span>
              </button>

              <button
                type="button"
                data-testid="walkie-close-btn"
                onClick={onCloseMode}
                aria-label={pick('退出对讲模式', 'Close walkie-talkie mode')}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface-solid)]/80 text-[var(--ink-3)] hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
              >
                <X size={13} />
              </button>
            </div>
          </div>

          {(recording || interimTranscript) && (
            <div
              data-testid="walkie-interim-pill"
              className={`rounded-xl px-3 py-2 text-xs leading-relaxed ${
                cancelling
                  ? 'bg-red-500/12 text-red-700 dark:text-red-300'
                  : 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
              }`}
            >
              {cancelling
                ? pick('松开手指即可取消本次语音发送', 'Release to cancel voice message')
                : interimTranscript || pick('正在聆听… 请开始说话', 'Listening… speak now')}
            </div>
          )}

          {error && (
            <div
              data-testid="walkie-error-hint"
              role="status"
              className="flex items-center gap-1.5 rounded-xl bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-800 dark:text-amber-300"
            >
              <MicOff size={13} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="walkie-hold-btn"
              disabled={!supported}
              onPointerDown={(e) => {
                if (!supported || e.button > 0) return;
                e.preventDefault();
                pointerActiveRef.current = true;
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  // Synthetic or unsupported pointer capture
                }
                onStartTalking(e.clientY);
              }}
              onPointerMove={(e) => {
                if (!pointerActiveRef.current) return;
                onUpdatePointerY(e.clientY);
              }}
              onPointerUp={(e) => {
                if (!pointerActiveRef.current) return;
                pointerActiveRef.current = false;
                try {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                } catch {
                  // Ignore if not captured
                }
                onStopTalking();
              }}
              onPointerCancel={() => {
                if (!pointerActiveRef.current) return;
                pointerActiveRef.current = false;
                onCancelTalking();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && recording) {
                  e.preventDefault();
                  onCancelTalking();
                } else if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
                  e.preventDefault();
                  onToggleTalking();
                }
              }}
              className={`inline-flex min-h-[44px] flex-1 touch-none select-none items-center justify-center gap-2 rounded-full px-4 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                cancelling
                  ? 'bg-red-500 text-white shadow-sm'
                  : recording
                    ? 'bg-[var(--accent)] text-white shadow-sm ring-4 ring-[var(--accent-soft)]'
                    : 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs hover:bg-[var(--fill-strong)]'
              }`}
            >
              <Mic size={15} className={recording ? 'animate-pulse' : ''} />
              <span>
                {cancelling
                  ? pick('松开取消发送', 'Release to cancel')
                  : recording
                    ? pick('松开发送 · 上滑取消', 'Release to send · Slide up to cancel')
                    : pick('按住说话 / 松开发送（上滑取消）', 'Hold to talk / Release to send (slide up to cancel)')}
              </span>
            </button>

            {supported && (
              <button
                type="button"
                data-testid="walkie-tap-toggle-btn"
                onClick={onToggleTalking}
                title={pick(recording ? '结束并发送' : '点按开始/结束说话', recording ? 'Stop & send' : 'Tap to toggle talk')}
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-full bg-[var(--surface-solid)] px-3 text-[11px] font-medium text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"
              >
                {recording ? pick('发送', 'Send') : pick('点按说', 'Tap')}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function useComposerWalkieTalkie(activeThread: Thread, onSendVoiceOverride?: (text: string) => void) {
  const [modeActive, setModeActive] = useState(false);
  const tts = useVoiceSummaryTTS(activeThread.id);

  const handleSendVoice = useCallback(
    (transcript: string) => {
      const clean = transcript.trim();
      if (!clean) return;
      if (onSendVoiceOverride) {
        onSendVoiceOverride(clean);
        return;
      }
      useWorkspaceStore.getState().sendMessage(clean, { voiceOrigin: true });
    },
    [onSendVoiceOverride],
  );

  const walkie = useWalkieTalkie({
    threadId: activeThread.id,
    onSendVoice: handleSendVoice,
    onInterruptTTS: tts.stop,
  });

  // Watch activeThread.messages for newly completed agent replies (never historical replay).
  const tailSnapRef = useRef<ThreadTailSnapshot>({
    threadId: activeThread.id,
    tailId: activeThread.messages.length > 0 ? activeThread.messages[activeThread.messages.length - 1].id : null,
    tailStreaming: Boolean(
      activeThread.messages.length > 0 && activeThread.messages[activeThread.messages.length - 1].streaming,
    ),
    count: activeThread.messages.length,
    enteredAtMs: Date.now(),
  });
  const lastSpokenMsgIdRef = useRef<string | null>(null);

  useEffect(() => {
    const { message, nextSnapshot } = detectNewlyCompletedAgentMessage(
      tailSnapRef.current,
      activeThread.id,
      activeThread.messages,
      lastSpokenMsgIdRef.current,
    );
    tailSnapRef.current = nextSnapshot;

    if (message && tts.autoReadEnabled && !walkie.recording) {
      const summary = extractVoiceSummary(message.text);
      if (summary) {
        lastSpokenMsgIdRef.current = message.id;
        tts.speak(summary);
      }
    }
  }, [activeThread.id, activeThread.messages, tts.autoReadEnabled, tts.speak, walkie.recording]);

  // Tap/click anywhere while TTS is speaking immediately interrupts playback.
  useEffect(() => {
    if (!tts.speaking || typeof window === 'undefined') return;
    const interrupt = () => tts.stop();
    window.addEventListener('pointerdown', interrupt, { capture: true });
    return () => window.removeEventListener('pointerdown', interrupt, { capture: true });
  }, [tts.speaking, tts.stop]);

  const toggleMode = useCallback(() => {
    setModeActive((prev) => {
      if (prev) {
        walkie.cancelTalking();
      }
      return !prev;
    });
  }, [walkie.cancelTalking]);

  const closeMode = useCallback(() => {
    walkie.cancelTalking();
    setModeActive(false);
  }, [walkie.cancelTalking]);

  return {
    modeActive,
    toggleMode,
    closeMode,
    walkie,
    tts,
  };
}
