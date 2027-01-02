import { Bookmark } from 'lucide-react';
import { useT } from '@/lib/i18n';

export interface ComposerSnippetsButtonProps {
  open: boolean;
  onToggle: () => void;
}

export function ComposerSnippetsButton({ open, onToggle }: ComposerSnippetsButtonProps) {
  const { pick } = useT();
  const label = pick('使用指令模板', 'Use prompt snippets');

  return (
    <button
      type="button"
      data-testid="composer-snippets-btn"
      aria-expanded={open}
      aria-label={label}
      title={label}
      onClick={onToggle}
      className={`inline-flex min-h-[40px] min-w-[40px] items-center justify-center gap-1 rounded-full px-2.5 text-xs font-medium transition sm:min-h-[34px] sm:min-w-0 ${
        open
          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
          : 'bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]'
      }`}
    >
      <Bookmark size={13} aria-hidden="true" />
      <span className="hidden sm:inline">{pick('模板', 'Snippets')}</span>
    </button>
  );
}
