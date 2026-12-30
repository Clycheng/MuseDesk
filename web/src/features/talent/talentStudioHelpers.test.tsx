import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { TalentStudio, type TalentStudioProps } from '@/components/TalentStudio';
import { CURATED_EMPLOYEES } from '@/lib/curatedEmployees';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import type { Agent, Host, Skill } from '@/types/musedesk';
import { TalentCustomizeView } from './TalentCustomizeView';
import { TalentImportView } from './TalentImportView';
import { TalentPresetDetailView } from './TalentPresetDetailView';
import { TalentQuickOnboardingCard } from './TalentStatusBanners';
import {
  buildFinalGenesisConfirmPayload,
  buildSkillNameMap,
  filterCuratedEmployees,
  filterOfficialSkillWhitelist,
  formatShareCodeError,
  getHiredPresetIds,
  INSPIRATION_CHIPS,
} from './talentStudioTypes';

const HOST_READY: Host = {
  id: 'h_1',
  name: 'Mac mini',
  kind: 'mac',
  os: 'darwin',
  arch: 'arm64',
  status: 'online',
  engines: {
    Claude: { logged: true, installed: true, account: 'owner@musedesk.cc' },
  },
  usage: {},
};

const SKILLS: Skill[] = [
  { name: 'market-research', displayName: '竞品调研', displayNameEn: 'Market Research', description: 'Research', source: 'official', enabled: true },
  { name: 'custom-script', displayName: '私有脚本', description: 'Private', source: 'private', enabled: true },
];

const AGENTS: Agent[] = [
  {
    id: 'h_1:a1',
    rawId: 'a1',
    hostId: 'h_1',
    name: CURATED_EMPLOYEES[0].zh.name,
    role: CURATED_EMPLOYEES[0].zh.role,
    engine: 'Claude',
    grad: 0,
    workspace: '/repo',
    status: 'idle',
    profile: { presetId: CURATED_EMPLOYEES[0].presetId },
  },
];

