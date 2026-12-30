import type { ReactNode } from 'react';
import { CornerDownLeft, Pencil, PenLine, SendHorizontal } from 'lucide-react';
import type { PickFn } from './AgentProfileCardSections';

export interface ProfilePromptRowsProps {
  prompts: string[];
  compact: boolean;
  canDirectSend: boolean;
  sendHint: string;
  pick: PickFn;
  onRunPrompt?: (prompt: string, mode: 'send' | 'fill') => void;
}

export function ProfilePromptRows({
  prompts,
  compact,
  canDirectSend,
  sendHint,
  pick,
  onRunPrompt,
}: ProfilePromptRowsProps) {
  if (prompts.length === 0) return null;
  return (
    <div className={compact ? 'mt-3.5 border-t border-[var(--sep)] pt-3' : 'mt-5 border-t border-[var(--sep)] pt-4'}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[var(--ink-2)]">
          {compact ? pick('示例指令', 'Starter Prompts') : pick('试试这样开始', 'Try asking')}
        </span>
        <span className={`text-[11px] font-medium ${canDirectSend ? 'text-[var(--ink-3)]' : 'text-amber-600 dark:text-amber-400'}`}>
          {sendHint}
        </span>
      </div>
      <div className="space-y-2">
        {prompts.map((prompt, idx) => (
          <div
            key={`${idx}-${prompt.slice(0, 16)}`}
            className="flex min-h-[44px] items-stretch overflow-hidden rounded-2xl bg-[var(--fill-2)] ring-1 ring-black/5 transition hover:ring-[var(--accent)]/25 dark:ring-white/8"
          >
            <button
              type="button"
              onClick={() => onRunPrompt?.(prompt, 'send')}
              className="group flex min-w-0 flex-1 items-center justify-between gap-2.5 px-3.5 py-2.5 text-left transition hover:bg-[var(--fill)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-inset"
            >
              <span className="line-clamp-2 min-w-0 flex-1 text-[13px] leading-snug text-[var(--ink)]">{prompt}</span>
              {canDirectSend ? (
                <SendHorizontal size={14} className="shrink-0 text-[var(--accent)] transition group-hover:translate-x-0.5 dark:text-[#60a5fa]" />
              ) : (
                <CornerDownLeft size={14} className="shrink-0 text-[var(--ink-3)]" />
              )}
            </button>
            <div className="my-2 w-px shrink-0 bg-[var(--sep)]" />
            <button
              type="button"
              onClick={() => onRunPrompt?.(prompt, 'fill')}
              title={pick('仅填入输入框，修改后再发送', 'Fill into input without sending')}
              aria-label={pick('仅填入输入框', 'Fill into input without sending')}
              className={`inline-flex shrink-0 items-center justify-center gap-1 text-xs font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-inset ${
                compact ? 'px-2.5' : 'w-10 sm:w-auto sm:px-3'
              }`}
            >
              <PenLine size={13.5} className="shrink-0" />
              <span className={compact ? 'inline' : 'hidden sm:inline'}>{pick('填入', 'Fill')}</span>
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export interface AgentProfileDrawerCardProps {
  empty: boolean;
  isSimple: boolean;
  summary: string;
  strengths: string[];
  pick: PickFn;
  onEditProfile?: () => void;
  instructionsNode: ReactNode;
  skillsNode: ReactNode;
  promptsNode: ReactNode;
}

export function AgentProfileDrawerCard({
  empty,
  isSimple,
  summary,
  strengths,
  pick,
  onEditProfile,
  instructionsNode,
  skillsNode,
  promptsNode,
}: AgentProfileDrawerCardProps) {
  if (empty) {
    return (
      <div className="rounded-2xl border border-dashed border-[var(--sep)] bg-[var(--fill-2)]/60 p-4 text-center">
        <div className="text-sm font-semibold text-[var(--ink)]">
          {isSimple ? pick('还没有填写员工简历', 'No employee profile yet') : pick('还没有能力名片', 'No ability profile yet')}
        </div>
        <p className="mt-1 text-xs leading-relaxed text-[var(--ink-2)]">
          {isSimple
            ? pick('补充简介、工作规程、擅长领域和示例指令，方便团队分工并随时一键派活。', 'Add a summary, working guidelines, strengths, and starter prompts to clarify duties.')
            : pick('补充一句话简介、擅长领域和示例指令，在列表和空对话里一眼分辨分工。', "Add a summary, strengths, and starter prompts so it's easy to tell who handles what.")}
        </p>
        {onEditProfile && (
          <button
            type="button"
            onClick={onEditProfile}
            className="mt-3 inline-flex h-8.5 items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3.5 text-xs font-semibold text-[var(--accent)] transition hover:brightness-95 focus-visible:ring-2 focus-visible:ring-[var(--accent)] dark:text-[#60a5fa]"
          >
            <Pencil size={12} />
            <span>{isSimple ? pick('补充员工简历', 'Add Profile') : pick('补充能力名片', 'Add Ability Profile')}</span>
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="rounded-2xl bg-[var(--fill-2)] p-3.5 text-left">
      {summary && <p className="text-[13px] leading-relaxed text-[var(--ink)]">{summary}</p>}
      {strengths.length > 0 && (
        <div className={`${summary ? 'mt-2.5' : ''} flex flex-wrap gap-1.5`}>
          {strengths.map((tag) => (
            <span
              key={tag}
              className="rounded-full bg-[var(--surface-solid)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--ink)] ring-1 ring-black/6 dark:ring-white/10"
            >
              {tag}
            </span>
          ))}
        </div>
      )}
      {instructionsNode}
      {skillsNode}
      {promptsNode}
    </div>
  );
}
