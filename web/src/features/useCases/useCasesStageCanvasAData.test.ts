import { describe, expect, it } from 'vitest';
import {
  buildA2aCanvasModel,
  buildAiTeamCanvasModel,
  buildAutomationCanvasModel,
  buildMultiEngineCanvasModel,
  buildSharedContextCanvasModel,
} from './useCasesStageCanvasAData';

describe('useCasesStageCanvasAData', () => {
  it('transitions AiTeam and Automation models across steps 0/1/2 in zh and en', () => {
    expect(buildAiTeamCanvasModel(0, true).statusBadge).toBe('已配齐 3 位角色');
    expect(buildAiTeamCanvasModel(1, true).statusBadge).toBe('并行执行中');
    expect(buildAiTeamCanvasModel(2, false).statusBadge).toBe('Brief ready');
    expect(buildAiTeamCanvasModel(0, true).roles.map((r) => r.engine)).toEqual(['Claude', 'DeepSeek', 'Codex']);

    const auto0 = buildAutomationCanvasModel(0, true);
    expect(auto0.nodes.map((n) => n.active)).toEqual([true, false, false]);
    expect(auto0.step2Badge).toBe('待确认');

    const auto2 = buildAutomationCanvasModel(2, false);
    expect(auto2.nodes.map((n) => n.active)).toEqual([false, false, true]);
    expect(auto2.step2Badge).toBe('Approved');
  });

  it('transitions A2A alert state, SharedContext compaction, and MultiEngine Claude->Codex switch', () => {
    const a2a1 = buildA2aCanvasModel(1, true);
    expect(a2a1.groups[1]).toMatchObject({ ok: false, status: '秘书正在催补参数…' });
    expect(buildA2aCanvasModel(2, true).groups[1].ok).toBe(true);
    expect(buildA2aCanvasModel(2, false).summaryText).toContain('All 3 tracks');

    expect(buildSharedContextCanvasModel(0, true).counterText).toBe('3 份共享文档');
    expect(buildSharedContextCanvasModel(1, true).counterText).toBe('68 轮 → 6 条重点');
    expect(buildSharedContextCanvasModel(2, false).summaryText).toContain('turn 69');

    expect(buildMultiEngineCanvasModel(0, true).primaryEngine).toBe('Claude');
    expect(buildMultiEngineCanvasModel(1, true).primaryEngine).toBe('Codex');
    expect(buildMultiEngineCanvasModel(2, false).primaryEngine).toBe('Codex');
  });

  it('produces zero CJK characters in English mode across all 5 canvas models and all 3 steps', () => {
    for (const step of [0, 1, 2]) {
      const payload = JSON.stringify([
        buildAiTeamCanvasModel(step, false),
        buildAutomationCanvasModel(step, false),
        buildA2aCanvasModel(step, false),
        buildSharedContextCanvasModel(step, false),
        buildMultiEngineCanvasModel(step, false),
      ]);
      expect(payload).not.toMatch(/[\u4e00-\u9fff]/);
    }
  });
});
