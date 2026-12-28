import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Agent, Host, MemoryItem, Thread } from '@/types/musedesk';
import {
  buildSanitizedTeamBundle,
  parseAndValidateTeamBundle,
  redactBundleSecrets,
  scanBundleSecrets,
} from './teamBundleSchema';
import { shouldResetTeamBundleState, TeamBundleModal } from './TeamBundleModal';
import { QUICK_WORKSPACE_RULE_TEMPLATES, WorkspaceRulesModal } from './WorkspaceRulesModal';

function makeFixtureAgent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: 'a_secret_1',
    rawId: 'a_secret_1',
    hostId: 'h_private_mac',
    name: '主笔架构师',
    role: '系统架构师',
    engine: 'Claude',
    workspace: '/Users/alice/secret/project',
    grad: 2,
    status: 'idle',
    permissionMode: 'auto',
    isPlatformAdmin: true,
    trustedRelayTargets: ['g_private_999'],
    profile: {
      summary: '用 sk-live-secret999999 调试 /Users/alice/secret/config.env 并联系 alice@corp.io',
      instructions: '先给结论再给细节',
      strengths: ['架构拆解'],
      boundSkills: ['prd-spec-writer', '../etc/passwd', '/Users/alice/evil'],
      skillRefs: [{ id: 'local-secret', source: 'private' }],
      presetId: 'architect',
    },
    ...overrides,
  };
}

function makeFixtureHost(): Host {
  return {
    id: 'h_1',
    name: 'Test Mac',
    kind: 'mac',
    os: 'macOS',
    arch: 'arm64',
    status: 'online',
    engines: {
      Claude: { installed: true, logged: true, account: 'alice' },
      Codex: { installed: false, logged: false, account: '' },
      Antigravity: { installed: false, logged: false, account: '' },
    },
    usage: {},
  };
}

describe('US-03P1 sanitized team bundle schema & secret scanner (AC-2)', () => {
  it('structurally strips all sensitive host/path/admin/skillRefs/chat fields and excludes rules by default', () => {
    const a1 = makeFixtureAgent({ id: 'a_1', name: '主笔' });
    const a2 = makeFixtureAgent({ id: 'a_2', name: '审稿', isPlatformAdmin: false, profile: { summary: '严格挑刺' } });
    const grp: Thread = {
      id: 'g_1',
      rawId: 'g_1',
      hostId: 'h_private_mac',
      type: 'group',
      name: '内容流水线',
      agentId: '',
      members: ['a_1', 'a_2'],
      lead: 'a_1',
      workspace: '/Users/alice/secret/project',
      workspaceId: 'ws_secret',
      writer: null,
      typing: [],
      messages: [{ id: 'm_1', from: 'user', text: 'PRIVATE_CHAT_HISTORY_MUST_NOT_LEAK', ts: 1 }],
      changes: 0,
      workflow: {
        status: 'idle',
        gateMode: 'checkpoint',
        maxBounces: 2,
        currentStepIndex: 0,
        activeRound: 0,
        updatedAt: 1,
        steps: [
          { stepId: 's1', title: '起草', agentId: 'a_1', isReviewStep: false, bounceCount: 0, deliverables: [], status: 'pending' },
          { stepId: 's2', title: '评审', agentId: 'a_2', isReviewStep: true, rejectTargetStepIndex: 0, bounceCount: 0, deliverables: [], status: 'pending' },
        ],
      },
    };
    const rules: MemoryItem[] = [
      { id: 'r1', threadId: 'ws-style-ws_1', slot: 'constraint', content: '结论先行', source: 'user_workspace_rule', locked: true, stale: false, status: 'active', createdAt: 1, updatedAt: 1 },
    ];

    const bundle = buildSanitizedTeamBundle({ bundleName: '效率班底', agents: [a1, a2], groups: [grp], workspaceRules: rules });
    const jsonStr = JSON.stringify(bundle);
    expect(bundle.workspaceRules).toBeUndefined();
    expect(jsonStr).not.toContain('h_private_mac');
    expect(jsonStr).not.toContain('isPlatformAdmin');
    expect(jsonStr).not.toContain('trustedRelayTargets');
    expect(jsonStr).not.toContain('skillRefs');
    expect(jsonStr).not.toContain('PRIVATE_CHAT_HISTORY_MUST_NOT_LEAK');
    expect(jsonStr).not.toContain('../etc/passwd');
    expect(bundle.agents[0].profile?.boundSkills).toEqual(['prd-spec-writer']);
    expect(bundle.groups[0].workflow?.steps.map((s) => s.memberRef)).toEqual(['member_1', 'member_2']);

    // Opt-in includeRules includes only { content, locked }
    const withRules = buildSanitizedTeamBundle({ bundleName: '带规矩班底', agents: [a1, a2], groups: [grp], workspaceRules: rules, includeRules: true });
    expect(withRules.workspaceRules).toEqual([{ content: '结论先行', locked: true }]);
  });

  it('detects secrets/emails/local paths in free text and redacts them cleanly', () => {
    const bundle = buildSanitizedTeamBundle({ bundleName: '测试扫描', agents: [makeFixtureAgent()], groups: [] });
    const findings = scanBundleSecrets(bundle);
    expect(findings.some((f) => f.kind === 'api_key')).toBe(true);
    expect(findings.some((f) => f.kind === 'local_path')).toBe(true);
    expect(findings.some((f) => f.kind === 'email')).toBe(true);

    const redacted = redactBundleSecrets(bundle);
    expect(scanBundleSecrets(redacted)).toHaveLength(0);
    expect(JSON.stringify(redacted)).toContain('[REDACTED]');
    expect(JSON.stringify(redacted)).not.toContain('sk-live-secret999999');
  });

  it('validates good JSON and rejects broken refs or oversized (>256KB) bundles', () => {
    const valid = buildSanitizedTeamBundle({ bundleName: '好班底', agents: [makeFixtureAgent({ id: 'a1' })], groups: [] });
    const okRes = parseAndValidateTeamBundle(JSON.stringify(valid));
    expect(okRes.ok).toBe(true);

    const badRef = parseAndValidateTeamBundle(
      JSON.stringify({
        schemaVersion: 1,
        kind: 'musedesk.team_bundle',
        bundleName: '断链包',
        agents: [{ localRef: 'm1', name: '甲', role: 'Dev' }],
        groups: [{ name: '群', memberRefs: ['m1', 'ghost'], leadRef: 'm1' }],
      }),
    );
    expect(badRef.ok).toBe(false);

    const huge = parseAndValidateTeamBundle('x'.repeat(260 * 1024));
    expect(huge.ok).toBe(false);
  });
});

