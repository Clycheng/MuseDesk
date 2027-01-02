import { Check } from 'lucide-react';
import { AgentAvatar } from '@/components/Avatar';
import type { StarterTeamTemplateId } from '@/features/onboarding/starterTeamLogic';
import type { StarterPickFn, StarterPresetCardView } from './starterTeamWizardHelpers';

export interface StarterTeamPresetGridProps {
  presetCards: StarterPresetCardView[];
  selectedId: StarterTeamTemplateId;
  pick: StarterPickFn;
  onSelect: (templateId: StarterTeamTemplateId) => void;
}

export function StarterTeamPresetGrid({
  presetCards,
  selectedId,
  pick,
  onSelect,
}: StarterTeamPresetGridProps) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {presetCards.map(({ meta, lineup }) => {
        const active = selectedId === meta.templateId;
        return (
          <button
            key={meta.templateId}
            type="button"
            data-testid={`starter-preset-${meta.templateId}`}
            aria-pressed={active}
            onClick={() => onSelect(meta.templateId)}
            className={`flex flex-col rounded-2xl border p-4 text-left transition ${
              active
                ? 'border-[var(--accent)] bg-[var(--accent-soft)]/55 ring-2 ring-[var(--accent)]/25'
                : 'border-[var(--sep)] bg-[var(--surface-solid)] hover:border-[var(--ink-3)]/40'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="rounded-full bg-[var(--fill)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]">
                {pick(meta.badgeZh, meta.badgeEn)}
              </span>
              {active && (
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--accent)] text-white">
                  <Check size={12} strokeWidth={3} />
                </span>
              )}
            </div>
            <div className="mt-2.5 text-[15px] font-bold text-[var(--ink)]">{pick(meta.titleZh, meta.titleEn)}</div>
            <p className="mt-1 text-xs leading-relaxed text-[var(--ink-2)]">{pick(meta.subtitleZh, meta.subtitleEn)}</p>
            {lineup && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5 pt-1">
                {lineup.resolvedSteps.map((rs, idx) => (
                  <span
                    key={`${meta.templateId}-${rs.step.stepId}-${idx}`}
                    className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink)] ring-1 ring-[var(--sep)]"
                  >
                    <AgentAvatar name={rs.displayName} rawId={rs.step.presetId} grad={rs.grad} size={16} />
                    <span>{rs.displayName}</span>
                  </span>
                ))}
              </div>
            )}
          </button>
        );
      })}
    </div>
  );
}
