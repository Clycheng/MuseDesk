import { useEffect, useState } from 'react';
import { Check, Layers, Search } from 'lucide-react';
import { ModalShell } from '@/components/ModalShell';
import { useT } from '@/lib/i18n';
import { useImeGuard } from '@/lib/imeGuard';
import type { UIMode } from '@/lib/uiMode';
import type { Skill } from '@/types/musedesk';
import { filterAndGroupSkills, friendlySkillTitle, SkillsListSection } from './SkillsListSection';

export { friendlySkillTitle };

const SIMPLE_SKILL_CATEGORIES = [
  { key: 'all', zh: '全部', en: 'All' },
  { key: 'office', zh: '办公与决策', en: 'Office & Decisions' },
  { key: 'writing', zh: '写作与传播', en: 'Writing & Content' },
  { key: 'business', zh: '商务与协作', en: 'Business & Comms' },
  { key: 'efficiency', zh: '效率与整理', en: 'Productivity' },
  { key: 'engineering', zh: '研发与技术', en: 'Engineering' },
] as const;

export function SkillsModal({
  open, onClose, skills, uiMode = 'geek', onInstall, onToggle, onDelete,
}: {
  open: boolean; onClose: () => void; skills: Skill[]; uiMode?: UIMode;
  onInstall: (source: string) => Promise<boolean>;
  onToggle: (name: string, enabled: boolean) => Promise<void>;
  onDelete?: (name: string) => Promise<void>;
}) {
  const { pick } = useT();
  const ime = useImeGuard();
  const isSimple = uiMode === 'simple';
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

  const grouped = filterAndGroupSkills(skills, { isSimple, categoryFilter, sourceFilter, searchQuery });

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
              {([
                { key: 'all', zh: '全部', en: 'All' },
                { key: 'official', zh: '官方内置', en: 'Official Built-in' },
                { key: 'private', zh: '本机私有', en: 'Local Private' },
              ] as const).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setSourceFilter(tab.key)}
                  className={`inline-flex h-7 items-center rounded-full px-3 text-xs font-medium transition ${
                    sourceFilter === tab.key ? 'bg-[var(--accent)] text-white' : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
                  }`}
                >
                  {pick(tab.zh, tab.en)}
                </button>
              ))}
            </div>
          )}
        </div>

        <SkillsListSection
          totalSkillsCount={skills.length} grouped={grouped} isSimple={isSimple}
          onToggle={onToggle} onDelete={onDelete}
        />

        <div className="mt-6">
          <button type="button" onClick={onClose} className="h-10.5 w-full rounded-full bg-[var(--fill)] text-sm font-semibold">
            {pick('完成', 'Done')}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
