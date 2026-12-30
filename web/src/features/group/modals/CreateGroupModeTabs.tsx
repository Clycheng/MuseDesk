import { Folder, Layers, Users } from 'lucide-react';
import { useT } from '@/lib/i18n';

export function CreateGroupHeaderAndModeTabs({
  groupMode,
  isSimple,
  workspaceName,
  onSelectMode,
}: {
  groupMode: 'automated' | 'free';
  isSimple: boolean;
  workspaceName?: string;
  onSelectMode: (mode: 'automated' | 'free') => void;
}) {
  const { pick } = useT();
  const effectiveSpaceLabel =
    workspaceName && workspaceName.trim() && workspaceName !== '__general__' && workspaceName !== 'ws_shared'
      ? workspaceName.trim()
      : pick('通用空间', 'General Workspace');

  return (
    <>
      <div className="flex flex-col items-center text-center">
        <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
          {groupMode === 'automated' ? <Layers size={24} /> : <Users size={24} />}
        </span>
        <h2 className="mt-2.5 text-[20px] font-bold tracking-tight">
          {groupMode === 'automated' ? pick('发起项目群', 'New Group') : pick('发起群聊', 'New Group Chat')}
        </h2>
        <div
          data-testid="create-group-workspace-badge"
          className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-[var(--fill-2)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--ink-2)] ring-1 ring-[var(--sep)]"
        >
          <Folder size={11.5} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
          <span>{pick(`将创建在：${effectiveSpaceLabel}`, `Workspace: ${effectiveSpaceLabel}`)}</span>
        </div>
        <p className="mt-1.5 text-[13px] text-[var(--ink-2)]">
          {groupMode === 'automated'
            ? pick(
                '选一套现成短流程，或排班你的 AI 员工，发一句话自动协作交成品。',
                'Pick a short workflow template or order your AI employees to collaborate from one prompt.',
              )
            : isSimple
              ? pick('拉几位成员进群，共享资料与对话记录，自由协作推进。', 'Bring team members together to share context and collaborate.')
              : pick('群里成员共用同一个项目目录和对话记录，可以互相接力推进。', 'Group members share the same workspace and conversation history to collaborate.')}
        </p>
      </div>

      <div
        data-testid="group-mode-tabs"
        role="tablist"
        aria-label={pick('建群模式', 'Group mode')}
        className="mt-4 grid grid-cols-2 gap-1 rounded-full bg-[var(--fill)] p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={groupMode === 'automated'}
          data-testid="group-mode-automated"
          onClick={() => onSelectMode('automated')}
          className={`h-9 cursor-pointer rounded-full text-xs font-semibold transition ${
            groupMode === 'automated' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
          }`}
        >
          {pick('自动化项目群', 'Automated Project Group')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={groupMode === 'free'}
          data-testid="group-mode-free"
          onClick={() => onSelectMode('free')}
          className={`h-9 cursor-pointer rounded-full text-xs font-semibold transition ${
            groupMode === 'free' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
          }`}
        >
          {pick('自由协作群', 'Free Group Chat')}
        </button>
      </div>
    </>
  );
}