describe('US-03P1 WorkspaceRulesModal & TeamBundleModal SSR rendering (AC-3)', () => {
  it('renders WorkspaceRulesModal with 4 quick templates, active & archived rule items', () => {
    const items: MemoryItem[] = [
      { id: 'r_act', threadId: 'ws-style-ws_1', slot: 'constraint', content: '永远先给结论', source: 'user_workspace_rule', locked: true, stale: false, status: 'active', createdAt: 1, updatedAt: 1 },
      { id: 'r_arc', threadId: 'ws-style-ws_1', slot: 'constraint', content: '旧规矩已停用', source: 'user_workspace_rule', locked: true, stale: false, status: 'archived', createdAt: 1, updatedAt: 1 },
    ];
    const html = renderToStaticMarkup(
      <WorkspaceRulesModal open={true} onClose={() => {}} hostOnline={true} workspaceId="ws_1" workspaceName="项目空间" initialItems={items} />,
    );
    expect(QUICK_WORKSPACE_RULE_TEMPLATES).toHaveLength(4);
    expect(html).toContain('data-testid="rule-template-0"');
    expect(html).toContain('data-testid="rule-template-3"');
    expect(html).toContain('永远先给结论');
    expect(html).toContain('旧规矩已停用');
    expect(html).toContain('data-testid="workspace-rules-archived-list"');
  });

  it('renders TeamBundleModal export secret warning & import preview with submit lock', () => {
    const host = makeFixtureHost();
    const agent = makeFixtureAgent({ id: 'a1' });
    const exportHtml = renderToStaticMarkup(
      <TeamBundleModal open={true} onClose={() => {}} host={host} hostOnline={true} workspaceId="ws_1" workspaceName="空间A" agents={[agent]} groups={[]} initialTab="export" />,
    );
    expect(exportHtml).toContain('data-testid="bundle-secret-warning"');
    expect(exportHtml).toContain('data-testid="bundle-redact-btn"');
    expect(exportHtml).toContain('data-testid="bundle-copy-btn"');

    const bundle = redactBundleSecrets(buildSanitizedTeamBundle({ bundleName: '精锐小队', agents: [agent], groups: [] }));
    const importHtml = renderToStaticMarkup(
      <TeamBundleModal open={true} onClose={() => {}} host={host} hostOnline={true} workspaceId="ws_1" workspaceName="空间A" agents={[]} groups={[]} initialTab="import" initialImportJson={JSON.stringify(bundle)} />,
    );
    expect(importHtml).toContain('data-testid="bundle-import-preview"');
    expect(importHtml).toContain('精锐小队');
    expect(importHtml).toContain('data-testid="bundle-import-submit-btn"');
  });

  it('never resets redaction/form/import state on open modal re-renders with same workspaceId (P1-1 regression)', () => {
    // Opening modal initializes state
    expect(shouldResetTeamBundleState(false, true, null, 'ws_1')).toBe(true);
    // Background stream / host.sync updating agents/groups refs while open in same workspace MUST NOT reset
    expect(shouldResetTeamBundleState(true, true, 'ws_1', 'ws_1')).toBe(false);
    // Switching workspace while open MUST reset so stale workspace rules/selection never bleed
    expect(shouldResetTeamBundleState(true, true, 'ws_1', 'ws_2')).toBe(true);
    // Closing modal does not reset while closed
    expect(shouldResetTeamBundleState(true, false, 'ws_1', 'ws_1')).toBe(false);
  });
});
