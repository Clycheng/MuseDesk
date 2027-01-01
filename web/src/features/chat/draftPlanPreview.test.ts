import { describe, expect, it } from 'vitest';
import {
  parseDraftDeleteList,
  parseDraftPayloadPreview,
  parseDraftUpdateGroups,
} from './draftPlanPreview';

describe('draftPlanPreview', () => {
  it('falls back safely on empty or malformed payloadJson', () => {
    expect(parseDraftPayloadPreview({ title: '默认草案', payloadJson: '' })).toEqual({
      summary: '默认草案',
      agents: [],
      groups: [],
      updateGroups: [],
      deleteAgents: [],
      deleteGroups: [],
    });
    expect(parseDraftPayloadPreview({ title: '', payloadJson: '{bad json' }).summary).toBe('待批准方案草案');
  });

  it('normalizes updateGroups and filters non-object entries', () => {
    expect(parseDraftUpdateGroups(null)).toEqual([]);
    expect(
      parseDraftUpdateGroups([
        null,
        'ignored',
        { groupId: ' grp_1 ', addAgentIds: ['a1', 'a2'], removeAgentIds: ['a3'], leadAgentId: ' a1 ' },
        { id: 'grp_2', leadAgentId: '   ' },
        {},
      ]),
    ).toEqual([
      { groupId: 'grp_1', addCount: 2, removeCount: 1, leadAgentId: 'a1' },
      { groupId: 'grp_2', addCount: 0, removeCount: 0, leadAgentId: undefined },
      { groupId: '未知群组', addCount: 0, removeCount: 0, leadAgentId: undefined },
    ]);
  });

  it('normalizes delete lists and drops invalid numeric/label fields', () => {
    expect(parseDraftDeleteList('not-an-array')).toEqual([]);
    expect(
      parseDraftDeleteList([
        42,
        { id: ' ag_1 ', name: ' 老员工 ', workspaceLabel: ' 通用 ', messageCount: 12, memoryCount: 3 },
        { id: 'grp_legacy', workspaceLabel: '  ', messageCount: '12', memoryCount: null },
        {},
      ]),
    ).toEqual([
      { id: 'ag_1', name: '老员工', workspaceLabel: '通用', messageCount: 12, memoryCount: 3 },
      { id: 'grp_legacy', name: 'grp_legacy', workspaceLabel: undefined, messageCount: undefined, memoryCount: undefined },
      { id: '', name: '未命名对象', workspaceLabel: undefined, messageCount: undefined, memoryCount: undefined },
    ]);
  });

  it('parses full create/update/delete payload with max member count and summary precedence', () => {
    const payload = {
      summary: '  调整研发团队结构  ',
      title: '被覆盖标题',
      createAgents: [
        null,
        { name: ' 前端 ', role: ' UI ', engine: ' claude ' },
        { name: '   ', role: '  ', engine: '' },
      ],
      createGroups: [
        false,
        {
          name: ' 核心组 ',
          memberRefs: ['r1', 'r2'],
          existingAgentIds: ['a1'],
          members: ['m1'],
          workflow: { steps: [{ id: 's1' }, { id: 's2' }] },
        },
        { members: ['m1', 'm2', 'm3', 'm4'] },
      ],
      updateGroups: [{ groupId: 'g1', addAgentIds: ['a2'] }],
      deleteAgents: [{ id: 'ag_old', name: '旧助手', messageCount: 5 }],
      deleteGroups: [{ id: 'grp_old', name: '旧群', memoryCount: 2 }],
    };

    const preview = parseDraftPayloadPreview({
      title: '外层标题',
      payloadJson: JSON.stringify(payload),
    });

    expect(preview.summary).toBe('调整研发团队结构');
    expect(preview.agents).toEqual([
      { name: '前端', role: 'UI', engine: 'claude' },
      { name: '未命名员工', role: undefined, engine: undefined },
    ]);
    expect(preview.groups).toEqual([
      { name: '核心组', memberCount: 3, workflowStepCount: 2 },
      { name: '未命名群组', memberCount: 4, workflowStepCount: 0 },
    ]);
    expect(preview.updateGroups).toEqual([
      { groupId: 'g1', addCount: 1, removeCount: 0, leadAgentId: undefined },
    ]);
    expect(preview.deleteAgents).toHaveLength(1);
    expect(preview.deleteGroups).toHaveLength(1);
  });
});
