import { useRef } from 'react';
import { Mic, MicOff, ShieldCheck, Square, Volume2, VolumeX, X } from 'lucide-react';
import { useT } from '@/lib/i18n';

export { useComposerWalkieTalkie } from './useComposerWalkieTalkie';
export { WalkieTalkieToolbarButton, type WalkieTalkieToolbarButtonProps } from './WalkieTalkieToolbarButton';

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

export function WalkieTalkieButton(props: WalkieTalkieButtonProps) {
  const {
    modeActive, supported, recording, cancelling, interimTranscript, error, ttsSupported,
    ttsSpeaking, autoReadEnabled, onToggleAutoRead, onStopTTS, onStartTalking, onUpdatePointerY,
    onStopTalking, onCancelTalking, onToggleTalking, onCloseMode,
  } = props;
  const { pick } = useT();
  const pointerActiveRef = useRef(false);

  if (!modeActive && !ttsSpeaking) return null;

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
              <span>{pick('语音安全保护中（高危操作需点击确认）', 'Voice safety active (confirmations required)')}</span>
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
