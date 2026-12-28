import { ArrowDown, ArrowUp, ShieldCheck } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar } from '@/components/Avatar';
import type { Agent } from '@/types/musedesk';

export interface CustomWorkflowStepDraft {
  agentRawId: string;
  title: string;
  edited?: boolean;
}

export function AutomatedWorkflowCustomTab({
  agents,
  isSimple,
  maxSteps,
  customSteps,
  reviewStepIdx,
  agentByRawId,
  onToggleMember,
  onChangeStepTitle,
  onMoveStep,
  onToggleReviewStep,
  onSwitchToTemplate,
  onClose,
  onOpenTalentStudio,
}: {
  agents: Agent[];
  isSimple: boolean;
  maxSteps: number;
  customSteps: CustomWorkflowStepDraft[];
  reviewStepIdx: number | null;
  agentByRawId: Map<string, Agent>;
  onToggleMember: (rawId: string) => void;
  onChangeStepTitle: (idx: number, title: string) => void;
  onMoveStep: (idx: number, delta: -1 | 1) => void;
  onToggleReviewStep: (idx: number) => void;
  onSwitchToTemplate: () => void;
  onClose: () => void;
  onOpenTalentStudio?: () => void;
}) {
  const { pick } = useT();

  if (agents.length < 2) {
    return (
      <div className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/70 p-5 text-center">
        <p className="text-sm font-semibold text-[var(--ink)]">
          {pick(
            `当前电脑仅有 ${agents.length} 位成员，自选排班至少需要 2 位 AI 员工`,
            `You currently have ${agents.length} member(s). Custom lineup requires at least 2 AI employees.`,
          )}
        </p>
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          {onOpenTalentStudio && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenTalentStudio();
              }}
              className="h-9 cursor-pointer rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white dark:bg-[#0068d6]"
            >
              {pick('去雇佣 AI 员工', 'Hire AI Employees')}
            </button>
          )}
          <button
            type="button"
            onClick={onSwitchToTemplate}
            className="h-9 cursor-pointer rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-4 text-xs font-semibold text-[var(--ink)]"
          >
            {pick('改用成品短流程', 'Use a Template Instead')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div>
        <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-[var(--ink-2)]">
          <span>{pick('按先后顺序挑选 2～5 位成员', 'Pick 2–5 members in execution order')}</span>
          <span>
            {pick(
              `已选 ${customSteps.length}/${maxSteps} 位（最多 ${maxSteps} 步）`,
              `${customSteps.length}/${maxSteps} selected (max ${maxSteps} steps)`,
            )}
          </span>
        </div>
        <div className="max-h-44 divide-y divide-[var(--sep)] overflow-y-auto rounded-2xl bg-[var(--fill-2)]">
          {agents.map((a) => {
            const orderIdx = customSteps.findIndex((s) => s.agentRawId === a.rawId);
            const disabled = orderIdx < 0 && customSteps.length >= maxSteps;
            return (
              <button
                key={a.id}
                type="button"
                disabled={disabled}
                onClick={() => onToggleMember(a.rawId)}
                className={`flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left transition hover:bg-[var(--fill)] ${
                  disabled ? 'cursor-not-allowed opacity-45' : ''
                }`}
              >
                <AgentAvatar name={a.name} grad={a.grad} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-sm font-semibold">
                    <span className="truncate">{a.name}</span>
                    {isSimple && <AIBadge />}
                  </div>
                  <div className="truncate text-xs text-[var(--ink-2)]">{a.role}</div>
                </div>
                <span
                  className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-bold transition ${
                    orderIdx >= 0
                      ? 'border-[var(--accent)] bg-[var(--accent)] text-white dark:bg-[#0068d6]'
                      : 'border-[var(--ink-3)] text-transparent'
                  }`}
                >
                  {orderIdx >= 0 ? orderIdx + 1 : '·'}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {customSteps.length >= 2 && (
        <div data-testid="workflow-custom-steps" className="max-h-64 space-y-2 overflow-y-auto pr-0.5">
          <div className="text-xs font-semibold text-[var(--ink-2)]">
            {pick('排班顺序与质检设定', 'Step Order & Review Gate')}
          </div>
          {customSteps.map((st, idx) => {
            const owner = agentByRawId.get(st.agentRawId);
            const isReview = reviewStepIdx === idx;
            return (
              <div key={st.agentRawId} className="rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] p-2.5">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-xs font-bold text-[var(--accent)] dark:text-[#60a5fa]">
                    {idx + 1}
                  </span>
                  <AgentAvatar name={owner?.name || '?'} rawId={owner?.rawId || st.agentRawId} grad={owner?.grad} size={26} />
                  <span className="max-w-[76px] shrink-0 truncate text-xs font-semibold text-[var(--ink)]">{owner?.name}</span>
                  <input
                    type="text"
                    maxLength={20}
                    value={st.title}
                    onChange={(e) => onChangeStepTitle(idx, e.target.value)}
                    className="h-8 min-w-0 flex-1 rounded-lg bg-[var(--fill-2)] px-2.5 text-xs text-[var(--ink)] outline-none focus:ring-2 focus:ring-[var(--accent)]"
                  />
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      data-testid={`workflow-step-up-${idx}`}
                      disabled={idx === 0}
                      title={pick('上移', 'Move up')}
                      aria-label={pick('上移', 'Move up')}
                      onClick={() => onMoveStep(idx, -1)}
                      className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)] hover:text-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      type="button"
                      data-testid={`workflow-step-down-${idx}`}
                      disabled={idx === customSteps.length - 1}
                      title={pick('下移', 'Move down')}
                      aria-label={pick('下移', 'Move down')}
                      onClick={() => onMoveStep(idx, 1)}
                      className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)] hover:text-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <ArrowDown size={14} />
                    </button>
                  </div>
                </div>

                {idx >= 1 && (
                  <div className="mt-2 flex justify-end">
                    <button
                      type="button"
                      data-testid={`workflow-step-review-toggle-${idx}`}
                      onClick={() => onToggleReviewStep(idx)}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                        isReview
                          ? 'bg-[#fef3c7] text-[#92400e] ring-1 ring-amber-500/35 dark:bg-[#2e2412] dark:text-[#fcd34d]'
                          : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
                      }`}
                    >
                      <ShieldCheck size={12} />
                      <span>
                        {isReview
                          ? pick(`质检把关 · 不通过可打回第 ${idx} 步`, `Review gate · can send back to Step ${idx}`)
                          : pick('设为质检把关步', 'Mark as Review Step')}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
