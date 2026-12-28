import { RefreshCw, X } from 'lucide-react';
import { useAppUpdateCheck } from '@/hooks/useAppUpdateCheck';
import { useT } from '@/lib/i18n';

export function AppUpdateBannerView({
  onReload,
  onDismiss,
}: {
  onReload: () => void;
  onDismiss: () => void;
}) {
  const { pick } = useT();
  return (
    <div
      data-testid="app-update-banner"
      role="status"
      aria-live="polite"
      className="fixed right-4 bottom-4 z-[95] flex items-center gap-1.5 rounded-full border border-[var(--accent)]/30 bg-[var(--surface-solid)]/95 py-1.5 pr-1.5 pl-3 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.32)] backdrop-blur-xl ring-1 ring-black/5 dark:ring-white/10"
    >
      <button
        type="button"
        onClick={onReload}
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-full py-0.5 pr-1 text-xs font-semibold text-[var(--ink)] transition hover:text-[var(--accent)]"
      >
        <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
          <RefreshCw size={11} />
        </span>
        <span>{pick('网页端有新版本 · 点击刷新', 'New version available · Click to refresh')}</span>
      </button>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={pick('关闭更新提示', 'Dismiss update notice')}
        className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-[var(--ink-3)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)]"
      >
        <X size={13} />
      </button>
    </div>
  );
}

export function AppUpdateBanner() {
  const { hasUpdate, dismissed, dismiss, reload } = useAppUpdateCheck();
  if (!hasUpdate || dismissed) return null;
  return <AppUpdateBannerView onReload={reload} onDismiss={dismiss} />;
}
