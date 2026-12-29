import { useMemo, useState } from 'react';
import {
  buildIntentWorkflowDraft,
  INTENT_WORKFLOW_EXAMPLES,
  toIntentAgentCandidates,
  type IntentWorkflowDraft,
} from '@musedesk/core';
import { ArrowRight, Check, ChevronDown, ChevronUp, Sparkles, UserCheck, UserPlus } from 'lucide-react';
import { filterWorkspaceAgents } from '@/features/sidebar/workspaceScope';
import { useT } from '@/lib/i18n';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, Thread, WorkspaceInfo } from '@/types/musedesk';

export interface IntentWorkflowPanelProps {
  agents: Agent[];
  onApply: (draft: IntentWorkflowDraft) => void;
  initialIntent?: string;
  defaultExpanded?: boolean;
  selectedWorkspaceId?: string;
  workspaces?: WorkspaceInfo[];
  threads?: Thread[];
}

export function resolveScopedIntentAgents(
  agents: Agent[],
  threads: Thread[],
  selectedWorkspaceId: string,
  workspaces: WorkspaceInfo[],
): Agent[] {
  return filterWorkspaceAgents(agents, threads, selectedWorkspaceId, workspaces, '');
}

export function IntentWorkflowPanel({
  agents,
  onApply,
  initialIntent = '',
  defaultExpanded = true,
  selectedWorkspaceId: selectedWorkspaceIdProp,
  workspaces: workspacesProp,
  threads: threadsProp,
}: IntentWorkflowPanelProps) {
  const { pick } = useT();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [intent, setIntent] = useState(initialIntent);
  const [appliedIntent, setAppliedIntent] = useState<string | null>(null);

  const storeSelectedWorkspaceId = useWorkspaceStore((s) => s.selectedWorkspaceId);
  const storeWorkspaces = useWorkspaceStore((s) => s.workspaces);
  const storeThreads = useWorkspaceStore((s) => s.threads);

  const selectedWorkspaceId = selectedWorkspaceIdProp ?? storeSelectedWorkspaceId;
  const workspaces = workspacesProp ?? storeWorkspaces;
  const threads = threadsProp ?? storeThreads;

  // Enforce N-workspace hard isolation even when parent modal passes host-wide agents.
  const scopedAgents = useMemo(
    () => resolveScopedIntentAgents(agents, threads, selectedWorkspaceId, workspaces),
    [agents, threads, selectedWorkspaceId, workspaces],
  );
  const candidates = useMemo(() => toIntentAgentCandidates(scopedAgents), [scopedAgents]);

  const draft = useMemo(() => {
    const trimmed = intent.trim();
    if (!trimmed) return null;
    return buildIntentWorkflowDraft(trimmed, candidates);
  }, [intent, candidates]);

  const isApplied = Boolean(draft && appliedIntent === draft.intent);

  const handleApply = () => {
    if (!draft) return;
    onApply(draft);
    setAppliedIntent(draft.intent);
  };

  return (
    <section
      data-testid="intent-workflow-panel"
      className="mt-3.5 rounded-2xl border border-[var(--accent)]/25 bg-[var(--accent-soft)]/35 p-3"
    >
      <button
        type="button"
        data-testid="intent-workflow-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--accent)] text-white dark:bg-[#0068d6]">
            <Sparkles size={13} />
          </span>
          <span className="truncate text-xs font-bold text-[var(--ink)]">
            {pick('一句话生成业务流水线（0 延迟）', '1-Sentence Workflow Builder (0 Latency)')}
          </span>
          <span className="shrink-0 rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)] ring-1 ring-[var(--accent)]/20 dark:text-[#60a5fa]">
            0 Token
          </span>
        </div>
        <span className="shrink-0 text-[var(--ink-2)]">
          {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        </span>
      </button>

      {expanded && (
        <div className="mt-2.5 space-y-2.5">
          <input
            type="text"
            data-testid="intent-workflow-input"
            value={intent}
            onChange={(e) => {
              setIntent(e.target.value);
              if (appliedIntent !== null) setAppliedIntent(null);
            }}
            placeholder={pick(
              '输入业务目标，如：挖掘跨境电商用户痛点与竞品机会，输出 MVP 验证方案',
              'Describe your goal, e.g. Mine market pain points & competitor gaps into an MVP plan',
            )}
            className="h-9 w-full rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 text-xs text-[var(--ink)] outline-none transition focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/20"
          />

          <div className="flex flex-wrap gap-1.5" data-testid="intent-workflow-chips">
            {INTENT_WORKFLOW_EXAMPLES.map((ex) => {
              const active = intent.trim() === ex.intent;
              return (
                <button
                  key={ex.id}
                  type="button"
                  data-testid={`intent-chip-${ex.scenarioId}`}
                  onClick={() => {
                    setIntent(ex.intent);
                    setAppliedIntent(null);
                  }}
                  className={`cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                    active
                      ? 'bg-[var(--accent)] text-white dark:bg-[#0068d6]'
                      : 'bg-[var(--surface-solid)] text-[var(--ink-2)] ring-1 ring-[var(--sep)] hover:text-[var(--ink)]'
                  }`}
                >
                  {ex.label}
                </button>
              );
            })}
          </div>

          {draft && (
            <div
              data-testid="intent-workflow-preview"
              className="space-y-2.5 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-bold text-[var(--ink)]" data-testid="intent-preview-group-name">
                      {draft.groupName}
                    </span>
                    <span className="rounded-full bg-[var(--fill-2)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ink-2)]">
                      {draft.scenarioLabel} · {draft.steps.length} {pick('步', 'steps')}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--ink-2)]">{draft.description}</p>
                </div>

                <button
                  type="button"
                  data-testid="intent-workflow-apply"
                  onClick={handleApply}
                  className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition hover:opacity-95 dark:bg-[#0068d6]"
                >
                  {isApplied ? <Check size={13} /> : <ArrowRight size={13} />}
                  <span>
                    {isApplied
                      ? pick('已套用到群配置', 'Applied to Group')
                      : pick('套用到群配置', 'Apply to Group')}
                  </span>
                </button>
              </div>

              <ol className="space-y-1.5" data-testid="intent-preview-steps">
                {draft.steps.map((step, idx) => (
                  <li
                    key={step.stepId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--fill-2)]/75 px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[10px] font-bold text-[var(--accent)] dark:text-[#60a5fa]">
                        {idx + 1}
                      </span>
                      <span className="font-semibold text-[var(--ink)]">{step.title}</span>
                      <span className="text-[var(--ink-3)]">·</span>
                      <span className="truncate text-[var(--ink-2)]">{step.role}</span>
                    </div>

                    {step.matchedAgentName ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                        <UserCheck size={11} />
                        {step.matchedAgentName}
                      </span>
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                        <UserPlus size={11} />
                        {pick('待补齐', 'Unmatched')}
                      </span>
                    )}
                  </li>
                ))}
              </ol>

              {draft.unmatchedRoles.length > 0 && (
                <p
                  data-testid="intent-unmatched-tip"
                  className="rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-200"
                >
                  {pick(
                    `当前空间暂缺「${draft.unmatchedRoles.join('、')}」，套用后可手动选人排班，或稍后通过「平台秘书」按岗位一键补齐。`,
                    `Current workspace is missing: ${draft.unmatchedRoles.join(', ')}. Apply and pick members below, or ask Platform Admin to hire them later.`,
                  )}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
