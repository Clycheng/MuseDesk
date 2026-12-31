import { Check } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { EngineMenuOptionItem } from './composerEngineSwitcherHelpers';

export interface ComposerEngineOptionButtonProps {
  item: EngineMenuOptionItem;
  onSelect: () => void;
}

const BADGE_CLASS: Record<'amber' | 'muted' | 'teal', string> = {
  amber: 'ml-auto shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-700 dark:text-amber-300',
  muted: 'ml-auto max-w-[96px] truncate font-mono text-[10px] text-[var(--ink-2)]',
  teal: 'ml-auto max-w-[96px] truncate font-mono text-[10px] text-[#0f766e] dark:text-[#5eead4]',
};

export function ComposerEngineOptionButton({ item, onSelect }: ComposerEngineOptionButtonProps) {
  const { pick } = useT();
  const { active, ready, label, signedOutTag, badgeText, badgeTone } = item;

  return (
    <button
      type="button"
      disabled={!ready && !active}
      onClick={onSelect}
      className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition ${
        active
          ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)] dark:text-[#60a5fa]'
          : ready
            ? 'text-[var(--ink)] hover:bg-[var(--fill)]'
            : 'cursor-not-allowed text-[var(--ink-3)] opacity-55'
      }`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${ready ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
      {signedOutTag ? (
        <span className="min-w-0 flex-1 truncate">
          {label}
          {!ready && <span className="ml-1 text-[10.5px] font-normal">（{pick('未登录', 'Signed out')}）</span>}
        </span>
      ) : (
        <span className="truncate font-medium">{label}</span>
      )}
      {badgeText && badgeTone && <span className={BADGE_CLASS[badgeTone]}>{badgeText}</span>}
      {active && <Check size={13} strokeWidth={2.6} className="shrink-0" />}
    </button>
  );
}
