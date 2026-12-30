import { FileText, Pin } from 'lucide-react';
import { AppleSelect } from '@/components/AppleSelect';
import type { SharedDoc, WorkspaceInfo } from '@/types/musedesk';
import { sourceLabel } from './DocsDrawerReaderPane';

export interface DocsDrawerCreateFormParams {
  isNonOwner: boolean;
  workspaces: WorkspaceInfo[];
  title: string;
  content: string;
  wsId: string;
  pinned: boolean;
  onTitleChange: (v: string) => void;
  onContentChange: (v: string) => void;
  onWsIdChange: (v: string) => void;
  onPinnedChange: (v: boolean) => void;
  onCancel: () => void;
  onSave: () => void;
}

export function renderDocsDrawerCreateForm({
  isNonOwner,
  workspaces,
  title,
  content,
  wsId,
  pinned,
  onTitleChange,
  onContentChange,
  onWsIdChange,
  onPinnedChange,
  onCancel,
  onSave,
}: DocsDrawerCreateFormParams) {
  return (
    <div className="space-y-3.5">
      <p className="text-xs leading-relaxed text-[var(--ink-2)]">
        {isNonOwner ? (
          '文档会保存在当前工作空间的专属共享文档库中，空间内 AI 员工都能直接读取。'
        ) : (
          <>
            文档会保存在本机 <code className="font-mono">~/.musedesk/data/workspaces/</code>
            （不污染你的 Git 仓库），Claude、Codex 与Antigravity三个引擎都能直接读取。
          </>
        )}
      </p>
      <div>
        <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">标题</label>
        <input
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          placeholder="例如：架构规范 / 发布检查清单"
          className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3 text-sm outline-none focus:ring-2 focus:ring-[var(--accent)]"
        />
      </div>
      <div>
        <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">归属项目</label>
        <AppleSelect
          value={wsId}
          onChange={onWsIdChange}
          ariaLabel="归属项目"
          size="md"
          options={[
            { value: 'ws_shared', label: '通用空间文档', description: '仅通用空间可见' },
            ...workspaces.filter((w) => w.id !== 'ws_shared').map((w) => ({ value: w.id, label: w.name })),
          ]}
        />
      </div>
      <div>
        <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">Markdown 内容</label>
        <textarea
          rows={10}
          value={content}
          onChange={(e) => onContentChange(e.target.value)}
          placeholder="# 项目约定&#10;- 后端使用 Go + Gin&#10;- 前端使用 React 19 + Tailwind"
          className="w-full rounded-xl bg-[var(--fill-2)] p-3 font-mono text-xs leading-relaxed outline-none focus:ring-2 focus:ring-[var(--accent)]"
        />
      </div>
      <label className="flex items-center gap-2 text-xs text-[var(--ink-2)]">
        <input type="checkbox" checked={pinned} onChange={(e) => onPinnedChange(e.target.checked)} className="rounded" />
        钉选为共享上下文（切引擎或建新会话时自动注入）
      </label>
      <div className="flex gap-2 pt-2">
        <button type="button" onClick={onCancel} className="h-9.5 flex-1 rounded-full bg-[var(--fill)] text-xs font-semibold">
          取消
        </button>
        <button
          type="button"
          disabled={!title.trim() || !content.trim()}
          onClick={onSave}
          className="h-9.5 flex-1 rounded-full bg-[var(--accent)] text-xs font-semibold text-white disabled:opacity-45"
        >
          保存并共享给三引擎
        </button>
      </div>
    </div>
  );
}

export interface DocsDrawerListParams {
  visibleDocs: SharedDoc[];
  isNonOwner: boolean;
  onRead: (docId: string) => void;
  onPin: (docId: string, pinned: boolean) => void;
}

export function renderDocsDrawerList({ visibleDocs, isNonOwner, onRead, onPin }: DocsDrawerListParams) {
  return (
    <div className="space-y-3">
      <p className="text-xs leading-relaxed text-[var(--ink-2)]">
        已汇总本机三端与仓库中的方案、架构及计划文档。点击图钉「钉选」后，Claude、Codex 与Antigravity在切换引擎或协作时会自动共享这些文档。
      </p>
      {visibleDocs.length === 0 ? (
        <div className="rounded-2xl bg-[var(--fill-2)] p-6 text-center text-xs text-[var(--ink-3)]">
          暂无共享文档。点击右上角「新建」即可创建一份三引擎都能直接读取的 Markdown 规范或笔记。
        </div>
      ) : (
        <div className="space-y-2">
          {visibleDocs.map((d) => (
            <div
              key={d.id}
              className={`group rounded-2xl p-3.5 transition ${
                d.pinned ? 'bg-[var(--accent-soft)]/70 ring-1 ring-[var(--accent)]/30' : 'bg-[var(--fill-2)] hover:bg-[var(--fill)]'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <button type="button" onClick={() => onRead(d.id)} className="min-w-0 flex-1 text-left">
                  <div className="flex items-center gap-1.5">
                    <FileText size={14} className="shrink-0 text-[var(--accent)]" />
                    <span className="truncate text-[13.5px] font-semibold">{d.title}</span>
                  </div>
                  {(isNonOwner ? d.summary : d.summary || d.sourcePath) && (
                    <div data-testid={`doc-list-subtitle-${d.id}`} className="mt-1 line-clamp-2 text-xs text-[var(--ink-2)]">
                      {isNonOwner ? d.summary : d.summary || d.sourcePath}
                    </div>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-[var(--ink-3)]">
                    <span className="rounded-full bg-[var(--surface-solid)] px-2 py-0.5 font-medium">
                      {sourceLabel(d.sourceEngine)}
                    </span>
                    {d.workspaceName && <span>{d.workspaceName}</span>}
                    {d.pinned && <span className="font-semibold text-[var(--accent)]">· 三引擎自动共享</span>}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onPin(d.id, !d.pinned)}
                  title={d.pinned ? '取消钉选' : '钉选为三引擎共享上下文'}
                  className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition ${
                    d.pinned ? 'bg-[var(--accent)] text-white' : 'bg-[var(--surface-solid)] text-[var(--ink-3)] hover:text-[var(--accent)]'
                  }`}
                >
                  <Pin size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
