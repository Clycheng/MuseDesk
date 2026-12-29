export type ReplayScenarioId =
  | 'one-sentence-team'
  | 'multi-agent-approval'
  | 'mobile-voice-wechat';

export type ReplayActor = 'user' | 'secretary' | 'agent' | 'guardrail' | 'result';

export interface LocalizedText {
  zh: string;
  en: string;
}

export interface ReplayStep {
  id: string;
  actor: ReplayActor;
  actorName: LocalizedText;
  badge: LocalizedText;
  title: LocalizedText;
  content: LocalizedText;
  metricTag: LocalizedText;
  workspaceTag: LocalizedText;
}

export interface ReplayScenario {
  id: ReplayScenarioId;
  tabLabel: LocalizedText;
  summary: LocalizedText;
  workspaceScope: LocalizedText;
  isolationBadge: LocalizedText;
  steps: readonly ReplayStep[];
}

export const DEFAULT_REPLAY_SCENARIO_ID: ReplayScenarioId = 'one-sentence-team';

export const REPLAY_SCENARIOS: readonly ReplayScenario[] = [
  {
    id: 'one-sentence-team',
    tabLabel: {
      zh: '一句话拉起调研/内容团队',
      en: 'One-Sentence Research & Content Team',
    },
    summary: {
      zh: '发出一句话，平台秘书按本地规则 0 Token 排班，多位成员接力产出带信源链接的证据表与定稿。',
      en: 'Send one sentence; the Platform Secretary schedules a 3-stage pipeline with 0 orchestration tokens and delivers sourced evidence plus ready-to-publish copy.',
    },
    workspaceScope: {
      zh: '市场增长空间（独立目录与记忆）',
      en: 'Growth Space (Isolated Dir & Memory)',
    },
    isolationBadge: {
      zh: 'N 空间硬隔离 · 不串项目',
      en: 'Isolated Space · Zero Bleed',
    },
    steps: [
      {
        id: 'team-1',
        actor: 'user',
        actorName: { zh: '你 · 发起任务', en: 'You · Owner' },
        badge: { zh: '一句话指令', en: '1-Line Prompt' },
        title: {
          zh: '把目标直接丢进对话，不用自己拆表排期',
          en: 'Drop the goal in plain words without manual task splitting',
        },
        content: {
          zh: '“梳理竞品近 30 天用户最常吐槽的 3 个问题，附原始链接证据表，再写一版首屏改写方案。”',
          en: '"Summarize the top 3 competitor complaints from the last 30 days with source links, then draft a hero copy rewrite."',
        },
        metricTag: { zh: '自然语言直达', en: 'Plain-Language Input' },
        workspaceTag: { zh: '空间：市场增长', en: 'Space: Growth' },
      },
      {
        id: 'team-2',
        actor: 'secretary',
        actorName: { zh: '平台秘书', en: 'Platform Secretary' },
        badge: { zh: '0-Token 规则编排', en: '0-Token Orchestration' },
        title: {
          zh: '本地意图拆出 3 阶段流水线并自动排班',
          en: 'Matches a 3-stage pipeline locally and dispatches roles',
        },
        content: {
          zh: '命中「证据采集 → 口径把关 → 终稿归档」流程，自动按序安排调研员、主编与排版成员接力，不消耗额外编排 Token。',
          en: 'Selects the Evidence → Fact-Check → Final Draft flow and schedules three specialists in order without spending extra orchestration tokens.',
        },
        metricTag: { zh: '0 Token 意图匹配', en: '0-Token Intent Match' },
        workspaceTag: { zh: '空间：市场增长', en: 'Space: Growth' },
      },
      {
        id: 'team-3',
        actor: 'agent',
        actorName: { zh: '商业调研员', en: 'Market Researcher' },
        badge: { zh: '阶段 1 · 证据采集', en: 'Stage 1 · Evidence' },
        title: {
          zh: '整理 18 条真实用户反馈并逐条附原帖链接',
          en: 'Compiles 18 real user threads with verifiable links',
        },
        content: {
          zh: '剔除无来源传言，按「痛点分类 / 出现频次 / 原始信源链接」输出结构化证据表，方便直接复核。',
          en: 'Drops unsourced claims and outputs a structured table of complaint categories, frequency counts, and direct links.',
        },
        metricTag: { zh: '信源逐条可查', en: 'Sourced & Verifiable' },
        workspaceTag: { zh: '空间：市场增长', en: 'Space: Growth' },
      },
      {
        id: 'team-4',
        actor: 'guardrail',
        actorName: { zh: '毒舌主编 · 质量闸门', en: 'Sharp Editor · Quality Gate' },
        badge: { zh: '阶段 2 · 口径纠偏', en: 'Stage 2 · Fact Check' },
        title: {
          zh: '拦截套话与夸大承诺，强制对齐证据表',
          en: 'Blocks empty claims and anchors every line to evidence',
        },
        content: {
          zh: '标出草稿里缺乏依据的修饰词，要求每一条产品卖点都对应证据表中的具体场景和用户原话。',
          en: 'Strips unsupported claims and requires every value statement to cite a concrete user scenario from the evidence table.',
        },
        metricTag: { zh: '去空话硬审查', en: 'Evidence-Only Gate' },
        workspaceTag: { zh: '空间：市场增长', en: 'Space: Growth' },
      },
      {
        id: 'team-5',
        actor: 'result',
        actorName: { zh: '团队交付包', en: 'Team Deliverable' },
        badge: { zh: '阶段 3 · 可直接发布', en: 'Stage 3 · Ready to Ship' },
        title: {
          zh: '证据表与 3 组首屏文案归档到本机当前空间',
          en: 'Evidence table and 3 hero drafts archived locally in-space',
        },
        content: {
          zh: '产物直接写入「市场增长」本地目录，与公司研发或个人副业空间彻底隔离，打开就能复制上线。',
          en: 'Saved strictly inside the local Growth directory—isolated from R&D or personal spaces and ready to publish.',
        },
        metricTag: { zh: '本地归档 · 零串味', en: 'Local Archive · Isolated' },
        workspaceTag: { zh: '空间：市场增长', en: 'Space: Growth' },
      },
    ],
  },
  {
    id: 'multi-agent-approval',
    tabLabel: {
      zh: '群聊多员工协同 + 红线审批防线',
      en: 'Group Multi-Agent + Redline Approval',
    },
    summary: {
      zh: '研发改码、审查拦隐患、独立 QA 实跑验证，遇到删改或发版强制弹出单卡审批，绝不静默越权。',
      en: 'Engineering patches locally, Code Review blocks safety issues, QA runs real checks, and destructive writes pause for one-card approval.',
    },
    workspaceScope: {
      zh: '核心研发空间（独立仓库与凭证）',
      en: 'Core R&D Space (Isolated Repo & Keys)',
    },
    isolationBadge: {
      zh: '本机执行 · 高危写入必审批',
      en: 'Local Execution · Approval Required',
    },
    steps: [
      {
        id: 'approval-1',
        actor: 'user',
        actorName: { zh: '你 · 项目负责人', en: 'You · Tech Lead' },
        badge: { zh: '群聊派单', en: 'Group Dispatch' },
        title: {
          zh: '在项目群一次交代需求、边界和验收要求',
          en: 'State the task, constraints, and verification bar in one group thread',
        },
        content: {
          zh: '“补上结算超时重试和幂等校验，过审查和实跑测试后再准备合并，发版前停下来让我确认。”',
          en: '"Add checkout timeout retry with idempotency checks, pass review and real test runs, then pause for my sign-off before merge."',
        },
        metricTag: { zh: '群聊接力协作', en: 'Group Handoff' },
        workspaceTag: { zh: '空间：核心研发', en: 'Space: Core R&D' },
      },
      {
        id: 'approval-2',
        actor: 'agent',
        actorName: { zh: '研发工程师', en: 'Backend Engineer' },
        badge: { zh: '本机分支改码', en: 'Local Branch Patch' },
        title: {
          zh: '在隔离目录完成改动，源码全程留在你电脑',
          en: 'Implements the fix in an isolated local worktree',
        },
        content: {
          zh: '在当前空间的独立工作分支补齐重试退避与幂等键逻辑，所有源码与配置仅在本地读写，不上传云端。',
          en: 'Adds retry backoff and idempotency checks on a local branch; source files and credentials never leave your computer.',
        },
        metricTag: { zh: '代码零上传', en: 'Zero Code Upload' },
        workspaceTag: { zh: '空间：核心研发', en: 'Space: Core R&D' },
      },
      {
        id: 'approval-3',
        actor: 'guardrail',
        actorName: { zh: '代码审查', en: 'Code Reviewer' },
        badge: { zh: '安全红线拦截', en: 'Security Redline' },
        title: {
          zh: '自动拦下并发竞态漏洞，一票打回返工',
          en: 'Catches a concurrency bug and sends it back for rework',
        },
        content: {
          zh: '检测到旧幂等键过期窗口存在并发覆盖风险，附带行号与复现用例打回修改，研发补修后二次复审通过。',
          en: 'Flags a race condition on expired idempotency keys with exact line numbers, blocks merge, and re-approves after the fix.',
        },
        metricTag: { zh: '安全红线拦截', en: 'Security Gate' },
        workspaceTag: { zh: '空间：核心研发', en: 'Space: Core R&D' },
      },
      {
        id: 'approval-4',
        actor: 'agent',
        actorName: { zh: '独立 QA', en: 'Independent QA' },
        badge: { zh: '真机实跑通过', en: 'Verified Test Run' },
        title: {
          zh: '独立运行并发竞态测试与结算回归脚本',
          en: 'Runs race-detector unit tests and checkout regression suite',
        },
        content: {
          zh: '拉起真实命令完成竞态检查与关键路径回归，附可核验退出码与日志摘要，不凭口头承诺放行。',
          en: 'Executes real race-detector checks and regression suites, attaching verifiable exit codes and logs rather than verbal claims.',
        },
        metricTag: { zh: '实跑日志留证', en: 'Verified Logs' },
        workspaceTag: { zh: '空间：核心研发', en: 'Space: Core R&D' },
      },
      {
        id: 'approval-5',
        actor: 'result',
        actorName: { zh: '红线审批单卡', en: 'Approval Gate Card' },
        badge: { zh: '等你拍板放行', en: 'Awaiting Your Sign-Off' },
        title: {
          zh: '涉及合并与发版，系统强制弹出单卡确认',
          en: 'Merge and release pause on a single confirmation card',
        },
        content: {
          zh: '单卡列清改动范围、测试结果与回滚方案。只有你点击「确认放行」才会继续执行，绝不越权静默改线上。',
          en: 'Displays touched files, test summary, and rollback command. Executes only after you tap Approve—never silently.',
        },
        metricTag: { zh: '绝不越权静默执行', en: 'Zero Silent Execution' },
        workspaceTag: { zh: '空间：核心研发', en: 'Space: Core R&D' },
      },
    ],
  },
  {
    id: 'mobile-voice-wechat',
    tabLabel: {
      zh: '安卓 App / 手机对讲 + 微信联动',
      en: 'Android Walkie-Talkie + WeChat Link',
    },
    summary: {
      zh: '外出按住说话查进度，服务端自动锁只读/询问安全模式，手机轻量化播报 3 行摘要，本机文件零上传。',
      en: 'Hold to talk on the go, enforce server-side read-only/ask safety, hear a 3-line tap-to-stop summary, and keep all local files on your desktop.',
    },
    workspaceScope: {
      zh: '个人交付空间（仅读本机目录）',
      en: 'Client Delivery Space (Local Dir Only)',
    },
    isolationBadge: {
      zh: '外部入口自动降权 · 零云存储',
      en: 'Auto Safe-Mode · Zero Cloud Storage',
    },
    steps: [
      {
        id: 'mobile-1',
        actor: 'user',
        actorName: { zh: '你 · 通勤外出中', en: 'You · On the Go' },
        badge: { zh: '按住对讲', en: 'Hold to Talk' },
        title: {
          zh: '安卓 App 按住说话或微信发语音查进度',
          en: 'Hold to talk in Android App or send a WeChat voice note',
        },
        content: {
          zh: '“帮我查下今天发版回归跑到哪一步了，顺便整理 3 行能直接发客户的进度说明。”',
          en: '"Check where today\'s release regression stands and draft a 3-line status update I can forward to the client."',
        },
        metricTag: { zh: '语音直达本机', en: 'Voice to Local Host' },
        workspaceTag: { zh: '空间：个人交付', en: 'Space: Delivery' },
      },
      {
        id: 'mobile-2',
        actor: 'guardrail',
        actorName: { zh: '服务端安全闸门', en: 'Server Safety Gate' },
        badge: { zh: '强制降级只读/询问', en: 'Enforced Read-Only / Ask' },
        title: {
          zh: '识别移动/微信入口，自动收紧写权限',
          en: 'Detects mobile/WeChat ingress and locks write permissions',
        },
        content: {
          zh: '查日志、读文档、起草进度正常执行；一旦触发删改或对外发送，强制回传审批卡确认，杜绝误触发。',
          en: 'Log reads and drafts run immediately, while any file write or external send is locked behind explicit approval.',
        },
        metricTag: { zh: '安全模式强制降级', en: 'Enforced Safe Mode' },
        workspaceTag: { zh: '空间：个人交付', en: 'Space: Delivery' },
      },
      {
        id: 'mobile-3',
        actor: 'secretary',
        actorName: { zh: '本机在线节点', en: 'Paired Local Host' },
        badge: { zh: '443 加密转发', en: 'Encrypted :443 Relay' },
        title: {
          zh: '家里/工位电脑本地读取，文件与代码零上传',
          en: 'Reads locally on your paired computer with zero file upload',
        },
        content: {
          zh: '仅在本机读取当前空间日志与交付文档，中继层只转发加密摘要，不托管源码仓库和私有文件。',
          en: 'Inspects logs and docs directly on your computer; the relay forwards encrypted summaries only and stores no repos.',
        },
        metricTag: { zh: '文件代码零上传', en: 'Zero File Upload' },
        workspaceTag: { zh: '空间：个人交付', en: 'Space: Delivery' },
      },
      {
        id: 'mobile-4',
        actor: 'agent',
        actorName: { zh: '手机对讲播报', en: 'Mobile Voice Brief' },
        badge: { zh: '一点即停', en: 'Tap to Stop' },
        title: {
          zh: '手机轻量秒开，自动播报 3 行核心摘要',
          en: 'Loads lightly on mobile and speaks a 3-line summary',
        },
        content: {
          zh: '移动端只同步增量摘要与审批卡，首屏轻量省流；语音念出 3 行核心结论，轻点屏幕任意位置立刻打断。',
          en: 'Syncs compact incremental updates for instant startup; reads the 3 key lines aloud and stops immediately on tap.',
        },
        metricTag: { zh: '首屏 <100 KB', en: 'First Load <100 KB' },
        workspaceTag: { zh: '空间：个人交付', en: 'Space: Delivery' },
      },
      {
        id: 'mobile-5',
        actor: 'result',
        actorName: { zh: '微信 + 工作台双端同步', en: 'WeChat + Workbench Sync' },
        badge: { zh: '随时续接', en: 'Seamless Resume' },
        title: {
          zh: '3 行客户进度同步到微信，回到电脑无缝接着做',
          en: 'Client brief syncs to WeChat; resume cleanly on desktop later',
        },
        content: {
          zh: '整理好的 3 行进度直接推送到你的微信与工作台会话，回到工位打开同一空间即可继续处理下一步。',
          en: 'The 3-line update lands in WeChat and your workbench thread so you can pick up on desktop without repeating context.',
        },
        metricTag: { zh: '0 Token 状态同步', en: '0-Token State Sync' },
        workspaceTag: { zh: '空间：个人交付', en: 'Space: Delivery' },
      },
    ],
  },
];

