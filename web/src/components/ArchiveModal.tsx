import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { FolderGit2, History, RefreshCw, Search, X } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { AppleSelect } from '@/components/AppleSelect';
import type {
  ArchivedSession,
  ArchivePreviewState,
  ArchiveStats,
  EngineKey,
  Host,
  WorkspaceInfo,
} from '@/types/musedesk';
import { ArchivePreviewPane } from './ArchivePreviewPane';
import { ArchiveSessionList } from './ArchiveSessionList';

export interface ArchiveModalProps {
  open: boolean;
  onClose: () => void;
  host: Host | null;
  workspaces: WorkspaceInfo[];
  stats: ArchiveStats;
  sessions: ArchivedSession[];
  loading: boolean;
  preview: ArchivePreviewState;
  adoptingSessionId: string | null;
  initialWorkspaceId?: string;
  onList: (workspaceId: string, engine: string, query: string) => void;
  onScan: () => void;
  onPreview: (sessionId: string) => void;
  onAdopt: (sessionId: string, targetEngine: EngineKey, mode: 'native' | 'handoff') => boolean;
}

const ENGINE_TABS = [
  ['all', '全部'],
  ['claude', 'Claude'],
  ['codex', 'Codex'],
  ['antigravity', 'Antigravity'],
] as const;

export function ArchiveModal({
  open,
  onClose,
  host,
  workspaces,
  stats,
  sessions,
  loading,
  preview,
  adoptingSessionId,
  initialWorkspaceId = 'all',
  onList,
  onScan,
  onPreview,
  onAdopt,
}: ArchiveModalProps) {
  const [wsFilter, setWsFilter] = useState(initialWorkspaceId);
  const [engFilter, setEngFilter] = useState<'all' | 'claude' | 'codex' | 'antigravity'>('all');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [wasAdopting, setWasAdopting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setWsFilter(initialWorkspaceId || 'all');
    setEngFilter('all');
    setQuery('');
    setSelectedId('');
    setWasAdopting(false);
    onList(initialWorkspaceId || 'all', 'all', '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      onList(wsFilter, engFilter, query.trim());
    }, 180);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wsFilter, engFilter, query, open]);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (adoptingSessionId) setWasAdopting(true);
    else if (wasAdopting && open) {
      setWasAdopting(false);
      onClose();
    }
  }, [adoptingSessionId, wasAdopting, open, onClose]);

  const selected = useMemo(
    () => sessions.find((s) => s.id === selectedId) ?? sessions[0] ?? null,
    [sessions, selectedId],
  );

  useEffect(() => {
    if (open && selected && preview.sessionId !== selected.id) {
      onPreview(selected.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, selected?.id]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-3 backdrop-blur-md sm:p-5"
        >
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.97 }}
            transition={APPLE_SPRING}
            className="flex h-[min(82vh,700px)] w-full max-w-[980px] flex-col overflow-hidden rounded-[28px] bg-[var(--surface-solid)] shadow-[0_32px_70px_-16px_rgba(0,0,0,0.34)] ring-1 ring-black/8 dark:ring-white/10"
          >
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--sep)] px-5 py-4">
              <div className="flex items-center gap-3">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                  <History size={20} />
                </span>
                <div>
                  <h2 className="text-[18px] font-bold tracking-tight">本机历史会话汇总与接管</h2>
                  <p className="text-xs text-[var(--ink-2)]">
                    已只读汇总 {stats.workspaceCount} 个项目 · {stats.sessionCount} 条会话（Claude {stats.byEngine?.claude || 0} / Codex {stats.byEngine?.codex || 0} / Antigravity {stats.byEngine?.antigravity || 0}）· {stats.docCount} 份文档
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onScan}
                  disabled={loading}
                  className="inline-flex h-8.5 items-center gap-1.5 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold hover:bg-[var(--fill-strong)] disabled:opacity-50"
                >
                  <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
                  重新扫描
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="关闭"
                  className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Filter Toolbar */}
            <div className="flex flex-wrap items-center gap-2 border-b border-[var(--sep)] bg-[var(--fill-2)]/60 px-5 py-2.5">
              <div className="relative min-w-[200px] flex-1">
                <Search size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--ink-3)]" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索历史标题、对话内容、分支或项目路径…"
                  className="h-8.5 w-full rounded-xl bg-[var(--surface-solid)] pr-3 pl-8.5 text-xs outline-none ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10"
                />
              </div>

              <AppleSelect
                value={wsFilter}
                onChange={setWsFilter}
                ariaLabel="筛选项目"
                variant="surface"
                icon={<FolderGit2 size={13} />}
                className="w-[188px] shrink-0"
                options={[
                  { value: 'all', label: '全部项目', badge: stats.workspaceCount },
                  ...workspaces
                    .filter((w) => w.sessionCount > 0)
                    .map((w) => ({ value: w.id, label: w.name, badge: w.sessionCount })),
                ]}
              />

              <div className="flex rounded-xl bg-[var(--fill)] p-0.5 text-xs font-semibold">
                {ENGINE_TABS.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setEngFilter(key)}
                    className={`rounded-lg px-2.5 py-1 transition ${
                      engFilter === key ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Master-Detail Body */}
            <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[350px_minmax(0,1fr)]">
              <ArchiveSessionList
                host={host}
                sessions={sessions}
                loading={loading}
                selectedId={selected?.id ?? null}
                onSelect={setSelectedId}
              />
              <ArchivePreviewPane
                host={host}
                selected={selected}
                preview={preview}
                adoptingSessionId={adoptingSessionId}
                onAdopt={onAdopt}
              />
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
