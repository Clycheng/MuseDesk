import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, CheckCircle2, CloudUpload, Loader2, MessageSquarePlus, X } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { ReferencedLocalFile } from '@/types/musedesk';
import type { UploadedFileSummary, UploadProgressState } from './localFsHelpers';

export function LocalMediaDropzoneOverlay({
  dragOver,
  currentDirLabel,
}: {
  dragOver: boolean;
  currentDirLabel: string;
}) {
  const { pick } = useT();
  return (
    <AnimatePresence>
      {dragOver && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          data-testid="workspace-files-dropzone-overlay"
          className="pointer-events-none absolute inset-3 z-20 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[var(--accent)] bg-[var(--surface-solid)]/92 px-6 text-center shadow-lg backdrop-blur-md"
        >
          <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <CloudUpload size={24} />
          </span>
          <div className="mt-3 text-sm font-bold text-[var(--ink)]">
            {pick(`松手上传到「${currentDirLabel}」`, `Drop to upload into "${currentDirLabel}"`)}
          </div>
          <div className="mt-1 text-xs text-[var(--ink-2)]">
            {pick('单文件最大 25 MiB · 直传本机，云端不落盘', 'Up to 25 MiB per file · Direct to your computer, zero cloud storage')}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export interface LocalMediaUploadBannersProps {
  uploadProgress: UploadProgressState | null;
  uploadSuccess: UploadedFileSummary[] | null;
  uploadErrors: string[];
  dirError: string;
  canCite: boolean;
  onCiteFile?: (files: ReferencedLocalFile | ReferencedLocalFile[]) => void;
  onDismissSuccess: () => void;
  onDismissErrors: () => void;
}

export function LocalMediaUploadBanners({
  uploadProgress,
  uploadSuccess,
  uploadErrors,
  dirError,
  canCite,
  onCiteFile,
  onDismissSuccess,
  onDismissErrors,
}: LocalMediaUploadBannersProps) {
  const { pick } = useT();

  return (
    <>
      {uploadProgress && (
        <div
          data-testid="upload-progress-banner"
          className="mb-3 rounded-2xl border border-[var(--accent)]/25 bg-[var(--accent-soft)]/45 px-3.5 py-3"
        >
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[var(--ink)]">
            <span className="inline-flex min-w-0 items-center gap-2">
              <Loader2 size={14} className="shrink-0 animate-spin text-[var(--accent)]" />
              <span className="truncate">
                {uploadProgress.total > 1
                  ? pick(
                      `正在上传（${uploadProgress.index}/${uploadProgress.total}）：${uploadProgress.fileName} · ${uploadProgress.pct}%`,
                      `Uploading (${uploadProgress.index}/${uploadProgress.total}): ${uploadProgress.fileName} · ${uploadProgress.pct}%`,
                    )
                  : pick(
                      `正在上传「${uploadProgress.fileName}」… ${uploadProgress.pct}%`,
                      `Uploading "${uploadProgress.fileName}"… ${uploadProgress.pct}%`,
                    )}
              </span>
            </span>
            {uploadProgress.chunked && (
              <span className="shrink-0 rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent)]">
                {pick('分片直传中', 'Streaming chunks')}
              </span>
            )}
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-black/8 dark:bg-white/10">
            <div
              className="h-full rounded-full bg-[var(--accent)] transition-all duration-150"
              style={{ width: `${Math.max(4, Math.min(100, uploadProgress.pct))}%` }}
            />
          </div>
        </div>
      )}

      {uploadSuccess && uploadSuccess.length > 0 && (
        <div
          data-testid="upload-success-banner"
          className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2 text-emerald-800 dark:text-emerald-200">
            <CheckCircle2 size={15} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                {uploadSuccess.length === 1 && uploadSuccess[0].renamed && (
                  <span className="inline-flex shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                    {pick('已重命名', 'Renamed')}
                  </span>
                )}
                <span className="break-all">
                  {uploadSuccess.length === 1
                    ? uploadSuccess[0].renamed
                      ? pick(`目录已有同名文件，已自动保存为「${uploadSuccess[0].savedName}」`, `File existed; saved as "${uploadSuccess[0].savedName}"`)
                      : pick(`已上传「${uploadSuccess[0].savedName}」`, `Uploaded "${uploadSuccess[0].savedName}"`)
                    : pick(`已上传 ${uploadSuccess.length} 个文件`, `Uploaded ${uploadSuccess.length} files`)}
                </span>
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onCiteFile && (
              <button
                type="button"
                data-testid="upload-success-cite-btn"
                disabled={!canCite}
                title={canCite ? pick('引用到对话', 'Cite in chat') : pick('请先选择一个对话', 'Select a conversation first')}
                onClick={() =>
                  onCiteFile(
                    uploadSuccess.map((u) => ({
                      path: u.savedPath,
                      name: u.savedName,
                      ext: u.ext,
                      size: u.size,
                      isImage: u.isImage,
                    })),
                  )
                }
                className="inline-flex h-7 items-center gap-1 rounded-full bg-emerald-600 px-2.5 text-[11px] font-semibold text-white transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-45"
              >
                <MessageSquarePlus size={12} />
                <span>{pick('引用到对话', 'Cite in chat')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onDismissSuccess}
              aria-label={pick('关闭提示', 'Dismiss')}
              className="inline-flex h-6 w-6 items-center justify-center rounded-full text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}

      {uploadErrors.length > 0 && (
        <div
          data-testid="upload-error-banner"
          className="mb-3 flex items-start justify-between gap-2 rounded-2xl border border-red-500/25 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            <div className="min-w-0 space-y-1 font-medium">
              {uploadErrors.map((msg, idx) => (
                <div key={idx} className="break-words">{msg}</div>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={onDismissErrors}
            aria-label={pick('关闭错误提示', 'Dismiss errors')}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full hover:bg-red-500/15"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {dirError && (
        <div className="mb-3 rounded-2xl border border-red-500/25 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:text-red-300">
          {dirError}
        </div>
      )}
    </>
  );
}
