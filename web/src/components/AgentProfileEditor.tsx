import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, Plus, RotateCcw, Search, Sparkles, Trash2, X } from 'lucide-react';
import { PROFILE_LIMITS } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { AgentProfile, Skill } from '@/types/musedesk';

export interface AgentProfileEditorProps {
  value: AgentProfile;
  onChange: (next: AgentProfile) => void;
  skills?: Skill[];
  surfaceTone?: 'modal' | 'drawer';
  onResetPreset?: () => void;
  resetPresetLabel?: string;
}

function codePointLen(s: string): number {
  return Array.from(s).length;
}

function truncateCodePoints(s: string, maxLen: number): string {
  const chars = Array.from(s);
  return chars.length <= maxLen ? s : chars.slice(0, maxLen).join('');
}

export function AgentProfileEditor({
  value,
  onChange,
  skills = [],
  surfaceTone = 'modal',
  onResetPreset,
  resetPresetLabel,
}: AgentProfileEditorProps) {
  const { pick } = useT();
  const [tagDraft, setTagDraft] = useState('');
  const [dupHint, setDupHint] = useState(false);
  const [skillQuery, setSkillQuery] = useState('');
  const dupTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (dupTimerRef.current !== null) window.clearTimeout(dupTimerRef.current);
    };
  }, []);

  const summary = value.summary ?? '';
  const strengths = value.strengths ?? [];
  const examplePrompts = value.examplePrompts ?? [];
  const boundSkills = value.boundSkills ?? [];

  const summaryLen = codePointLen(summary);
  const summaryCounterColor =
    summaryLen >= PROFILE_LIMITS.summaryMaxLength
      ? 'text-red-500'
      : summaryLen >= 105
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
    onChange({
      ...value,
      ...patch,
    });
  };

  const showDupHint = () => {
    setDupHint(true);
    if (dupTimerRef.current !== null) window.clearTimeout(dupTimerRef.current);
    dupTimerRef.current = window.setTimeout(() => setDupHint(false), 2000);
  };

  const commitStrengths = (rawInput: string) => {
    const pieces = rawInput
      .split(/[,，]/)
      .map((part) => truncateCodePoints(part.trim(), PROFILE_LIMITS.strengthMaxLength).trim())
      .filter(Boolean);
    if (pieces.length === 0) {
      setTagDraft('');
      return;
    }
    const existingLower = new Set(strengths.map((s) => s.toLowerCase()));
    const next = [...strengths];
    let hitDup = false;
    for (const piece of pieces) {
      if (next.length >= PROFILE_LIMITS.strengthsMaxItems) break;
      const lower = piece.toLowerCase();
      if (existingLower.has(lower)) {
        hitDup = true;
        continue;
      }
      existingLower.add(lower);
      next.push(piece);
    }
    if (hitDup) showDupHint();
    if (next.length !== strengths.length) {
      update({ strengths: next });
    }
    setTagDraft('');
  };

  const removeStrength = (index: number) => {
    update({ strengths: strengths.filter((_, i) => i !== index) });
  };

  const updatePrompt = (index: number, nextVal: string) => {
    const clamped = truncateCodePoints(nextVal, PROFILE_LIMITS.examplePromptMaxLength);
    const next = examplePrompts.map((p, i) => (i === index ? clamped : p));
    update({ examplePrompts: next });
  };

  const removePrompt = (index: number) => {
    update({ examplePrompts: examplePrompts.filter((_, i) => i !== index) });
  };

  const addPrompt = () => {
    if (examplePrompts.length >= PROFILE_LIMITS.examplePromptsMaxItems) return;
    update({ examplePrompts: [...examplePrompts, ''] });
  };

  const installedSkillNames = useMemo(() => new Set(skills.map((s) => s.name)), [skills]);
  const missingBoundSkills = useMemo(
    () => boundSkills.filter((name) => !installedSkillNames.has(name)),
    [boundSkills, installedSkillNames],
  );

  const filteredSkills = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter(
      (s) => s.name.toLowerCase().includes(q) || (s.description || '').toLowerCase().includes(q),
    );
  }, [skills, skillQuery]);

  const toggleBoundSkill = (name: string) => {
    if (boundSkills.includes(name)) {
      update({ boundSkills: boundSkills.filter((s) => s !== name) });
      return;
    }
    if (boundSkills.length >= PROFILE_LIMITS.boundSkillsMaxItems) return;
    update({ boundSkills: [...boundSkills, name] });
  };

  const atStrengthLimit = strengths.length >= PROFILE_LIMITS.strengthsMaxItems;
  const atPromptLimit = examplePrompts.length >= PROFILE_LIMITS.examplePromptsMaxItems;
  const atSkillLimit = boundSkills.length >= PROFILE_LIMITS.boundSkillsMaxItems;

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

      {/* 1. Summary */}
      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <label className="text-[11.5px] font-semibold text-[var(--ink-2)]">
            {pick('一句话简介', 'Summary')}
          </label>
          <span className={`text-[11px] font-medium tabular-nums ${summaryCounterColor}`}>
            {summaryLen}/{PROFILE_LIMITS.summaryMaxLength}
          </span>
        </div>
        <textarea
          rows={2}
          value={summary}
          onChange={(e) => update({ summary: truncateCodePoints(e.target.value, PROFILE_LIMITS.summaryMaxLength) })}
          placeholder={pick(
            '用一句话说明它主要负责什么（选填）',
            'One sentence on what this Agent handles (optional)',
          )}
          className={`w-full resize-none rounded-xl px-3 py-2 text-[13px] leading-relaxed outline-none transition ${inputBg}`}
        />
      </div>

      {/* 2. Strengths */}
      <div>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <label className="text-[11.5px] font-semibold text-[var(--ink-2)]">
            {pick('擅长领域', 'Strengths')}
          </label>
          <span className="text-[11px] font-medium text-[var(--ink-3)] tabular-nums">
            {strengths.length}/{PROFILE_LIMITS.strengthsMaxItems}
          </span>
        </div>
        {strengths.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {strengths.map((tag, idx) => (
              <span
                key={`${tag}-${idx}`}
                className={`inline-flex max-w-full items-center gap-1 rounded-full py-0.5 pr-1 pl-2.5 text-xs font-medium text-[var(--ink)] ${chipBg}`}
              >
                <span className="truncate">{tag}</span>
                <button
                  type="button"
                  onClick={() => removeStrength(idx)}
                  aria-label={pick(`移除标签 ${tag}`, `Remove tag ${tag}`)}
                  className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[var(--ink-3)] transition hover:bg-black/10 hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] dark:hover:bg-white/15"
                >
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
        {!atStrengthLimit ? (
          <div className="flex items-center gap-1.5">
            <input
              value={tagDraft}
              onChange={(e) => {
                const raw = e.target.value;
                if (raw.includes(',') || raw.includes('，')) {
                  commitStrengths(raw);
                } else {
                  setTagDraft(truncateCodePoints(raw, PROFILE_LIMITS.strengthMaxLength));
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitStrengths(tagDraft);
                }
              }}
              placeholder={pick('输入标签后按回车，如：竞品对比', 'Type a strength and press Enter')}
              className={`h-9 min-w-0 flex-1 rounded-xl px-3 text-xs outline-none transition ${inputBg}`}
            />
            <button
              type="button"
              disabled={!tagDraft.trim()}
              onClick={() => commitStrengths(tagDraft)}
              className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-40"
            >
              <Plus size={12} />
              <span>{pick('添加', 'Add')}</span>
            </button>
          </div>
        ) : (
          <div className="text-[11px] text-[var(--ink-3)]">
            {pick('已达上限 (6/6)，可移除旧标签后添加。', 'Limit reached (6/6). Remove a tag to add another.')}
          </div>
        )}
        {dupHint && (
          <div className="mt-1 text-[11px] font-medium text-amber-600 dark:text-amber-400">
            {pick('已有相同标签', 'Tag already added')}
          </div>
        )}
      </div>

      {/* 3. Example Prompts */}
      <div>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <label className="text-[11.5px] font-semibold text-[var(--ink-2)]">
            {pick('示例指令', 'Starter Prompts')}
          </label>
          <span className="text-[11px] font-medium text-[var(--ink-3)] tabular-nums">
            {examplePrompts.length}/{PROFILE_LIMITS.examplePromptsMaxItems}
          </span>
        </div>
        <div className="space-y-2">
          {examplePrompts.map((prompt, idx) => {
            const pLen = codePointLen(prompt);
            return (
              <div key={idx} className="flex items-start gap-2">
                <span className="mt-2 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[10.5px] font-semibold text-[var(--ink-2)]">
                  {idx + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <textarea
                    rows={2}
                    value={prompt}
                    onChange={(e) => updatePrompt(idx, e.target.value)}
                    placeholder={pick(
                      '写一句可直接点击发送的常用任务，例如：整理今天的会议纪要',
                      "A ready-to-send prompt, e.g. Summarize today's meeting notes",
                    )}
                    className={`w-full resize-none rounded-xl px-3 py-2 text-xs leading-relaxed outline-none transition ${inputBg}`}
                  />
                  <div className="mt-0.5 text-right text-[10.5px] text-[var(--ink-3)] tabular-nums">
                    {pLen}/{PROFILE_LIMITS.examplePromptMaxLength}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => removePrompt(idx)}
                  aria-label={pick(`删除第 ${idx + 1} 条示例指令`, `Remove starter prompt ${idx + 1}`)}
                  className="mt-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[var(--ink-3)] transition hover:bg-red-500/10 hover:text-red-500 focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            disabled={atPromptLimit}
            onClick={addPrompt}
            className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[var(--sep)] bg-[var(--fill-2)]/60 text-xs font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Plus size={13} />
            <span>
              {atPromptLimit
                ? pick('已达上限 (4/4)', 'Limit reached (4/4)')
                : pick(
                    `添加示例指令 (${examplePrompts.length}/${PROFILE_LIMITS.examplePromptsMaxItems})`,
                    `Add starter prompt (${examplePrompts.length}/${PROFILE_LIMITS.examplePromptsMaxItems})`,
                  )}
            </span>
          </button>
        </div>
      </div>

      {/* 4. Bound Skills */}
      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Sparkles size={12} className="text-[var(--accent)] dark:text-[#60a5fa]" />
            <label className="text-[11.5px] font-semibold text-[var(--ink-2)]">
              {pick('关联 Skill', 'Bound Skills')}
            </label>
          </div>
          <span className="text-[11px] font-medium text-[var(--ink-3)] tabular-nums">
            {boundSkills.length}/{PROFILE_LIMITS.boundSkillsMaxItems}
          </span>
        </div>
        <p className="mb-2 text-[11px] text-[var(--ink-3)]">
          {pick(
            '运行时会优先参考已勾选的 Skill',
            "Prioritized in this Agent's runtime context",
          )}
        </p>

        {/* Missing / Uninstalled bound skills alert banner (pinned at top) */}
        {missingBoundSkills.length > 0 && (
          <div className="mb-2 rounded-xl border border-amber-500/25 bg-amber-500/[0.08] p-2.5">
            <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
              <AlertCircle size={12} className="shrink-0" />
              <span>
                {pick(
                  '以下 Skill 当前未在本机安装，可点 × 移除',
                  'These skills are not installed on this host. Click × to remove.',
                )}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {missingBoundSkills.map((skName) => (
                <span
                  key={skName}
                  className="inline-flex max-w-full items-center gap-1 rounded-full bg-amber-500/12 px-2.5 py-1 text-[11.5px] font-medium text-amber-800 ring-1 ring-amber-500/25 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30"
                >
                  <AlertCircle size={12} className="shrink-0" />
                  <span className="truncate font-mono">{skName}</span>
                  <span className="shrink-0 opacity-80">· {pick('未安装', 'Not installed')}</span>
                  <button
                    type="button"
                    onClick={() => toggleBoundSkill(skName)}
                    aria-label={pick(`移除未安装 Skill ${skName}`, `Remove uninstalled skill ${skName}`)}
                    className="ml-0.5 inline-flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full transition hover:bg-amber-500/25 focus-visible:ring-2 focus-visible:ring-amber-500"
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}

        {skills.length === 0 ? (
          <div className="rounded-xl border border-[var(--sep)] bg-[var(--fill-2)]/50 px-3 py-2.5 text-xs text-[var(--ink-3)]">
            {pick(
              '当前主机暂无已安装 Skill，可先在左下角「技能」中安装。',
              'No installed skills on this host yet. Install them from Skills.',
            )}
          </div>
        ) : (
          <div className="space-y-1.5">
            {skills.length > 6 && (
              <div className="relative">
                <Search size={13} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[var(--ink-3)]" />
                <input
                  value={skillQuery}
                  onChange={(e) => setSkillQuery(e.target.value)}
                  placeholder={pick('按名称或说明筛选 Skill…', 'Filter installed skills…')}
                  className={`h-8.5 w-full rounded-xl pr-3 pl-8 text-xs outline-none transition ${inputBg}`}
                />
              </div>
            )}
            <div className="max-h-44 space-y-1 overflow-y-auto overscroll-contain rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)]/60 p-1.5">
              {filteredSkills.length === 0 ? (
                <div className="py-3 text-center text-xs text-[var(--ink-3)]">
                  {pick('没有匹配的 Skill', 'No matching skills')}
                </div>
              ) : (
                filteredSkills.map((sk) => {
                  const selected = boundSkills.includes(sk.name);
                  const disabled = !selected && atSkillLimit;
                  return (
                    <button
                      key={sk.name}
                      type="button"
                      disabled={disabled}
                      onClick={() => toggleBoundSkill(sk.name)}
                      className={`flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left transition focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                        selected
                          ? 'bg-[var(--accent-soft)]/70'
                          : 'hover:bg-[var(--fill-2)]'
                      } ${disabled ? 'cursor-not-allowed opacity-45' : ''}`}
                    >
                      <span
                        className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                          selected
                            ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                            : 'border-[var(--ink-3)]/45 bg-[var(--surface-solid)]'
                        }`}
                      >
                        {selected && <Check size={11} strokeWidth={3} />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate font-mono text-xs font-medium text-[var(--ink)]">
                            {sk.name}
                          </span>
                          {!sk.enabled && (
                            <span className="shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-2)]">
                              {pick('未启用', 'Disabled')}
                            </span>
                          )}
                        </span>
                        {sk.description && (
                          <span className="mt-0.5 block truncate text-[11px] text-[var(--ink-3)]">
                            {sk.description}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
