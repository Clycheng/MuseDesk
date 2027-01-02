import { buildDemoDmThreads, makeDemoBaseHost, type DemoScenarioConfig } from './demoTypes';

export function buildEnOpsScenarios(): Record<'night_ops' | 'research_desk' | 'space_isolation', DemoScenarioConfig> {
  const opsAgents = [
    { id: 'a1', rawId: 'a1', hostId: 'demo-h1', name: 'Watch · Owen', role: '24/7 Health Monitor', engine: 'Claude', grad: 0, workspace: '~/ops/order-api (Isolated)', status: 'idle' as const },
    { id: 'a2', rawId: 'a2', hostId: 'demo-h1', name: 'Hotfix · Noah', role: 'Patch & Race Tests', engine: 'Codex', grad: 1, workspace: '~/ops/order-api (Isolated)', status: 'waiting' as const },
    { id: 'a3', rawId: 'a3', hostId: 'demo-h1', name: 'Gate · Ken', role: 'Mobile Approval Guard', engine: 'Antigravity', grad: 3, workspace: '~/ops/order-api (Isolated)', status: 'idle' as const },
  ];
  const researchAgents = [
    { id: 'a1', rawId: 'a1', hostId: 'demo-h1', name: 'Research · Nora', role: 'Market Data & Pricing', engine: 'Claude', grad: 2, workspace: '~/research/q2-launch (Isolated)', status: 'idle' as const },
    { id: 'a2', rawId: 'a2', hostId: 'demo-h1', name: 'Editor · Reid', role: 'No-Fluff Final Edit', engine: 'Codex', grad: 4, workspace: '~/research/q2-launch (Isolated)', status: 'waiting' as const },
    { id: 'a3', rawId: 'a3', hostId: 'demo-h1', name: 'Growth · Mia', role: 'Comparison Matrix', engine: 'Antigravity', grad: 5, workspace: '~/research/q2-launch (Isolated)', status: 'idle' as const },
  ];
  const spaceAgents = [
    { id: 'a1', rawId: 'a1', hostId: 'demo-h1', name: 'Scoped Dev · Eva', role: 'Workspace-Isolated Agent', engine: 'Claude', grad: 1, workspace: '~/work/company-core (Company Space)', status: 'waiting' as const },
    { id: 'a2', rawId: 'a2', hostId: 'demo-h1', name: 'Guard · Ken', role: 'Git Identity & Path Check', engine: 'Codex', grad: 3, workspace: '~/work/company-core (Company Space)', status: 'idle' as const },
  ];

  return {
    night_ops: {
      id: 'night_ops', tabLabel: 'Night Audit + Phone Approval', shortLabel: 'Night Ops', badge: 'Mobile Tap',
      summary: '3:12 AM leak detected & patched -> high-risk approval card sent to phone -> tap Allow',
      host: makeDemoBaseHost('Mac mini · Local Node', 28, 19), agents: opsAgents,
      skills: [{ name: 'proc-guard', description: 'Leak detection and safe restart guards', enabled: true }],
      diff: { branch: 'hotfix/db-conn-release', changedFiles: ['M  internal/db/pool.go (+11/-2)'], diffText: '+  defer rows.Close()' },
      approvalMeta: {
        title: 'Phone Approval · Apply Hotfix & Restart', approveLabel: 'Approve & Apply', rejectLabel: 'Hold Restart',
        approvedSteps: 'Approved from phone · Pool dropped 96% -> 14%', approvedText: '[Final] Hotfix live. DB pool usage dropped from 96% to 14% with zero dropped requests.',
        rejectedText: 'Kept hotfix staged without restarting production.',
      },
      threads: [
        {
          id: 'g1', rawId: 'g1', hostId: 'demo-h1', type: 'group', name: '24/7 Audit & Phone Approval', agentId: '',
          members: ['a1', 'a2', 'a3'], lead: 'a1', workspace: '~/ops/order-api (Isolated)', changes: 1, writer: null, typing: [],
          messages: [
            { id: 'en1', from: 'system', text: '03:12 AM audit: order-api DB connection pool reached 96%' },
            { id: 'en2', from: 'a1', steps: 'Found unclosed rows handle in internal/db/pool.go', text: 'Root cause isolated. Sent minimal fix task to Noah.' },
            { id: 'en3', from: 'a2', steps: 'Race tests green · waiting for phone approval', text: 'Patch ready. Tap approve on your phone to apply and restart safely:', approval: { reqId: 'demo-en-ops-1', cmd: 'Apply hotfix/db-conn-release & reload order-api', done: false } },
          ],
        },
        ...buildDemoDmThreads('demo-h1', '~/ops/order-api (Isolated)', opsAgents, false),
      ],
      quickBranches: [
        { id: 'ops_logs', label: 'Compare pool metrics', userPrompt: 'Show before/after DB pool and P99 latency.', replies: [{ from: 'a1', steps: 'Pulled metric snapshot', text: 'Before: 96/100 conns, 1,420ms P99. After patch: 14/100 conns, 38ms P99.' }] },
        { id: 'ops_rollback', label: 'Prepare instant rollback', userPrompt: 'Stage a 1-command rollback guard.', replies: [{ from: 'a3', steps: 'Pinned previous binary hash', text: 'Rollback guard armed: auto-reverts if error rate exceeds 0.2% within 3 minutes.' }] },
      ],
      freeReplyLeadSteps: 'Checked live metrics and audit logs', freeReplyReviewerSteps: 'Verified approval gate',
      buildFreeReplyLead: (p) => `Checked audit telemetry for "${p}". High-risk actions always pause for your mobile approval.`,
      buildFreeReplyReviewer: (p) => `Guard active: rollback checkpoint attached before executing "${p}".`,
    },

    research_desk: {
      id: 'research_desk', tabLabel: 'Research & No-Fluff Desk', shortLabel: 'Research Desk', badge: 'Sharp Edit',
      summary: 'Competitor fact-check + sharp editor strips AI fluff into a copy-ready brief',
      trackId: 'cta_showcase_tab_a', host: makeDemoBaseHost('My MacBook Pro (Local)', 36, 20), agents: researchAgents,
      skills: [{ name: 'dbs-resonate', description: 'Cut fluff and sharpen audience proof', enabled: true }],
      diff: { branch: 'docs/q2-competitor-brief', changedFiles: ['M  docs/competitor-matrix.md (+74/-19)'], diffText: '+| Data Privacy | Cloud upload | 100% Local SQLite |' },
      approvalMeta: {
        title: 'Editorial Cut Complete · Finalize Copy', approveLabel: 'Approve & Apply', rejectLabel: 'Add Pricing Row',
        approvedSteps: 'Stripped 6 fluff lines · final copy ready', approvedText: '[Final] Skip monthly cloud proxies: run Claude, Codex, DeepSeek, or local Ollama in one local workbench—100% free and 100% on your machine.',
        rejectedText: 'Sent back to Research to add API cost benchmarks.',
      },
      threads: [
        {
          id: 'g1', rawId: 'g1', hostId: 'demo-h1', type: 'group', name: 'Research & Editorial Desk', agentId: '',
          members: ['a1', 'a2', 'a3'], lead: 'a1', workspace: '~/research/q2-launch (Isolated)', changes: 1, writer: null, typing: [],
          messages: [
            { id: 'er1', from: 'user', text: 'Compare 4 AI coding workbenches with zero fluff and draft a crisp launch summary.' },
            { id: 'er2', from: 'a1', steps: 'Verified pricing and local data models', text: '3 cloud suites require $20-$60/mo subscriptions and remote uploads. Local-first BYO-model wins on privacy and zero monthly lock-in.' },
            { id: 'er3', from: 'a2', steps: 'Cut 6 buzzword sentences', text: 'Removed generic hype and kept verifiable facts only. Approve to generate copy-ready output:', approval: { reqId: 'demo-en-res-1', cmd: 'Approve clean comparison brief', done: false } },
          ],
        },
        ...buildDemoDmThreads('demo-h1', '~/research/q2-launch (Isolated)', researchAgents, false),
      ],
      quickBranches: [
        { id: 'res_post', label: 'Turn into short social post', userPrompt: 'Rewrite this finding as a concise 2-sentence social post.', replies: [{ from: 'a3', steps: 'Drafted concise post', text: '[Final] Stopped copy-pasting context across 3 CLI windows. When Claude hits 95%, one click swaps to DeepSeek or local Ollama with all rules intact—100% local and free.' }] },
        { id: 'res_cost', label: 'Add Ollama $0 benchmark', userPrompt: 'Add local Ollama zero-cost benchmark numbers.', replies: [{ from: 'a1', steps: 'Added cost row', text: 'Added benchmark: local Ollama runs offline at $0/turn; DeepSeek API averages ~$0.01 per full 3-agent review.' }] },
      ],
      freeReplyLeadSteps: 'Checked competitor facts and sources', freeReplyReviewerSteps: 'Trimmed empty claims',
      buildFreeReplyLead: (p) => `Compiled verifiable facts for "${p}" with concrete comparisons and zero filler.`,
      buildFreeReplyReviewer: (p) => `Editorial check: tightened "${p}" to concrete claims readers can verify immediately.`,
    },

    space_isolation: {
      id: 'space_isolation', tabLabel: 'Multi-Space Hard Isolation', shortLabel: 'Spaces', badge: 'Zero Cross-Leak',
      summary: 'Toggle Company Space vs Personal Space: isolated SQLite memory, directory, and Git author',
      host: makeDemoBaseHost('My MacBook Pro (Dual Spaces)', 34, 15), agents: spaceAgents,
      skills: [{ name: 'workspace-isolation-guard', description: 'Per-space SQLite DB, directory, and Git author lock', enabled: true }],
      diff: { branch: 'space/isolation-audit', changedFiles: ['M  .musedesk/workspaces.json (+22/-0)'], diffText: '+  "company": { "root": "~/work/company-core", "gitAuthor": "alex@company.com" }' },
      spaces: [
        { id: 'company', name: 'Company Core (Isolated Space)', workspacePath: '~/work/company-core', sqliteDb: '~/.musedesk/spaces/company/node.db', gitAuthor: 'Alex <alex@company.com>', memoryTag: 'Company specs & private APIs only', sampleNote: 'Blocks personal repos & cross-space reads' },
        { id: 'personal', name: 'Personal Side Project (Isolated Space)', workspacePath: '~/side/indie-app', sqliteDb: '~/.musedesk/spaces/personal/node.db', gitAuthor: 'Alex <alex@users.noreply.github.com>', memoryTag: 'Personal OSS notes only', sampleNote: 'Uses personal Git email & local Ollama/DeepSeek' },
      ],
      approvalMeta: {
        title: 'Isolation Audit Passed · Lock Boundaries', approveLabel: 'Approve & Apply', rejectLabel: 'Inspect Git Hooks',
        approvedSteps: 'Locked directory allowlist & Git author hook', approvedText: '[Final] Company and Personal spaces are strictly separated across SQLite memory, roots, and Git commits.',
        rejectedText: 'Displayed Git pre-commit identity check rules.',
      },
      threads: [
        {
          id: 'g1', rawId: 'g1', hostId: 'demo-h1', type: 'group', name: 'Multi-Space Hard Isolation', agentId: '',
          members: ['a1', 'a2'], lead: 'a1', workspace: '~/work/company-core (Company Space)', changes: 1, writer: null, typing: [],
          messages: [
            { id: 'es1', from: 'user', text: 'I work on company repos and personal OSS on the same Mac. How do you guarantee zero cross-leak?' },
            { id: 'es2', from: 'a1', steps: 'Loaded scoped SQLite index (0 cross-space hits)', text: 'Each space has its own SQLite memory, directory allowlist, and Git author lock. Toggle spaces below to see isolation live!' },
            { id: 'es3', from: 'a2', steps: 'Verified Git author & root boundary hooks', text: 'Personal space sees 0 company memories and blocks company emails automatically:', approval: { reqId: 'demo-en-space-1', cmd: 'Enable dual-space isolation guard', done: false } },
          ],
        },
        ...buildDemoDmThreads('demo-h1', '~/work/company-core (Company Space)', spaceAgents, false),
      ],
      quickBranches: [
        { id: 'to_personal', label: 'Switch to Personal Space', userPrompt: 'Switch to my Personal Side Project space and verify isolation.', replies: [{ from: 'a1', steps: 'Active space -> Personal Side Project', text: 'Now in Personal Space (~/side/indie-app, alex@users.noreply.github.com). Company memory hits: 0.' }], effect: { spaceId: 'personal' } },
        { id: 'to_company', label: 'Switch back to Company Space', userPrompt: 'Switch back to Company Core space.', replies: [{ from: 'a2', steps: 'Active space -> Company Core', text: 'Back in Company Core (~/work/company-core, alex@company.com). Personal notes invisible.' }], effect: { spaceId: 'company' } },
      ],
      freeReplyLeadSteps: 'Scoped strictly to active space', freeReplyReviewerSteps: 'Zero cross-space leak verified',
      buildFreeReplyLead: (p) => `Handled "${p}" strictly inside the active space—zero reads or writes outside its root.`,
      buildFreeReplyReviewer: (p) => `Isolation verified for "${p}": Git identity and memory scope remain locked.`,
    },
  };
}
