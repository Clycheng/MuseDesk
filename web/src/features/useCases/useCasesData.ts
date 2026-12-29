export interface LocalizedCopy {
  zh: string;
  en: string;
}

export type UseCaseId = 'starter-squad' | 'multi-engine-memory' | 'mobile-ops-schedule' | 'team-n-spaces';

export interface UseCaseStep {
  id: string;
  actor: LocalizedCopy;
  role: LocalizedCopy;
  title: LocalizedCopy;
  content: LocalizedCopy;
  tag: LocalizedCopy;
  isReviewGate?: boolean;
}

export interface UseCaseScenario {
  id: UseCaseId;
  tabLabel: LocalizedCopy;
  badge: LocalizedCopy;
  title: LocalizedCopy;
  subtitle: LocalizedCopy;
  painBefore: LocalizedCopy[];
  musedeskAfter: LocalizedCopy[];
  linkedRecipeId?: string;
  steps: UseCaseStep[];
}

export const DEFAULT_USE_CASE_ID: UseCaseId = 'starter-squad';

export const USE_CASE_SCENARIOS: UseCaseScenario[] = [
  {
    id: 'starter-squad',
    tabLabel: { zh: '2 分钟拉专家群', en: '2-Min Expert Squad' },
    badge: { zh: 'Hub 配方 · 实证立项', en: 'Hub Recipe · Evidence Gate' },
    title: { zh: '小白 2 分钟拉起「创业选题与痛点验证群」出成品', en: 'Spin up the Startup Pain Validation Squad in 2 minutes' },
    subtitle: {
      zh: '不用自己苦写长提示词：从 Hub 一键雇佣 4 步实证小队，真实原话采痛点 → 挑刺打回 → 输出可拍板的 MVP 规格。',
      en: 'Skip prompt engineering: hire the 4-step Hub validation squad to mine real quotes, challenge weak specs, and deliver an actionable MVP memo.',
    },
    painBefore: [
      { zh: '单开聊天窗口问“帮我做调研”，模型容易编造数据、顺着老板吹捧。', en: 'Single-chat AI prompts often fabricate stats and flatter your idea.' },
      { zh: '每次换选题都要重写角色设定和质检规则，流程无法沉淀复用。', en: 'Rewriting roles and quality checklists for every topic wastes hours.' },
      { zh: '长篇输出抓不住重点，没有硬止损标准容易盲目投入开发。', en: 'Walls of text hide risks with no concrete Kill Criteria.' },
    ],
    musedeskAfter: [
      { zh: 'Hub 内置 hub-startup-validation 配方一键入群，默认全员 ask 审批护栏。', en: 'One-click hire of hub-startup-validation with default ask-mode safety.' },
      { zh: '挂载 market-pain-miner 采证公开原话与 L1/L2/L3 付费意愿信号。', en: 'Bound market-pain-miner gathers verbatim public quotes & WTP tiers.' },
      { zh: '第 4 步证伪审校官不达标直接打回重写，通过后给出 3 行立项拍板单。', en: 'Step 4 reviewer rejects thin specs back to step 3 or outputs Kill Criteria.' },
    ],
    linkedRecipeId: 'hub-startup-validation',
    steps: [
      {
        id: 'ss-1', actor: { zh: '实证痛点采证官', en: 'Pain Evidence Miner' }, role: { zh: 'market-pain-miner', en: 'market-pain-miner' },
        title: { zh: '采集公开社区真实吐槽与 L2/L3 付费信号', en: 'Mine public verbatim quotes & WTP signals' },
        content: {
          zh: '自动汇总 HN / GitHub / AppStore 差评原话与原文链接，归类高频刚需痛点与替代成本，拒绝拍脑袋编故事。',
          en: 'Pulls verifiable HN, GitHub, and AppStore review quotes with source URLs and workaround costs—zero invented interviews.',
        },
        tag: { zh: '步骤 1 · 证据采集', en: 'Step 1 · Evidence' },
      },
      {
        id: 'ss-2', actor: { zh: '竞品与定价拆解官', en: 'Competitor Analyst' }, role: { zh: 'market-research', en: 'market-research' },
        title: { zh: '对齐竞品定价短板与差异化切入楔子', en: 'Map competitor pricing gaps & entry wedge' },
        content: {
          zh: '按信源分级输出主流方案的收费档位、缺失能力与迁移阻力，圈出最省力的切入点。',
          en: 'Builds a source-graded matrix of competitor pricing tiers, blind spots, and switching friction.',
        },
        tag: { zh: '步骤 2 · 竞品矩阵', en: 'Step 2 · Matrix' },
      },
      {
        id: 'ss-3', actor: { zh: 'MVP 规格架构师', en: 'MVP Spec Lead' }, role: { zh: 'prd-spec-writer', en: 'prd-spec-writer' },
        title: { zh: '收敛首批 ICP 与 14 天最小交付边界', en: 'Lock ICP & 14-day minimal MVP boundary' },
        content: {
          zh: '砍掉非必要功能，明确写出 14 天 MVP 范围、明确不做清单与 7 日留存验证门槛。',
          en: 'Cuts scope creep into a tight 14-day MVP spec with explicit non-goals and Day-7 retention thresholds.',
        },
        tag: { zh: '步骤 3 · MVP 规格', en: 'Step 3 · MVP Spec' },
      },
      {
        id: 'ss-4', actor: { zh: '证伪与拍板审校官', en: 'Kill-Criteria Reviewer' }, role: { zh: 'proposal-audit', en: 'proposal-audit' },
        title: { zh: '指出 2 处隐含前提打回补证，定稿立项单', en: 'Flag 2 weak assumptions, then issue Kill Criteria' },
        content: {
          zh: '先挑出获客渠道与付费假设 2 个漏洞打回第 3 步收紧边界，复审通过后折叠详情、首屏直出 3 行拍板结论。',
          en: 'Rejects back to step 3 until acquisition and pricing assumptions hold up, then delivers a 3-line executive call.',
        },
        tag: { zh: '步骤 4 · 质检打回闸门', en: 'Step 4 · Review Gate' }, isReviewGate: true,
      },
    ],
  },
  {
    id: 'multi-engine-memory',
    tabLabel: { zh: '多引擎防失忆', en: 'Multi-Engine Memory' },
    badge: { zh: '热切模型 · SQLite FTS5', en: 'Hot-Swap · SQLite FTS5' },
    title: { zh: '多引擎跨会话热切不断档，项目规矩永不失忆', en: 'Hot-swap AI engines mid-thread without losing project memory' },
    subtitle: {
      zh: 'Claude Code、Codex、Antigravity 与国产兼容 Key 在同一个聊天框无缝接力，配合 SQLite 双通道检索与空间锁定规矩。',
      en: 'Hand off seamlessly across Claude Code, Codex, Antigravity, and compatible API keys with SQLite dual-channel FTS5 recall.',
    },
    painBefore: [
      { zh: '主力模型限流或卡壳时，换另一家工具得手工复制半天上下文。', en: 'Hitting rate limits forces tedious copy-paste into another tool.' },
      { zh: '对话一长就被压缩失忆，开头叮嘱过的红线规则频频被忘掉。', en: 'Long chats silently drop your earliest constraints after compaction.' },
      { zh: '不同命令行工具的历史记录和文档各存各的，事后根本搜不到。', en: 'History scattered across CLIs is impossible to search later.' },
    ],
    musedeskAfter: [
      { zh: '同会话一键切换引擎，自动补齐增量对话与锁定约束再继续干活。', en: 'Switch engines in-place with automatic delta context & locked rules.' },
      { zh: '本机 SQLite 双通道 FTS5 索引 + Cmd+K 200ms 空间内极速搜聊天与文档。', en: 'Local SQLite FTS5 + Cmd+K 200ms workspace search across chats & docs.' },
      { zh: '所有 API Key 本地 0600 权限存盘，原话和代码文件零上传第三方云。', en: 'API keys stored locally with 0600 perms; files never leave your machine.' },
    ],
    steps: [
      {
        id: 'mm-1', actor: { zh: '你（项目负责人）', en: 'You (Lead)' }, role: { zh: '锁定硬约束', en: 'Locked Rules' },
        title: { zh: '在当前空间固定 3 条不可违背的业务与代码红线', en: 'Pin 3 non-negotiable workspace constraints' },
        content: {
          zh: '把“严禁直改生产配置、提交身份锁死、变更必须带回归单测”存为空间规则，每轮自动注入记忆心跳。',
          en: 'Save production, identity, and testing redlines as workspace rules injected automatically on every turn.',
        },
        tag: { zh: '步骤 1 · 锁定规矩', en: 'Step 1 · Pin Rules' },
      },
      {
        id: 'mm-2', actor: { zh: 'Claude Code', en: 'Claude Code' }, role: { zh: '主力实现', en: 'Primary Builder' },
        title: { zh: '完成架构设计与前半段改造后触发额度限流', en: 'Completes architecture & part 1 before hitting quota' },
        content: {
          zh: '会话进度、文件改动与中间结论实时写入本机 SQLite，触发限流时熔断器自动拦截并提示切换引擎。',
          en: 'Progress and files persist to local SQLite; quota breaker pauses cleanly and suggests switching engines.',
        },
        tag: { zh: '步骤 2 · 熔断护航', en: 'Step 2 · Quota Guard' },
      },
      {
        id: 'mm-3', actor: { zh: 'Codex / 国产兼容 Key', en: 'Codex / API Key' }, role: { zh: '热切接力', en: 'Hot-Swap Relay' },
        title: { zh: '同聊窗口一键热切，自动继承上下文继续收尾', en: 'Hot-swap in-thread with full incremental handoff' },
        content: {
          zh: '无需重新解释背景：新引擎自动获得前序增量摘要与空间锁定约束，直接接着补齐单测与边界修复。',
          en: 'The new engine inherits delta summaries and locked rules immediately and finishes tests cleanly.',
        },
        tag: { zh: '步骤 3 · 零断档热切', en: 'Step 3 · Hot Swap' },
      },
      {
        id: 'mm-4', actor: { zh: 'Cmd+K 空间搜索', en: 'Cmd+K Search' }, role: { zh: 'FTS5 + 精准定位', en: 'FTS5 + Jump' },
        title: { zh: '两周后按 2 字中文关键词直跳原消息并高亮定位', en: 'Jump straight back to the exact message weeks later' },
        content: {
          zh: '按下 Cmd+K 搜“限流”或“预算”，仅在当前空间内秒出聊天记录与共享文档，点击自动补拉历史并居中高亮。',
          en: 'Press Cmd+K to search inside the active workspace and jump straight to the highlighted message.',
        },
        tag: { zh: '步骤 4 · 随时可回溯', en: 'Step 4 · Instant Recall' },
      },
    ],
  },
  {
    id: 'mobile-ops-schedule',
    tabLabel: { zh: '手机指挥 + 定时值班', en: 'Mobile + Schedules' },
    badge: { zh: '1.4M 原生 App · >=5m 护栏', en: '1.4M Native App · >=5m Guard' },
    title: { zh: '老板手机 1.4M 原生 App 拍板 + 定时任务自动值班', en: 'Approve on the 1.4M native Android app + run guarded schedules' },
    subtitle: {
      zh: '外出离开电脑也不耽误推进：定时任务按空间自动巡检汇总，手机原生 App 或微信随时看 3 行摘要、搜记录、点拍板。',
      en: 'Keep moving away from your desk: workspace-isolated schedules patrol automatically while the 1.4M Kotlin app lets you search and sign off anywhere.',
    },
    painBefore: [
      { zh: '离开工位就看不到本机 AI 干到哪一步，卡在确认弹窗干等半天。', en: 'Stepping away leaves local AI stalled on a desktop approval prompt.' },
      { zh: '自己写 crontab 跑 AI 容易误配每分钟高频触发，一觉醒来烧穿账单。', en: 'Hand-rolled cron jobs risk every-minute loops that burn API budgets.' },
      { zh: '手机打开重型网页后台卡顿慢，满屏原始日志根本没法单手阅读。', en: 'Heavy web dashboards lag on mobile and bury conclusions in raw logs.' },
    ],
    musedeskAfter: [
      { zh: '前后端双向强制 >= 5 分钟 Cron 间隔护栏 + 并发双击防重锁。', en: 'Dual frontend/backend >=5m cron guardrails + atomic runNow dedup lock.' },
      { zh: '1.4M 纯原生 Kotlin Android App：支持语音派活、空间搜索与定时任务轻管理。', en: '1.4M native Kotlin Android app with voice, workspace search & schedule control.' },
      { zh: '3 行结论优先折叠 + 微信 ClawBot 通道，高风险动作单手一键拍板。', en: '3-line summary-first folding + WeChat ClawBot for one-thumb sign-off.' },
    ],
    steps: [
      {
        id: 'mo-1', actor: { zh: '定时值班引擎', en: 'Workspace Scheduler' }, role: { zh: '双向 >=5m 护栏', en: '>=5m Cron Guard' },
        title: { zh: '早 09:00 自动触发当前空间的每日巡检与日报', en: '09:00 daily patrol triggers inside its workspace' },
        content: {
          zh: '严格校验最小 5 分钟间隔防烧钱，按空间硬隔离触发巡检员核查服务健康与待办风险。',
          en: 'Enforces >=5m minimum intervals and runs strictly inside the schedule’s assigned workspace.',
        },
        tag: { zh: '步骤 1 · 自动值班', en: 'Step 1 · Auto Patrol' },
      },
      {
        id: 'mo-2', actor: { zh: '摘要折叠引擎', en: 'Summary-First Engine' }, role: { zh: '3 行结论 + 红灯扫描', en: '3-Line + Risk Scan' },
        title: { zh: '长报告自动折叠，异常风险词自动亮起红灯徽标', en: 'Long output folds; hidden risk terms raise a red badge' },
        content: {
          zh: '手机端与微信只推送 3 行核心结论；若折叠详情里藏有 P0/报错/阻断，红灯警示主动提醒展开。',
          en: 'Mobile and WeChat show 3 crisp lines while scanning folded details for P0/error blockers automatically.',
        },
        tag: { zh: '步骤 2 · 手机易读', en: 'Step 2 · Risk Badge' },
      },
      {
        id: 'mo-3', actor: { zh: '1.4M 原生 Android App', en: '1.4M Native Android App' }, role: { zh: 'Kotlin Compose', en: 'Kotlin Compose' },
        title: { zh: '通勤路上搜历史记录、切开关或一键试跑定时任务', en: 'Search workspace history or trigger a guarded run on mobile' },
        content: {
          zh: '秒开无 WebView 的纯原生客户端，直接查本机历史消息、启停定时任务，防连点锁杜绝重复执行。',
          en: 'Zero-WebView native Kotlin UI lets you search local history and toggle or test-run schedules safely.',
        },
        tag: { zh: '步骤 3 · 随身指挥', en: 'Step 3 · Mobile Ops' },
      },
      {
        id: 'mo-4', actor: { zh: '你（单手审批）', en: 'You (One-Hand Sign-Off)' }, role: { zh: '高风险拍板卡', en: 'Approval Gate' },
        title: { zh: '确认发布通知或修改动作，本机节点即时执行并留痕', en: 'Approve the high-impact action; local node executes & logs' },
        content: {
          zh: '点击「批准并继续」，指令经加密通道下发回本机节点执行，全过程在群聊中可追溯。',
          en: 'Tap Approve to dispatch over the encrypted tunnel to your local node with a complete audit trail.',
        },
        tag: { zh: '步骤 4 · 拍板闭环', en: 'Step 4 · Approved' }, isReviewGate: true,
      },
    ],
  },
  {
    id: 'team-n-spaces',
    tabLabel: { zh: '团队协作与 N 空间隔离', en: 'Collab & N-Space Isolation' },
    badge: { zh: 'Owner 锁权 · 物理隔离', en: 'Owner Lock · Hard Isolation' },
    title: { zh: '轻量邀请同事协作 + 多项目 N 空间彻底硬隔离', en: 'Invite teammates safely with hard isolation across N workspaces' },
    subtitle: {
      zh: '一个工作台同时管公司主业与副业项目：文件目录、记忆检索、定时任务按空间物理隔离；拉外援或同事只给指定群权限。',
      en: 'Run multiple businesses in one workbench: directories, memory, and schedules stay strictly isolated while guests only see authorized threads.',
    },
    painBefore: [
      { zh: '多个客户或副业混在一个列表里，AI 经常把 A 项目的机密带进 B 项目。', en: 'Mixing projects in one chat list leaks Project A context into Project B.' },
      { zh: '想让同事看某一个群的进展，却被迫开放整台电脑或买昂贵企业席位。', en: 'Sharing one workflow forces full machine access or per-seat paywalls.' },
      { zh: '把好用的团队配置分享给朋友时，一不小心把 API Key 或本机路径也带出去了。', en: 'Sharing agent setups manually risks leaking API keys or local file paths.' },
    ],
    musedeskAfter: [
      { zh: 'N 个独立空间硬隔离：目录、SQLite 检索、共享文档与定时任务 0 串台。', en: 'Hard isolation across N spaces: files, FTS5 search, docs & schedules never mix.' },
      { zh: '工作区级邀请链接：受邀成员只能参与授权会话，严禁改配、查全机或动定时任务。', en: 'Workspace invite links lock guests out of config changes, host search & schedules.' },
      { zh: 'Hub 分享口令内置密钥与路径扫描，一键脱敏后再生成可复用配置码。', en: 'Hub share codes scan and one-click redact secrets and local paths before export.' },
    ],
    steps: [
      {
        id: 'tn-1', actor: { zh: '空间隔离边界', en: 'Workspace Boundary' }, role: { zh: 'N 空间物理隔离', en: 'N-Space Isolation' },
        title: { zh: '切到「Alpha 增长空间」，仅加载该空间会话与文档', en: 'Switch to Alpha Space—only Alpha threads & docs load' },
        content: {
          zh: '公司项目、个人副业与客户项目各自独立；记忆检索、Cmd+K 搜索与定时任务严格按 workspaceId 过滤。',
          en: 'Side projects and client workspaces stay strictly partitioned across memory, Cmd+K search, and schedules.',
        },
        tag: { zh: '步骤 1 · 零串台', en: 'Step 1 · Isolated' },
      },
      {
        id: 'tn-2', actor: { zh: 'Owner 邀请链接', en: 'Owner Invite Link' }, role: { zh: '最小权限授权', en: 'Least Privilege' },
        title: { zh: '生成限时工作区邀请链接，拉设计或运营同事入群', en: 'Generate a scoped invite link for a teammate' },
        content: {
          zh: '无需暴露本机密码或整机 SSH，同事通过链接加入指定工作区即可协同看稿与提修改意见。',
          en: 'Teammates join via invite link to review deliverables without ever touching host credentials.',
        },
        tag: { zh: '步骤 2 · 轻量拉人', en: 'Step 2 · Scoped Invite' },
      },
      {
        id: 'tn-3', actor: { zh: '受邀成员双层护栏', en: 'Member Guardrail' }, role: { zh: 'isSharedMember 锁权', en: 'Fail-Closed Guard' },
        title: { zh: '成员端自动隐藏高危入口，节点侧 fail-closed 拦截越权', en: 'Member UI hides admin actions; node rejects unauthorized calls' },
        content: {
          zh: '受邀成员搜索仅查已授权本地缓存、无法触碰定时任务/Hub 改配，服务端与 Relay 双层校验 0 越权。',
          en: 'Member search stays strictly within authorized local threads while node and relay fail-closed block admin RPCs.',
        },
        tag: { zh: '步骤 3 · 0 越权', en: 'Step 3 · Zero Escalation' }, isReviewGate: true,
      },
      {
        id: 'tn-4', actor: { zh: 'Hub 脱敏口令分享', en: 'Hub Redacted Share' }, role: { zh: 'MUSEDESK-HUB-V1', en: 'MUSEDESK-HUB-V1' },
        title: { zh: '一键脱敏密钥与路径，把跑通的 AI 班底分享给伙伴', en: 'Auto-redact keys & paths, then share your proven squad code' },
        content: {
          zh: '导出前自动扫描并清除密钥/本机目录，导入时强制降级为 ask 审批模式，既能复用资产又守住安全底线。',
          en: 'Exports scrub secrets and local paths automatically, and imports downgrade all agents to safe ask mode.',
        },
        tag: { zh: '步骤 4 · 安全复用', en: 'Step 4 · Safe Reuse' },
      },
    ],
  },
];

export const getUseCaseById = (id: string | undefined): UseCaseScenario =>
  USE_CASE_SCENARIOS.find((s) => s.id === id) ?? USE_CASE_SCENARIOS[0];

export function clampUseCaseStep(index: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(index) || index < 0) return 0;
  return Math.min(Math.floor(index), Math.floor(total) - 1);
}

export function stepUseCase(
  current: number, total: number, delta: number, opts?: { wrap?: boolean },
): { step: number; reachedEnd: boolean } {
  if (!Number.isFinite(total) || total <= 0) return { step: 0, reachedEnd: true };
  const safeTotal = Math.floor(total), rawNext = clampUseCaseStep(current, safeTotal) + delta;
  const next = opts?.wrap
    ? ((rawNext % safeTotal) + safeTotal) % safeTotal
    : Math.max(0, Math.min(rawNext, safeTotal - 1));
  return { step: next, reachedEnd: next >= safeTotal - 1 };
}
