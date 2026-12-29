import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { registerAndroidBackConsumer } from '@/lib/androidBridge';

export interface DrawerShellProps {
  open: boolean;
  onClose: () => void;
  title: string;
  footer?: ReactNode;
  children: ReactNode;
}

export function DrawerShell({ open, onClose, title, footer, children }: DrawerShellProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const unregisterBack = registerAndroidBackConsumer(() => {
      onClose();
      return true;
    });
    return () => {
      document.removeEventListener('keydown', onKey);
      unregisterBack();
    };
  }, [open, onClose]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-[70] bg-black/25 backdrop-blur-md"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            initial={{ x: '105%' }}
            animate={{ x: 0 }}
            exit={{ x: '105%' }}
            transition={APPLE_SPRING}
            className="absolute top-3 right-3 bottom-3 flex w-[min(410px,calc(100%-24px))] flex-col overflow-hidden rounded-[26px] bg-[var(--surface-solid)] shadow-[0_32px_70px_-16px_rgba(0,0,0,0.3)] ring-1 ring-black/5 dark:ring-white/10"
          >
            <div className="flex items-center justify-between px-5 pt-4.5 pb-2">
              <span className="text-[17px] font-semibold tracking-tight">{title}</span>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"
                aria-label="关闭"
              >
                <X size={15} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 pb-5">{children}</div>
            {footer && <div className="flex justify-end gap-2.5 border-t border-[var(--sep)] px-5 py-3.5">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
