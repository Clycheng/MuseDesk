import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setSsrLocaleOverride } from '@/lib/i18n';
import type { Skill } from '@/types/musedesk';
import { filterAndGroupSkills, SkillsListSection } from './SkillsListSection';

const SKILLS: Skill[] = [
  {
    name: 'market-pain-miner',
    displayName: '市场痛点雷达',
    displayNameEn: 'Market Pain Radar',
    description: '深度挖掘竞品差评与痛点',
    descriptionEn: 'Deep competitor review mining',
    category: 'business',
    source: 'official',
    readonly: false,
    enabled: true,
  },
  { name: 'agent-brief', displayName: '专属简报', description: '员工专属简报', category: 'writing', source: 'agent', readonly: true, enabled: false },
  { name: 'local-readonly', displayName: '只读私有技能', description: '只读私有', category: 'office', source: 'private', readonly: true, enabled: true },
  { name: 'local-custom', displayName: '自建脚本技能', description: '自建脚本', category: 'engineering', source: 'private', readonly: false, enabled: false },
];

describe('SkillsListSection & filterAndGroupSkills (pure Node SSR)', () => {
  beforeEach(() => setSsrLocaleOverride('zh-CN'));
  afterEach(() => setSsrLocaleOverride(null));

  it('filters by simple category, geek source, and case-insensitive ZH/EN query into 3 tiers', () => {
    const simpleCat = filterAndGroupSkills(SKILLS, {
      isSimple: true, categoryFilter: 'business', sourceFilter: 'all', searchQuery: '',
    });
    expect(simpleCat.officialList.map((s) => s.name)).toEqual(['market-pain-miner']);
    expect(simpleCat.privateList).toHaveLength(0);

    const geekPrivate = filterAndGroupSkills(SKILLS, {
      isSimple: false, categoryFilter: 'all', sourceFilter: 'private', searchQuery: '',
    });
    expect(geekPrivate.officialList).toHaveLength(0);
    expect(geekPrivate.privateList.map((s) => s.name)).toEqual(['local-readonly', 'local-custom']);

    const searchEn = filterAndGroupSkills(SKILLS, {
      isSimple: false, categoryFilter: 'all', sourceFilter: 'all', searchQuery: 'MINING',
    });
    expect(searchEn.filtered.map((s) => s.name)).toEqual(['market-pain-miner']);
  });

  it('never renders delete button for official or readonly skills, renders delete for writable private skills, and maps switches/empty states', () => {
    const grouped = filterAndGroupSkills(SKILLS, {
      isSimple: false, categoryFilter: 'all', sourceFilter: 'all', searchQuery: '',
    });
    const html = renderToStaticMarkup(
      <SkillsListSection
        totalSkillsCount={SKILLS.length}
        grouped={grouped}
        isSimple={false}
        onToggle={vi.fn(async () => {})}
        onDelete={vi.fn(async () => {})}
      />,
    );
    expect(html).not.toContain('移除技能 市场痛点雷达');
    expect(html).not.toContain('移除技能 专属简报');
    expect(html).not.toContain('移除技能 只读私有技能');
    expect(html).toContain('移除技能 自建脚本技能');
    expect(html).toContain('role="switch" aria-checked="true" aria-label="切换 市场痛点雷达"');
    expect(html).toContain('role="switch" aria-checked="false" aria-label="切换 自建脚本技能"');

    const emptyNoMatch = renderToStaticMarkup(
      <SkillsListSection
        totalSkillsCount={SKILLS.length}
        grouped={{ filtered: [], officialList: [], agentList: [], privateList: [] }}
        isSimple={false}
        onToggle={vi.fn(async () => {})}
      />,
    );
    expect(emptyNoMatch).toContain('没有找到匹配的专业技能');

    const emptyInitial = renderToStaticMarkup(
      <SkillsListSection
        totalSkillsCount={0}
        grouped={{ filtered: [], officialList: [], agentList: [], privateList: [] }}
        isSimple
        onToggle={vi.fn(async () => {})}
      />,
    );
    expect(emptyInitial).toContain('15 项官方精选专业技能会自动就绪');
  });
});
