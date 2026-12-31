import { useEffect, useState } from 'react';
import { Check, Layers, Search, Trash2 } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { useImeGuard } from '@/lib/imeGuard';
import { ModalShell } from '@/components/ModalShell';
import type { UIMode } from '@/lib/uiMode';
import type { Skill } from '@/types/musedesk';

const SIMPLE_SKILL_CATEGORIES = [
  { key: 'all', zh: '全部', en: 'All' },
  { key: 'office', zh: '办公与决策', en: 'Office & Decisions' },
  { key: 'writing', zh: '写作与传播', en: 'Writing & Content' },
  { key: 'business', zh: '商务与协作', en: 'Business & Comms' },
  { key: 'efficiency', zh: '效率与整理', en: 'Productivity' },
  { key: 'engineering', zh: '研发与技术', en: 'Engineering' },
] as const;

export function friendlySkillTitle(sk: Skill, isEn: boolean, isSimple: boolean): string {
  if (isEn) {
    return sk.displayNameEn || sk.displayName || (isSimple ? sk.name.replace(/[-_]+/g, ' ') : sk.name);
  }
  return sk.displayName || (isSimple ? sk.name.replace(/[-_]+/g, ' ') : sk.name);
}

export function SkillsModal({
  open,
  onClose,
  skills,
  uiMode = 'geek',
  onInstall,
  onToggle,
  onDelete,
}: {
  open: boolean;
  onClose: () => void;
  skills: Skill[];
  uiMode?: UIMode;
  onInstall: (source: string) => Promise<boolean>;
  onToggle: (name: string, enabled: boolean) => Promise<void>;
  onDelete?: (name: string) => Promise<void>;
}) {
  const { pick, locale } = useT();
  const ime = useImeGuard();
  const isSimple = uiMode === 'simple';
  const isEn = locale !== 'zh-CN';
  const [source, setSource] = useState('');
  const [busy, setBusy] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'official' | 'private'>('all');

  useEffect(() => {
    if (open) {
      setSearchQuery('');
      setCategoryFilter('all');
      setSourceFilter('all');
    }
  }, [open]);

  const handleInstall = async () => {
    if (!source.trim() || busy) return;
    setBusy(true);
    const ok = await onInstall(source.trim());
    setBusy(false);
    if (ok) setSource('');
  };

  const q = searchQuery.trim().toLowerCase();
  const filtered = skills.filter((s) => {
    const src = s.source === 'official' || s.source === 'agent' || s.source === 'private' ? s.source : 'private';
    if (isSimple) {
      if (categoryFilter !== 'all' && (s.category || '') !== categoryFilter) return false;
    } else if (sourceFilter !== 'all') {
      if (sourceFilter === 'official' && src !== 'official') return false;
      if (sourceFilter === 'private' && src !== 'private') return false;
    }
    if (!q) return true;
    const hay = `${s.name} ${s.displayName || ''} ${s.displayNameEn || ''} ${s.description || ''} ${s.descriptionEn || ''}`.toLowerCase();
    return hay.includes(q);
  });

  const officialList = filtered.filter((s) => s.source === 'official');
  const agentList = filtered.filter((s) => s.source === 'agent');
  const privateList = filtered.filter((s) => s.source !== 'official' && s.source !== 'agent');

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
                  {tier === 'official'
                    ? pick('官方内置', 'Official')
                    : tier === 'agent'
                      ? pick('专属', 'Exclusive')
                      : pick('本机私有', 'Local')}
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
          className={`relative h-7.5 w-12.5 shrink-0 rounded-full transition-colors ${
            s.enabled ? 'bg-[#34c759]' : 'bg-[var(--fill-strong)]'
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 h-6.5 w-6.5 rounded-full bg-white shadow transition-transform ${
              s.enabled ? 'translate-x-5' : ''
            }`}
          />
        </button>
      </div>
    );
  };

  return (
    <ModalShell open={open} onClose={onClose} wide>
      <div data-testid="skills-modal" data-ui-mode={uiMode}>
        <div className="flex flex-col items-center text-center">
          <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Layers size={26} />
          </span>
          <h2 className="mt-3 text-[21px] font-bold tracking-tight">
            {isSimple ? pick('专业技能库', 'Skills Library') : pick('全局技能中心', 'Global Skills Hub')}
          </h2>
          <p className="mt-1 text-sm text-[var(--ink-2)]">
            {isSimple
              ? pick(
                  '官方精选专业技能已随本机助手就绪，开启后员工会自动按需调用。',
                  'Official curated skills are bundled with your local helper and load automatically when enabled.',
                )
              : pick(
                  '你只管安装一次，自动同步到 Claude Code、Codex 与 Antigravity，并通过本地 MCP 自动按需触发——无需手动输入斜杠命令。',
                  'Install once to sync across Claude Code, Codex, and Antigravity with automatic on-demand invocation via local MCP.',
                )}
          </p>
          {!isSimple && (
            <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-emerald-500/12 px-3 py-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              <Check size={13} strokeWidth={2.6} />
              {pick('Agent 智能自动调用已开启', 'Automatic skill invocation enabled')}
            </div>
          )}
        </div>

        {!isSimple && (
          <div className="mt-5 flex gap-2">
            <input
              value={source}
              onChange={(e) => setSource(e.target.value)}
              onCompositionStart={ime.onCompositionStart}
              onCompositionEnd={ime.onCompositionEnd}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  if (ime.shouldSuppressConfirmKey(e)) return;
                  void handleInstall();
                }
              }}
              placeholder={pick('GitHub 仓库，例如 obra/superpowers', 'GitHub repo, e.g. obra/superpowers')}
              className="h-11 min-w-0 flex-1 rounded-xl bg-[var(--fill-2)] px-3.5 font-mono text-[13px] outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleInstall()}
              className="h-11 shrink-0 rounded-full bg-[var(--accent)] px-5 text-sm font-semibold text-white disabled:opacity-60"
            >
              {busy ? pick('安装中…', 'Installing…') : pick('安装', 'Install')}
            </button>
          </div>
        )}

        <div className="mt-4 space-y-2.5">
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--ink-3)]" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isSimple ? pick('搜索专业技能…', 'Search skills…') : pick('搜索已安装技能…', 'Search installed skills…')}
              className="h-9.5 w-full rounded-xl bg-[var(--fill-2)] pr-3 pl-8.5 text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
            />
          </div>

          {isSimple ? (
            <div data-testid="skills-category-tabs" className="flex flex-wrap gap-1.5">
              {SIMPLE_SKILL_CATEGORIES.map((cat) => {
                const active = categoryFilter === cat.key;
                const count = cat.key === 'all' ? skills.length : skills.filter((s) => (s.category || '') === cat.key).length;
                return (
                  <button
                    key={cat.key}
                    type="button"
                    data-skill-category={cat.key}
                    onClick={() => setCategoryFilter(cat.key)}
                    className={`inline-flex h-7.5 items-center gap-1 rounded-full px-3 text-xs font-medium transition ${
                      active
                        ? 'bg-[var(--accent)] text-white shadow-xs'
                        : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)] hover:text-[var(--ink)]'
                    }`}
                  >
                    <span>{pick(cat.zh, cat.en)}</span>
                    {cat.key === 'all' && <span className="opacity-80">({count})</span>}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { key: 'all', zh: '全部', en: 'All' },
                  { key: 'official', zh: '官方内置', en: 'Official Built-in' },
                  { key: 'private', zh: '本机私有', en: 'Local Private' },
                ] as const
              ).map((tab) => {
                const active = sourceFilter === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setSourceFilter(tab.key)}
                    className={`inline-flex h-7 items-center rounded-full px-3 text-xs font-medium transition ${
                      active ? 'bg-[var(--accent)] text-white' : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
                    }`}
                  >
                    {pick(tab.zh, tab.en)}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="mt-4 space-y-4">
          {filtered.length === 0 ? (
            <div className="rounded-2xl bg-[var(--fill-2)] p-4 text-center text-sm text-[var(--ink-3)]">
              {skills.length === 0
                ? isSimple
                  ? pick('连接本机助手后，15 项官方精选专业技能会自动就绪。', 'Connect Local Helper to load 15 official curated skills automatically.')
                  : pick('还没有安装全局技能。在上方输入 GitHub 仓库地址即可安装并自动同步。', 'No skills yet. Enter a GitHub repo above to install and sync.')
                : pick('没有找到匹配的专业技能', 'No matching skills found')}
            </div>
          ) : (
            <>
              {officialList.length > 0 && (
                <div>
                  <div className="mb-1.5 flex items-center justify-between px-1 text-xs font-semibold text-[var(--ink-2)]">
                    <span>
                      {pick('官方精选', 'Official Curated')} ({officialList.length})
                    </span>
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
                    <span>
                      {pick('专属技能', 'Employee Exclusive')} ({agentList.length})
                    </span>
                  </div>
                  <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
                    {agentList.map((s) => renderSkillRow(s, 'agent'))}
                  </div>
                </div>
              )}

              {privateList.length > 0 && (
                <div>
                  <div className="mb-1.5 flex items-center justify-between px-1 text-xs font-semibold text-[var(--ink-2)]">
                    <span>
                      {pick('本机私有', 'Local Private')} ({privateList.length})
                    </span>
                    <span className="font-normal text-[var(--ink-3)]">{pick('仅本机可见', 'Local only')}</span>
                  </div>
                  <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
                    {privateList.map((s) => renderSkillRow(s, 'private'))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="mt-6">
          <button type="button" onClick={onClose} className="h-10.5 w-full rounded-full bg-[var(--fill)] text-sm font-semibold">
            {pick('完成', 'Done')}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
