import { describe, expect, it } from 'vitest';
import {
  buildApproveDraftPayload,
  clientGlobalSanitizePreviewWarnings,
  isDraftsStateForWorkspace,
  parseEvolutionDraftActionResult,
  parseEvolutionDraftsPayload,
  partitionEvolutionDrafts,
  resolveDraftSourceLabel,
  resolveDraftStatusBadge,
} from './evolutionDraftsLogic';

describe('evolutionDraftsLogic (pure Node)', () => {
  it('parses drafts list and action results safely while rejecting malformed inputs', () => {
    expect(parseEvolutionDraftsPayload(null)).toBeNull();
    expect(parseEvolutionDraftsPayload({ workspaceId: '  ' })).toBeNull();
    expect(parseEvolutionDraftActionResult({ ok: true, workspaceId: 'ws_a' })).toBeNull();

    const state = parseEvolutionDraftsPayload({
      workspaceId: 'ws_alpha',
      pendingCount: 1,
      maxPending: 5,
      drafts: [
        {
          id: 'ed_1', workspaceId: 'ws_alpha', fingerprint: 'abc123', sourceKind: 'workflow_reject',
          hitCount: 3, status: 'pending', title: '严禁跳过空间隔离校验', slug: 'guard-ws-scope',
          targetKind: 'skill', targetScope: 'workspace', triggerCond: '写遥测时', rootCause: '传错 wsID',
          correctAction: '传 runScope', verifyCmd: 'go test -race ./...', appliedPath: '',
          appliedAt: 0, createdAt: 100, updatedAt: 200,
        },
        {
          id: 'ed_2', workspaceId: 'ws_alpha', fingerprint: 'def456', sourceKind: 'owner_correction',
          hitCount: 2, status: 'approved', title: '旧规则', slug: 'old-rule',
          targetKind: 'agents_rule', targetScope: 'workspace', triggerCond: 'T', rootCause: 'R',
          correctAction: 'A', verifyCmd: '', appliedPath: '/ws/AGENTS.md', appliedAt: 300, createdAt: 100, updatedAt: 300,
        },
      ],
    });
    expect(state?.pendingCount).toBe(1);
    expect(state?.maxPending).toBe(5);
    expect(state?.drafts).toHaveLength(2);
    const { pending, history } = partitionEvolutionDrafts(state!.drafts);
    expect(pending.map((d) => d.id)).toEqual(['ed_1']);
    expect(history.map((d) => d.id)).toEqual(['ed_2']);

    const actionRes = parseEvolutionDraftActionResult({
      ok: true, action: 'record', workspaceId: 'ws_alpha', hitCount: 2, thresholdReached: true,
    });
    expect(actionRes).toMatchObject({ ok: true, action: 'record', hitCount: 2, thresholdReached: true });
  });

  it('strictly filters drafts state frames by active workspaceId', () => {
    const state = parseEvolutionDraftsPayload({ workspaceId: 'ws_alpha', drafts: [] });
    expect(isDraftsStateForWorkspace(state, 'ws_alpha')).toBe(true);
    expect(isDraftsStateForWorkspace(state, 'ws_beta')).toBe(false);
    expect(isDraftsStateForWorkspace(null, 'ws_alpha')).toBe(false);

    const general = parseEvolutionDraftsPayload({ workspaceId: 'ws_general', drafts: [] });
    expect(isDraftsStateForWorkspace(general, '')).toBe(true);
  });

  it('detects paths, secrets, internal hosts, and workspace names in global sanitize preview', () => {
    const dirty = clientGlobalSanitizePreviewWarnings(
      {
        title: '星海增长空间排查指南',
        triggerCond: '在 /Users/alice/repo 发布到 fe5 与 192.168.1.9 时',
        rootCause: '使用了 Bearer secret_token_123456',
        correctAction: '改用通用环境变量',
        verifyCmd: 'make check',
      },
      '星海增长空间',
    );
    expect(dirty).toHaveLength(4);

    const clean = clientGlobalSanitizePreviewWarnings(
      {
        title: '状态切片重构前核对纯 Node 单测',
        triggerCond: '拆分前端状态模块时',
        rootCause: '未校验响应空间 ID',
        correctAction: '通过纯函数过滤非当前空间帧',
        verifyCmd: 'npm run test',
      },
      '星海增长空间',
    );
    expect(clean).toEqual([]);
  });

  it('resolves status/source labels and builds workspace vs global approve payloads accurately', () => {
    expect(resolveDraftStatusBadge('pending').label).toBe('待确认');
    expect(resolveDraftStatusBadge('approved').label).toBe('已转正');
    expect(resolveDraftStatusBadge('rolled_back').label).toBe('已回滚');
    expect(resolveDraftStatusBadge('dismissed').label).toBe('已忽略');
    expect(resolveDraftSourceLabel('workflow_reject')).toBe('CR/QA 打回');
    expect(resolveDraftSourceLabel('recurring_fault')).toBe('反复故障');
    expect(resolveDraftSourceLabel('owner_correction')).toBe('Owner 纠偏');

    expect(buildApproveDraftPayload({ workspaceId: 'ws_a', draftId: 'ed_1', preset: 'workspace_agents_rule', confirmGlobalSanitized: true })).toEqual({
      workspaceId: 'ws_a', draftId: 'ed_1', targetKind: 'agents_rule', targetScope: 'workspace', confirmGlobalSanitized: false,
    });
    expect(buildApproveDraftPayload({ workspaceId: 'ws_a', draftId: 'ed_1', preset: 'global_skill', slug: 'clean-rule', confirmGlobalSanitized: true })).toEqual({
      workspaceId: 'ws_a', draftId: 'ed_1', targetKind: 'skill', targetScope: 'global', slug: 'clean-rule', confirmGlobalSanitized: true,
    });
  });
});
