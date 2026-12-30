import { FileText, RotateCcw } from 'lucide-react';
import {
  AgentProfilePromptsSection,
  codePointLen,
  truncateCodePoints,
} from '@/components/AgentProfilePromptsSection';
import { AgentProfileSkillsSection } from '@/components/AgentProfileSkillsSection';
import { PROFILE_LIMITS } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import type { AgentProfile, Skill } from '@/types/musedesk';

export interface AgentProfileEditorProps {
  value: AgentProfile;
  onChange: (next: AgentProfile) => void;
  skills?: Skill[];
  uiMode?: UIMode;
  surfaceTone?: 'modal' | 'drawer';
  onResetPreset?: () => void;
  resetPresetLabel?: string;
}

export function AgentProfileEditor({
  value,
  onChange,
  skills = [],
  uiMode = 'geek',
  surfaceTone = 'modal',
  onResetPreset,
  resetPresetLabel,
}: AgentProfileEditorProps) {
  const { pick } = useT();
  const isSimple = uiMode === 'simple';

  const summary = value.summary ?? '';
  const instructions = value.instructions ?? '';
  const strengths = value.strengths ?? [];
  const examplePrompts = value.examplePrompts ?? [];

  const summaryLen = codePointLen(summary);
  const summaryCounterColor =
    summaryLen >= PROFILE_LIMITS.summaryMaxLength
      ? 'text-red-500'
      : summaryLen >= 105
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-[var(--ink-3)]';

  const instrLen = codePointLen(instructions);
  const instrCounterColor =
    instrLen >= PROFILE_LIMITS.instructionsMaxChars
      ? 'text-red-500'
      : instrLen >= 1800
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-[var(--ink-3)]';

  const inputBg =
    surfaceTone === 'drawer'
      ? 'bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]'
      : 'bg-[var(--fill-2)] focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]';

  const chipBg =
    surfaceTone === 'drawer'
      ? 'bg-[var(--surface-solid)] ring-1 ring-black/6 dark:ring-white/10'
      : 'bg-[var(--fill-2)]';

  const update = (patch: Partial<AgentProfile>) => {
    onChange({ ...value, ...patch });
  };

  return (
    <div className="space-y-4">
      {onResetPreset && resetPresetLabel && (
        <div className="flex items-center justify-end">
          <button
            type="button"
            onClick={onResetPreset}
            className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-[11.5px] font-semibold text-[var(--accent)] transition hover:brightness-95 dark:text-[#60a5fa]"
          >
            <RotateCcw size={11} />
            <span>{resetPresetLabel}</span>
          </button>
        </div>
      )}

      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <label className="text-[11.5px] font-semibold text-[var(--ink-2)]">{pick('一句话简介', 'Summary')}</label>
          <span data-testid="profile-summary-counter" className={`text-[11px] font-medium tabular-nums ${summaryCounterColor}`}>
            {summaryLen}/{PROFILE_LIMITS.summaryMaxLength}
          </span>
        </div>
        <textarea
          rows={2}
          data-testid="profile-summary-input"
          value={summary}
          onChange={(e) => update({ summary: truncateCodePoints(e.target.value, PROFILE_LIMITS.summaryMaxLength) })}
          placeholder={
            isSimple
              ? pick('用一句话说明这位员工主要负责什么（选填）', 'One sentence on what this employee handles (optional)')
              : pick('用一句话说明它主要负责什么（选填）', 'One sentence on what this Agent handles (optional)')
          }
          className={`w-full resize-none rounded-xl px-3 py-2 text-[13px] leading-relaxed outline-none transition ${inputBg}`}
        />
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <FileText size={12} className="text-[var(--accent)] dark:text-[#60a5fa]" />
            <label className="text-[11.5px] font-semibold text-[var(--ink-2)]">
              {isSimple ? pick('工作规程与红线', 'Working Guidelines') : pick('核心工作规程', 'Core Instructions')}
            </label>
          </div>
          <span data-testid="profile-instructions-counter" className={`text-[11px] font-medium tabular-nums ${instrCounterColor}`}>
            {instrLen}/{PROFILE_LIMITS.instructionsMaxChars}
          </span>
        </div>
        <textarea
          rows={4}
          data-testid="profile-instructions-input"
          value={instructions}
          onChange={(e) => update({ instructions: truncateCodePoints(e.target.value, PROFILE_LIMITS.instructionsMaxChars) })}
          placeholder={
            isSimple
              ? pick('写下这位员工的做事流程、输出风格或红线（选填，例如：先给结论再展开，不写空话）', 'Write this employee’s workflow, tone, or hard rules (optional, e.g. lead with conclusions, no filler)')
              : pick('输入核心工作规程、输出规范与禁止项（选填，将随上下文注入 AI 引擎，上限 2000 字）', 'Enter core instructions, output format, and hard constraints (optional, injected into runtime context, max 2000 chars)')
          }
          className={`w-full resize-y rounded-xl px-3 py-2 text-xs leading-relaxed outline-none transition ${inputBg}`}
        />
      </div>

      <AgentProfilePromptsSection
        strengths={strengths}
        examplePrompts={examplePrompts}
        inputBg={inputBg}
        chipBg={chipBg}
        onChangeStrengths={(next) => update({ strengths: next })}
        onChangeExamplePrompts={(next) => update({ examplePrompts: next })}
      />

      <AgentProfileSkillsSection
        skillRefs={value.skillRefs}
        boundSkills={value.boundSkills}
        skills={skills}
        isSimple={isSimple}
        inputBg={inputBg}
        onChangeSkills={(skillRefs, boundSkills) => update({ skillRefs, boundSkills })}
      />
    </div>
  );
}
