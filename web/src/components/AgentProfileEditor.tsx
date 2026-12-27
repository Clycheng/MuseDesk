import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, FileText, Plus, RotateCcw, Search, Sparkles, Trash2, X } from 'lucide-react';
import { PROFILE_LIMITS } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import type { AgentProfile, Skill, SkillRef, SkillSource } from '@/types/musedesk';

export interface AgentProfileEditorProps {
  value: AgentProfile;
  onChange: (next: AgentProfile) => void;
  skills?: Skill[];
  uiMode?: UIMode;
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

function toSkillSource(src?: string): SkillSource {
  if (src === 'official' || src === 'agent' || src === 'private') return src;
  return 'private';
}

function friendlyFallbackSkillLabel(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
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
  const { pick, locale } = useT();
  const isSimple = uiMode === 'simple';
  const isEn = locale !== 'zh-CN';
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
  const instructions = value.instructions ?? '';
  const strengths = value.strengths ?? [];
  const examplePrompts = value.examplePrompts ?? [];

  // Unified selected skill refs (merging structured skillRefs + legacy boundSkills)
  const selectedSkillRefs = useMemo<SkillRef[]>(() => {
    const seen = new Set<string>();
    const out: SkillRef[] = [];
    for (const ref of value.skillRefs ?? []) {
      const key = `${ref.source}:${ref.id.toLowerCase()}`;
      if (!ref.id || seen.has(key)) continue;
      seen.add(key);
      out.push(ref);
    }
    const idSet = new Set(out.map((r) => r.id.toLowerCase()));
    for (const name of value.boundSkills ?? []) {
      const low = name.toLowerCase();
      if (!low || idSet.has(low)) continue;
      const found = skills.find((s) => s.name.toLowerCase() === low);
      const src = toSkillSource(found?.source);
      const key = `${src}:${low}`;
      if (seen.has(key)) continue;
      seen.add(key);
      idSet.add(low);
      out.push({ id: name, source: src, ...(found?.version ? { version: found.version } : {}) });
    }
    return out;
  }, [value.skillRefs, value.boundSkills, skills]);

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

  const installedKeys = useMemo(() => {
    const keys = new Set<string>();
    const names = new Set<string>();
    for (const s of skills) {
      keys.add(`${toSkillSource(s.source)}:${s.name.toLowerCase()}`);
      names.add(s.name.toLowerCase());
    }
    return { keys, names };
  }, [skills]);

  const missingSkillRefs = useMemo(
    () =>
      selectedSkillRefs.filter(
        (ref) =>
          !installedKeys.keys.has(`${ref.source}:${ref.id.toLowerCase()}`) &&
          !installedKeys.names.has(ref.id.toLowerCase()),
      ),
    [selectedSkillRefs, installedKeys],
  );

  const filteredSkills = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter((s) => {
      const hay = `${s.name} ${s.displayName || ''} ${s.displayNameEn || ''} ${s.description || ''} ${s.descriptionEn || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [skills, skillQuery]);

  const groupedSkills = useMemo(() => {
    const official: Skill[] = [];
    const agentExclusive: Skill[] = [];
    const privateSkills: Skill[] = [];
    for (const sk of filteredSkills) {
      const src = toSkillSource(sk.source);
      if (src === 'official') official.push(sk);
      else if (src === 'agent') agentExclusive.push(sk);
      else privateSkills.push(sk);
    }
    return [
      { key: 'official' as const, label: pick('官方精选', 'Official Curated'), items: official },
      { key: 'agent' as const, label: pick('专属技能', 'Employee Exclusive'), items: agentExclusive },
      { key: 'private' as const, label: pick('本机私有', 'Local Private'), items: privateSkills },
    ].filter((g) => g.items.length > 0);
  }, [filteredSkills, pick]);

  const commitSkillRefs = (nextRefs: SkillRef[]) => {
    const nextBound = Array.from(new Set(nextRefs.map((r) => r.id)));
    update({
      skillRefs: nextRefs,
      boundSkills: nextBound,
    });
  };

  const isSkillSelected = (sk: Skill): boolean => {
    const src = toSkillSource(sk.source);
    return selectedSkillRefs.some(
      (r) => r.id.toLowerCase() === sk.name.toLowerCase() && r.source === src,
    );
  };

  const toggleSkillItem = (sk: Skill) => {
    const src = toSkillSource(sk.source);
    if (isSkillSelected(sk)) {
      commitSkillRefs(
        selectedSkillRefs.filter(
          (r) => !(r.id.toLowerCase() === sk.name.toLowerCase() && r.source === src),
        ),
      );
      return;
    }
    if (selectedSkillRefs.length >= PROFILE_LIMITS.skillRefsMaxItems) return;
    commitSkillRefs([
      ...selectedSkillRefs,
      { id: sk.name, source: src, ...(sk.version ? { version: sk.version } : {}) },
    ]);
  };

  const removeMissingRef = (ref: SkillRef) => {
    commitSkillRefs(
      selectedSkillRefs.filter(
        (r) => !(r.id.toLowerCase() === ref.id.toLowerCase() && r.source === ref.source),
      ),
    );
  };

  const atStrengthLimit = strengths.length >= PROFILE_LIMITS.strengthsMaxItems;
  const atPromptLimit = examplePrompts.length >= PROFILE_LIMITS.examplePromptsMaxItems;
  const atSkillLimit = selectedSkillRefs.length >= PROFILE_LIMITS.skillRefsMaxItems;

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
          placeholder={
            isSimple
              ? pick('用一句话说明这位员工主要负责什么（选填）', 'One sentence on what this employee handles (optional)')
              : pick('用一句话说明它主要负责什么（选填）', 'One sentence on what this Agent handles (optional)')
          }
          className={`w-full resize-none rounded-xl px-3 py-2 text-[13px] leading-relaxed outline-none transition ${inputBg}`}
        />
      </div>

      {/* 2. Core Working Guidelines / Instructions (0/2000) */}
      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <FileText size={12} className="text-[var(--accent)] dark:text-[#60a5fa]" />
            <label className="text-[11.5px] font-semibold text-[var(--ink-2)]">
              {isSimple ? pick('工作规程与红线', 'Working Guidelines') : pick('核心工作规程', 'Core Instructions')}
            </label>
          </div>
          <span
            data-testid="profile-instructions-counter"
            className={`text-[11px] font-medium tabular-nums ${instrCounterColor}`}
          >
            {instrLen}/{PROFILE_LIMITS.instructionsMaxChars}
          </span>
        </div>
        <textarea
          rows={4}
          data-testid="profile-instructions-input"
          value={instructions}
          onChange={(e) =>
            update({ instructions: truncateCodePoints(e.target.value, PROFILE_LIMITS.instructionsMaxChars) })
          }
          placeholder={
            isSimple
              ? pick(
                  '写下这位员工的做事流程、输出风格或红线（选填，例如：先给结论再展开，不写空话）',
                  'Write this employee’s workflow, tone, or hard rules (optional, e.g. lead with conclusions, no filler)',
                )
              : pick(
                  '输入核心工作规程、输出规范与禁止项（选填，将随上下文注入 AI 引擎，上限 2000 字）',
                  'Enter core instructions, output format, and hard constraints (optional, injected into runtime context, max 2000 chars)',
                )
          }
          className={`w-full resize-y rounded-xl px-3 py-2 text-xs leading-relaxed outline-none transition ${inputBg}`}
        />
      </div>

      {/* 3. Strengths */}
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

      {/* 4. Example Prompts */}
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

      {/* 5. Layered Skill Picker (syncs skillRefs + boundSkills) */}
      <div data-testid="profile-skill-picker">
        <div className="mb-1 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Sparkles size={12} className="text-[var(--accent)] dark:text-[#60a5fa]" />
            <label className="text-[11.5px] font-semibold text-[var(--ink-2)]">
              {isSimple ? pick('专业技能', 'Skills') : pick('关联技能', 'Bound Skills')}
            </label>
          </div>
          <span className="text-[11px] font-medium text-[var(--ink-3)] tabular-nums">
            {selectedSkillRefs.length}/{PROFILE_LIMITS.skillRefsMaxItems}
          </span>
        </div>
        <p className="mb-2 text-[11px] text-[var(--ink-3)]">
          {isSimple
            ? pick('工作时会优先调用已勾选的专业技能', 'Selected skills are prioritized when working')
            : pick('运行时会优先参考已勾选的技能', "Prioritized in this Agent's runtime context")}
        </p>

        {/* Missing / Uninstalled bound skills alert banner */}
        {missingSkillRefs.length > 0 && (
          <div className="mb-2 rounded-xl border border-amber-500/25 bg-amber-500/[0.08] p-2.5">
            <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
              <AlertCircle size={12} className="shrink-0" />
              <span>
                {isSimple
                  ? pick('以下技能当前未在本机就绪，可点 × 移除', 'These skills are not ready on this computer. Click × to remove.')
                  : pick('以下技能当前未在本机安装，可点 × 移除', 'These skills are not installed on this host. Click × to remove.')}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {missingSkillRefs.map((ref) => (
                <span
                  key={`${ref.source}:${ref.id}`}
                  className="inline-flex max-w-full items-center gap-1 rounded-full bg-amber-500/12 px-2.5 py-1 text-[11.5px] font-medium text-amber-800 ring-1 ring-amber-500/25 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30"
                >
                  <AlertCircle size={12} className="shrink-0" />
                  <span className={`truncate ${isSimple ? '' : 'font-mono'}`}>
                    {isSimple ? friendlyFallbackSkillLabel(ref.id) : ref.id}
                  </span>
                  <span className="shrink-0 opacity-80">
                    · {isSimple ? pick('未就绪', 'Not ready') : pick('未安装', 'Not installed')}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeMissingRef(ref)}
                    aria-label={pick(`移除未就绪技能 ${ref.id}`, `Remove unavailable skill ${ref.id}`)}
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
            {isSimple
              ? pick('当前暂无可用专业技能，连接本机助手后会自动加载官方精选技能。', 'No skills available yet. Official curated skills load automatically once Local Helper connects.')
              : pick('当前主机暂无已安装技能，可先在左下角「全局技能」中查看或安装。', 'No installed skills on this host yet. Open Global Skills to inspect or install.')}
          </div>
        ) : (
          <div className="space-y-1.5">
            {skills.length > 6 && (
              <div className="relative">
                <Search size={13} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[var(--ink-3)]" />
                <input
                  value={skillQuery}
                  onChange={(e) => setSkillQuery(e.target.value)}
                  placeholder={isSimple ? pick('搜索专业技能…', 'Search skills…') : pick('按名称或说明筛选技能…', 'Filter skills…')}
                  className={`h-8.5 w-full rounded-xl pr-3 pl-8 text-xs outline-none transition ${inputBg}`}
                />
              </div>
            )}
            <div className="max-h-52 space-y-2 overflow-y-auto overscroll-contain rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)]/60 p-1.5">
              {groupedSkills.length === 0 ? (
                <div className="py-3 text-center text-xs text-[var(--ink-3)]">
                  {pick('没有匹配的技能', 'No matching skills')}
                </div>
              ) : (
                groupedSkills.map((grp) => (
                  <div key={grp.key} className="space-y-0.5">
                    <div className="px-2 pt-1 pb-0.5 text-[10.5px] font-semibold tracking-wide text-[var(--ink-3)]">
                      {grp.label} ({grp.items.length})
                    </div>
                    {grp.items.map((sk) => {
                      const selected = isSkillSelected(sk);
                      const disabled = !selected && atSkillLimit;
                      const titleLabel = isEn
                        ? sk.displayNameEn || sk.displayName || friendlyFallbackSkillLabel(sk.name)
                        : sk.displayName || (isSimple ? friendlyFallbackSkillLabel(sk.name) : sk.name);
                      const descLabel = isEn ? sk.descriptionEn || sk.description : sk.description;
                      const tierBadge =
                        grp.key === 'official'
                          ? pick('官方', 'Official')
                          : grp.key === 'agent'
                            ? pick('专属', 'Agent')
                            : pick('私有', 'Local');
                      return (
                        <button
                          key={`${grp.key}:${sk.name}`}
                          type="button"
                          disabled={disabled}
                          onClick={() => toggleSkillItem(sk)}
                          className={`flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left transition focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                            selected ? 'bg-[var(--accent-soft)]/70' : 'hover:bg-[var(--fill-2)]'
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
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-xs font-medium text-[var(--ink)]">{titleLabel}</span>
                              {!isSimple && (
                                <>
                                  <span className="truncate font-mono text-[10.5px] text-[var(--ink-3)]">
                                    {sk.name}
                                  </span>
                                  <span className="shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--ink-2)]">
                                    {tierBadge}
                                  </span>
                                </>
                              )}
                              {!sk.enabled && (
                                <span className="shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-2)]">
                                  {pick('未启用', 'Disabled')}
                                </span>
                              )}
                            </span>
                            {descLabel && (
                              <span className="mt-0.5 block truncate text-[11px] text-[var(--ink-3)]">
                                {descLabel}
                              </span>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
