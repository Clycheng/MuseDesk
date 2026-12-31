import { describe, expect, it } from 'vitest';
import { makeDefaultContextHealth } from '@/stores/slices/wireMappers';
import type { Skill, ThreadMemoryState } from '@/types/musedesk';
import {
  applyInstalledSkill,
  buildCreateWorkspaceWirePayload,
  buildNextAutoHandoffMemory,
  buildNodeUpgradeChecking,
  buildNodeUpgradeError,
  classifySkillDelete,
  rollbackAutoHandoffMemory,
} from './memoryAndUpgradeHelpers';

describe('memoryAndUpgradeHelpers', () => {
  it('validates and builds workspace creation wire payload with trimming and optional style copy', () => {
    expect(buildCreateWorkspaceWirePayload({ name: '   ', rootPath: '' })).toEqual({
      ok: false,
      error: '请输入空间名称',
    });

    const created = buildCreateWorkspaceWirePayload(
      {
        name: '  Demo Space  ',
        rootPath: '  /tmp/demo  ',
        copyStyleFromWorkspaceId: 'ws_base',
        switchActive: false,
      },
      () => 'wsc_fixed',
    );
    expect(created).toEqual({
      ok: true,
      reqId: 'wsc_fixed',
      switchActive: false,
      wireBody: {
        name: 'Demo Space',
        rootPath: '/tmp/demo',
        allowedRoots: [],
        defaultEngine: '',
        gitAuthorName: '',
        gitAuthorEmail: '',
        accentColor: '',
        requestId: 'wsc_fixed',
        copyStyleFromWorkspaceId: 'ws_base',
      },
    });
  });

  it('optimistically updates and accurately rolls back autoHandoff memory with or without prior state', () => {
    const fresh = buildNextAutoHandoffMemory({}, 'h1:t1', 't1', false);
    expect(fresh.existing).toBeUndefined();
    expect(fresh.nextMemories['h1:t1']?.health.autoHandoff).toBe(false);
    expect(rollbackAutoHandoffMemory(fresh.nextMemories, 'h1:t1', fresh.existing)).toEqual({});

    const existing: ThreadMemoryState = {
      threadId: 't2',
      items: [],
      epochs: [],
      health: { ...makeDefaultContextHealth('t2'), epochNum: 2, autoHandoff: true },
    };
    const updated = buildNextAutoHandoffMemory({ 'h1:t2': existing }, 'h1:t2', 't2', false);
    expect(updated.nextMemories['h1:t2']?.health.autoHandoff).toBe(false);
    expect(rollbackAutoHandoffMemory(updated.nextMemories, 'h1:t2', updated.existing)['h1:t2']).toBe(existing);
  });

  it('protects official/readonly skills while allowing same-name custom delete and deduplicates installs', () => {
    const official: Skill = { name: 'audit', source: 'official', description: 'official', enabled: true, readonly: true };
    const custom: Skill = { name: 'audit', source: 'custom', description: 'custom', enabled: true };

    expect(classifySkillDelete([official], 'audit')).toEqual({ target: undefined, officialOnly: true });
    expect(classifySkillDelete([official, custom], 'audit')).toEqual({ target: custom, officialOnly: false });

    const nextSkills = applyInstalledSkill([custom, { name: 'other', source: 'custom', description: 'o', enabled: true }], {
      name: 'audit',
      source: 'github',
      description: 'updated',
    });
    expect(nextSkills.map((s) => s.name)).toEqual(['audit', 'other']);
    expect(nextSkills[0]).toEqual({ name: 'audit', source: 'github', description: 'updated', enabled: true });
  });

  it('constructs node upgrade checking and error states cleanly', () => {
    const checking = buildNodeUpgradeChecking('0.6.107', '0.6.106', 1000);
    expect(checking).toEqual({
      phase: 'checking',
      targetVersion: '0.6.107',
      currentVersion: '0.6.106',
      percent: 0,
      updatedAt: 1000,
    });
    expect(
      buildNodeUpgradeError({ prev: checking, code: 'unsupported', message: 'timeout', now: 2000 }),
    ).toEqual({
      phase: 'error',
      targetVersion: '0.6.107',
      currentVersion: '0.6.106',
      percent: 0,
      code: 'unsupported',
      message: 'timeout',
      updatedAt: 2000,
    });
  });
});
