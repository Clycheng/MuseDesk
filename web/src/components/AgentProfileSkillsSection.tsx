import { useMemo, useState } from 'react';
import { AlertCircle, Check, Search, Sparkles, X } from 'lucide-react';
import { PROFILE_LIMITS } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { Skill, SkillRef, SkillSource } from '@/types/musedesk';

const toSkillSource = (src?: string): SkillSource => (src === 'official' || src === 'agent' || src === 'private' ? src : 'private');
const friendlyFallbackSkillLabel = (slug: string) =>
  slug.split(/[-_]+/).filter(Boolean).map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(' ');

export function AgentProfileSkillsSection({
  skillRefs,
  boundSkills,
  skills,
  isSimple,
  inputBg,
  onChangeSkills,
}: {
  skillRefs?: SkillRef[];
  boundSkills?: string[];
  skills: Skill[];
  isSimple: boolean;
  inputBg: string;
  onChangeSkills: (nextRefs: SkillRef[], nextBound: string[]) => void;
}) {
  const { pick, locale } = useT();
  const isEn = locale !== 'zh-CN';
  const [skillQuery, setSkillQuery] = useState('');

  const selectedSkillRefs = useMemo<SkillRef[]>(() => {
    const seen = new Set<string>();
    const out: SkillRef[] = [];
    for (const ref of skillRefs ?? []) {
      const key = `${ref.source}:${ref.id.toLowerCase()}`;
      if (!ref.id || seen.has(key)) continue;
      seen.add(key);
      out.push(ref);
    }
    const idSet = new Set(out.map((r) => r.id.toLowerCase()));
    for (const name of boundSkills ?? []) {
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
  }, [skillRefs, boundSkills, skills]);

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
    () => selectedSkillRefs.filter((r) => !installedKeys.keys.has(`${r.source}:${r.id.toLowerCase()}`) && !installedKeys.names.has(r.id.toLowerCase())),
    [selectedSkillRefs, installedKeys],
  );

  const filteredSkills = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter((s) => `${s.name} ${s.displayName || ''} ${s.displayNameEn || ''} ${s.description || ''} ${s.descriptionEn || ''}`.toLowerCase().includes(q));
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

  const commitSkillRefs = (nextRefs: SkillRef[]) => onChangeSkills(nextRefs, Array.from(new Set(nextRefs.map((r) => r.id))));
  const isSkillSelected = (sk: Skill) => selectedSkillRefs.some((r) => r.id.toLowerCase() === sk.name.toLowerCase() && r.source === toSkillSource(sk.source));
  const toggleSkillItem = (sk: Skill) => {
    const src = toSkillSource(sk.source);
    if (isSkillSelected(sk)) {
      commitSkillRefs(selectedSkillRefs.filter((r) => !(r.id.toLowerCase() === sk.name.toLowerCase() && r.source === src)));
      return;
    }
    if (selectedSkillRefs.length >= PROFILE_LIMITS.skillRefsMaxItems) return;
    commitSkillRefs([...selectedSkillRefs, { id: sk.name, source: src, ...(sk.version ? { version: sk.version } : {}) }]);
  };
  const removeMissingRef = (ref: SkillRef) => commitSkillRefs(selectedSkillRefs.filter((r) => !(r.id.toLowerCase() === ref.id.toLowerCase() && r.source === ref.source)));
  const atSkillLimit = selectedSkillRefs.length >= PROFILE_LIMITS.skillRefsMaxItems;

  return (
    <div data-testid="profile-skill-picker">
      <div className="mb-1 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Sparkles size={12} className="text-[var(--accent)] dark:text-[#60a5fa]" />
          <label className="text-[11.5px] font-semibold text-[var(--ink-2)]">{isSimple ? pick('专业技能', 'Skills') : pick('关联技能', 'Bound Skills')}</label>
        </div>
        <span className="text-[11px] font-medium text-[var(--ink-3)] tabular-nums">{selectedSkillRefs.length}/{PROFILE_LIMITS.skillRefsMaxItems}</span>
      </div>
      <p className="mb-2 text-[11px] text-[var(--ink-3)]">
        {isSimple ? pick('工作时会优先调用已勾选的专业技能', 'Selected skills are prioritized when working') : pick('运行时会优先参考已勾选的技能', "Prioritized in this Agent's runtime context")}
      </p>

      {missingSkillRefs.length > 0 && (
        <div data-testid="profile-missing-skills-banner" className="mb-2 rounded-xl border border-amber-500/25 bg-amber-500/[0.08] p-2.5">
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
            <AlertCircle size={12} className="shrink-0" />
            <span>{isSimple ? pick('以下技能当前未在本机就绪，可点 × 移除', 'These skills are not ready on this computer. Click × to remove.') : pick('以下技能当前未在本机安装，可点 × 移除', 'These skills are not installed on this host. Click × to remove.')}</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {missingSkillRefs.map((ref) => (
              <span key={`${ref.source}:${ref.id}`} className="inline-flex max-w-full items-center gap-1 rounded-full bg-amber-500/12 px-2.5 py-1 text-[11.5px] font-medium text-amber-800 ring-1 ring-amber-500/25 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30">
                <AlertCircle size={12} className="shrink-0" />
                <span className={`truncate ${isSimple ? '' : 'font-mono'}`}>{isSimple ? friendlyFallbackSkillLabel(ref.id) : ref.id}</span>
                <span className="shrink-0 opacity-80">· {isSimple ? pick('未就绪', 'Not ready') : pick('未安装', 'Not installed')}</span>
                <button
                  type="button"
                  data-testid={`profile-missing-skill-remove-${ref.id}`}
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
                data-testid="profile-skill-search"
                value={skillQuery}
                onChange={(e) => setSkillQuery(e.target.value)}
                placeholder={isSimple ? pick('搜索专业技能…', 'Search skills…') : pick('按名称或说明筛选技能…', 'Filter skills…')}
                className={`h-8.5 w-full rounded-xl pr-3 pl-8 text-xs outline-none transition ${inputBg}`}
              />
            </div>
          )}
          <div className="max-h-52 space-y-2 overflow-y-auto overscroll-contain rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)]/60 p-1.5">
            {groupedSkills.length === 0 ? (
              <div className="py-3 text-center text-xs text-[var(--ink-3)]">{pick('没有匹配的技能', 'No matching skills')}</div>
            ) : (
              groupedSkills.map((grp) => (
                <div key={grp.key} className="space-y-0.5">
                  <div className="px-2 pt-1 pb-0.5 text-[10.5px] font-semibold tracking-wide text-[var(--ink-3)]">{grp.label} ({grp.items.length})</div>
                  {grp.items.map((sk) => {
                    const selected = isSkillSelected(sk);
                    const disabled = !selected && atSkillLimit;
                    const titleLabel = isEn
                      ? sk.displayNameEn || sk.displayName || friendlyFallbackSkillLabel(sk.name)
                      : sk.displayName || (isSimple ? friendlyFallbackSkillLabel(sk.name) : sk.name);
                    const descLabel = isEn ? sk.descriptionEn || sk.description : sk.description;
                    const tierBadge = grp.key === 'official' ? pick('官方', 'Official') : grp.key === 'agent' ? pick('专属', 'Agent') : pick('私有', 'Local');
                    return (
                      <button
                        key={`${grp.key}:${sk.name}`}
                        type="button"
                        data-testid={`profile-skill-item-${sk.name}`}
                        disabled={disabled}
                        onClick={() => toggleSkillItem(sk)}
                        className={`flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left transition focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${selected ? 'bg-[var(--accent-soft)]/70' : 'hover:bg-[var(--fill-2)]'} ${disabled ? 'cursor-not-allowed opacity-45' : ''}`}
                      >
                        <span className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${selected ? 'border-[var(--accent)] bg-[var(--accent)] text-white' : 'border-[var(--ink-3)]/45 bg-[var(--surface-solid)]'}`}>
                          {selected && <Check size={11} strokeWidth={3} />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-medium text-[var(--ink)]">{titleLabel}</span>
                            {!isSimple && (
                              <>
                                <span className="truncate font-mono text-[10.5px] text-[var(--ink-3)]">{sk.name}</span>
                                <span className="shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--ink-2)]">{tierBadge}</span>
                              </>
                            )}
                            {!sk.enabled && <span className="shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-2)]">{pick('未启用', 'Disabled')}</span>}
                          </span>
                          {descLabel && <span className="mt-0.5 block truncate text-[11px] text-[var(--ink-3)]">{descLabel}</span>}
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
  );
}
