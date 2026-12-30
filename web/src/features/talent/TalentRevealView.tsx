import { useState } from 'react';
import { AlertCircle, Check, ChevronDown, ChevronUp, Loader2, Sparkles } from 'lucide-react';
import { GenesisHeroRevealCard } from '@/components/genesis/GenesisHeroRevealCard';
import { PROFILE_LIMITS } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import type { Skill } from '@/types/musedesk';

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

export function TalentRevealView({
  session,
  variant,
  elapsedSec,
  reducedMotion,
  officialSkillOptions,
  finalName,
  finalRole,
  finalGrad,
  finalSummary,
  finalInstructions,
  finalOfficialIds,
  finalIncludeCustomSkill,
  resolveSkillTitle,
  onChangeName,
  onChangeRole,
  onChangeGrad,
  onChangeSummary,
  onChangeInstructions,
  onToggleOfficialSkill,
  onToggleIncludeCustomSkill,
  onEditPrompt,
  onConfirmHire,
  onCloseModal,
}: TalentRevealViewProps) {
  const { pick } = useT();
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [instructionsExpanded, setInstructionsExpanded] = useState(false);
  const [customPreviewOpen, setCustomPreviewOpen] = useState(false);

  const d = session.draft;
  if (!d) return null;
  const isConfirming = session.status === 'confirming';
  const instrLen = Array.from(finalInstructions).length;
  const revealElapsedSec = session.elapsedMs > 0 ? Math.max(1, Math.round(session.elapsedMs / 1000)) : Math.max(1, elapsedSec);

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

      {(d.degraded || session.degraded) && (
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
          <div className="mt-4 space-y-4 border-t border-[var(--sep)] pt-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">{pick('一句话定位', 'One-line Summary')}</label>
              <input
                value={finalSummary}
                onChange={(e) => {
                  if (Array.from(e.target.value).length <= PROFILE_LIMITS.summaryMaxLength) onChangeSummary(e.target.value);
                }}
                className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3.5 text-sm text-[var(--ink)] outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
              />
            </div>

            <div className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/40 p-3.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[var(--ink-2)]">{pick('核心工作规程与红线', 'Working Guidelines & Rules')}</span>
                <div className="flex items-center gap-3">
                  <span className="font-mono text-[11px] tabular-nums text-[var(--ink-3)]">
                    {instrLen}/{PROFILE_LIMITS.instructionsMaxChars}
                  </span>
                  <button
                    type="button"
                    onClick={() => setInstructionsExpanded((v) => !v)}
                    className="text-xs font-semibold text-[var(--accent)] hover:underline dark:text-[#60a5fa]"
                  >
                    {instructionsExpanded ? pick('收起编辑', 'Collapse') : pick('展开编辑完整规程', 'Edit Full Guidelines')}
                  </button>
                </div>
              </div>
              {instructionsExpanded ? (
                <textarea
                  value={finalInstructions}
                  onChange={(e) => {
                    if (Array.from(e.target.value).length <= PROFILE_LIMITS.instructionsMaxChars) onChangeInstructions(e.target.value);
                  }}
                  rows={6}
                  className="w-full rounded-xl bg-[var(--surface-solid)] p-3 text-xs leading-relaxed text-[var(--ink)] outline-none focus:ring-2 focus:ring-[var(--accent)]"
                />
              ) : (
                <p className="line-clamp-4 text-xs leading-relaxed break-words whitespace-pre-wrap text-[var(--ink-2)]">
                  {finalInstructions}
                </p>
              )}
            </div>

            <div className="space-y-3">
              {d.customSkill && (
                <div className="rounded-2xl border border-[var(--accent)]/25 bg-[var(--accent-soft)]/40 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex cursor-pointer items-center gap-2 text-sm font-bold text-[var(--ink)]">
                      <input
                        type="checkbox"
                        checked={finalIncludeCustomSkill}
                        onChange={(e) => onToggleIncludeCustomSkill(e.target.checked)}
                        className="h-4 w-4 accent-[var(--accent)]"
                      />
                      <span>{d.customSkill.displayName}</span>
                      <span className="rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--accent)] dark:text-[#60a5fa]">
                        {pick('专属 · 零脚本', 'Exclusive · Text Only')}
                      </span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setCustomPreviewOpen((v) => !v)}
                      className="text-xs font-semibold text-[var(--accent)] hover:underline dark:text-[#60a5fa]"
                    >
                      {customPreviewOpen ? pick('收起大纲', 'Hide Outline') : pick('预览大纲', 'Preview')}
                    </button>
                  </div>
                  <p className="mt-1 pl-6 text-xs text-[var(--ink-2)]">{d.customSkill.description}</p>
                  {customPreviewOpen && (
                    <pre className="mt-2.5 max-h-40 overflow-y-auto rounded-xl bg-[var(--surface-solid)] p-3 font-sans text-xs whitespace-pre-wrap text-[var(--ink-2)]">
                      {d.customSkill.markdown}
                    </pre>
                  )}
                </div>
              )}

              <div>
                <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">{pick('装配的官方专业技能', 'Equipped Official Skills')}</div>
                <div className="flex flex-wrap gap-1.5">
                  {(officialSkillOptions.length > 0 ? officialSkillOptions.map((s) => s.name) : finalOfficialIds).map((id) => {
                    const picked = finalOfficialIds.includes(id);
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onToggleOfficialSkill(id)}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition ${
                          picked ? 'bg-[var(--accent)] text-white dark:bg-[#0068d6]' : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
                        }`}
                      >
                        {picked && <Check size={11} strokeWidth={3} />}
                        <span>{resolveSkillTitle(id)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {d.examplePrompts && d.examplePrompts.length > 0 && (
              <div>
                <div className="mb-1.5 text-xs font-semibold text-[var(--ink-2)]">{pick('上岗后一键派活示例', 'Starter Prompts After Hiring')}</div>
                <div className="space-y-1.5">
                  {d.examplePrompts.slice(0, 3).map((ex, i) => (
                    <div key={i} className="rounded-xl bg-[var(--fill-2)] px-3 py-2 text-xs text-[var(--ink)]">{ex}</div>
                  ))}
                </div>
              </div>
            )}
          </div>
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
          disabled={isConfirming || !finalName.trim()}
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