export function getScenarioById(id: string): ReplayScenario {
  return REPLAY_SCENARIOS.find((item) => item.id === id) ?? REPLAY_SCENARIOS[0];
}

export function clampReplayStep(stepIndex: number, totalSteps: number): number {
  if (!Number.isFinite(totalSteps) || totalSteps <= 0) return 0;
  if (!Number.isFinite(stepIndex)) return 0;
  const maxIndex = Math.trunc(totalSteps) - 1;
  const normalized = Math.trunc(stepIndex);
  if (normalized < 0) return 0;
  if (normalized > maxIndex) return maxIndex;
  return normalized;
}

export function nextReplayStep(
  currentStep: number,
  totalSteps: number,
  options?: { wrap?: boolean },
): { step: number; reachedEnd: boolean } {
  if (!Number.isFinite(totalSteps) || totalSteps <= 1) {
    return { step: 0, reachedEnd: true };
  }
  const maxIndex = Math.trunc(totalSteps) - 1;
  const clamped = clampReplayStep(currentStep, totalSteps);
  if (clamped >= maxIndex) {
    if (options?.wrap) {
      return { step: 0, reachedEnd: false };
    }
    return { step: maxIndex, reachedEnd: true };
  }
  const next = clamped + 1;
  return { step: next, reachedEnd: next >= maxIndex };
}
