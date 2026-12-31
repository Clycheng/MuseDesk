export type StageCategory = 'all' | 'team' | 'context' | 'collab' | 'ops';

export type StageId =
  | 'ai-team'
  | 'automation'
  | 'a2a'
  | 'shared-context'
  | 'multi-engine'
  | 'multi-device'
  | 'team-spaces'
  | 'schedules'
  | 'auto-cleanup';

export interface BiCopy {
  zh: string;
  en: string;
}

export interface StageCategoryMeta {
  id: StageCategory;
  label: BiCopy;
}

export interface VisualStageStep {
  id: string;
  stepLabel: string;
  caption: BiCopy;
}

export interface VisualStageSpec {
  id: StageId;
  category: Exclude<StageCategory, 'all'>;
  indexLabel: string;
  capability: BiCopy;
  title: BiCopy;
  summary: BiCopy;
  guideLink?: BiCopy;
  guideLabel?: BiCopy;
  /** Optional recorded MP4 URL; left undefined until media files exist to avoid 404 requests. */
  videoSrc?: string;
  posterSrc?: string;
  steps: [VisualStageStep, VisualStageStep, VisualStageStep];
}

export const USE_CASE_CATEGORIES: StageCategoryMeta[] = [
  { id: 'all', label: { zh: '全部 (9)', en: 'All (9)' } },
  { id: 'team', label: { zh: '团队与自动流', en: 'Team & Automation' } },
  { id: 'context', label: { zh: '记忆与多引擎', en: 'Context & Models' } },
  { id: 'collab', label: { zh: '多端与团队协作', en: 'Multi-Device & Collab' } },
  { id: 'ops', label: { zh: '定时与自维护', en: 'Schedules & Self-Care' } },
];

