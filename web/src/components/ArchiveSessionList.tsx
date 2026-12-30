import { Check, FolderGit2, GitBranch, Loader2, MessageSquare } from 'lucide-react';
import { getEngineInfo, toUIEngineKey } from '@/lib/constants';
import { EnginePill } from '@/components/Avatar';
import type { ArchivedSession, Host } from '@/types/musedesk';
import { fmtRelTime } from './ArchivePreviewPane';

export interface ArchiveSessionListProps {
  host: Host | null;
  sessions: ArchivedSession[];
  loading: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export function ArchiveSessionList({
  host,
  sessions,
  loading,
  selectedId,
  onSelect,
}: ArchiveSessionListProps) {
  return (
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
            const active = selectedId === s.id;
            const uiEng = toUIEngineKey(s.sourceEngine);
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => onSelect(s.id)}
                className={`w-full rounded-2xl p-3 text-left transition ${
                  active ? 'bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]/40' : 'hover:bg-[var(--fill-2)]'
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
                <div className="mt-1.5 line-clamp-1 text-[13.5px] font-semibold text-[var(--ink)]">{s.title}</div>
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
  );
}