describe('Wave 6K US-03L5 TalentStudio decomposition, helpers & views', () => {
  it('computes skill maps, official whitelist, hired preset ids, category filter, and share-code error copy', () => {
    const map = buildSkillNameMap(SKILLS);
    expect(map.get('market-research')).toEqual({ zh: '竞品调研', en: 'Market Research' });
    expect(filterOfficialSkillWhitelist(SKILLS)).toEqual(['market-research']);
    expect(filterOfficialSkillWhitelist([SKILLS[1]])).toBeUndefined();

    const hired = getHiredPresetIds(AGENTS);
    expect(hired.has(CURATED_EMPLOYEES[0].presetId)).toBe(true);

    expect(filterCuratedEmployees('all')).toHaveLength(CURATED_EMPLOYEES.length);
    const firstCat = CURATED_EMPLOYEES[0].category;
    expect(filterCuratedEmployees(firstCat).every((e) => e.category === firstCat)).toBe(true);

    const pickZh = (zh: string) => zh;
    expect(formatShareCodeError('invalid_prefix', pickZh)).toContain('MUSEDESK-EMP-V1:');
    expect(formatShareCodeError('checksum_mismatch', pickZh)).toContain('校验未通过');
    expect(formatShareCodeError('too_large', pickZh)).toContain('16 KB');
    expect(formatShareCodeError(undefined, pickZh)).toContain('无法解析');
    expect(INSPIRATION_CHIPS).toHaveLength(3);
  });

  it('builds final genesis confirm payload with synced greeting and official skill refs', () => {
    const session: GenesisSessionView = {
      genesisId: 'gen_1',
      hostId: 'h_1',
      mode: 'create',
      prompt: 'growth analyst',
      status: 'ready',
      act: 'act4_ready',
      progress: 100,
      startedAt: 1000,
      elapsedMs: 4200,
      degraded: false,
      minimized: false,
      draft: {
        name: '林夏',
        role: '增长分析师',
        summary: '专注投放 ROI',
        instructions: '坚持数据说话',
        redLines: ['不编造数据'],
        strengths: ['归因分析'],
        examplePrompts: ['分析本周广告 ROI'],
        greeting: '你好，我是林夏，随时开始分析。',
        grad: 2,
        matchedOfficialSkillIds: ['market-research'],
        skillRefs: [{ id: 'market-research', source: 'official', version: '1.0.0' }],
        customSkill: {
          skillId: 'roi-guard',
          displayName: 'ROI 巡检',
          description: '零脚本指标巡检',
          markdown: '# ROI',
        },
      },
    };

    const payload = buildFinalGenesisConfirmPayload({
      session,
      finalName: '林冬',
      finalRole: '增长总监',
      finalGrad: 3,
      finalSummary: '更新定位',
      finalInstructions: '严格复核',
      finalOfficialIds: ['market-research'],
      finalIncludeCustomSkill: true,
      readyEngine: 'Claude',
      defaultWorkspacePath: '/repo/growth',
    });

    expect(payload).not.toBeNull();
    expect(payload?.name).toBe('林冬');
    expect(payload?.role).toBe('增长总监');
    expect(payload?.greeting).toContain('林冬');
    expect(payload?.includeCustomSkill).toBe(true);
    expect(payload?.profile.boundSkills).toEqual(['market-research']);
    expect(payload?.profile.skillRefs).toEqual([{ id: 'market-research', source: 'official', version: '1.0.0' }]);
  });

  it('renders TalentStudio shell (embedded) plus extracted preset/customize/import/onboarding views cleanly', () => {
    const baseProps: TalentStudioProps = {
      variant: 'embedded',
      open: true,
      onClose: vi.fn(),
      host: HOST_READY,
      agents: AGENTS,
      skills: SKILLS,
      wsStatus: 'connected',
      onOpenManualCreate: vi.fn(),
      onOpenEngines: vi.fn(),
      onOpenWizard: vi.fn(),
      onCreateCurated: vi.fn(() => true),
      onStartGenesis: vi.fn(async () => true),
      onConfirmGenesis: vi.fn(() => true),
      onCancelGenesis: vi.fn(),
      onMinimizeGenesis: vi.fn(),
    };

    const studioHtml = renderToStaticMarkup(<TalentStudio {...baseProps} />);
    expect(studioHtml).toContain('data-testid="talent-studio"');
    expect(studioHtml).toContain('data-testid="talent-genesis-box"');
    expect(studioHtml).toContain('data-testid="talent-presets-section"');
    expect(studioHtml).toContain('data-testid="talent-open-import-btn"');

    const closedHtml = renderToStaticMarkup(<TalentStudio {...baseProps} open={false} />);
    expect(closedHtml).toBe('');

    const preset = CURATED_EMPLOYEES[0];
    const detailHtml = renderToStaticMarkup(
      <TalentPresetDetailView
        preset={preset}
        variant="modal"
        prereqReady
        prereqBanner={null}
        resolveSkillTitle={(id) => id}
        onBack={() => {}}
        onCloseModal={() => {}}
        onSpecialize={() => {}}
        onHireDirect={() => {}}
      />,
    );
    expect(detailHtml).toContain('data-testid="preset-detail-view"');
    expect(detailHtml).toContain('data-testid="preset-hire-now"');
    expect(detailHtml).toContain('data-testid="preset-specialize-btn"');

    const customizeHtml = renderToStaticMarkup(
      <TalentCustomizeView
        preset={preset}
        variant="modal"
        prereqReady
        prompt="B2B SaaS"
        files={[]}
        fileError=""
        onChangePrompt={() => {}}
        onAddFiles={() => {}}
        onRemoveFile={() => {}}
        onBack={() => {}}
        onCloseModal={() => {}}
        onStartSpecialize={() => {}}
      />,
    );
    expect(customizeHtml).toContain('data-testid="specialize-setup"');
    expect(customizeHtml).toContain('data-testid="specialize-start"');

    const importHtml = renderToStaticMarkup(
      <TalentImportView
        variant="modal"
        prereqReady
        readyEngine="Claude"
        agents={AGENTS}
        skills={SKILLS}
        prereqBanner={null}
        onBack={() => {}}
        onCloseModal={() => {}}
        onCreateCurated={() => true}
      />,
    );
    expect(importHtml).toContain('data-testid="import-share-code-input"');

    const onboardingHtml = renderToStaticMarkup(
      <TalentQuickOnboardingCard info={{ name: '林夏', role: '分析师', grad: 1, skillCount: 2, step: 4 }} />,
    );
    expect(onboardingHtml).toContain('data-testid="quick-onboarding-card"');
    expect(onboardingHtml).toContain('林夏');
  });
});
