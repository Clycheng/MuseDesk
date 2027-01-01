import { useState } from 'react';
import { AlertCircle, ChevronDown, ChevronUp, Loader2, Sparkles } from 'lucide-react';
import { GenesisHeroRevealCard } from '@/components/genesis/GenesisHeroRevealCard';
import { useT } from '@/lib/i18n';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import type { Skill } from '@/types/musedesk';
import { TalentRevealCustomizePanel } from './TalentRevealCustomizePanel';
import {
  canConfirmRevealHire,
  computeRevealElapsedSec,
  isRevealDegraded,
} from './talentRevealHelpers';

export interface TalentRevealViewProps {
  session: GenesisSessionView;
  variant: 'embedded' | 'modal';
  elapsedSec: number;
  reducedMotion: boolean;
  officialSkillOptions: Skill[];
  finalName: string;
  finalRole: string;
  finalGrad: number;
  finalSummary: string;
  finalInstructions: string;
  finalOfficialIds: string[];
  finalIncludeCustomSkill: boolean;
  resolveSkillTitle: (id: string) => string;
  onChangeName: (v: string) => void;
  onChangeRole: (v: string) => void;
  onChangeGrad: (g: number) => void;
  onChangeSummary: (v: string) => void;
  onChangeInstructions: (v: string) => void;
  onToggleOfficialSkill: (id: string) => void;
  onToggleIncludeCustomSkill: (checked: boolean) => void;
  onEditPrompt: () => void;
  onConfirmHire: () => void;
  onCloseModal: () => void;
}

export function TalentRevealView(props: TalentRevealViewProps) {
  const {
    session, variant, elapsedSec, reducedMotion, officialSkillOptions, finalName, finalRole, finalGrad,
    finalSummary, finalInstructions, finalOfficialIds, finalIncludeCustomSkill, resolveSkillTitle,
    onChangeName, onChangeRole, onChangeGrad, onChangeSummary, onChangeInstructions,
    onToggleOfficialSkill, onToggleIncludeCustomSkill, onEditPrompt, onConfirmHire, onCloseModal,
  } = props;
  const { pick } = useT();
  const [customizeOpen, setCustomizeOpen] = useState(false);

  const d = session.draft;
  if (!d) return null;
  const isConfirming = session.status === 'confirming';
  const revealElapsedSec = computeRevealElapsedSec(session.elapsedMs, elapsedSec);

  return (
    <div data-testid="genesis-final-card" className="space-y-4">
      <GenesisHeroRevealCard
        draft={d}
        finalName={finalName}
        finalRole={finalRole}
        finalSummary={finalSummary}
        finalGrad={finalGrad}
        finalOfficialIds={finalOfficialIds}
        finalIncludeCustomSkill={finalIncludeCustomSkill}
        elapsedSec={revealElapsedSec}
        reducedMotion={reducedMotion}
        onChangeGrad={onChangeGrad}
        onClose={variant === 'modal' ? onCloseModal : undefined}
        resolveSkillTitle={resolveSkillTitle}
      />

      {isRevealDegraded(d.degraded, session.degraded) && (
        <div
          data-testid="genesis-degraded-notice"
          className="flex items-center gap-2 rounded-2xl border border-amber-500/30 bg-[#fef3c7] px-4 py-3 text-xs font-medium text-[#92400e] dark:border-amber-400/25 dark:bg-[#2e2412] dark:text-[#fcd34d]"
        >
          <AlertCircle size={15} className="shrink-0" />
          <span>
            {pick('已完成核心设定，部分深度锻造已跳过，上岗后可随时在对话中继续调教。', 'Core profile is ready. Some deep steps were skipped—you can keep refining in chat anytime.')}
          </span>
        </div>
      )}

      <div className="rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <div className="mb-1 flex items-center justify-between text-xs font-semibold text-[var(--ink-2)]">
              <span>{pick('员工姓名', 'Employee Name')}</span>
              <span className="font-normal text-[var(--ink-3)]">{pick('可随时改名', 'Rename anytime')}</span>
            </div>
            <input
              data-testid="genesis-name-input"
              aria-label={pick('员工姓名', 'Employee Name')}
              value={finalName}
              onChange={(e) => onChangeName(e.target.value)}
              className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3 text-sm font-semibold text-[var(--ink)] outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">{pick('岗位名称', 'Role')}</label>
            <input
              aria-label={pick('岗位名称', 'Role')}
              value={finalRole}
              onChange={(e) => onChangeRole(e.target.value)}
              className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3 text-sm text-[var(--ink)] outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
            />
          </div>
        </div>

        <button
          type="button"
          data-testid="genesis-customize-toggle"
          aria-expanded={customizeOpen}
          onClick={() => setCustomizeOpen((v) => !v)}
          className="mt-3 flex w-full items-center justify-between rounded-xl bg-[var(--fill-2)] px-3 py-2 text-left text-xs font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)]"
        >
          <span>
            {customizeOpen ? pick('收起详细微调', 'Hide details') : pick('展开微调工作规程、技能与派活示例', 'Fine-tune guidelines, skills & starter prompts')}
          </span>
          {customizeOpen ? <ChevronUp size={14} className="shrink-0" /> : <ChevronDown size={14} className="shrink-0" />}
        </button>

        {customizeOpen && (
          <TalentRevealCustomizePanel
            draft={d}
            officialSkillOptions={officialSkillOptions}
            finalSummary={finalSummary}
            finalInstructions={finalInstructions}
            finalOfficialIds={finalOfficialIds}
            finalIncludeCustomSkill={finalIncludeCustomSkill}
            resolveSkillTitle={resolveSkillTitle}
            onChangeSummary={onChangeSummary}
            onChangeInstructions={onChangeInstructions}
            onToggleOfficialSkill={onToggleOfficialSkill}
            onToggleIncludeCustomSkill={onToggleIncludeCustomSkill}
          />
        )}
      </div>

      <div className="safe-pb flex items-center justify-between gap-3 border-t border-[var(--sep)] pt-4">
        <button
          type="button"
          disabled={isConfirming}
          onClick={onEditPrompt}
          className="min-h-[44px] flex-1 rounded-full bg-[var(--fill)] px-5 text-sm font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:opacity-45 sm:flex-none"
        >
          {pick('重新描述', 'Edit Prompt')}
        </button>
        <button
          type="button"
          data-testid="genesis-confirm-hire"
          disabled={!canConfirmRevealHire(session.status, finalName)}
          onClick={onConfirmHire}
          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-6 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#0068d6] sm:flex-none"
        >
          {isConfirming ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
          <span>{isConfirming ? pick('正在办理入职…', 'Hiring…') : pick('立即上岗', 'Start Working')}</span>
        </button>
      </div>
    </div>
  );
}
