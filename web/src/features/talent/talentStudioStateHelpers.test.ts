import { describe, expect, it } from 'vitest';
import { CURATED_EMPLOYEES } from '@/lib/curatedEmployees';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import {
  buildRetryGenesisPayload,
  computeGenesisElapsedSec,
  extractDraftFormInit,
  getConvergeStepSchedule,
  getQuickHireStepSchedule,
  shouldMinimizeOnModalClose,
  shouldMinimizeOnStageBack,
} from './talentStudioStateHelpers';

const makeSession = (overrides: Partial<GenesisSessionView>): GenesisSessionView => ({
  genesisId: 'gen_1',
  hostId: 'h_1',
  mode: 'create',
  prompt: '帮我做一个增长分析师',
  status: 'running',
  act: 'act1_identity',
  progress: 50,
  startedAt: 10_000,
  elapsedMs: 1_000,
  minimized: false,
  ...overrides,
});

describe('talentStudioStateHelpers pure functions', () => {
  it('extracts draft form init with matchedOfficialSkillIds priority and official-only skillRefs fallback', () => {
    const withMatched = extractDraftFormInit({
      name: '增长顾问',
      role: '增长分析',
      grad: 2,
      summary: '摘要',
      strengths: [],
      redLines: [],
      greeting: 'hi',
      examplePrompts: [],
      instructions: '规程',
      matchedOfficialSkillIds: ['market-research'],
      skillRefs: [{ id: 'custom-x', source: 'private' }, { id: 'copywriting', source: 'official' }],
      customSkill: { skillId: 'custom-x', displayName: '自定义', description: 'desc', markdown: '# md' },
    });
    expect(withMatched.officialIds).toEqual(['market-research']);
    expect(withMatched.includeCustomSkill).toBe(true);

    const fallbackOfficial = extractDraftFormInit({
      name: '',
      role: '',
      summary: '',
      strengths: [],
      redLines: [],
      greeting: '',
      examplePrompts: [],
      instructions: '',
      matchedOfficialSkillIds: [],
      skillRefs: [{ id: 'agent-only', source: 'agent' }, { id: 'copywriting', source: 'official' }],
    });
    expect(fallbackOfficial.grad).toBe(0);
    expect(fallbackOfficial.officialIds).toEqual(['copywriting']);
    expect(fallbackOfficial.includeCustomSkill).toBe(false);
  });

  it('builds retry payload from cache, falls back to specialize/create, and returns null when empty', () => {
    const cached = { mode: 'create' as const, prompt: 'cached', engine: 'Codex' as const, locale: 'en', files: [] };
    expect(buildRetryGenesisPayload({
      cached, readyEngine: 'Claude', locale: 'zh-CN', prompt: '', specializePrompt: '',
      files: [], specializeFiles: [], selectedPreset: null,
    })).toEqual({ ...cached, engine: 'Claude', locale: 'zh-CN' });

    const preset = CURATED_EMPLOYEES[0];
    const specPayload = buildRetryGenesisPayload({
      cached: null, readyEngine: 'Claude', locale: 'zh-CN', sessionMode: 'specialize',
      prompt: '', specializePrompt: '加强 B2B 话术', files: [], specializeFiles: [], selectedPreset: preset,
    });
    expect(specPayload?.mode).toBe('specialize');
    expect(specPayload?.prompt).toBe('加强 B2B 话术');
    expect(specPayload?.basePreset?.presetId).toBe(preset.presetId);

    expect(buildRetryGenesisPayload({
      cached: null, readyEngine: 'Claude', locale: 'zh-CN', prompt: '   ', specializePrompt: '',
      files: [], specializeFiles: [], selectedPreset: null,
    })).toBeNull();
  });

  it('evaluates stage-back/modal-close minimize guards, elapsedSec >=1 clamp, and animation schedules', () => {
    expect(shouldMinimizeOnStageBack(makeSession({ status: 'running' }))).toBe(true);
    expect(shouldMinimizeOnStageBack(makeSession({ status: 'error', errorCode: 'genesis_in_progress' }))).toBe(true);
    expect(shouldMinimizeOnStageBack(makeSession({ status: 'error', errorCode: 'timeout' }))).toBe(false);

    expect(shouldMinimizeOnModalClose(makeSession({ status: 'ready' }))).toBe(true);
    expect(shouldMinimizeOnModalClose(makeSession({ status: 'confirming' }))).toBe(false);
    expect(shouldMinimizeOnModalClose(null)).toBe(false);

    expect(computeGenesisElapsedSec(null, 50_000)).toBe(0);
    expect(computeGenesisElapsedSec({ startedAt: 10_000 }, 9_000)).toBe(1);
    expect(computeGenesisElapsedSec({ startedAt: 10_000 }, 15_600)).toBe(5);

    expect(getConvergeStepSchedule(true)).toEqual({ initialStep: 4, steps: [], finishDelayMs: 150 });
    expect(getConvergeStepSchedule(false).finishDelayMs).toBe(960);
    expect(getQuickHireStepSchedule(true).finishDelayMs).toBe(520);
    expect(getQuickHireStepSchedule(false).finishDelayMs).toBe(1480);
  });
});
