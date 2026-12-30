import { AlertCircle, FileText, Sparkles } from 'lucide-react';
import type { AgentProfile, Skill, SkillSource } from '@/types/musedesk';

export type PickFn = (zh: string, en: string) => string;

export interface MergedProfileSkill {
  id: string;
  source?: SkillSource;
}

export interface SkillLookup {
  byKey: Map<string, Skill>;
  byName: Map<string, Skill>;
}

export function friendlyFallbackSkillLabel(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function buildSkillLookup(skills: Skill[]): SkillLookup {
  const byKey = new Map<string, Skill>();
  const byName = new Map<string, Skill>();
  for (const s of skills) {
    const src = s.source || 'private';
    const lower = s.name.toLowerCase();
    byKey.set(`${src}:${lower}`, s);
    if (!byName.has(lower) || src === 'official') byName.set(lower, s);
  }
  return { byKey, byName };
}

export function mergeProfileSkills(profile?: AgentProfile): MergedProfileSkill[] {
  const seen = new Set<string>();
  const out: MergedProfileSkill[] = [];
  for (const ref of profile?.skillRefs ?? []) {
    const key = ref.id.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ id: ref.id, source: ref.source });
  }
  for (const name of profile?.boundSkills ?? []) {
    const key = name.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ id: name });
  }
  return out;
}

export interface ProfileInstructionsBlockProps {
  instructions: string;
  variant: 'welcome' | 'drawer';
  isSimple: boolean;
  isLong: boolean;
  expanded: boolean;
  pick: PickFn;
  onToggleExpand: () => void;
}

export function ProfileInstructionsBlock({
  instructions,
  variant,
  isSimple,
  isLong,
  expanded,
  pick,
  onToggleExpand,
}: ProfileInstructionsBlockProps) {
  if (!instructions) return null;
  return (
    <div
      data-testid="profile-instructions-view"
      className={`${variant === 'welcome' ? 'mt-4' : 'mt-3'} w-full rounded-xl border border-[var(--sep)] p-3 text-left ${
        variant === 'drawer' ? 'bg-[var(--surface-solid)]/80' : 'bg-[var(--fill-2)]/70'
      }`}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--ink-2)]">
          <FileText size={12} className="shrink-0 text-[var(--accent)] dark:text-[#60a5fa]" />
          <span>{isSimple ? pick('工作规程与红线', 'Working Guidelines') : pick('核心工作规程', 'Core Instructions')}</span>
        </div>
        {isLong && (
          <button
            type="button"
            onClick={onToggleExpand}
            className="shrink-0 text-[11px] font-semibold text-[var(--accent)] transition hover:underline dark:text-[#60a5fa]"
          >
            {expanded ? pick('收起', 'Collapse') : pick('展开全文', 'Show more')}
          </button>
        )}
      </div>
      <p
        className={`text-xs break-words whitespace-pre-wrap text-[var(--ink-2)] ${
          expanded ? 'mt-2 leading-[1.65]' : 'leading-relaxed line-clamp-3'
        }`}
      >
        {instructions}
      </p>
    </div>
  );
}

export interface ProfileSkillChipsProps {
  mergedSkills: MergedProfileSkill[];
  skillLookup: SkillLookup;
  variant: 'welcome' | 'drawer';
  centered: boolean;
  isSimple: boolean;
  isEn: boolean;
  pick: PickFn;
}

export function ProfileSkillChips({
  mergedSkills,
  skillLookup,
  variant,
  centered,
  isSimple,
  isEn,
  pick,
}: ProfileSkillChipsProps) {
  if (mergedSkills.length === 0) return null;
  const labelText = isSimple ? pick('专业技能', 'Skills') : pick('关联 Skill', 'Bound Skills');
  return (
    <div className={`${variant === 'welcome' ? 'mt-4' : 'mt-3'} w-full`}>
      {!centered && <div className="mb-1.5 text-[11px] font-semibold text-[var(--ink-2)]">{labelText}</div>}
      <div className={`flex flex-wrap items-center gap-1.5 ${centered ? 'justify-center' : ''}`}>
        {centered && (
          <span className="text-[11.5px] font-medium text-[var(--ink-3)]">
            {isSimple ? pick('专业技能：', 'Skills:') : pick('关联 Skill：', 'Bound Skills:')}
          </span>
        )}
        {mergedSkills.map(({ id, source }) => {
          const sk =
            (source ? skillLookup.byKey.get(`${source}:${id.toLowerCase()}`) : undefined) ||
            skillLookup.byName.get(id.toLowerCase());
          const displayLabel = isSimple
            ? sk
              ? isEn
                ? sk.displayNameEn || sk.displayName || friendlyFallbackSkillLabel(sk.name)
                : sk.displayName || friendlyFallbackSkillLabel(sk.name)
              : friendlyFallbackSkillLabel(id)
            : id;
          const chipDesc = isEn ? sk?.descriptionEn || sk?.description || displayLabel : sk?.description || displayLabel;
          const tone = !sk
            ? 'bg-amber-500/12 text-amber-800 ring-1 ring-amber-500/25 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30'
            : !sk.enabled
              ? 'bg-[var(--fill)] text-[var(--ink-2)]'
              : 'bg-[var(--accent-soft)] text-[var(--accent)] dark:text-[#60a5fa]';
          const title = !sk
            ? isSimple
              ? pick('该技能尚未在本机就绪', 'Skill not ready on this computer')
              : pick('当前未在本机安装', 'Not installed on this host')
            : chipDesc;
          return (
            <span
              key={`${source || 'any'}:${id}`}
              title={title}
              className={`inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${tone}`}
            >
              {!sk ? (
                <AlertCircle size={11} className="shrink-0" />
              ) : (
                <Sparkles size={10.5} className={`shrink-0 ${!sk.enabled ? 'opacity-70' : ''}`} />
              )}
              <span className={`truncate ${isSimple ? '' : 'font-mono'}`}>{displayLabel}</span>
              {!sk && (
                <span className="shrink-0 opacity-85">
                  · {isSimple ? pick('未就绪', 'Not ready') : pick('未安装', 'Not installed')}
                </span>
              )}
              {sk && !sk.enabled && <span className="shrink-0 opacity-75">· {pick('未启用', 'Disabled')}</span>}
            </span>
          );
        })}
      </div>
    </div>
  );
}
