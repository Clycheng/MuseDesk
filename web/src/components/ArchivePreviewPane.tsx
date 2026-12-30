import { ArrowRight, Loader2, Sparkles } from 'lucide-react';
import {
  getEngineDisplayName,
  getEngineInfo,
  getHostEngineList,
  isEngineReady,
  toUIEngineKey,
} from '@/lib/constants';
import { EnginePill } from '@/components/Avatar';
import type {
  ArchivedSession,
  ArchivePreviewState,
  EngineKey,
  Host,
} from '@/types/musedesk';

export function fmtRelTime(ms: number): string {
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

export interface ArchivePreviewPaneProps {
  host: Host | null;
  selected: ArchivedSession | null;
  preview: ArchivePreviewState;
  adoptingSessionId: string | null;
  onAdopt: (sessionId: string, targetEngine: EngineKey, mode: 'native' | 'handoff') => boolean;
}

export function ArchivePreviewPane({
  host,
  selected,
  preview,
  adoptingSessionId,
  onAdopt,
}: ArchivePreviewPaneProps) {
  const selectedSourceUI: EngineKey = selected ? toUIEngineKey(selected.sourceEngine) : 'Antigravity';
  const sourceLogged = isEngineReady(host, selectedSourceUI);
  const otherLoggedEngines = getHostEngineList(host)
    .map((e) => toUIEngineKey(e.engine))
    .filter((e) => e !== selectedSourceUI && isEngineReady(host, e));
  const isAdopting = Boolean(selected && adoptingSessionId === selected.id);

  return (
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
                <div key={idx} className={`flex ${m.from === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap ${
                      m.from === 'user'
                        ? 'rounded-br-sm bg-[var(--accent)] text-white'
                        : 'rounded-bl-sm bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs ring-1 ring-black/5 dark:ring-white/8'
                    }`}
                  >
                    {m.text.length > 900 ? `${m.text.slice(0, 900)}…` : m.text}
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
  );
}
