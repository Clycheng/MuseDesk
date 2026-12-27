import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  tone = 'danger',
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'warning';
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
}) {
  const { pick } = useT();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      setBusy(false);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.stopPropagation();
        onCancel();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open, busy, onCancel]);

  const handleConfirm = async () => {
    if (busy) return;
    try {
      setBusy(true);
      await onConfirm();
    } finally {
      setBusy(false);
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !busy) onCancel();
          }}
          className="fixed inset-0 z-[95] flex items-center justify-center bg-black/45 p-4 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 8 }}
            transition={APPLE_SPRING}
            className="w-full max-w-[360px] rounded-[24px] bg-[var(--surface-solid)] p-5 text-center shadow-[0_32px_70px_-16px_rgba(0,0,0,0.45)] ring-1 ring-black/8 dark:ring-white/12"
          >
            <div
              className={`mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl ${
                tone === 'danger'
                  ? 'bg-red-500/12 text-red-500'
                  : 'bg-amber-500/14 text-amber-500'
              }`}
            >
              <AlertTriangle size={22} />
            </div>
            <h3 className="mt-3 text-[16.5px] font-bold tracking-tight text-[var(--ink)]">{title}</h3>
            {description && (
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--ink-2)]">{description}</p>
            )}
            <div className="mt-5 flex gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={onCancel}
                className="h-10 flex-1 rounded-full bg-[var(--fill)] text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:opacity-50"
              >
                {cancelLabel || pick('取消', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirm}
                className={`inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-55 ${
                  tone === 'danger'
                    ? 'bg-red-500 shadow-[0_8px_18px_-8px_rgba(239,68,68,0.65)]'
                    : 'bg-amber-500 shadow-[0_8px_18px_-8px_rgba(245,158,11,0.65)]'
                }`}
              >
                {busy && <Loader2 size={13} className="animate-spin" />}
                <span>{confirmLabel || pick('确认', 'Confirm')}</span>
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
