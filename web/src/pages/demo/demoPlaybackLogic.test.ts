import { describe, expect, it } from 'vitest';
import {
  applyQuickBranchEffect,
  buildPlaybackVisibleMessages,
  buildScenarioFreeReplies,
  DEFAULT_DEMO_SCENARIO,
  DEMO_SCENARIO_ORDER,
  getDemoScenarioConfig,
  listDemoScenarios,
} from './demoPlaybackLogic';

const CJK_RE = /[\u4e00-\u9fff]/;

describe('demoPlaybackLogic (pure Node)', () => {
  it('defaults to fullstack and exposes all 6 rich interactive scenarios in both zh and en', () => {
    expect(DEFAULT_DEMO_SCENARIO).toBe('fullstack');
    expect(DEMO_SCENARIO_ORDER).toEqual([
      'fullstack',
      'prototype',
      'model_relay',
      'night_ops',
      'research_desk',
      'space_isolation',
    ]);
    const zhList = listDemoScenarios(true);
    const enList = listDemoScenarios(false);
    expect(zhList).toHaveLength(6);
    expect(enList).toHaveLength(6);
    for (const sc of zhList) {
      expect(sc.quickBranches.length).toBeGreaterThanOrEqual(2);
      expect(sc.threads[0].messages.length).toBeGreaterThanOrEqual(3);
    }
    // Zero CJK across all 6 English scenarios
    for (const sc of enList) {
      expect(JSON.stringify(sc)).not.toMatch(CJK_RE);
      expect(sc.buildFreeReplyLead('test task')).not.toMatch(CJK_RE);
      expect(sc.buildFreeReplyReviewer('test task')).not.toMatch(CJK_RE);
    }
  });

  it('progressively slices replay messages and generates context-aware scenario replies without canned boilerplate', () => {
    const cfg = getDemoScenarioConfig('fullstack', true);
    const fullMsgs = cfg.threads[0].messages;
    expect(buildPlaybackVisibleMessages(fullMsgs, null)).toHaveLength(fullMsgs.length);
    expect(buildPlaybackVisibleMessages(fullMsgs, 1)).toHaveLength(1);
    expect(buildPlaybackVisibleMessages(fullMsgs, 3)).toHaveLength(3);

    const replies = buildScenarioFreeReplies(cfg, '加上 Redis 分布式锁', 'a1', 1000);
    expect(replies).toHaveLength(2);
    expect(replies[0].text).toContain('加上 Redis 分布式锁');
    expect(replies[0].text).toContain('sessionGuard.ts');
    expect(replies[0].text).not.toContain('收到！');
    expect(replies[1].from).not.toBe(replies[0].from);
  });

  it('applies branch state effects for Diff updates, prototype variants, model hot-swap, and space isolation', () => {
    const fsCfg = getDemoScenarioConfig('fullstack', true);
    const fsNext = applyQuickBranchEffect(
      { agents: fsCfg.agents, diff: fsCfg.diff, prototypeVariant: 'clean', activeSpaceId: 'company' },
      fsCfg.quickBranches[0],
    );
    expect(fsNext.diff.changedFiles.some((f) => f.includes('src/api/sessionRace.test.ts'))).toBe(true);

    const protoCfg = getDemoScenarioConfig('prototype', true);
    const protoNext = applyQuickBranchEffect(
      { agents: protoCfg.agents, diff: protoCfg.diff, prototypeVariant: 'clean', activeSpaceId: 'company' },
      protoCfg.quickBranches[0],
    );
    expect(protoNext.prototypeVariant).toBe('dark_contrast');

    const relayCfg = getDemoScenarioConfig('model_relay', true);
    const relayNext = applyQuickBranchEffect(
      { agents: relayCfg.agents, diff: relayCfg.diff, prototypeVariant: 'clean', activeSpaceId: 'company' },
      relayCfg.quickBranches[0],
    );
    expect(relayNext.agents.every((a) => a.engine === 'api-deepseek')).toBe(true);

    const spaceCfg = getDemoScenarioConfig('space_isolation', true);
    const spaceNext = applyQuickBranchEffect(
      { agents: spaceCfg.agents, diff: spaceCfg.diff, prototypeVariant: 'clean', activeSpaceId: 'company' },
      spaceCfg.quickBranches[0],
    );
    expect(spaceNext.activeSpaceId).toBe('personal');
  });
});
