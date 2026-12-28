import { describe, expect, it } from 'vitest';
import {
  buildClearedThreadMemory,
  makeDefaultContextHealth,
  mapRelayCheckpointFromWire,
  mapRelayMetaFromWire,
  mapRelayPreviewFromWire,
  mapRelayReceiptFromWire,
  mapWorkflowFromWire,
  mapWorkflowMetaFromWire,
  mapWireSkill,
  mergeContextHealth,
  mergeSkills,
} from '@/stores/slices/wireMappers';
import { mapAdminPlanPreviewFromWire, mapAdminReceiptFromWire } from '@/stores/slices/adminMappers';
import type { Skill, ThreadMemoryState } from '@/types/musedesk';

describe('wireMappers & adminMappers', () => {
  it('maps wire skills and enforces official readonly flag', () => {
    expect(mapWireSkill(null)).toBeNull();
    expect(mapWireSkill({ name: '   ' })).toBeNull();

    const official = mapWireSkill({
      name: 'market-research',
      displayName: '竞品调研',
      source: 'official',
      readonly: false,
      mountedEngines: ['claude', ' ', 'codex'],
    });
    expect(official).toMatchObject({
      name: 'market-research',
      displayName: '竞品调研',
      source: 'official',
      readonly: true,
      enabled: true,
      mountedEngines: ['claude', 'codex'],
    });

    const disabledPrivate = mapWireSkill({
      name: 'custom-script',
      source: 'private',
      enabled: false,
    });
    expect(disabledPrivate?.enabled).toBe(false);
    expect(disabledPrivate?.readonly).toBe(false);
  });

  it('merges skills with host authority and official -> agent -> private tier ordering', () => {
    const cloud: Skill[] = [
      { name: 'z-private', description: 'cloud private', source: 'private', readonly: false, enabled: true },
      { name: 'a-official', description: 'cloud old', source: 'official', readonly: true, enabled: true },
      { name: 'b-agent', description: 'agent skill', source: 'agent', readonly: false, enabled: true },
    ];
    const hostLocal: Skill[] = [
      { name: 'a-official', description: 'host fresh', source: 'official', readonly: true, enabled: false },
      { name: 'z-private', description: 'host override', source: 'private', readonly: false, enabled: true },
    ];

    const merged = mergeSkills(cloud, hostLocal);
    expect(merged.map((s) => `${s.source}:${s.name}`)).toEqual([
      'official:a-official',
      'agent:b-agent',
      'private:z-private',
    ]);
    expect(merged[0].description).toBe('host fresh');
    expect(merged[0].enabled).toBe(false);
    expect(merged[2].description).toBe('host override');
  });

  it('merges context health preserving non-zero thresholds and clears thread memory keeping locked items', () => {
    const prev = { ...makeDefaultContextHealth('dm-1'), softThreshold: 65, hardThreshold: 80, usedPercent: 50 };
    const merged = mergeContextHealth('dm-1', prev, { usedPercent: 72, softThreshold: 0, hardThreshold: -1 });
    expect(merged.usedPercent).toBe(72);
    expect(merged.softThreshold).toBe(65);
    expect(merged.hardThreshold).toBe(80);

    const prevMem: ThreadMemoryState = {
      threadId: 'dm-1',
      items: [
        {
          id: 'm1',
          threadId: 'dm-1',
          slot: 'constraint',
          content: 'Must isolate workspace',
          source: 'user_locked',
          locked: true,
          stale: false,
          status: 'active',
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'm2',
          threadId: 'dm-1',
          slot: 'fact',
          content: 'Temporary note',
          source: 'auto_extracted',
          locked: false,
          stale: false,
          status: 'active',
          createdAt: 2,
          updatedAt: 2,
        },
      ],
      epochs: [
        {
          id: 'ep1',
          threadId: 'dm-1',
          engine: 'claude',
          epochNum: 1,
          reason: 'manual',
          contextPercent: 70,
          carriedCount: 1,
          summaryText: 'Prev',
          createdAt: 1,
        },
      ],
      health: prev,
    };
    const cleared = buildClearedThreadMemory('dm-1', prevMem);
    expect(cleared.items).toHaveLength(1);
    expect(cleared.items[0].id).toBe('m1');
    expect(cleared.health.lockedCount).toBe(1);
    expect(cleared.health.totalMemoryCount).toBe(1);
    expect(cleared.health.softThreshold).toBe(65);
    expect(cleared.epochs).toHaveLength(1);
  });

  it('maps relay meta, receipts, previews, and paused checkpoints with host scoping', () => {
    const meta = mapRelayMetaFromWire('h1', {
      fromAgentId: 'a1',
      fromAgentName: 'PM',
      fromThreadId: 'dm-a1',
      mode: 'handoff',
      hopCount: 2,
      correlationId: 'corr-1',
      artifactPaths: ['/tmp/spec.md', ''],
    });
    expect(meta).toEqual({
      fromAgentId: 'h1:a1',
      fromAgentName: 'PM',
      fromThreadId: 'h1:dm-a1',
      mode: 'handoff',
      hopCount: 2,
      correlationId: 'corr-1',
      artifactPaths: ['/tmp/spec.md'],
    });

    const receipt = mapRelayReceiptFromWire('h1', {
      id: 'r1',
      targetThreadId: 'g-1',
      targetName: 'Dev Group',
      targetType: 'group',
      mode: 'notify',
      summary: 'Synced',
      artifactCount: 2,
      mentionNames: ['Alice'],
    });
    expect(receipt?.targetThreadId).toBe('h1:g-1');
    expect(receipt?.targetType).toBe('group');
    expect(receipt?.artifactCount).toBe(2);

    const preview = mapRelayPreviewFromWire('h1', {
      targetThreadId: 'dm-a2',
      targetName: 'Reviewer',
      crossWorkspace: true,
      targetWorkspaceName: 'Cloud',
      summary: 'Please review',
      senderReadonly: true,
    });
    expect(preview?.targetThreadId).toBe('h1:dm-a2');
    expect(preview?.crossWorkspace).toBe(true);
    expect(preview?.senderReadonly).toBe(true);

    expect(mapRelayCheckpointFromWire(null)).toBeNull();
    expect(mapRelayCheckpointFromWire({ status: 'running' })).toBeNull();
    const paused = mapRelayCheckpointFromWire({
      status: 'paused',
      roundLimit: 8,
      executedTurns: 8,
      nextContinueBonus: 6,
      pendingAgentNames: ['QA'],
      summaryItems: [{ agentId: 'a1', agentName: 'PM', excerpt: 'Done' }],
    });
    expect(paused).toMatchObject({
      status: 'paused',
      roundLimit: 8,
      executedTurns: 8,
      nextContinueBonus: 6,
      pendingAgentNames: ['QA'],
    });
  });

  it('maps workflow state, workflow metadata, and platform admin plans/receipts', () => {
    expect(mapWorkflowMetaFromWire({ kind: 'unknown' })).toBeUndefined();
    expect(
      mapWorkflowMetaFromWire({ kind: 'deliverable', stepId: 's1', stepIndex: 0, stepTitle: 'Spec', runRound: 2 }),
    ).toMatchObject({ kind: 'deliverable', stepId: 's1', runRound: 2 });

    const wf = mapWorkflowFromWire('h1', {
      templateId: 'feature-dev',
      gateMode: 'auto',
      status: 'waiting_approval',
      currentStepIndex: 1,
      steps: [
        {
          stepId: 's1',
          title: 'PRD',
          agentId: 'a1',
          status: 'done',
          deliverables: [{ id: 'd1', agentId: 'a1', title: 'PRD Doc', summary: 'ok', content: 'body' }],
        },
      ],
    });
    expect(wf?.gateMode).toBe('auto');
    expect(wf?.steps[0].agentId).toBe('h1:a1');
    expect(wf?.steps[0].deliverables[0].agentId).toBe('h1:a1');

    const plan = mapAdminPlanPreviewFromWire({
      summary: 'Create squad',
      createAgents: [{ name: 'Coder', role: 'Dev', permissionMode: 'ask', workspaceName: 'App' }],
      createGroups: [{ name: 'Squad', hasWorkflow: true, members: [{ name: 'Coder', isNew: true, isLead: true }] }],
    });
    expect(plan?.createAgents?.[0].permissionMode).toBe('ask');
    expect(plan?.createGroups?.[0].members[0].isLead).toBe(true);

    const rcpt = mapAdminReceiptFromWire('h1', {
      id: 'ar1',
      auditId: 'aud1',
      summary: 'Created 1 agent',
      status: 'applied',
      createdAgents: [{ agentId: 'a9', threadId: 'dm-a9', name: 'Coder', role: 'Dev' }],
      createdGroups: [{ threadId: 'g-9', name: 'Squad', hasWorkflow: true, memberCount: 2 }],
    });
    expect(rcpt?.createdAgents?.[0].agentId).toBe('h1:a9');
    expect(rcpt?.createdAgents?.[0].threadId).toBe('h1:dm-a9');
    expect(rcpt?.createdGroups?.[0].threadId).toBe('h1:g-9');

    // P0-1 regression: wire mapper MUST preserve updateGroups, deleteAgents, and deleteGroups even with empty creates.
    const delOnlyPlan = mapAdminPlanPreviewFromWire({
      summary: '清理过期成员',
      updateGroups: [
        {
          groupId: 'g_dev',
          name: '研发群',
          workspaceName: 'MuseDesk',
          addMemberNames: ['测试'],
          removeMemberNames: ['旧成员'],
          leadAgentName: '架构师',
        },
      ],
      deleteAgents: [
        {
          id: 'a_old',
          name: '旧研发',
          workspaceId: 'ws_md',
          workspaceLabel: 'MuseDesk',
          messageCount: 42,
          memoryCount: 7,
          ageMinutes: 120,
        },
      ],
      deleteGroups: [
        {
          id: 'g_old',
          name: '废弃群',
          workspaceId: '__general__',
          workspaceLabel: '通用空间',
          messageCount: 15,
          memoryCount: 2,
          ageMinutes: 90,
        },
      ],
    });
    expect(delOnlyPlan?.updateGroups?.[0]).toMatchObject({
      groupId: 'g_dev',
      name: '研发群',
      addMemberNames: ['测试'],
      removeMemberNames: ['旧成员'],
      leadAgentName: '架构师',
    });
    expect(delOnlyPlan?.deleteAgents?.[0]).toMatchObject({
      id: 'a_old',
      name: '旧研发',
      workspaceLabel: 'MuseDesk',
      messageCount: 42,
      memoryCount: 7,
      ageMinutes: 120,
    });
    expect(delOnlyPlan?.deleteGroups?.[0]).toMatchObject({
      id: 'g_old',
      name: '废弃群',
      messageCount: 15,
      memoryCount: 2,
    });
  });
});
