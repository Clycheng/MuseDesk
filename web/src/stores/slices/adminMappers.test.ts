import { describe, expect, it } from 'vitest';
import {
  mapAdminPlanPreviewFromWire,
  mapAdminReceiptFromWire,
  mapAdminReceiptsFromWire,
} from './adminMappers';

describe('adminMappers & adminReceiptMappers (pure Node)', () => {
  it('returns undefined for empty plan previews and maps create/update/delete sections with whitelist filtering', () => {
    expect(mapAdminPlanPreviewFromWire(null)).toBeUndefined();
    expect(mapAdminPlanPreviewFromWire({ summary: '   ' })).toBeUndefined();

    const preview = mapAdminPlanPreviewFromWire({
      summary: 'Setup team',
      createAgents: [
        {
          name: 'Dev',
          role: 'Engineer',
          permissionMode: 'readonly',
          workspaceName: 'App',
          skillNames: ['  lint ', '', 'test'],
          grad: 2,
        },
        { name: 'InvalidMode', role: 'Ops', permissionMode: 'root_admin', workspaceName: 'App' },
      ],
      createGroups: [
        {
          name: 'Core',
          hasWorkflow: true,
          gateMode: 'checkpoint',
          members: [{ name: 'Dev', isLead: true, isNew: true }],
          steps: [{ title: 'Code', agentName: 'Dev', isReviewStep: false }],
        },
        { name: 'BadGate', hasWorkflow: false, gateMode: 'unsafe' },
      ],
      updateAgents: [{ agentId: 'a1', currentName: 'Old', newName: 'New', currentGrad: 1, newGrad: 3 }],
      updateGroups: [{ groupId: 'g1', name: 'Core', addMembers: ['a2', ' '], removeMemberNames: ['Old'] }],
      deleteAgents: [{ id: 'a9', messageCount: 12, withinFreeWindow: true }],
      deleteGroups: [{ id: 'g9', name: 'Legacy', memoryCount: 4 }],
    });

    expect(preview?.summary).toBe('Setup team');
    expect(preview?.createAgents?.[0]).toMatchObject({ permissionMode: 'readonly', skillNames: ['lint', 'test'], grad: 2 });
    expect(preview?.createAgents?.[1].permissionMode).toBeUndefined();
    expect(preview?.createGroups?.[0]).toMatchObject({ gateMode: 'checkpoint', hasWorkflow: true });
    expect(preview?.createGroups?.[1].gateMode).toBeUndefined();
    expect(preview?.updateAgents?.[0]).toMatchObject({ agentId: 'a1', newName: 'New', newGrad: 3 });
    expect(preview?.updateGroups?.[0]).toMatchObject({ groupId: 'g1', addMembers: ['a2'], removeMemberNames: ['Old'] });
    expect(preview?.deleteAgents?.[0]).toMatchObject({ id: 'a9', name: 'a9', messageCount: 12, withinFreeWindow: true });
    expect(preview?.deleteGroups?.[0]).toMatchObject({ id: 'g9', name: 'Legacy', memoryCount: 4 });
  });

  it('maps admin receipts with host-scoped keys, dm- thread fallback, and status normalization', () => {
    expect(mapAdminReceiptFromWire('h1', null)).toBeNull();
    expect(mapAdminReceiptFromWire('h1', { summary: 'missing ids' })).toBeNull();
    expect(mapAdminReceiptsFromWire('h1', [])).toBeUndefined();
    expect(mapAdminReceiptsFromWire('h1', [{ summary: 'invalid' }])).toBeUndefined();

    const receipt = mapAdminReceiptFromWire('h1', {
      auditId: 'aud_1',
      summary: 'Partial',
      status: 'partial_failed',
      errorMessage: 'one failed',
      createdAt: 1700000000000,
      createdAgents: [{ agentId: 'a1', name: 'Dev', role: 'FE', grad: 1 }, { agentId: '', threadId: '' }],
      updatedAgents: [{ agentId: 'a2', oldName: 'A', name: 'B', role: 'BE' }],
      createdGroups: [{ threadId: 'grp-1', name: 'Team', hasWorkflow: true, memberCount: 3 }, { threadId: '' }],
    });

    expect(receipt).toMatchObject({
      auditId: 'aud_1',
      status: 'partial_failed',
      errorMessage: 'one failed',
      createdAgents: [{ agentId: 'h1:a1', threadId: 'h1:dm-a1', name: 'Dev', role: 'FE', grad: 1 }],
      updatedAgents: [{ agentId: 'h1:a2', threadId: 'h1:dm-a2', oldName: 'A', name: 'B', role: 'BE' }],
      createdGroups: [{ threadId: 'h1:grp-1', name: 'Team', hasWorkflow: true, memberCount: 3 }],
    });

    const list = mapAdminReceiptsFromWire('h1', [{ id: 'r1', status: 'unknown_status' }, { summary: 'drop' }]);
    expect(list).toHaveLength(1);
    expect(list?.[0].status).toBe('applied');
    expect(list?.[0].auditId).toBe('r1');
  });
});
