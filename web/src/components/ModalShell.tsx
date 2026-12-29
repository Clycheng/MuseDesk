import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { APPLE_SPRING } from '@/lib/constants';
import { registerAndroidBackConsumer } from '@/lib/androidBridge';

export interface ModalShellProps {
  open: boolean;
  onClose: () => void;
  wide?: boolean;
  children: ReactNode;
}

export function ModalShell({ open, onClose, wide, children }: ModalShellProps) {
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
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/25 p-4 backdrop-blur-md sm:p-5"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            initial={{ opacity: 0, y: 24, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.96 }}
            transition={APPLE_SPRING}
            className={`max-h-[calc(var(--app-vh,100dvh)-32px)] w-full overflow-y-auto rounded-[28px] bg-[var(--surface-solid)] p-5 shadow-[0_32px_70px_-16px_rgba(0,0,0,0.3)] ring-1 ring-black/5 sm:max-h-[calc(var(--app-vh,100dvh)-40px)] sm:p-6 dark:ring-white/10 ${
              wide ? 'max-w-[540px]' : 'max-w-[450px]'
            }`}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
