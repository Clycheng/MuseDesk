import { Mic, Radio } from 'lucide-react';
import { useT } from '@/lib/i18n';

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
