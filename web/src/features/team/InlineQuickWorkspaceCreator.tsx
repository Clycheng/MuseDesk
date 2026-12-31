import { useEffect, useRef, useState } from 'react';
import { FolderPlus, Loader2, Plus, X } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { useImeGuard } from '@/lib/imeGuard';
import type { CreateWorkspaceInput, CreateWorkspaceResult } from '@/stores/slices/types';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { WorkspaceInfo } from '@/types/musedesk';

export interface InlineQuickWorkspaceCreatorProps {
  disabled?: boolean;
  onCreateWorkspace?: (payload: CreateWorkspaceInput) => Promise<CreateWorkspaceResult>;
  onCreated: (workspace: WorkspaceInfo) => void;
}

export function InlineQuickWorkspaceCreator({
  disabled = false,
  onCreateWorkspace,
  onCreated,
}: InlineQuickWorkspaceCreatorProps) {
  const { pick } = useT();
  const ime = useImeGuard();
  const [expanded, setExpanded] = useState(false);
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const handleSubmit = async () => {
    const trimmed = name.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    setError(null);
    const runner = onCreateWorkspace ?? useWorkspaceStore.getState().createWorkspace;
    try {
      const res = await runner({ name: trimmed, switchActive: false });
      if (!mountedRef.current) return;
      if (!res.ok || !res.workspace) {
        setError(res.error || pick('创建专属空间失败，请重试', 'Failed to create workspace'));
        setSubmitting(false);
        return;
      }
      setSubmitting(false);
      setName('');
      setError(null);
      setExpanded(false);
      onCreated(res.workspace);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : pick('创建专属空间失败，请重试', 'Failed to create workspace'));
      setSubmitting(false);
    }
  };

  if (!expanded) {
    return (
      <button
        type="button"
        data-testid="inline-quick-ws-open-btn"
        disabled={disabled}
        onClick={() => { setError(null); setExpanded(true); }}
        className="inline-flex h-8.5 shrink-0 items-center gap-1 rounded-xl border border-dashed border-[var(--accent)]/50 bg-[var(--accent-soft)]/50 px-2.5 text-xs font-semibold text-[var(--accent)] transition hover:bg-[var(--accent-soft)] disabled:opacity-40"
      >
        <Plus size={13} />
        <span>{pick('新建专属空间', 'New Workspace')}</span>
      </button>
    );
  }

  return (
    <div
      data-testid="inline-quick-ws-form"
      className="w-full space-y-1.5 rounded-xl border border-[var(--accent)]/35 bg-[var(--surface-solid)] p-2.5"
    >
      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--ink)]">
        <FolderPlus size={12.5} className="text-[var(--accent)]" />
        <span>{pick('1 步新建专属隔离空间（不影响当前主聊天）', 'Quick-create isolated workspace')}</span>
      </div>
      <div className="flex items-center gap-1.5">
        <input
          type="text"
          autoFocus
          data-testid="inline-quick-ws-input"
          value={name}
          disabled={submitting}
          onChange={(e) => { setName(e.target.value); if (error) setError(null); }}
          onCompositionStart={ime.onCompositionStart}
          onCompositionEnd={ime.onCompositionEnd}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              if (ime.shouldSuppressConfirmKey(e)) return;
              e.preventDefault();
              void handleSubmit();
            } else if (e.key === 'Escape' && !submitting) { setExpanded(false); setError(null); }
          }}
          placeholder={pick('输入专属空间名称，如：财务部 / 外部顾问', 'Workspace name, e.g. Finance / Partner')}
          className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--sep)] bg-[var(--fill-2)] px-2.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
        />
        <button
          type="button"
          data-testid="inline-quick-ws-submit-btn"
          disabled={submitting || !name.trim()}
          onClick={() => void handleSubmit()}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-45"
        >
          {submitting && <Loader2 size={12} className="animate-spin" />}
          <span>{submitting ? pick('创建中…', 'Creating…') : pick('创建并选中', 'Create')}</span>
        </button>
        <button
          type="button"
          data-testid="inline-quick-ws-cancel-btn"
          disabled={submitting}
          onClick={() => { setExpanded(false); setError(null); }}
          aria-label={pick('取消新建', 'Cancel')}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--fill)] text-[var(--ink-2)] hover:text-[var(--ink)] disabled:opacity-40"
        >
          <X size={13} />
        </button>
      </div>
      {error && (
        <div data-testid="inline-quick-ws-error" className="text-[11px] text-rose-600 dark:text-rose-400">
          {error}
        </div>
      )}
    </div>
  );
}
