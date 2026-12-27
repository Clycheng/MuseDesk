import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  Check,
  FolderGit2,
  GitBranch,
  History,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  APPLE_SPRING,
  getEngineDisplayName,
  getEngineInfo,
  getHostEngineList,
  isEngineReady,
  toUIEngineKey,
} from '@/lib/constants';
import { EnginePill } from '@/components/Avatar';
import { AppleSelect } from '@/components/AppleSelect';
import type {
  ArchivedSession,
  ArchivePreviewState,
  ArchiveStats,
  EngineKey,
  Host,
  WorkspaceInfo,
} from '@/types/musedesk';

function fmtRelTime(ms: number): string {
  if (!ms) return '';
  const diff = Math.max(0, Date.now() - ms);
  const min = Math.floor(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小时前`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day} 天前`;
  return new Date(ms).toLocaleDateString();
}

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
}: {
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
}) {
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
    const t = window.setTimeout(() => {
      onList(wsFilter, engFilter, query.trim());
    }, 180);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wsFilter, engFilter, query, open]);

  useEffect(() => {
    if (!open) return;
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

  const selectedSourceUI: EngineKey = selected ? toUIEngineKey(selected.sourceEngine) : 'Antigravity';
  const sourceLogged = isEngineReady(host, selectedSourceUI);
  const otherLoggedEngines = getHostEngineList(host)
    .map((e) => toUIEngineKey(e.engine))
    .filter((e) => e !== selectedSourceUI && isEngineReady(host, e));
  const isAdopting = Boolean(selected && adoptingSessionId === selected.id);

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
                {(
                  [
                    ['all', '全部'],
                    ['claude', 'Claude'],
                    ['codex', 'Codex'],
                    ['antigravity', 'Antigravity'],
                  ] as const
                ).map(([key, label]) => (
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
              {/* Session List */}
              <div className="overflow-y-auto border-r border-[var(--sep)] p-2.5">
                {loading && sessions.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-16 text-xs text-[var(--ink-2)]">
                    <Loader2 size={20} className="mb-2 animate-spin text-[var(--accent)]" />
                    正在读取本机历史索引…
                  </div>
                ) : sessions.length === 0 ? (
                  <div className="px-4 py-14 text-center text-xs text-[var(--ink-3)]">
                    没有匹配的历史会话。点击右上角「重新扫描」可同步最新记录。
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {sessions.map((s) => {
                      const active = selected?.id === s.id;
                      const uiEng = toUIEngineKey(s.sourceEngine);
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => setSelectedId(s.id)}
                          className={`w-full rounded-2xl p-3 text-left transition ${
                            active
                              ? 'bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]/40'
                              : 'hover:bg-[var(--fill-2)]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <EnginePill engine={uiEng} info={getEngineInfo(host, uiEng)} />
                            <div className="flex items-center gap-1.5 text-[11px] text-[var(--ink-3)]">
                              {s.adoptedThreadId && (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/15 px-1.5 py-0.5 font-semibold text-emerald-600 dark:text-emerald-400">
                                  <Check size={10} strokeWidth={3} /> 已接管
                                </span>
                              )}
                              <span>{fmtRelTime(s.lastActiveAt)}</span>
                            </div>
                          </div>
                          <div className="mt-1.5 line-clamp-1 text-[13.5px] font-semibold text-[var(--ink)]">
                            {s.title}
                          </div>
                          <div className="mt-0.5 line-clamp-1 text-xs text-[var(--ink-2)]">{s.preview || '暂无预览'}</div>
                          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-[var(--ink-3)]">
                            {s.workspaceName && (
                              <span className="inline-flex items-center gap-1">
                                <FolderGit2 size={11} />
                                {s.workspaceName}
                              </span>
                            )}
                            {s.gitBranch && (
                              <span className="inline-flex items-center gap-0.5 font-mono">
                                <GitBranch size={11} />
                                {s.gitBranch}
                              </span>
                            )}
                            <span className="ml-auto inline-flex items-center gap-0.5">
                              <MessageSquare size={11} />
                              {s.messageCount}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Detail Preview + Adopt Actions */}
              <div className="flex min-h-0 flex-col bg-[var(--bg)]/50">
                {!selected ? (
                  <div className="flex flex-1 items-center justify-center text-sm text-[var(--ink-3)]">
                    选择左侧任意一条历史会话即可预览并接管
                  </div>
                ) : (
                  <>
                    <div className="border-b border-[var(--sep)] bg-[var(--surface-solid)] px-5 py-3.5">
                      <div className="flex items-center gap-2">
                        <EnginePill engine={selectedSourceUI} info={getEngineInfo(host, selectedSourceUI)} />
                        <h3 className="min-w-0 flex-1 truncate text-[15px] font-bold">{selected.title}</h3>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-[var(--ink-2)]">
                        <span className="truncate">{selected.workspacePath}</span>
                        {selected.gitBranch && <span>· {selected.gitBranch}</span>}
                        <span>· 共 {selected.messageCount} 条记录</span>
                      </div>
                    </div>

                    <div className="flex-1 space-y-2.5 overflow-y-auto px-5 py-4">
                      {preview.loading ? (
                        <div className="flex items-center justify-center gap-2 py-16 text-xs text-[var(--ink-2)]">
                          <Loader2 size={16} className="animate-spin text-[var(--accent)]" />
                          正在从本机只读加载聊天记录…
                        </div>
                      ) : preview.error ? (
                        <div className="rounded-2xl bg-red-500/10 p-4 text-xs text-red-500">{preview.error}</div>
                      ) : preview.messages.length === 0 ? (
                        <div className="py-12 text-center text-xs text-[var(--ink-3)]">暂无可展示的文本消息</div>
                      ) : (
                        preview.messages.map((m, idx) => (
                          <div
                            key={idx}
                            className={`flex ${m.from === 'user' ? 'justify-end' : 'justify-start'}`}
                          >
                            <div
                              className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap ${
                                m.from === 'user'
                                  ? 'rounded-br-sm bg-[var(--accent)] text-white'
                                  : 'rounded-bl-sm bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs ring-1 ring-black/5 dark:ring-white/8'
                              }`}
                            >
                              {m.text.length > 900 ? m.text.slice(0, 900) + '…' : m.text}
                            </div>
                          </div>
                        ))
                      )}
                    </div>

                    {/* Sticky Adopt Action Bar */}
                    <div className="border-t border-[var(--sep)] bg-[var(--surface-solid)] px-5 py-3.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={!sourceLogged || isAdopting}
                          onClick={() => onAdopt(selected.id, selectedSourceUI, 'native')}
                          className="inline-flex h-9.5 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white shadow-[0_8px_18px_-8px_var(--accent)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none"
                        >
                          {isAdopting ? <Loader2 size={14} className="animate-spin" /> : <ArrowRight size={14} />}
                          {selected.adoptedThreadId
                            ? `打开已接管会话（${selectedSourceUI}）`
                            : sourceLogged
                              ? `原引擎续聊（${selectedSourceUI}）`
                              : `${selectedSourceUI} 未登录`}
                        </button>

                        {otherLoggedEngines.map((eng) => {
                          const label = getEngineDisplayName(host, eng);
                          return (
                            <button
                              key={eng}
                              type="button"
                              disabled={isAdopting}
                              onClick={() => onAdopt(selected.id, eng, 'handoff')}
                              className="inline-flex h-9.5 items-center gap-1.5 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold transition hover:bg-[var(--fill-strong)] disabled:opacity-45"
                            >
                              <Sparkles size={13} className="text-[var(--accent)]" />
                              用 {label} 接着聊
                            </button>
                          );
                        })}
                      </div>
                      <p className="mt-2 text-[11px] text-[var(--ink-2)]">
                        {!sourceLogged && otherLoggedEngines.length > 0
                          ? `${selectedSourceUI} 在本机还没有登录，你可以直接用 ${otherLoggedEngines.map((e) => getEngineDisplayName(host, e)).join(' / ')} 接着聊，保留之前的对话记录和共享文档。`
                          : '原目录文件只读不改；导入后会同步到 MuseDesk 对话记录，随时可以换 AI 或拉群协作。'}
                      </p>
                    </div>
                  </>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
