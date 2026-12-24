import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Globe } from 'lucide-react';
import { LOCALES, useT } from '@/lib/i18n';

const SPRING = { type: 'spring' as const, stiffness: 520, damping: 36, mass: 0.7 };

export function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const { locale, setLocale } = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const current = LOCALES.find((l) => l.code === locale) ?? LOCALES[0];

  return (
    <div ref={ref} className="relative" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Switch Language"
        className={`inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] ${
          compact ? 'h-8 px-2.5' : 'h-8.5 px-3'
        }`}
      >
        <Globe size={13} className="text-[var(--ink-2)]" />
        <span>{current.short}</span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.96 }}
            transition={SPRING}
            className="absolute top-[calc(100%+6px)] right-0 z-50 w-36 overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--elevated)] p-1.5 shadow-[0_20px_50px_-14px_rgba(0,0,0,0.28)] backdrop-blur-2xl"
          >
            {LOCALES.map((item) => {
              const active = item.code === locale;
              return (
                <button
                  key={item.code}
                  type="button"
                  onClick={() => {
                    setLocale(item.code);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs transition ${
                    active
                      ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                      : 'font-medium text-[var(--ink)] hover:bg-[var(--fill-2)]'
                  }`}
                >
                  <span>{item.label}</span>
                  {active && <Check size={12} strokeWidth={2.8} />}
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
