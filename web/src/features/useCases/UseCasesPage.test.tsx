import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { findSeoRoute } from '@/content/seoRegistry';
import {
  filterUseCaseStages,
  USE_CASE_CATEGORIES,
  USE_CASE_VISUAL_STAGES,
} from '@/features/useCases/useCasesStageData';
import { UseCasesPage } from '@/pages/UseCasesPage';

const BANNED_RE =
  /沉淀|留存|赋能|方法论|核验|归档|入库|拉起|交棒|采纳|交付物|全链路|闭环|抓手|拆解|0600|1\.4M|Open-Source|worktree|老板派活|毒舌主编|不吹牛|割韭菜|神器|没有套路|绝不标假价|不说天书|不讲虚概念|绝不坑你|一站式|全面升级|私活|串号|hub-startup-validation|isSharedMember|data-mood="violet"/;

describe('US-03O7 /use-cases & /zh/use-cases 9-capability visual showcase (pure Node)', () => {
  it('locks all 9 stages, 27 bilingual step captions, and 100% valid SEO guide slugs', () => {
    expect(USE_CASE_VISUAL_STAGES).toHaveLength(9);
    expect(USE_CASE_CATEGORIES).toHaveLength(5);

    const guidedStages = USE_CASE_VISUAL_STAGES.filter((s) => Boolean(s.guideLink));
    expect(guidedStages).toHaveLength(6);

    for (const stage of USE_CASE_VISUAL_STAGES) {
      expect(stage.steps).toHaveLength(3);
      expect(stage.videoSrc).toBeUndefined();
      if (stage.guideLink) {
        expect(findSeoRoute(stage.guideLink.en)).toBeDefined();
        expect(findSeoRoute(stage.guideLink.zh)).toBeDefined();
      }
    }
  });

  it('filters all 5 categories cleanly via filterUseCaseStages and preserves total count of 9', () => {
    expect(filterUseCaseStages('all')).toHaveLength(9);
    expect(filterUseCaseStages('team').map((s) => s.id)).toEqual(['ai-team', 'automation', 'a2a']);
    expect(filterUseCaseStages('context').map((s) => s.id)).toEqual(['shared-context', 'multi-engine']);
    expect(filterUseCaseStages('collab').map((s) => s.id)).toEqual(['multi-device', 'team-spaces']);
    expect(filterUseCaseStages('ops').map((s) => s.id)).toEqual(['schedules', 'auto-cleanup']);

    const partitioned = [
      ...filterUseCaseStages('team'),
      ...filterUseCaseStages('context'),
      ...filterUseCaseStages('collab'),
      ...filterUseCaseStages('ops'),
    ];
    expect(partitioned).toHaveLength(9);
    expect(new Set(partitioned.map((s) => s.id)).size).toBe(9);
  });

  it('renders all 9 visual stages, 5 category filters & 27 English captions directly via /use-cases', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/use-cases']}>
        <App />
      </MemoryRouter>,
    );

    expect(html).toContain('data-testid="use-cases-page"');
    expect(html).toContain('data-seo-locale="en"');
    expect(html).toContain('9 core capabilities, mapped to daily work.');
    expect(html).toContain('data-testid="use-cases-category-filter"');
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain('/media/');
    expect(html).not.toContain('/downloads/MuseDesk-android.apk');

    for (const cat of USE_CASE_CATEGORIES) {
      expect(html).toContain(`data-testid="use-cases-filter-${cat.id}"`);
      expect(html).toContain(cat.label.en.replaceAll('&', '&amp;'));
    }

    for (const stage of USE_CASE_VISUAL_STAGES) {
      expect(html).toContain(`data-testid="use-case-stage-${stage.id}"`);
      expect(html).toContain(stage.title.en.replaceAll('&', '&amp;'));
      if (stage.guideLink) {
        expect(html).toContain(`href="${stage.guideLink.en}"`);
      }
      for (const st of stage.steps) {
        expect(html).toContain(st.caption.en.replaceAll('&', '&amp;'));
      }
    }
    expect(html).toContain('href="/zh/use-cases"');
    expect(html).toContain('href="/guides"');
    expect(html).not.toMatch(BANNED_RE);
  });

  it('renders all 9 visual stages, 5 category filters & 27 Chinese captions directly via /zh/use-cases', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/zh/use-cases']}>
        <App />
      </MemoryRouter>,
    );

    expect(html).toContain('data-testid="use-cases-page"');
    expect(html).toContain('data-seo-locale="zh-CN"');
    expect(html).toContain('9 大核心特性，直接看日常怎么用');

    for (const cat of USE_CASE_CATEGORIES) {
      expect(html).toContain(`data-testid="use-cases-filter-${cat.id}"`);
      expect(html).toContain(cat.label.zh);
    }

    for (const stage of USE_CASE_VISUAL_STAGES) {
      expect(html).toContain(`data-testid="use-case-stage-${stage.id}"`);
      expect(html).toContain(stage.title.zh);
      if (stage.guideLink) {
        expect(html).toContain(`href="${stage.guideLink.zh}"`);
      }
      for (const st of stage.steps) {
        expect(html).toContain(st.caption.zh);
      }
    }
    expect(html).toContain('href="/use-cases"');
    expect(html).toContain('href="/zh/guides"');
    expect(html).not.toMatch(BANNED_RE);

    const directZh = renderToStaticMarkup(
      <MemoryRouter>
        <UseCasesPage locale="zh-CN" />
      </MemoryRouter>,
    );
    expect(directZh).toContain('一句话配齐专业班底，分工干活');
    expect(directZh).toContain('长期跑任务不爆盘、不卡顿');
  });
});
