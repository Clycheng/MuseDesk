import type { ShowcaseTabId } from '@/components/landing/showcaseData';
import type { Agent, Host, Thread } from '@/types/musedesk';
import type { DemoScenarioSeed } from './demoScenarioData';

function makeEnDm(agentId: string, workspace: string, messages: Thread['messages']): Thread {
  return {
    id: `dm-${agentId}`,
    rawId: `dm-${agentId}`,
    hostId: 'demo-h1',
    type: 'dm',
    name: '',
    agentId,
    members: [],
    lead: '',
    workspace,
    changes: 0,
    writer: null,
    typing: [],
    messages,
  };
}

export function getEnglishDemoScenarioSeed(scenario: ShowcaseTabId, host: Host): DemoScenarioSeed {
  if (scenario === 'business') {
    const ws = '~/workspaces/launch-copy';
    const agents: Agent[] = [
      { id: 'a1', rawId: 'a1', hostId: 'demo-h1', name: 'Market Researcher', role: 'Pricing & Positioning', engine: 'Claude', grad: 0, workspace: ws, status: 'idle' },
      { id: 'a2', rawId: 'a2', hostId: 'demo-h1', name: 'Sharp Editor', role: 'Copy Critique & Rewrite', engine: 'Antigravity', grad: 1, workspace: ws, status: 'waiting' },
      { id: 'a3', rawId: 'a3', hostId: 'demo-h1', name: 'Launch Ops', role: 'Distribution & Packaging', engine: 'Codex', grad: 2, workspace: ws, status: 'idle' },
    ];

    const threads: Thread[] = [
      {
        id: 'g1',
        rawId: 'g1',
        hostId: 'demo-h1',
        type: 'group',
        name: 'Business & Content Team',
        agentId: '',
        members: ['a1', 'a2', 'a3'],
        lead: 'a1',
        workspace: ws,
        changes: 3,
        writer: 'a2',
        typing: [],
        messages: [
          {
            id: 'm1',
            from: 'user',
            text: 'Compare 5 competing developer tools, lock a clear pricing angle, and draft a plain-English launch post.',
          },
          {
            id: 'm2',
            from: 'a1',
            steps: 'Reviewed 5 comparable offers and pricing tiers',
            text: 'Done — local-first licensing with honest iOS disclosure stands out most. Handing the brief to @Sharp Editor to cut hype and tighten the hook.',
          },
          {
            id: 'm3',
            from: 'system',
            text: 'Sharp Editor took over copy review while other agents stay read-only',
          },
          {
            id: 'm4',
            from: 'a2',
            steps: 'Flagged 2 generic slogans and tightened copy',
            text: 'Cut the filler and rewrote the opening around concrete local workflows. Ready to lock the final version?',
            approval: { cmd: 'Publish final launch post to workspace deliverables', done: false },
          },
        ],
      },
      makeEnDm('a1', ws, [
        { id: 'd1', from: 'user', text: 'Summarize the 5 competitors into a one-page pricing matrix.' },
        { id: 'd2', from: 'a1', steps: 'Used skill market-research', text: 'Organized by local storage, multi-engine handoff, and pricing transparency.' },
      ]),
      makeEnDm('a2', ws, [
        { id: 'd3', from: 'user', text: 'Strip every buzzword from the landing hero and keep it concrete.' },
        { id: 'd4', from: 'a2', steps: 'Used skill plain-tone-polish', text: 'Removed 6 vague claims and replaced them with verifiable facts and commands.' },
      ]),
      makeEnDm('a3', ws, [
        { id: 'd5', from: 'a3', text: 'Hi, I am Launch Ops. Once approved, I will format the Product Hunt, X, and changelog variants.' },
      ]),
    ];

    return {
      host,
      agents,
      threads,
      skills: [
        { name: 'market-research', description: 'Structured pricing and competitor teardown', enabled: true },
        { name: 'editorial-critique', description: 'Cut filler and sharpen claims into plain English', enabled: true },
        { name: 'plain-tone-polish', description: 'Human voice editing with zero marketing hype', enabled: true },
      ],
      diff: {
        branch: 'launch-copy (Isolated Local Space)',
        changedFiles: ['pricing-matrix.md', 'launch-post.md', 'hero-copy.md'],
        diffText:
          '@@ launch-post.md\n- Supercharge your AI synergy with an all-in-one cloud platform!\n+ [Final] One local workspace for Claude Code & Codex. Switch mid-task on 5-hour limits, keep work and personal repos in separate local SQLite DBs, and approve diffs from your phone.', // copy-lint-allow: anti-slop demo before/after example
      },
      approvalMeta: {
        title: 'Sign-off required',
        approveLabel: 'Approve & Finalize',
        rejectLabel: 'Revise again',
        approvedSteps: 'Final copy saved to isolated workspace',
        approvedText:
          '[Final] One local workspace for Claude Code & Codex — switch mid-task on 5-hour limits, keep work and personal accounts in separate local SQLite DBs, and approve diffs from mobile.',
        rejectedText: 'Returned to draft — let me know which angle or constraint to adjust.',
      },
    };
  }

  const ws = '~/work-repos/payments-api';
  const agents: Agent[] = [
    { id: 'a1', rawId: 'a1', hostId: 'demo-h1', name: 'Claude Lead', role: 'Backend & Auth', engine: 'Claude', grad: 0, workspace: ws, status: 'idle' },
    { id: 'a2', rawId: 'a2', hostId: 'demo-h1', name: 'Codex Reviewer', role: 'Migrations & Tests', engine: 'Codex', grad: 1, workspace: ws, status: 'waiting' },
    { id: 'a3', rawId: 'a3', hostId: 'demo-h1', name: 'QA Verifier', role: 'Regression & Diff Audit', engine: 'Antigravity', grad: 2, workspace: ws, status: 'idle' },
  ];

  const threads: Thread[] = [
    {
      id: 'g1',
      rawId: 'g1',
      hostId: 'demo-h1',
      type: 'group',
      name: 'Engineering Delivery Squad',
      agentId: '',
      members: ['a1', 'a2', 'a3'],
      lead: 'a1',
      workspace: ws,
      changes: 3,
      writer: 'a2',
      typing: [],
      messages: [
        {
          id: 'm1',
          from: 'user',
          text: 'Add refresh-token rotation in the Work repo (isolated SQLite DB) and pause for my mobile Diff approval before running the migration.',
        },
        {
          id: 'm2',
          from: 'a1',
          steps: 'Updated auth handler · Hit 5-hour Claude rate limit',
          text: 'Finished refresh-token rotation in src/auth/refresh.ts, then hit my 5-hour Claude rate limit. Handing full local thread context to @Codex Reviewer to finish the migration and tests.',
        },
        {
          id: 'm3',
          from: 'system',
          text: 'Switched writer from Claude to Codex mid-thread · Work DB isolated from Personal',
        },
        {
          id: 'm4',
          from: 'a2',
          steps: 'Wrote 014_refresh_tokens.sql & 18 unit tests',
          text: 'Picked up right where Claude left off. Migration + 18 regression checks are ready in the red/green diff drawer — approve to run on staging?',
          approval: { cmd: 'Apply 014_refresh_tokens.sql and run 18 regression checks', done: false },
        },
      ],
    },
    makeEnDm('a1', ws, [
      { id: 'd1', from: 'user', text: 'Confirm my work git identity is isolated from my personal repo.' },
      { id: 'd2', from: 'a1', steps: 'Checked local SQLite & git config', text: 'Verified: Work space uses its own SQLite DB, CLAUDE_CONFIG_DIR, and work git author with zero cross-reads.' },
    ]),
    makeEnDm('a2', ws, [
      { id: 'd3', from: 'user', text: 'Did you get the full context after Claude hit the 5-hour limit?' },
      { id: 'd4', from: 'a2', text: 'Yes — loaded the local transcript and diff directly from disk with zero manual copy-paste.' },
    ]),
    makeEnDm('a3', ws, [
      { id: 'd5', from: 'a3', text: 'Hi, I am QA Verifier. Once you tap Approve on mobile, I will run the full local test suite and verify the diff.' },
    ]),
  ];

  return {
    host,
    agents,
    threads,
    skills: [
      { name: 'code-review-guard', description: 'Security, concurrency, and boundary audit before merge', enabled: true },
      { name: 'rate-limit-handoff', description: 'Preserve local context when switching Claude Code to Codex', enabled: true },
      { name: 'workspace-isolation', description: 'Enforce separate local SQLite DBs for Work vs Personal', enabled: true },
    ],
    diff: {
      branch: 'work-payments-api (Isolated SQLite DB)',
      changedFiles: ['src/auth/refresh.ts', 'migrations/014_refresh_tokens.sql', 'tests/refresh.test.ts'],
      diffText:
        '@@ src/auth/refresh.ts\n- return issueStaticToken(session.userId);\n+ return rotateRefreshToken(session.userId, { revokePrevious: true, ttlHours: 168 });\n@@ migrations/014_refresh_tokens.sql\n+ CREATE INDEX idx_refresh_tokens_family ON refresh_tokens(family_id, revoked_at);',
    },
    approvalMeta: {
      title: 'Mobile Diff Approval',
      approveLabel: 'Approve & Apply',
      rejectLabel: 'Reject',
      approvedSteps: 'Applied staging migration & passed 18 regression checks',
      approvedText: '[Final] Migration applied and all 18 regression checks passed. @QA Verifier ready for final sign-off.',
      rejectedText: 'Cancelled the migration — working tree remains untouched.',
    },
  };
}
