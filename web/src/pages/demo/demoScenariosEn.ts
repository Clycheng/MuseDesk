import { buildDemoDmThreads, makeDemoBaseHost, type DemoScenarioConfig } from './demoTypes';

export function buildEnCoreScenarios(): Record<'fullstack' | 'prototype' | 'model_relay', DemoScenarioConfig> {
  const fsAgents = [
    { id: 'a1', rawId: 'a1', hostId: 'demo-h1', name: 'Architect · Maya', role: 'Spec & Architecture', engine: 'Claude', grad: 0, workspace: '~/code/acme-web (Isolated)', status: 'idle' as const },
    { id: 'a2', rawId: 'a2', hostId: 'demo-h1', name: 'Full-Stack · Noah', role: 'Build & Unit Tests', engine: 'Codex', grad: 1, workspace: '~/code/acme-web (Isolated)', status: 'waiting' as const },
    { id: 'a3', rawId: 'a3', hostId: 'demo-h1', name: 'Reviewer · Ken', role: 'Security CR & QA Gate', engine: 'Antigravity', grad: 3, workspace: '~/code/acme-web (Isolated)', status: 'idle' as const },
  ];
  const protoAgents = [
    { id: 'a1', rawId: 'a1', hostId: 'demo-h1', name: 'Designer · Aria', role: 'Interactive Prototype', engine: 'Claude', grad: 2, workspace: '~/design/landing-v2 (Isolated)', status: 'waiting' as const },
    { id: 'a2', rawId: 'a2', hostId: 'demo-h1', name: 'Critic · Reid', role: 'Conversion Review', engine: 'Codex', grad: 4, workspace: '~/design/landing-v2 (Isolated)', status: 'idle' as const },
    { id: 'a3', rawId: 'a3', hostId: 'demo-h1', name: 'Frontend · Leo', role: 'Component Handoff', engine: 'Antigravity', grad: 1, workspace: '~/design/landing-v2 (Isolated)', status: 'idle' as const },
  ];
  const relayAgents = [
    { id: 'a1', rawId: 'a1', hostId: 'demo-h1', name: 'Lead · Noah', role: 'Core Implementation', engine: 'Claude', grad: 1, workspace: '~/code/data-sync (Isolated)', status: 'waiting' as const },
    { id: 'a2', rawId: 'a2', hostId: 'demo-h1', name: 'Relay · Sam', role: 'DeepSeek / Ollama Continue', engine: 'api-deepseek', grad: 5, workspace: '~/code/data-sync (Isolated)', status: 'idle' as const },
    { id: 'a3', rawId: 'a3', hostId: 'demo-h1', name: 'QA · Clara', role: 'Context & Regression', engine: 'Codex', grad: 3, workspace: '~/code/data-sync (Isolated)', status: 'idle' as const },
  ];

  return {
    fullstack: {
      id: 'fullstack', tabLabel: 'Engineering Delivery', shortLabel: 'Full-Stack', badge: 'CR Reject Loop',
      summary: 'One prompt -> spec -> parallel code -> independent CR catches security bug -> 18s fix -> green QA',
      trackId: 'cta_showcase_tab_b', host: makeDemoBaseHost('My MacBook Pro (Local)', 42, 26), agents: fsAgents,
      skills: [{ name: 'strict-code-review', description: '5 hard review gates (security/race/edge/tests)', enabled: true }],
      diff: {
        branch: 'feat/session-rate-guard',
        changedFiles: ['M  src/api/sessionGuard.ts (+42/-6)', 'A  src/api/sessionGuard.test.ts (+58/-0)'],
        diffText: 'diff --git a/src/api/sessionGuard.ts b/src/api/sessionGuard.ts\n-  return store.get(raw) ?? null;\n+  return timingSafeEqual(rec.digest, sha256(clean)) ? rec : null;',
      },
      approvalMeta: {
        title: 'QA Gate Green · Ready to Merge', approveLabel: 'Approve & Apply', rejectLabel: 'Add Stress Test',
        approvedSteps: 'Merged branch · 28/28 regression tests green',
        approvedText: '[Final] Merged feat/session-rate-guard with 28/28 passing tests. All diffs and logs stay on your local machine.',
        rejectedText: 'Returned to Full-Stack engineer to add extra concurrency stress tests.',
      },
      threads: [
        {
          id: 'g1', rawId: 'g1', hostId: 'demo-h1', type: 'group', name: 'Engineering Delivery Squad', agentId: '',
          members: ['a1', 'a2', 'a3'], lead: 'a1', workspace: '~/code/acme-web (Isolated)', changes: 2, writer: null, typing: [],
          messages: [
            { id: 'ef1', from: 'user', text: 'Add rate limiting and constant-time digest checks to session validation, with unit tests, CR, and QA.' },
            { id: 'ef2', from: 'a1', steps: 'Mapped auth module · 3 clear subtasks', text: 'Split ready: (1) length + expiry + timingSafeEqual in sessionGuard.ts; (2) concurrency tests; (3) handoff to Noah then security CR by Ken.' },
            { id: 'ef3', from: 'a3', steps: 'Independent CR caught 1 P1 timing-attack flaw', text: '[CR Rejected · P1] verifySessionToken used === on token digests and missed the expiresAt === now boundary. Sent back to Noah.' },
            {
              id: 'ef4', from: 'a2', steps: 'Fixed in 18s · timingSafeEqual + 28/28 tests green',
              text: 'Switched to constant-time comparison, added boundary tests, and passed Ken re-review. Open Files to inspect the live Diff, or approve now:',
              approval: { reqId: 'demo-en-fs-1', cmd: 'Merge feat/session-rate-guard (CR PASS · 28/28 tests green)', done: false },
            },
          ],
        },
        ...buildDemoDmThreads('demo-h1', '~/code/acme-web (Isolated)', fsAgents, false),
      ],
      quickBranches: [
        {
          id: 'race', label: 'Audit token refresh race', userPrompt: 'Double-check concurrent token refresh race conditions.',
          replies: [{ from: 'a3', steps: 'Verified CAS version check', text: 'Verified: atomic CAS version check prevents double-spend during concurrent refreshes.' }],
          effect: { addDiffFile: 'A  src/api/sessionRace.test.ts (+34/-0)', extraDiffSnippet: '\n+// Added 100-concurrency refresh race test (PASS)' },
        },
        {
          id: 'changelog', label: 'Draft release notes', userPrompt: 'Generate concise release notes from this diff.',
          replies: [{ from: 'a1', steps: 'Summarized 2 changed files', text: '[Final] Hardened session verification with constant-time digest checks and 28 new unit tests. Zero migrations required.' }],
        },
      ],
      freeReplyLeadSteps: 'Checked workspace diff and test context', freeReplyReviewerSteps: 'Verified security and edge gates',
      buildFreeReplyLead: (p) => `Scoped "${p}" directly against src/api/sessionGuard.ts and queued matching unit tests.`,
      buildFreeReplyReviewer: (p) => `Review note: added boundary assertions for "${p}" before merge approval.`,
    },

    prototype: {
      id: 'prototype', tabLabel: 'Interactive Prototype', shortLabel: 'Prototype', badge: 'Live Preview',
      summary: 'Designer builds a clickable React prototype + sharp critic tightens hero copy',
      host: makeDemoBaseHost('My MacBook Pro (Local)', 31, 18), agents: protoAgents,
      skills: [{ name: 'stage-first-landing-design', description: '5-act minimal stage landing gate', enabled: true }],
      diff: { branch: 'feat/hero-proto', changedFiles: ['M  prototypes/hero-stage.tsx (+96/-12)'], diffText: '+// Interactive React prototype preview' },
      prototypeSpec: {
        title: 'Local AI Workbench · Hero Prototype', subtitle: 'Hand a task to a 3-agent local squad. Code and keys stay 100% on your machine.',
        variant: 'clean', badge: '100% Free · Local CLI / Ollama / API Keys', primaryCta: 'Connect My Computer in 30s', secondaryCta: 'Try 6 Live Scenarios',
        metrics: [{ label: 'Setup', value: '30 sec' }, { label: 'Cloud Fee', value: '$0 Forever' }, { label: 'Data', value: '100% Local' }],
        checklist: ['Crisp H1 under 10 words', 'Interactive stage above the fold', 'Clean mobile single-column layout'],
      },
      approvalMeta: {
        title: 'Prototype Revised · Ready for Frontend Build', approveLabel: 'Approve & Apply', rejectLabel: 'Simplify More',
        approvedSteps: 'Locked prototype tokens for component build', approvedText: '[Final] Prototype approved and handed off cleanly to frontend implementation.',
        rejectedText: 'Sent back to designer to trim extra chrome.',
      },
      threads: [
        {
          id: 'g1', rawId: 'g1', hostId: 'demo-h1', type: 'group', name: 'Interactive Prototype Studio', agentId: '',
          members: ['a1', 'a2', 'a3'], lead: 'a1', workspace: '~/design/landing-v2 (Isolated)', changes: 1, writer: null, typing: [],
          messages: [
            { id: 'ep1', from: 'user', text: 'Build a clean interactive hero prototype I can click right here—no hype or 3x2 card walls.' },
            { id: 'ep2', from: 'a2', steps: 'Cut jargon and reduced CTA noise', text: 'Trimmed buzzwords and collapsed secondary links into one clear primary action.' },
            {
              id: 'ep3', from: 'a1', steps: 'Updated clickable preview panel',
              text: 'Prototype updated! Click "Open Prototype" above to test the live interactive layout and variants:',
              approval: { reqId: 'demo-en-proto-1', cmd: 'Lock hero prototype for frontend build', done: false },
            },
          ],
        },
        ...buildDemoDmThreads('demo-h1', '~/design/landing-v2 (Isolated)', protoAgents, false),
      ],
      quickBranches: [
        { id: 'dark_proto', label: 'Switch to dark contrast', userPrompt: 'Preview the prototype in dark high-contrast mode.', replies: [{ from: 'a1', steps: 'Applied dark contrast tokens', text: 'Switched to dark contrast variant! Click "Open Prototype" above to inspect.' }], effect: { prototypeVariant: 'dark_contrast' } },
        { id: 'compact_proto', label: 'Single primary CTA only', userPrompt: 'Remove the secondary CTA so only one button remains.', replies: [{ from: 'a2', steps: 'Reduced CTAs 2 -> 1', text: 'Done! Updated preview to single-CTA layout.' }], effect: { prototypeVariant: 'compact_cta' } },
      ],
      freeReplyLeadSteps: 'Updated interactive prototype state', freeReplyReviewerSteps: 'Checked clarity and contrast',
      buildFreeReplyLead: (p) => `Applied "${p}" to the live prototype preview—open the preview panel to inspect.`,
      buildFreeReplyReviewer: (p) => `Critic check: "${p}" stays concise with zero buzzword bloat.`,
    },

    model_relay: {
      id: 'model_relay', tabLabel: 'Multi-Model Hot-Swap', shortLabel: 'Model Relay', badge: '95% Quota Save',
      summary: 'Claude hits 95% -> 1-click hot-swap to DeepSeek / Codex / Ollama with full memory intact',
      host: makeDemoBaseHost('My MacBook Pro (Local)', 95, 22, 12), agents: relayAgents,
      skills: [{ name: 'context-handoff', description: 'Zero-loss context handoff across engines', enabled: true }],
      diff: { branch: 'feat/incremental-sync', changedFiles: ['M  src/sync/checkpoint.ts (+49/-8)'], diffText: '+// Context preserved across Claude -> DeepSeek hot-swap' },
      approvalMeta: {
        title: 'Hot-Swap Continuation Green', approveLabel: 'Approve & Apply', rejectLabel: 'Cross-Check on Codex',
        approvedSteps: 'Verified all 19 tests after model swap', approvedText: '[Final] Continuation completed seamlessly after swapping from Claude (95%) to DeepSeek.',
        rejectedText: 'Routed patch to Codex for an independent second pass.',
      },
      threads: [
        {
          id: 'g1', rawId: 'g1', hostId: 'demo-h1', type: 'group', name: 'Multi-Model Hot-Swap Relay', agentId: '',
          members: ['a1', 'a2', 'a3'], lead: 'a1', workspace: '~/code/data-sync (Isolated)', changes: 1, writer: null, typing: [],
          messages: [
            { id: 'em1', from: 'system', text: 'Claude 5-hour quota hit 95%. Hot-swap to DeepSeek, Codex, or local Ollama without losing thread context.' },
            { id: 'em2', from: 'a2', steps: 'Took over same thread with 4 locked rules intact', text: 'Swapped to DeepSeek and finished the retry logic without re-explaining a single constraint.' },
            { id: 'em3', from: 'a3', steps: '19/19 regression tests passed', text: 'Cross-model output matches earlier architecture cleanly:', approval: { reqId: 'demo-en-relay-1', cmd: 'Apply cross-model relay patch', done: false } },
          ],
        },
        ...buildDemoDmThreads('demo-h1', '~/code/data-sync (Isolated)', relayAgents, false),
      ],
      quickBranches: [
        { id: 'swap_deepseek', label: 'Swap squad to DeepSeek', userPrompt: 'Hot-swap the squad to DeepSeek API.', replies: [{ from: 'a1', steps: 'Engine swapped -> api-deepseek', text: 'Swapped to DeepSeek with full thread memory intact.' }], effect: { swapEngineTo: 'api-deepseek' } },
        { id: 'swap_codex', label: 'Verify on Codex', userPrompt: 'Swap reviewer to OpenAI Codex for a second pass.', replies: [{ from: 'a3', steps: 'Engine swapped -> Codex', text: 'Verified on Codex (gpt-5.4): all idempotency invariants hold.' }], effect: { swapEngineTo: 'Codex' } },
      ],
      freeReplyLeadSteps: 'Continued seamlessly on active engine', freeReplyReviewerSteps: 'Verified memory continuity',
      buildFreeReplyLead: (p) => `Picked up "${p}" on the active engine with all locked workspace constraints preserved.`,
      buildFreeReplyReviewer: (p) => `Continuity verified for "${p}" across the engine switch.`,
    },
  };
}
