import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { History, Paperclip, X } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { ArchivedSession, PendingAttachment, ReferencedLocalFile } from '@/types/musedesk';

export function ComposerAttachmentStrip({
  isSimple,
  referencedFiles,
  pendingAttachments,
  citedSessions,
  renderRefFileIcon,
  onRemoveRefFile,
  onRemoveAttachment,
  onRemoveCitedSession,
  onOpenLightbox,
}: {
  isSimple: boolean;
  referencedFiles: ReferencedLocalFile[];
  pendingAttachments: PendingAttachment[];
  citedSessions: ArchivedSession[];
  renderRefFileIcon: (file: ReferencedLocalFile, size?: number) => ReactNode;
  onRemoveRefFile: (path: string) => void;
  onRemoveAttachment: (id: string) => void;
  onRemoveCitedSession: (id: string) => void;
  onOpenLightbox: (url: string) => void;
}) {
  const { pick } = useT();

  return (
    <AnimatePresence>
      {(pendingAttachments.length > 0 || citedSessions.length > 0 || referencedFiles.length > 0) && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          transition={APPLE_SPRING}
          className="mb-2 flex flex-wrap items-center gap-2 overflow-hidden px-1"
        >
          <AnimatePresence mode="popLayout">
            {referencedFiles.map((rf) => (
              <motion.span
                layout
                key={rf.path}
                data-testid="composer-file-ref-chip"
                initial={{ opacity: 0, scale: 0.85 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
                transition={APPLE_SPRING}
                title={isSimple ? rf.name : rf.path}
                className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-800 dark:border-emerald-400/25 dark:bg-emerald-500/15 dark:text-emerald-200"
              >
                {renderRefFileIcon(rf, 12)}
                <span className="max-w-[168px] truncate">{rf.name}</span>
                <button
                  type="button"
                  onClick={() => onRemoveRefFile(rf.path)}
                  aria-label={pick('移除引用文件', 'Remove cited file')}
                  className="ml-0.5 rounded-full hover:opacity-70"
                >
                  <X size={11} />
                </button>
              </motion.span>
            ))}
            {pendingAttachments.map((att) => (
              <motion.div
                layout
                key={att.id}
                initial={{ opacity: 0, scale: 0.85, y: 6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.8 }}
                transition={APPLE_SPRING}
                className="relative flex items-center gap-2 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] p-1.5 pr-7 shadow-xs"
              >
                {att.previewUrl ? (
                  <img
                    src={att.previewUrl}
                    alt={att.name}
                    onClick={() => onOpenLightbox(att.previewUrl)}
                    className="h-11 w-11 cursor-pointer rounded-lg object-cover transition hover:scale-105"
                  />
                ) : (
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--fill)]">
                    <Paperclip size={14} />
                  </span>
                )}
                <div className="max-w-[140px]">
                  <div className="truncate text-xs font-medium">{att.name}</div>
                  <div className="text-[11px] text-[var(--ink-3)]">{Math.max(1, Math.round(att.size / 1024))} KB</div>
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveAttachment(att.id)}
                  className="absolute top-1 right-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-black/55 text-white hover:bg-black/75"
                  aria-label="移除附件"
                >
                  <X size={11} />
                </button>
              </motion.div>
            ))}
            {citedSessions.map((s) => (
              <motion.span
                layout
                key={s.id}
                initial={{ opacity: 0, scale: 0.85 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
                transition={APPLE_SPRING}
                className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/12 px-2.5 py-1 text-xs font-medium text-sky-600 dark:text-sky-300"
              >
                <History size={12} />
                <span className="max-w-[160px] truncate">{s.title}</span>
                <button type="button" onClick={() => onRemoveCitedSession(s.id)} className="ml-0.5 hover:opacity-70">
                  <X size={11} />
                </button>
              </motion.span>
            ))}
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
