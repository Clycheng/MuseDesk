import { describe, expect, it } from 'vitest';
import type { Agent, MemoryItem, Thread } from '@/types/musedesk';
import {
  buildSanitizedTeamBundle,
  MAX_BUNDLE_AGENTS,
  MAX_BUNDLE_RULES,
  redactBundleSecrets,
  scanBundleSecrets,
  type TeamBundle,
} from './teamBundleSchema';

describe('teamBundleSecrets & buildSanitizedTeamBundle (pure Node)', () => {
  it('scans all 6 secret patterns, truncates long samples, and redacts deeply without mutating original', () => {
    const longSk = 'sk-1234567890abcdefghijklmnop';
    const awsKey = 'AKIA1234567890ABCDEF';
    const ghpTok = 'ghp_1234567890abcd';
    const bundle: TeamBundle = {
      schemaVersion: 1,
      kind: 'musedesk.team_bundle',
      bundleName: `Team ${longSk}`,
      description: `AWS ${awsKey} and token ${ghpTok}`,
      exportedAt: '2026-12-30T00:00:00Z',
      agents: [
        {
          localRef: 'member_1',
          name: 'Dev',
          role: 'Engineer',
          permissionMode: 'ask',
          profile: {
            summary: 'Auth: Bearer super_secret_token_99',
            instructions: 'Contact ops@example.com at /Users/alice/secret/repo',
            strengths: ['C:\\Users\\bob\\work'],
            examplePrompts: ['Check /home/dev/private'],
          },
        },
      ],
      groups: [{ name: 'Squad', memberRefs: ['member_1'], workflow: { gateMode: 'checkpoint', steps: [{ title: 'Email a@b.co', memberRef: 'member_1' }] } }],
      workspaceRules: [{ content: 'Never share /Users/root/.ssh', locked: true }],
    };

    const findings = scanBundleSecrets(bundle);
    const kinds = new Set(findings.map((f) => f.kind));
    expect(kinds).toEqual(new Set(['api_key', 'token', 'email', 'local_path']));
    const skFinding = findings.find((f) => f.field === 'bundleName');
    expect(skFinding?.sample).toBe(`${longSk.slice(0, 12)}…${longSk.slice(-6)}`);

    const redacted = redactBundleSecrets(bundle);
    expect(scanBundleSecrets(redacted)).toEqual([]);
    expect(redacted.bundleName).toBe('Team [REDACTED]');
    expect(redacted.agents[0].profile?.summary).toBe('Auth: [REDACTED]');
    expect(redacted.workspaceRules?.[0].content).toBe('Never share [REDACTED]');
    // Original bundle remains untouched
    expect(bundle.bundleName).toContain(longSk);
  });

  it('filters invalid skill slugs, caps agents/rules, and excludes archived rules in buildSanitizedTeamBundle', () => {
    const agents: Agent[] = Array.from({ length: MAX_BUNDLE_AGENTS + 3 }, (_, i) => ({
      id: `h1:a${i}`,
      rawId: `a${i}`,
      hostId: 'h1',
      name: `Agent ${i}`,
      role: 'Worker',
      engine: 'claude',
      grad: i,
      workspace: '/ws',
      status: 'idle',
      profile: i === 0 ? { boundSkills: ['Valid-Skill', 'bad/path', '../escape', 'valid-skill'] } : undefined,
    }));
    const groups: Thread[] = [
      {
        id: 'h1:g1', rawId: 'g1', hostId: 'h1', type: 'group', name: 'G1', agentId: '',
        members: ['h1:a0', 'h1:a1'], lead: 'h1:a1', workspace: '/ws', changes: 0, writer: null, typing: [], messages: [],
      },
    ];
    const baseRule = { threadId: '', slot: 'constraint' as const, source: 'user_workspace_rule' as const, locked: true, stale: false, createdAt: 1, updatedAt: 1 };
    const rules: MemoryItem[] = [
      { ...baseRule, id: 'r_arch', content: 'Archived', status: 'archived' },
      ...Array.from({ length: MAX_BUNDLE_RULES + 5 }, (_, i) => ({
        ...baseRule, id: `r${i}`, content: `Rule ${i}`, status: 'active' as const,
      })),
    ];

    const out = buildSanitizedTeamBundle({ bundleName: '  ', agents, groups, workspaceRules: rules, includeRules: true });
    expect(out.bundleName).toBe('我的 AI 团队班底');
    expect(out.agents).toHaveLength(MAX_BUNDLE_AGENTS);
    expect(out.agents[0].profile?.boundSkills).toEqual(['valid-skill']);
    expect(out.groups).toHaveLength(1);
    expect(out.groups[0].leadRef).toBe('member_2');
    expect(out.workspaceRules).toHaveLength(MAX_BUNDLE_RULES);
    expect(out.workspaceRules?.[0].content).toBe('Rule 0');
  });
});
