import { Trash2 } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { Skill } from '@/types/musedesk';

export function friendlySkillTitle(sk: Skill, isEn: boolean, isSimple: boolean): string {
  if (isEn) {
    return sk.displayNameEn || sk.displayName || (isSimple ? sk.name.replace(/[-_]+/g, ' ') : sk.name);
  }
  return sk.displayName || (isSimple ? sk.name.replace(/[-_]+/g, ' ') : sk.name);
}

export interface GroupedSkillsResult {
  filtered: Skill[];
  officialList: Skill[];
  agentList: Skill[];
  privateList: Skill[];
}

export function filterAndGroupSkills(
  skills: Skill[],
  opts: {
    isSimple: boolean;
    categoryFilter: string;
    sourceFilter: 'all' | 'official' | 'private';
    searchQuery: string;
  },
): GroupedSkillsResult {
  const q = opts.searchQuery.trim().toLowerCase();
  const filtered = skills.filter((s) => {
    const src = s.source === 'official' || s.source === 'agent' || s.source === 'private' ? s.source : 'private';
    if (opts.isSimple) {
      if (opts.categoryFilter !== 'all' && (s.category || '') !== opts.categoryFilter) return false;
    } else if (opts.sourceFilter !== 'all') {
      if (opts.sourceFilter === 'official' && src !== 'official') return false;
      if (opts.sourceFilter === 'private' && src !== 'private') return false;
    }
    if (!q) return true;
    const hay = `${s.name} ${s.displayName || ''} ${s.displayNameEn || ''} ${s.description || ''} ${s.descriptionEn || ''}`.toLowerCase();
    return hay.includes(q);
  });

  return {
    filtered,
    officialList: filtered.filter((s) => s.source === 'official'),
    agentList: filtered.filter((s) => s.source === 'agent'),
    privateList: filtered.filter((s) => s.source !== 'official' && s.source !== 'agent'),
  };
}

export interface SkillsListSectionProps {
  totalSkillsCount: number;
  grouped: GroupedSkillsResult;
  isSimple: boolean;
  onToggle: (name: string, enabled: boolean) => Promise<void>;
  onDelete?: (name: string) => Promise<void>;
}

export function SkillsListSection({ totalSkillsCount, grouped, isSimple, onToggle, onDelete }: SkillsListSectionProps) {
  const { pick, locale } = useT();
  const isEn = locale !== 'zh-CN';
  const { filtered, officialList, agentList, privateList } = grouped;

  const renderSkillRow = (s: Skill, tier: 'official' | 'agent' | 'private') => {
    const isReadonly = Boolean(s.readonly) || tier === 'official';
    const title = friendlySkillTitle(s, isEn, isSimple);
    const desc = isEn ? s.descriptionEn || s.description : s.description;
    return (
      <div key={`${tier}:${s.name}`} className="flex items-center gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-[13.5px] font-semibold text-[var(--ink)]">{title}</span>
            {!isSimple && (
              <>
                <span className="truncate font-mono text-[11px] text-[var(--ink-3)]">{s.name}</span>
                <span className="shrink-0 rounded-full bg-[var(--surface-solid)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-2)] ring-1 ring-black/6 dark:ring-white/10">
                  {tier === 'official' ? pick('官方内置', 'Official') : tier === 'agent' ? pick('专属', 'Exclusive') : pick('本机私有', 'Local')}
                </span>
              </>
            )}
          </div>
          {desc && <div className="mt-0.5 line-clamp-2 text-xs leading-snug text-[var(--ink-2)]">{desc}</div>}
        </div>
        {onDelete && !isReadonly && (
          <button
            type="button"
            onClick={() => void onDelete(s.name)}
            className="shrink-0 rounded-lg p-1.5 text-[var(--ink-3)] hover:bg-red-500/10 hover:text-red-500"
            title={pick('移除技能', 'Remove skill')}
            aria-label={pick(`移除技能 ${title}`, `Remove skill ${title}`)}
          >
            <Trash2 size={15} />
          </button>
        )}
        <button
          type="button"
          role="switch"
          aria-checked={s.enabled}
          aria-label={pick(`切换 ${title}`, `Toggle ${title}`)}
          onClick={() => void onToggle(s.name, !s.enabled)}
          className={`relative h-7.5 w-12.5 shrink-0 rounded-full transition-colors ${s.enabled ? 'bg-[#34c759]' : 'bg-[var(--fill-strong)]'}`}
        >
          <span className={`absolute top-0.5 left-0.5 h-6.5 w-6.5 rounded-full bg-white shadow transition-transform ${s.enabled ? 'translate-x-5' : ''}`} />
        </button>
      </div>
    );
  };

  if (filtered.length === 0) {
    return (
      <div className="mt-4 space-y-4">
        <div className="rounded-2xl bg-[var(--fill-2)] p-4 text-center text-sm text-[var(--ink-3)]">
          {totalSkillsCount === 0
            ? isSimple
              ? pick('连接本机助手后，15 项官方精选专业技能会自动就绪。', 'Connect Local Helper to load 15 official curated skills automatically.')
              : pick('还没有安装全局技能。在上方输入 GitHub 仓库地址即可安装并自动同步。', 'No skills yet. Enter a GitHub repo above to install and sync.')
            : pick('没有找到匹配的专业技能', 'No matching skills found')}
        </div>
      </div>
    );
  }

  return (
    <div className="mt-4 space-y-4">
      {officialList.length > 0 && (
        <div>
          <div className="mb-1.5 flex items-center justify-between px-1 text-xs font-semibold text-[var(--ink-2)]">
            <span>{pick('官方精选', 'Official Curated')} ({officialList.length})</span>
            <span className="font-normal text-[var(--ink-3)]">{pick('内置只读', 'Built-in')}</span>
          </div>
          <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
            {officialList.map((s) => renderSkillRow(s, 'official'))}
          </div>
        </div>
      )}

      {agentList.length > 0 && (
        <div>
          <div className="mb-1.5 flex items-center justify-between px-1 text-xs font-semibold text-[var(--ink-2)]">
            <span>{pick('专属技能', 'Employee Exclusive')} ({agentList.length})</span>
          </div>
          <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
            {agentList.map((s) => renderSkillRow(s, 'agent'))}
          </div>
        </div>
      )}

      {privateList.length > 0 && (
        <div>
          <div className="mb-1.5 flex items-center justify-between px-1 text-xs font-semibold text-[var(--ink-2)]">
            <span>{pick('本机私有', 'Local Private')} ({privateList.length})</span>
            <span className="font-normal text-[var(--ink-3)]">{pick('仅本机可见', 'Local only')}</span>
          </div>
          <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
            {privateList.map((s) => renderSkillRow(s, 'private'))}
          </div>
        </div>
      )}
    </div>
  );
}
