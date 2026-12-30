import { ChevronRight } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { resolveTemplateLineup, WORKFLOW_TEMPLATES } from '@/lib/workflowTemplates';
import { AgentAvatar } from '@/components/Avatar';
import type { Agent } from '@/types/musedesk';

export function AutomatedWorkflowTemplateTab({
  agents,
  selectedTemplateId,
  onSelectTemplate,
  missingAutoHireBlocked,
  isIsolatedTenant = false,
  onClose,
  onOpenEngines,
}: {
  agents: Agent[];
  selectedTemplateId: string;
  onSelectTemplate: (templateId: string) => void;
  missingAutoHireBlocked: boolean;
  isIsolatedTenant?: boolean;
  onClose: () => void;
  onOpenEngines?: () => void;
}) {
  const { locale, pick } = useT();
  const isZh = locale === 'zh-CN';

  return (
    <div className="space-y-2.5">
      {WORKFLOW_TEMPLATES.map((tpl) => {
        const active = tpl.templateId === selectedTemplateId;
        const tplLineup = resolveTemplateLineup(tpl, agents, locale);
        return (
          <button
            key={tpl.templateId}
            type="button"
            data-testid={`workflow-template-card-${tpl.templateId}`}
            onClick={() => onSelectTemplate(tpl.templateId)}
            className={`w-full cursor-pointer rounded-2xl border p-3.5 text-left transition ${
              active
                ? 'border-[var(--accent)] bg-[var(--accent-soft)]/45 ring-1 ring-[var(--accent)]/25'
                : 'border-[var(--sep)] bg-[var(--fill-2)]/60 hover:bg-[var(--fill-2)]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                    active ? 'border-[var(--accent)] bg-[var(--accent)] dark:bg-[#0068d6]' : 'border-[var(--ink-3)]'
                  }`}
                >
                  {active && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                </span>
                <span className="text-[14px] font-bold text-[var(--ink)]">{isZh ? tpl.nameZh : tpl.nameEn}</span>
              </div>
              <span className="rounded-full bg-[var(--surface-solid)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)] ring-1 ring-[var(--sep)]">
                {isZh ? tpl.badgeZh : tpl.badgeEn}
              </span>
            </div>
            <p className="mt-1 pl-6 text-[12px] text-[var(--ink-2)]">{isZh ? tpl.descZh : tpl.descEn}</p>

            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 pl-0 sm:pl-6">
              {tplLineup.resolvedSteps.map((rs, sIdx) => (
                <div key={rs.step.stepId} className="flex items-center gap-1">
                  <span
                    title={rs.needsAutoHire ? pick('建群时自动入职', 'Will join automatically') : rs.displayRole}
                    className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      rs.needsAutoHire
                        ? 'border border-dashed border-[var(--accent)]/50 bg-[var(--surface-solid)] text-[var(--ink)]'
                        : 'bg-[var(--surface-solid)] text-[var(--ink)] ring-1 ring-[var(--sep)]'
                    }`}
                  >
                    <AgentAvatar name={rs.displayName} grad={rs.grad} size={18} />
                    <span>
                      {sIdx + 1} {rs.displayName}·{rs.shortTitle}
                    </span>
                    {rs.step.isReviewStep && (
                      <span className="rounded bg-[#fef3c7] px-1 text-[10px] font-semibold text-[#92400e] dark:bg-[#2e2412] dark:text-[#fcd34d]">
                        {pick('质检', 'Review')}
                      </span>
                    )}
                    {rs.needsAutoHire && (
                      <span className="rounded bg-[var(--accent-soft)] px-1 text-[10px] font-semibold text-[var(--accent)] dark:text-[#60a5fa]">
                        {pick('新', 'New')}
                      </span>
                    )}
                  </span>
                  {sIdx < tplLineup.resolvedSteps.length - 1 && <ChevronRight size={12} className="text-[var(--ink-3)]" />}
                </div>
              ))}
            </div>

            {active && (
              <div
                data-testid="workflow-auto-hire-hint"
                className={`mt-2.5 ml-6 rounded-xl px-3 py-2 text-[11.5px] font-medium ${
                  tplLineup.missingPresets.length > 0
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] dark:text-[#60a5fa]'
                    : 'bg-emerald-500/12 text-emerald-800 dark:bg-emerald-500/18 dark:text-emerald-300'
                }`}
              >
                {tplLineup.missingPresets.length > 0
                  ? pick(
                      `建群时将自动入职 ${tplLineup.missingPresets.length} 位官方精选 AI 员工（${tplLineup.missingNames.join('、')}），无需先手动雇佣`,
                      `${tplLineup.missingPresets.length} curated AI employees (${tplLineup.missingNames.join(', ')}) will join automatically—no manual hiring needed`,
                    )
                  : pick('所需成员均已在团队中，建群即可派活', 'All members are already on your team and ready to start')}
              </div>
            )}
          </button>
        );
      })}

      {missingAutoHireBlocked && (
        <div
          role="alert"
          data-testid="workflow-auto-hire-blocked-alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/35 bg-[#fef3c7] px-3.5 py-2.5 text-xs text-[#92400e] dark:bg-[#2e2412] dark:text-[#fcd34d]"
        >
          <span>
            {isIsolatedTenant
              ? pick(
                  '请联系主机拥有者启用代理 API 引擎，以自动入职精选员工',
                  'Contact the host owner to enable a proxy API engine to auto-hire curated employees',
                )
              : pick(
                  '需要至少 1 个就绪的 AI 模型引擎才能自动入职精选员工',
                  'At least one ready AI engine is required to auto-hire curated employees',
                )}
          </span>
          {!isIsolatedTenant && onOpenEngines && (
            <button
              type="button"
              data-testid="workflow-open-engines-btn"
              onClick={() => {
                onClose();
                onOpenEngines();
              }}
              className="cursor-pointer rounded-full bg-[var(--surface-solid)] px-3 py-1 text-[11.5px] font-semibold text-[var(--ink)] shadow-xs"
            >
              {pick('去配置引擎', 'Configure Engine')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
