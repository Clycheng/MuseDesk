import { Download, MessageSquarePlus, ShieldCheck, X, ZoomIn, ZoomOut } from 'lucide-react';
import { formatBytes } from './localFsHelpers';

export interface LocalImageLightboxToolbarProps {
  path: string;
  displayName: string;
  size?: number;
  dataUrl?: string;
  zoom: number;
  isSimple: boolean;
  canCite: boolean;
  showCite: boolean;
  pick: (zh: string, en: string) => string;
  onZoomOut: () => void;
  onZoomReset: () => void;
  onZoomIn: () => void;
  onCite?: () => void;
  onClose: () => void;
}

export function LocalImageLightboxToolbar({
  path, displayName, size, dataUrl, zoom, isSimple, canCite, showCite,
  pick, onZoomOut, onZoomReset, onZoomIn, onCite, onClose,
}: LocalImageLightboxToolbarProps) {
  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="mx-auto flex w-full max-w-[1160px] flex-wrap items-center justify-between gap-2 rounded-2xl bg-white/10 px-4 py-2.5 text-white ring-1 ring-white/15 backdrop-blur-xl"
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-semibold">{displayName}</span>
          {size ? (
            <span className="shrink-0 rounded-full bg-white/12 px-2 py-0.5 font-mono text-[11px] text-white/80">
              {formatBytes(size)}
            </span>
          ) : null}
          <span className="hidden shrink-0 items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300 sm:inline-flex">
            <ShieldCheck size={11} />
            {pick('本机直读 · 云端 0 存储', 'Live Local Stream · 0 Cloud Storage')}
          </span>
        </div>
        {!isSimple && (
          <div data-testid="lightbox-abs-path" className="mt-0.5 truncate font-mono text-[11px] text-white/55" title={path}>
            {path}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={onZoomOut}
          className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
          title={pick('缩小', 'Zoom out')}
        >
          <ZoomOut size={15} />
        </button>
        <button
          type="button"
          onClick={onZoomReset}
          className="h-8 rounded-full bg-white/10 px-2.5 font-mono text-xs font-semibold hover:bg-white/20"
          title={pick('重置缩放', 'Reset zoom')}
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          onClick={onZoomIn}
          className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
          title={pick('放大', 'Zoom in')}
        >
          <ZoomIn size={15} />
        </button>
        {showCite && onCite && (
          <button
            type="button"
            data-testid="lightbox-cite-btn"
            disabled={!canCite}
            title={canCite ? pick('引用到对话', 'Cite in chat') : pick('请先选择一个对话', 'Select a conversation first')}
            onClick={onCite}
            className="inline-flex h-8 items-center gap-1 rounded-full bg-sky-500/25 px-3 text-xs font-semibold text-sky-100 ring-1 ring-sky-400/35 transition hover:bg-sky-500/35 disabled:opacity-45"
          >
            <MessageSquarePlus size={13} />
            <span>{pick('引用到对话', 'Cite in chat')}</span>
          </button>
        )}
        {dataUrl && (
          <a
            href={dataUrl}
            download={displayName}
            className="inline-flex h-8 items-center gap-1 rounded-full bg-white/15 px-3 text-xs font-semibold hover:bg-white/25"
          >
            <Download size={13} />
            <span className="hidden sm:inline">{pick('下载', 'Save')}</span>
          </a>
        )}
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
          aria-label={pick('关闭', 'Close')}
        >
          <X size={16} />
        </button>
      </div>
    </div>
  );
}