export const USE_CASE_VISUAL_STAGES: VisualStageSpec[] = [
  {
    id: 'ai-team',
    category: 'team',
    indexLabel: '01',
    capability: { zh: 'AI 团队', en: 'AI Team' },
    title: { zh: '一句话配齐专业班底，分工干活', en: 'Spin up a specialist AI team in one line.' },
    summary: {
      zh: '竞品调研、短视频脚本、产品评审或写代码，自动按角色组队协作，不再反复调单个聊天框。',
      en: 'Research, scripts, specs, or code—assign clear roles in one group instead of juggling a single chat box.',
    },
    steps: [
      { id: 'ai-team-1', stepLabel: '01', caption: { zh: '说清目标，自动配齐对应角色', en: 'State the goal—roles assemble automatically' } },
      { id: 'ai-team-2', stepLabel: '02', caption: { zh: '调研、撰写、审查各自并行开工', en: 'Research, drafting, and review run in parallel' } },
      { id: 'ai-team-3', stepLabel: '03', caption: { zh: '汇总出一页结论，直接交给你看', en: 'Returns one crisp brief ready for your review' } },
    ],
  },
  {
    id: 'automation',
    category: 'team',
    indexLabel: '02',
    capability: { zh: '自动化运行机制', en: 'Automated Pipeline' },
    title: { zh: '流水线自动推进，关键一步你来拍板', en: 'Workflows advance automatically; you approve key steps.' },
    summary: {
      zh: '写完自动转审查、不合格自动打回重做，最后一步停下来等你点确认。',
      en: 'Drafts move to review on their own, weak results get sent back, and key actions pause for your click.',
    },
    steps: [
      { id: 'automation-1', stepLabel: '01', caption: { zh: '初稿写完，自动转给下一位把关', en: 'Draft finishes and moves straight to review' } },
      { id: 'automation-2', stepLabel: '02', caption: { zh: '查出缺漏自动打回重改，不用你盯', en: 'Missing details trigger an automatic redo' } },
      { id: 'automation-3', stepLabel: '03', caption: { zh: '发布或写入前停下，等你点确认', en: 'Pauses before publishing for your sign-off' } },
    ],
  },
  {
    id: 'a2a',
    category: 'team',
    indexLabel: '03',
    capability: { zh: 'A2A 跨群接力', en: 'A2A Cross-Group Relay' },
    title: { zh: '多条线并行，让秘书跨群盯进度', en: 'Run parallel tracks while a secretary tracks progress.' },
    summary: {
      zh: '负责人或秘书自动跨线程查状态、催进度、对齐资料，各小组结果自动汇回给你。',
      en: 'A lead agent checks other threads, nudges stalled work, and rolls every update back to you.',
    },
    steps: [
      { id: 'a2a-1', stepLabel: '01', caption: { zh: '秘书同时盯住内容、产品、研发三条线', en: 'Secretary watches content, product, and dev groups' } },
      { id: 'a2a-2', stepLabel: '02', caption: { zh: '跨群查询进展，缺资料直接去要', en: 'Queries live status and fetches missing files' } },
      { id: 'a2a-3', stepLabel: '03', caption: { zh: '各组结果收拢成一条进度简报发你', en: 'Rolls all team updates into one summary' } },
    ],
  },
  {
    id: 'shared-context',
    category: 'context',
    indexLabel: '04',
    capability: { zh: '共享上下文会话', en: 'Shared Context' },
    title: { zh: '长任务不断片，换人换模型接着聊', en: 'Long tasks stay coherent across roles and models.' },
    summary: {
      zh: '同群共享项目记忆和文档，聊到很长也能自动整理重点续跑，不用重复交代背景。',
      en: 'Everyone in the group shares project notes and docs—long chats stay compact without repeating context.',
    },
    guideLink: { zh: '/zh/guides/duoge-ai-cli-shangxiawen-tongbu', en: '/guides/share-context-between-claude-code-codex-cursor' },
    guideLabel: { zh: '看多工具共享上下文实战指南 →', en: 'Read the shared-context guide →' },
    steps: [
      { id: 'shared-context-1', stepLabel: '01', caption: { zh: '文档、规范和历史结论存在同一空间', en: 'Docs, rules, and decisions live in one space' } },
      { id: 'shared-context-2', stepLabel: '02', caption: { zh: '长对话自动整理重点，不爆上下文', en: 'Long chats compact key points automatically' } },
      { id: 'shared-context-3', stepLabel: '03', caption: { zh: '新角色或新模型进群，直接接着干', en: 'New roles or models pick up right away' } },
    ],
  },
  {
    id: 'multi-engine',
    category: 'context',
    indexLabel: '05',
    capability: { zh: '多 AI 引擎支持', en: 'Multi-Engine Mix' },
    title: { zh: '按活混编模型，额度用完无缝切换', en: 'Mix models by task and switch instantly on limits.' },
    summary: {
      zh: '写长文用 Claude、改代码用 Codex、日常问答用 DeepSeek 或 Kimi，一个限流秒切另一个接着干。',
      en: 'Use Claude for writing, Codex for code, and DeepSeek or Kimi for drafts—swap mid-thread on limits.',
    },
    guideLink: { zh: '/zh/guides/claude-code-xianliu-qiehuan-codex', en: '/guides/claude-code-rate-limit-switch-codex' },
    guideLabel: { zh: '看限流无缝切模型实战指南 →', en: 'Read the rate-limit handoff guide →' },
    steps: [
      { id: 'multi-engine-1', stepLabel: '01', caption: { zh: '按任务长处给不同角色配不同模型', en: 'Match each role to the best-fit AI engine' } },
      { id: 'multi-engine-2', stepLabel: '02', caption: { zh: '主账号撞上限流，同对话一键切备用', en: 'Primary hits limit—switch engines in-thread' } },
      { id: 'multi-engine-3', stepLabel: '03', caption: { zh: '带着原上下文直接做完，不重头讲', en: 'Finishes with full history—zero recapping' } },
    ],
  },
  {
    id: 'multi-device',
    category: 'collab',
    indexLabel: '06',
    capability: { zh: '多端同步', en: 'Multi-Device Sync' },
    title: { zh: '电脑开工，手机和微信随时接管', en: 'Start on desktop, steer from your phone or WeChat.' },
    summary: {
      zh: '出门用手机 App 或微信发语音派活、看 3 行重点结论一键确认，已读和进度多端实时同步。',
      en: 'Send voice tasks on the go, read 3-line briefs, and tap Approve—status stays synced everywhere.',
    },
    guideLink: { zh: '/zh/guides/weixin-yuancheng-kongzhi-claude-code', en: '/guides/control-claude-code-codex-from-phone-without-ssh' },
    guideLabel: { zh: '看手机与微信远程协同指南 →', en: 'Read the phone & WeChat control guide →' },
    steps: [
      { id: 'multi-device-1', stepLabel: '01', caption: { zh: '出门发条语音，电脑上的团队马上开工', en: 'Send a voice note—your desktop team starts' } },
      { id: 'multi-device-2', stepLabel: '02', caption: { zh: '手机只看 3 行重点和关键改动', en: 'Review a 3-line brief and key edits on mobile' } },
      { id: 'multi-device-3', stepLabel: '03', caption: { zh: '点一下确认，电脑继续跑完并同步进度', en: 'Tap Approve—desktop finishes and syncs' } },
    ],
  },
  {
    id: 'team-spaces',
    category: 'collab',
    indexLabel: '07',
    capability: { zh: '团队管理与多空间隔离', en: 'Team & Space Isolation' },
    title: { zh: '多项目独立空间，邀请同事同群协作', en: 'Isolated project spaces with safe teammate invites.' },
    summary: {
      zh: '不同项目与客户各建独立空间互不串资料，发限时链接邀队友进指定群，高危审批只归管理员。',
      en: 'Separate databases per project or client; invite teammates via expiring links while keeping admin sign-off.',
    },
    guideLink: { zh: '/zh/guides/yiji-duozhanghao-claude-code-geli', en: '/guides/multiple-claude-code-accounts-work-personal' },
    guideLabel: { zh: '看多空间与多账号隔离指南 →', en: 'Read the multi-space isolation guide →' },
    steps: [
      { id: 'team-spaces-1', stepLabel: '01', caption: { zh: '公司、客户、个人各用独立本地库', en: 'Separate local databases per project or client' } },
      { id: 'team-spaces-2', stepLabel: '02', caption: { zh: '发限时邀请码，同事只进指定项目群', en: 'Share expiring invites scoped to one group' } },
      { id: 'team-spaces-3', stepLabel: '03', caption: { zh: '高风险写入与发布审批只归管理员', en: 'Admins retain final sign-off for sensitive edits' } },
    ],
  },
  {
    id: 'schedules',
    category: 'ops',
    indexLabel: '08',
    capability: { zh: '定时任务', en: 'Scheduled Runs' },
    title: { zh: '到点自动巡检汇报，有异常才提醒', en: 'Scheduled checks run quietly and alert only on issues.' },
    summary: {
      zh: '每天定时盯竞品动态、项目进展或生成周报草稿，正常静默跑完，遇到异常立刻推提醒。',
      en: 'Track competitors, project status, or weekly drafts on a timer—quiet when normal, instant alerts on issues.',
    },
    guideLink: { zh: '/zh/guides/bendi-ai-gongzuotai-vs-yunduan-agent', en: '/guides/keep-ai-coding-agent-memory-local-privacy' },
    guideLabel: { zh: '看本机常驻运行与隐私说明 →', en: 'Read the local-first runtime guide →' },
    steps: [
      { id: 'schedules-1', stepLabel: '01', caption: { zh: '设好每天或每周时间，到点本机自动跑', en: 'Set daily or weekly times to run locally' } },
      { id: 'schedules-2', stepLabel: '02', caption: { zh: '正常结果直接写进群里，不打扰你', en: 'Normal runs post quietly into the group' } },
      { id: 'schedules-3', stepLabel: '03', caption: { zh: '发现竞品涨价或异常波动，立刻推提醒', en: 'Pushes an instant alert on unexpected changes' } },
    ],
  },
  {
    id: 'auto-cleanup',
    category: 'ops',
    indexLabel: '09',
    capability: { zh: '自动清理与本机自维护', en: 'Auto Cleanup & Health' },
    title: { zh: '长期跑任务不爆盘、不卡顿', en: 'Run for months without disk bloat or slowdowns.' },
    summary: {
      zh: '后台自动巡检本机日志、缓存与大附件，安全释放空间，聊天与文件始终留在本机不上传。',
      en: 'Background maintenance trims stale logs, caches, and temp files automatically while keeping data local.',
    },
    guideLink: { zh: '/zh/guides/claude-code-neicun-xielou-cipan-baozha', en: '/guides/claude-code-memory-leak-disk-bloat-fix' },
    guideLabel: { zh: '看防爆盘与内存清理实战指南 →', en: 'Read the disk & memory cleanup guide →' },
    steps: [
      { id: 'auto-cleanup-1', stepLabel: '01', caption: { zh: '自动扫描过期缓存、旧日志与大附件', en: 'Scans stale caches, old logs, and temp bundles' } },
      { id: 'auto-cleanup-2', stepLabel: '02', caption: { zh: '保留当前项目文件，安全回收多余空间', en: 'Reclaims disk safely without touching active files' } },
      { id: 'auto-cleanup-3', stepLabel: '03', caption: { zh: '长时间高负载运行依然轻量流畅', en: 'Keeps startup fast and memory steady over time' } },
    ],
  },
];

export function filterUseCaseStages(category: StageCategory): VisualStageSpec[] {
  if (category === 'all') return USE_CASE_VISUAL_STAGES;
  return USE_CASE_VISUAL_STAGES.filter((stage) => stage.category === category);
}
