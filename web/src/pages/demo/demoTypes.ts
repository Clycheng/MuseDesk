import type { Agent, ChatMessage, EngineKey, Host, Skill, Thread } from '@/types/musedesk';
import type { DemoDiffData } from '../demoScenarioData';

export type DemoScenarioId =
  | 'fullstack'
  | 'prototype'
  | 'model_relay'
  | 'night_ops'
  | 'research_desk'
  | 'space_isolation';

export type DemoPrototypeVariant = 'clean' | 'dark_contrast' | 'compact_cta';

export interface DemoPrototypeSpec {
  title: string;
  subtitle: string;
  variant: DemoPrototypeVariant;
  badge: string;
  primaryCta: string;
  secondaryCta: string;
  metrics: Array<{ label: string; value: string }>;
  checklist: string[];
}

export interface DemoSpaceProfile {
  id: 'company' | 'personal';
  name: string;
  workspacePath: string;
  sqliteDb: string;
  gitAuthor: string;
  memoryTag: string;
  sampleNote: string;
}

export interface DemoQuickBranch {
  id: string;
  label: string;
  userPrompt: string;
  replies: Array<{
    from: string;
    steps?: string;
    text: string;
  }>;
  effect?: {
    swapEngineTo?: EngineKey;
    prototypeVariant?: DemoPrototypeVariant;
    spaceId?: 'company' | 'personal';
    addDiffFile?: string;
    extraDiffSnippet?: string;
  };
}

export interface DemoScenarioConfig {
  id: DemoScenarioId;
  tabLabel: string;
  shortLabel: string;
  badge: string;
  summary: string;
  trackId?: 'cta_showcase_tab_a' | 'cta_showcase_tab_b';
  host: Host;
  agents: Agent[];
  threads: Thread[];
  skills: Skill[];
  diff: DemoDiffData;
  approvalMeta: {
    title: string;
    approveLabel: string;
    rejectLabel: string;
    approvedSteps: string;
    approvedText: string;
    rejectedText: string;
  };
  quickBranches: DemoQuickBranch[];
  prototypeSpec?: DemoPrototypeSpec;
  spaces?: [DemoSpaceProfile, DemoSpaceProfile];
  freeReplyLeadSteps: string;
  freeReplyReviewerSteps: string;
  buildFreeReplyLead: (prompt: string) => string;
  buildFreeReplyReviewer: (prompt: string) => string;
}

export function makeDemoBaseHost(name: string, claudeUsed: number, codexUsed: number, deepseekUsed = 14): Host {
  return {
    id: 'demo-h1',
    name,
    kind: 'mac',
    os: 'macOS',
    arch: 'arm64',
    status: 'online',
    latency: 9,
    engines: {
      Claude: { logged: true, account: 'local-cli' },
      Codex: { logged: true, account: 'local-cli' },
      Antigravity: { logged: true, account: 'local-cli' },
      'api-deepseek': { logged: true, account: 'deepseek-chat', displayName: 'DeepSeek', kind: 'api_openai', provider: 'deepseek', model: 'deepseek-chat' },
    },
    usage: {
      Claude: { plan: 'Local CLI', used: claudeUsed, reset: '2h 18m', today: 24 },
      Codex: { plan: 'Local CLI', used: codexUsed, reset: '4h 05m', today: 11 },
      Antigravity: { plan: 'Local CLI', used: 18, reset: '6h 00m', today: 9 },
      'api-deepseek': { plan: 'API', used: deepseekUsed, reset: 'Local Key', today: 6 },
    },
  };
}

export function buildDemoDmThreads(hostId: string, workspace: string, agents: Agent[], isZh: boolean): Thread[] {
  return agents.map((a) => ({
    id: `dm-${a.id}`,
    rawId: `dm-${a.id}`,
    hostId,
    type: 'dm',
    name: '',
    agentId: a.id,
    members: [],
    lead: '',
    workspace,
    changes: 0,
    writer: null,
    typing: [],
    messages: [
      {
        id: `dm_welcome_${a.id}`,
        from: a.id,
        text: isZh
          ? `你好，我是 ${a.name}（${a.role} · ${a.engine}）。已同步当前空间的记忆与目录，随时可单聊派活。`
          : `Hi, I am ${a.name} (${a.role} · ${a.engine}). Synced with this isolated workspace and ready for tasks.`,
      } as ChatMessage,
    ],
  }));
}
