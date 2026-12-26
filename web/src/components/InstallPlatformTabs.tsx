import { useRef, type KeyboardEvent } from 'react';
import { useT } from '@/lib/i18n';
import type { InstallPlatform } from '@/lib/installPlatform';

interface InstallPlatformTabsProps {
  value: InstallPlatform;
  onChange: (next: InstallPlatform) => void;
  variant: 'app' | 'landing';
  className?: string;
}

const ITEMS: Array<{ id: InstallPlatform; label: string }> = [
  { id: 'unix', label: 'macOS / Linux' },
  { id: 'windows', label: 'Windows (PowerShell)' },
];

export function InstallPlatformTabs({ value, onChange, variant, className = '' }: InstallPlatformTabsProps) {
  const { pick } = useT();
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (idx: number, e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const nextIdx = (idx + 1) % ITEMS.length;
    const next = ITEMS[nextIdx];
    onChange(next.id);
    btnRefs.current[nextIdx]?.focus();
  };

  if (variant === 'landing') {
    return (
      <div
        role="tablist"
        aria-label={pick('操作系统平台', 'Operating System')}
        data-testid="install-platform-tabs"
        className={`inline-flex max-w-full items-center gap-0.5 rounded-full p-0.5 ${className}`}
        style={{ background: 'var(--mood-block)' }}
      >
        {ITEMS.map((item, idx) => {
          const active = value === item.id;
          return (
            <button
              key={item.id}
              ref={(el) => {
                btnRefs.current[idx] = el;
              }}
              type="button"
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              data-install-platform={item.id}
              onClick={() => onChange(item.id)}
              onKeyDown={(e) => handleKeyDown(idx, e)}
              style={active ? { background: 'var(--mood-surface)' } : undefined}
              className={`min-h-[32px] rounded-full px-3 py-1 text-[12px] whitespace-nowrap transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                active ? 'font-semibold text-[var(--ink)] shadow-xs' : 'font-medium text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      role="tablist"
      aria-label={pick('操作系统平台', 'Operating System')}
      data-testid="install-platform-tabs"
      className={`grid w-full grid-cols-2 gap-1 rounded-xl bg-[var(--fill)] p-1 sm:inline-grid sm:w-auto ${className}`}
    >
      {ITEMS.map((item, idx) => {
        const active = value === item.id;
        return (
          <button
            key={item.id}
            ref={(el) => {
              btnRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            data-install-platform={item.id}
            onClick={() => onChange(item.id)}
            onKeyDown={(e) => handleKeyDown(idx, e)}
            className={`min-h-[36px] rounded-lg px-3 py-1.5 text-[12px] whitespace-nowrap transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] sm:text-[12.5px] ${
              active
                ? 'bg-[var(--surface-solid)] font-semibold text-[var(--ink)] shadow-xs ring-1 ring-black/5 dark:ring-white/10'
                : 'font-medium text-[var(--ink-2)] hover:text-[var(--ink)]'
            }`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
