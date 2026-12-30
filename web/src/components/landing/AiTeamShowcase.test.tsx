import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { AiTeamShowcase } from './AiTeamShowcase';
import { SHOWCASE_SCENARIOS } from './showcaseData';
import { getDemoScenarioSeed } from '@/pages/demoScenarioData';
import { DemoPage } from '@/pages/DemoPage';
import { LandingPage } from '@/pages/LandingPage';

describe('US-03W2 showcaseData, AiTeamShowcase & DemoPage', () => {
  it('renders Tab A business scenario by default with zero coding jargon and valid tracking hooks', () => {
    const html = renderToStaticMarkup(<AiTeamShowcase />);

    expect(html).toContain('商业决策与内容交付组');
    expect(html).toContain('增长与内容项目（独立空间）');
    expect(html).toContain('公司主营业务（独立空间）');
    expect(html).toContain('商业调研员');
    expect(html).toContain('毒舌主编');
    expect(html).toContain('确认定价与推广终稿');
    expect(html).toContain('采纳修改并定稿');

    expect(html).toContain('data-track="cta_showcase_tab_a"');
    expect(html).toContain('data-track="cta_showcase_tab_b"');
    expect(html).toContain('data-track="cta_showcase_approve"');

    for (const forbidden of [
      'pnpm',
      'git push',
      'rm -rf',
      'totp.ts',
      '多端合一',
      'Lead 型人才',
      '数字员工',
      '50 台开发主机',
      '¥39',
    ]) {
      expect(html).not.toContain(forbidden);
    }
  });

  it('defines complete Gu Yan script for Tab A and multi-role engineering scenario for Tab B', () => {
    const biz = SHOWCASE_SCENARIOS.business;
    expect(biz.messages).toHaveLength(3);
    expect(biz.approval.approveLabel).toBe('采纳修改并定稿');
    expect(biz.approval.resultText).toContain('【定稿 · 可直接复制】');
    expect(biz.approval.resultText).toContain('每周仅接 5 位，排满顺延');

    const eng = SHOWCASE_SCENARIOS.engineering;
    expect(eng.tabLabel).toBe('研发多项目交付组');
    expect(eng.activeSpace).toContain('独立空间');
    expect(eng.approval.resultText).toContain('验收通过');
  });

  it('defaults DemoPage to business scenario without hardcoded code paths and supports switching to engineering', () => {
    const bizSeed = getDemoScenarioSeed('business', true);
    expect(bizSeed.threads[0].name).toBe('商业决策与内容交付组');
    expect(bizSeed.approvalMeta.approveLabel).toBe('采纳修改并定稿');
    expect(bizSeed.approvalMeta.approvedText).toBe(SHOWCASE_SCENARIOS.business.approval.resultText);

    const serializedBiz = JSON.stringify(bizSeed);
    expect(serializedBiz).not.toContain('src/auth/totp.ts');
    expect(serializedBiz).not.toContain('pnpm db:migrate:test');

    const engSeed = getDemoScenarioSeed('engineering', true);
    expect(engSeed.threads[0].name).toBe('研发多项目交付组');
    expect(engSeed.agents).toHaveLength(3);

    const demoHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/demo']}>
        <DemoPage />
      </MemoryRouter>,
    );
    expect(demoHtml).toContain('Business &amp; Content Team');
    expect(demoHtml).toContain('data-track="cta_showcase_tab_a"');
    expect(demoHtml).toContain('data-track="cta_showcase_tab_b"');
    expect(demoHtml).toContain('data-track="cta_showcase_approve"');
    expect(demoHtml).toContain('采纳修改并定稿');
    expect(demoHtml).not.toContain('src/auth/totp.ts');
    expect(demoHtml).not.toContain('pnpm db:migrate:test');

    const landingHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/']}>
        <LandingPage />
      </MemoryRouter>,
    );
    expect(landingHtml).toContain('data-track="cta_hero_demo"');
    expect(landingHtml).toContain('data-track="cta_hero_app"');
    expect(landingHtml).toContain('data-track="cta_hero_waitlist"');
    expect(landingHtml).toContain('data-testid="real-workspace-hero-stage"');
    expect(landingHtml).toContain('data-testid="hero-approve-btn"');
    expect(landingHtml).toContain('data-track="cta_showcase_approve"');
    expect(landingHtml).not.toContain('多端合一');
    expect(landingHtml).not.toContain('Lead 型人才');
    expect(landingHtml).not.toContain('pnpm db:migrate:prod');
    expect(landingHtml).not.toContain('git push origin main');
    expect(landingHtml).not.toContain('rm -rf');
  });
});
