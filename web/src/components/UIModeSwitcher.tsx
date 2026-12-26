import { Sparkles, Terminal } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';

export interface UIModeSwitcherProps {
  value: UIMode;
  onChange: (mode: UIMode) => void;
  size?: 'sm' | 'md';
  compactLabels?: boolean;
  fullWidth?: boolean;
  className?: string;
}

export function UIModeSwitcher({
  value,
  onChange,
  size = 'md',
  compactLabels = false,
  fullWidth = false,
  className = '',
}: UIModeSwitcherProps) {
  const { pick } = useT();

  const options: Array<{ mode: UIMode; label: string; icon: 'sparkles' | 'terminal' }> = [
    {
      mode: 'simple',
      label: compactLabels ? pick('简洁', 'Simple') : pick('简洁模式', 'Simple'),
      icon: 'sparkles',
    },
    {
      mode: 'geek',
      label: compactLabels ? pick('极客', 'Geek') : pick('极客模式', 'Geek'),
      icon: 'terminal',
    },
  ];

  const isSm = size === 'sm';

  return (
    <div
      role="radiogroup"
      aria-label={pick('工作台视角', 'View Mode')}
      className={`grid grid-cols-2 gap-0.5 bg-[var(--fill)] p-0.5 ${
        isSm ? 'rounded-lg' : 'rounded-xl'
      } ${fullWidth ? 'w-full' : 'inline-grid'} ${className}`}
    >
      {options.map((opt) => {
        const active = value === opt.mode;
        const Icon = opt.icon === 'sparkles' ? Sparkles : Terminal;
        return (
          <button
            key={opt.mode}
            type="button"
            role="radio"
            aria-checked={active}
            data-ui-mode-option={opt.mode}
            onClick={() => {
              if (!active) onChange(opt.mode);
            }}
            className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
              isSm ? 'h-8 rounded-md px-2 text-[11.5px]' : 'h-8.5 rounded-[10px] px-2.5 text-xs'
            } ${
              active
                ? 'bg-[var(--surface-solid)] font-semibold text-[var(--ink)] shadow-xs ring-1 ring-black/5 dark:ring-white/10'
                : 'font-medium text-[var(--ink-2)] hover:text-[var(--ink)]'
            }`}
          >
            <Icon
              size={12}
              className={`shrink-0 ${
                active ? 'text-[var(--accent)] dark:text-[#60a5fa]' : 'text-[var(--ink-3)]'
              }`}
            />
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
