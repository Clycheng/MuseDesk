import { useState } from 'react';
import { Check } from 'lucide-react';
import { PROFILE_LIMITS } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { GenesisDraft, Skill } from '@/types/musedesk';
import {
  countUnicodeChars,
  isWithinUnicodeLimit,
  resolveRevealOfficialSkillIds,
} from './talentRevealHelpers';

export interface TalentRevealCustomizePanelProps {
  draft: GenesisDraft;
  officialSkillOptions: Skill[];
  finalSummary: string;
  finalInstructions: string;
  finalOfficialIds: string[];
  finalIncludeCustomSkill: boolean;
  resolveSkillTitle: (id: string) => string;
  onChangeSummary: (v: string) => void;
  onChangeInstructions: (v: string) => void;
  onToggleOfficialSkill: (id: string) => void;
  onToggleIncludeCustomSkill: (checked: boolean) => void;
}

export function TalentRevealCustomizePanel({
  draft, officialSkillOptions, finalSummary, finalInstructions, finalOfficialIds, finalIncludeCustomSkill,
  resolveSkillTitle, onChangeSummary, onChangeInstructions, onToggleOfficialSkill, onToggleIncludeCustomSkill,
}: TalentRevealCustomizePanelProps) {
  const { pick } = useT();
  const [instructionsExpanded, setInstructionsExpanded] = useState(false);
  const [customPreviewOpen, setCustomPreviewOpen] = useState(false);
  const instrLen = countUnicodeChars(finalInstructions);
  const skillIds = resolveRevealOfficialSkillIds(officialSkillOptions, finalOfficialIds);

  return (
    <div className="mt-4 space-y-4 border-t border-[var(--sep)] pt-4">
      <div>
        <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">{pick('一句话定位', 'One-line Summary')}</label>
        <input
          value={finalSummary}
          onChange={(e) => { if (isWithinUnicodeLimit(e.target.value, PROFILE_LIMITS.summaryMaxLength)) onChangeSummary(e.target.value); }}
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
            <button type="button" onClick={() => setInstructionsExpanded((v) => !v)} className="text-xs font-semibold text-[var(--accent)] hover:underline dark:text-[#60a5fa]">
              {instructionsExpanded ? pick('收起编辑', 'Collapse') : pick('展开编辑完整规程', 'Edit Full Guidelines')}
            </button>
          </div>
        </div>
        {instructionsExpanded ? (
          <textarea
            value={finalInstructions}
            onChange={(e) => { if (isWithinUnicodeLimit(e.target.value, PROFILE_LIMITS.instructionsMaxChars)) onChangeInstructions(e.target.value); }}
            rows={6}
            className="w-full rounded-xl bg-[var(--surface-solid)] p-3 text-xs leading-relaxed text-[var(--ink)] outline-none focus:ring-2 focus:ring-[var(--accent)]"
          />
        ) : (
          <p className="line-clamp-4 text-xs leading-relaxed break-words whitespace-pre-wrap text-[var(--ink-2)]">{finalInstructions}</p>
        )}
      </div>

      <div className="space-y-3">
        {draft.customSkill && (
          <div className="rounded-2xl border border-[var(--accent)]/25 bg-[var(--accent-soft)]/40 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <label className="flex cursor-pointer items-center gap-2 text-sm font-bold text-[var(--ink)]">
                <input
                  type="checkbox" checked={finalIncludeCustomSkill}
                  onChange={(e) => onToggleIncludeCustomSkill(e.target.checked)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
                <span>{draft.customSkill.displayName}</span>
                <span className="rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--accent)] dark:text-[#60a5fa]">
                  {pick('专属 · 零脚本', 'Exclusive · Text Only')}
                </span>
              </label>
              <button type="button" onClick={() => setCustomPreviewOpen((v) => !v)} className="text-xs font-semibold text-[var(--accent)] hover:underline dark:text-[#60a5fa]">
                {customPreviewOpen ? pick('收起大纲', 'Hide Outline') : pick('预览大纲', 'Preview')}
              </button>
            </div>
            <p className="mt-1 pl-6 text-xs text-[var(--ink-2)]">{draft.customSkill.description}</p>
            {customPreviewOpen && (
              <pre className="mt-2.5 max-h-40 overflow-y-auto rounded-xl bg-[var(--surface-solid)] p-3 font-sans text-xs whitespace-pre-wrap text-[var(--ink-2)]">
                {draft.customSkill.markdown}
              </pre>
            )}
          </div>
        )}

        <div>
          <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">{pick('装配的官方专业技能', 'Equipped Official Skills')}</div>
          <div className="flex flex-wrap gap-1.5">
            {skillIds.map((id) => {
              const picked = finalOfficialIds.includes(id);
              return (
                <button
                  key={id} type="button" onClick={() => onToggleOfficialSkill(id)}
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

      {draft.examplePrompts && draft.examplePrompts.length > 0 && (
        <div>
          <div className="mb-1.5 text-xs font-semibold text-[var(--ink-2)]">{pick('上岗后一键派活示例', 'Starter Prompts After Hiring')}</div>
          <div className="space-y-1.5">
            {draft.examplePrompts.slice(0, 3).map((ex, i) => (
              <div key={i} className="rounded-xl bg-[var(--fill-2)] px-3 py-2 text-xs text-[var(--ink)]">{ex}</div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
