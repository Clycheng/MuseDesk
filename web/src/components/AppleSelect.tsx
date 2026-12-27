import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown } from 'lucide-react';
import { formatBadgeCount } from '@musedesk/core';

export interface AppleSelectOption {
  value: string;
  label: string;
  badge?: string | number;
  description?: string;
  colorDot?: string;
  attentionCount?: number;
  attentionUrgent?: boolean;
}

interface AppleSelectProps {
  value: string;
  options: AppleSelectOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  icon?: ReactNode;
  placeholder?: string;
  size?: 'sm' | 'md';
  variant?: 'filled' | 'surface';
  className?: string;
  align?: 'left' | 'right';
  triggerAttentionCount?: number;
  triggerAttentionUrgent?: boolean;
  triggerAttentionTitle?: string;
  testId?: string;
  optionAttentionTestIdPrefix?: string;
}

const POPOVER_SPRING = { type: 'spring' as const, stiffness: 520, damping: 36, mass: 0.7 };

export function AppleSelect({
  value,
  options,
  onChange,
  ariaLabel,
  icon,
  placeholder = '请选择',
  size = 'sm',
  variant = 'filled',
  className = '',
  align = 'left',
  triggerAttentionCount = 0,
  triggerAttentionUrgent = false,
  triggerAttentionTitle,
  testId,
  optionAttentionTestIdPrefix,
}: AppleSelectProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const heightCls = size === 'md' ? 'h-10 px-3 text-sm' : 'h-8.5 px-2.5 text-xs';
  const surfaceCls =
    variant === 'surface'
      ? 'bg-[var(--surface-solid)] ring-1 ring-black/6 hover:bg-[var(--fill-2)] dark:ring-white/10'
      : 'bg-[var(--fill-2)] hover:bg-[var(--fill)]';

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        data-testid={testId}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className={`flex w-full items-center gap-2 rounded-xl font-medium text-[var(--ink)] transition outline-none ${heightCls} ${surfaceCls} ${
          open ? 'ring-2 ring-[var(--accent)]/40' : ''
        }`}
      >
        {selected?.colorDot ? (
          <span
            className="h-2 w-2 shrink-0 rounded-full ring-1 ring-black/10 dark:ring-white/20"
            style={{ backgroundColor: selected.colorDot }}
            aria-hidden="true"
          />
        ) : (
          icon && <span className="shrink-0 text-[var(--ink-3)]">{icon}</span>
        )}
        <span className="min-w-0 flex-1 truncate text-left">
          {selected ? selected.label : placeholder}
        </span>
        {selected?.badge !== undefined && selected.badge !== '' && (
          <span className="shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ink-2)]">
            {selected.badge}
          </span>
        )}
        {triggerAttentionCount > 0 && (
          <span
            data-testid="workspace-switcher-badge"
            data-urgent={triggerAttentionUrgent ? 'true' : 'false'}
            title={triggerAttentionTitle}
            className="inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-[#d92d20] px-1.5 text-[10px] font-bold text-white tabular-nums dark:bg-[#dc2626]"
          >
            {formatBadgeCount(triggerAttentionCount)}
          </span>
        )}
        <ChevronDown
          size={13}
          className={`shrink-0 text-[var(--ink-3)] transition-transform duration-200 ${open ? 'rotate-180 text-[var(--accent)]' : ''}`}
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="listbox"
            initial={{ opacity: 0, y: -4, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.96 }}
            transition={POPOVER_SPRING}
            onClick={(e) => e.stopPropagation()}
            className={`absolute top-[calc(100%+6px)] z-50 min-w-full max-w-[280px] overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--elevated)] p-1.5 shadow-[0_20px_50px_-14px_rgba(0,0,0,0.28)] backdrop-blur-2xl ${
              align === 'right' ? 'right-0' : 'left-0'
            }`}
          >
            <div className="max-h-60 space-y-0.5 overflow-y-auto">
              {options.map((opt) => {
                const active = opt.value === value;
                const optAttention = opt.attentionCount ?? 0;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left transition ${
                      active
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'text-[var(--ink)] hover:bg-[var(--fill-2)]'
                    }`}
                  >
                    {opt.colorDot && (
                      <span
                        className="h-2 w-2 shrink-0 rounded-full ring-1 ring-black/10 dark:ring-white/20"
                        style={{ backgroundColor: opt.colorDot }}
                        aria-hidden="true"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className={`truncate text-xs ${active ? 'font-semibold' : 'font-medium'}`}>
                        {opt.label}
                      </div>
                      {opt.description && (
                        <div className="truncate text-[11px] text-[var(--ink-3)]">{opt.description}</div>
                      )}
                    </div>
                    {opt.badge !== undefined && opt.badge !== '' && (
                      <span
                        className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                          active ? 'bg-[var(--accent)]/15 text-[var(--accent)]' : 'bg-[var(--fill)] text-[var(--ink-2)]'
                        }`}
                      >
                        {opt.badge}
                      </span>
                    )}
                    {optAttention > 0 && (
                      <span
                        data-testid={
                          optionAttentionTestIdPrefix
                            ? `${optionAttentionTestIdPrefix}-${opt.value}`
                            : undefined
                        }
                        data-urgent={opt.attentionUrgent ? 'true' : 'false'}
                        className="inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-[#d92d20] px-1.5 text-[10px] font-bold text-white tabular-nums dark:bg-[#dc2626]"
                      >
                        {formatBadgeCount(optAttention)}
                      </span>
                    )}
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                      {active && <Check size={13} strokeWidth={2.8} className="text-[var(--accent)]" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
