import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { findSeoRoute } from '@/content/seoRegistry';
import { USE_CASE_VISUAL_STAGES } from '@/features/useCases/useCasesStageData';
import { UseCasesPage } from '@/pages/UseCasesPage';

const BANNED_RE = /0600|1\.4M|Open-Source|hub-startup-validation|isSharedMember|data-mood="violet"|闭环|赋能|沉淀|交付物|全链路|抓手|方法论|一站式|全面升级/;

describe('Wave 7V-2 /use-cases & /zh/use-cases 3-stage visual showcase (pure Node)', () => {
  it('locks all 3 stages, 9 verbatim bilingual captions, and 100% valid Wave 7V-1 guide slugs', () => {
    expect(USE_CASE_VISUAL_STAGES).toHaveLength(3);
    for (const stage of USE_CASE_VISUAL_STAGES) {
      expect(stage.steps).toHaveLength(3);
      expect(stage.videoSrc).toBeUndefined();
      expect(findSeoRoute(stage.guideLink.en)).toBeDefined();
      expect(findSeoRoute(stage.guideLink.zh)).toBeDefined();
    }
  });

  it('renders all 3 full-width visual stages & 9 locked English captions directly via /use-cases (no hidden tabs)', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/use-cases']}>
        <App />
      </MemoryRouter>,
    );

    expect(html).toContain('data-testid="use-cases-page"');
    expect(html).toContain('data-seo-locale="en"');
    expect(html).toContain('data-testid="use-case-stage-handoff"');
    expect(html).toContain('data-testid="use-case-stage-spaces"');
    expect(html).toContain('data-testid="use-case-stage-mobile"');
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain('/media/');

    for (const stage of USE_CASE_VISUAL_STAGES) {
      expect(html).toContain(stage.title.en.replaceAll('&', '&amp;'));
      expect(html).toContain(`href="${stage.guideLink.en}"`);
      for (const st of stage.steps) {
        expect(html).toContain(st.caption.en.replaceAll('&', '&amp;'));
      }
    }
    expect(html).toContain('href="/zh/use-cases"');
    expect(html).toContain('href="/guides"');
    expect(html).not.toMatch(BANNED_RE);
  });

  it('renders all 3 full-width visual stages & 9 locked Chinese captions directly via /zh/use-cases', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/zh/use-cases']}>
        <App />
      </MemoryRouter>,
    );

    expect(html).toContain('data-testid="use-cases-page"');
    expect(html).toContain('data-seo-locale="zh-CN"');
    for (const stage of USE_CASE_VISUAL_STAGES) {
      expect(html).toContain(stage.title.zh);
      expect(html).toContain(`href="${stage.guideLink.zh}"`);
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
    expect(directZh).toContain('撞 5 小时限流，换模型接着写');
  });
});
