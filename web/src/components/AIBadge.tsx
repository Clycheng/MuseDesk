import { useT } from '@/lib/i18n';

export interface AIBadgeProps {
  active?: boolean;
  className?: string;
}

/**
 * Subtle grayscale AI badge shown next to AI employee names in Simple mode.
 * Meets WCAG AA contrast on both regular surfaces (5.0:1+) and blue active rows (4.6:1+).
 */
export function AIBadge({ active = false, className = '' }: AIBadgeProps) {
  const { pick } = useT();
  return (
    <span
      data-testid="ai-badge"
      aria-label={pick('AI 员工', 'AI Employee')}
      className={`inline-flex h-[16px] shrink-0 items-center rounded-[4px] px-1 text-[9.5px] leading-none font-semibold tracking-[0.04em] select-none ${
        active
          ? 'border border-white/28 bg-white/16 text-white/95'
          : 'border border-black/10 bg-[var(--fill)] text-[var(--ink-2)] dark:border-white/12'
      } ${className}`}
    >
      AI
    </span>
  );
}
