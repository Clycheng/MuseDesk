import type { Locale } from './i18n';

export type HeroEngine = 'antigravity' | 'codex' | 'claude';

export interface HeroMsg {
  role: 'user' | 'ai';
  who?: string;
  chip?: string;
  cite?: string;
  text: string;
}

export interface FeatureCardItem {
  eyebrow: string;
  navTitle: string;
  navSub: string;
  title: string;
  desc: string;
  lines: Array<{ cls: string; text: string }>;
}

export interface LandingCopy {
  heroDemos: Record<HeroEngine, HeroMsg[]>;
  archSub: string;
  surfaceEyebrow: string;
  surfaceTitle: string;
  surfaceDesktop: string;
  surfaceMobile: string;
  surfaceGroupLabel: string;
  surfaceGroupName: string;
  surfaceMembersCount: string;
  surfaceAgents: Array<{ name: string; status: string; warn?: boolean }>;
  surfaceIsland: string;
  surfaceUserMsg: string;
  surfaceLeadName: string;
  surfaceLeadBadge: string;
  surfaceLeadMsg: string;
  surfaceApproveWho: string;
  surfaceReject: string;
  surfaceApprove: string;
  surfaceApproved: string;
  surfaceApprovedLog: string;
  featuresEyebrow: string;
  featuresTitle1: string;
  featuresTitle2: string;
  featuresSub: string;
  featureCards: FeatureCardItem[];
  marqueeTags: string[];
  deployBadge: string;
  deployTitle1: string;
  deployTitle2: string;
  deploySub: string;
  deployCta: string;
  deployTabHost: string;
  deployTabSelfHost: string;
  deployHintHost: string;
  deployHintSelfHost: string;
  deployPlatforms: string;
  footerApp: string;
  footerDemo: string;
  footerInstall: string;
  footerHealth: string;
  footerLegal: string;
  rail: Array<[string, string]>;
}

const EN_COPY: LandingCopy = {
  heroDemos: {
    antigravity: [
      { role: 'user', text: 'Reference last week’s Codex growth notes, rewrite our landing pain-point section, and apply my Apple UI skill.' },
      {
        role: 'ai',
        who: 'Product Partner',
        chip: 'Antigravity · ACP',
        cite: '🔍 Read 1 Codex session via local MCP · 🧩 Auto-loaded apple-ui skill',
        text: 'Found last week’s pricing notes via local MCP and applied your global UI skill — the animated before/after showcase is ready.',
      },
    ],
    codex: [
      { role: 'user', text: 'Switching to you in this same chat: finish the watermark delta sync and local MCP unit tests.' },
      {
        role: 'ai',
        who: 'Product Partner (Codex)',
        chip: 'Codex · app-server',
        cite: '🔄 Watermark delta synced · 0 extra worktrees',
        text: 'Picked up full context in the same repo directory. Watermark delta sync and MCP tests implemented — all Go tests green.',
      },
    ],
    claude: [
      { role: 'user', text: 'Back to Claude: review what Codex just wrote and verify release readiness.' },
      {
        role: 'ai',
        who: 'Product Partner (Claude)',
        chip: 'Claude Code · stream-json',
        cite: '🔄 Injected only 2 missed turns · zero token bloat',
        text: 'Resumed native session with only the 2 delta turns: WS origin checks, tenant isolation, and 16MB image frames all pass. Ready to ship.',
      },
    ],
  },
  archSub: 'Live Architecture — see how zero-gap handoff works under the hood',
  surfaceEyebrow: 'Desktop & Mobile — Open the URL Anywhere',
  surfaceTitle: 'Drive your home machine as easily as sending a chat.',
  surfaceDesktop: 'Desktop Workbench',
  surfaceMobile: 'Mobile Approval',
  surfaceGroupLabel: 'Groups',
  surfaceGroupName: 'Auth Sprint Squad',
  surfaceMembersCount: '3',
  surfaceAgents: [
    { name: 'Frontend AI', status: 'Antigravity' },
    { name: 'Backend AI', status: 'Approval', warn: true },
    { name: 'QA Reviewer', status: 'Claude' },
  ],
  surfaceIsland: 'Backend AI waiting · Antigravity 97% · Codex 5%',
  surfaceUserMsg: 'Add 6-digit OTP verification to the login flow — frontend + backend + tests.',
  surfaceLeadName: 'Frontend AI',
  surfaceLeadBadge: 'Antigravity · Lead',
  surfaceLeadMsg: 'Updated the login form and validation states, wrote the API contract to shared context — @Backend AI please finish server verification.',
  surfaceApproveWho: 'Backend AI (Codex) asks to run:',
  surfaceReject: 'Reject',
  surfaceApprove: 'Approve',
  surfaceApproved: 'Approved ✓',
  surfaceApprovedLog: '✓ Migration complete · 24 auth tests passed (0.82s) · synced in shared workspace',
  featuresEyebrow: 'Core Architecture & Capabilities',
  featuresTitle1: 'Serious engineering underneath,',
  featuresTitle2: 'effortless speed on top.',
  featuresSub: 'Click any capability on the left to inspect how MuseDesk unites React 19, Go, SQLite FTS5, and local MCP.',
  featureCards: [
    {
      eyebrow: 'Anti-Amnesia Working Memory · $0 Extra LLM Cost',
      navTitle: 'White-Box 6-Slot Ledger + 78% Safe-Point Handoff',
      navSub: 'Beat native /compact amnesia with locked rules, dead ends, verbatim timeline & virtual-memory MCP',
      title: 'Never lose rules or repeat dead ends in marathon coding sessions',
      desc: 'MuseDesk tracks live single-turn context occupancy across Claude, Codex, and Antigravity. Before hitting destructive native compaction, it rotates cleanly at 78% safe-points — carrying locked constraints, failed dead ends, SHA-grounded hot files, your 100% verbatim prompt timeline, and on-demand `musedesk_read_turn(seq)` hydration.',
      lines: [
        { cls: 'text-amber-300', text: 'Context 78% -> Safe-Point Handoff (Epoch #1 -> #2 · 12%)' },
        { cls: 'text-rose-300', text: 'Carried: 2 [LOCKED] rules · 3 dead ends · 4 SHA-verified files' },
        { cls: 'text-emerald-400', text: 'MCP -> musedesk_read_turn(seq=14) · zero amnesia, $0 extra LLM ✓' },
      ],
    },
    {
      eyebrow: 'Global Session Engine',
      navTitle: 'Hot-Swap Engines + Shared Group Board',
      navSub: 'Per-engine sync watermarks — switch away and back with zero context loss',
      title: 'Sessions belong to MuseDesk; engines are hot-swappable brains',
      desc: 'MuseDesk keeps one unified ledger and tracks each engine’s sync watermark. Switching to Codex shares context; switching back to Claude injects only the missed turns.',
      lines: [
        { cls: 'text-zinc-400', text: '// Same thread: Claude(#2) -> Codex(#4) -> back to Claude' },
        { cls: 'text-sky-300', text: 'Watermark: claude_synced=2 < thread_len=4' },
        { cls: 'text-emerald-400', text: 'Inject Delta(#3..#4) -> Native Claude resumed ✓' },
      ],
    },
    {
      eyebrow: 'Local Memory MCP · $0 Extra API Cost',
      navTitle: 'On-Demand Cross-Engine Memory',
      navSub: 'Local SQLite FTS5 index — active engine reads only the 1–3 relevant sessions',
      title: 'Zero extra LLM cost to share memory across all 3 terminals',
      desc: 'Non-destructively indexes existing Claude Code, Codex, and Antigravity sessions locally and exposes an MCP server so the active agent reads only what matters.',
      lines: [
        { cls: 'text-sky-300', text: 'MCP -> musedesk_search_sessions("pricing strategy")' },
        { cls: 'text-amber-300', text: 'Hit: [codex #104] Q1 Pricing · [claude #19] SSO Spec' },
        { cls: 'text-emerald-400', text: 'MCP -> musedesk_read_session(relevant_turns) · $0 extra cost' },
      ],
    },
    {
      eyebrow: 'Smart Global Skill Hub',
      navTitle: 'Install Once, Auto-Invoked Everywhere',
      navSub: 'Mirrored to ~/.agents/skills across Claude, Codex, and Antigravity',
      title: 'No more copying SKILL.md into three hidden folders',
      desc: 'Install a skill once in the workbench. MuseDesk safely syncs it to all three engines and exposes it via MCP so agents invoke the right workflow automatically.',
      lines: [
        { cls: 'text-sky-300', text: 'Install Once -> ~/.agents/skills (Claude / Codex / Antigravity)' },
        { cls: 'text-amber-300', text: 'Auto-Matched -> musedesk_read_skill("ui-ux-pro-max")' },
        { cls: 'text-emerald-400', text: 'Zero slash commands required · instant sync ✓' },
      ],
    },
    {
      eyebrow: 'Zero Worktree Sprawl',
      navTitle: 'Single Workspace + WriteLease Protection',
      navSub: 'No 98+ orphaned worktrees; automatic scratch folder filtering',
      title: 'One clean repo directory, zero parallel file collisions',
      desc: 'Multiple agents collaborate in the exact same directory guarded by an automatic WriteLease lock, while optional general workspaces keep non-coding chats tidy.',
      lines: [
        { cls: 'text-sky-300', text: 'WriteLease acquired -> ~/projects/app (agent: backend)' },
        { cls: 'text-amber-300', text: 'Filtered pseudo workspaces: scratch-workspaces, Codex dates' },
        { cls: 'text-emerald-400', text: '0 orphaned worktrees · 1-click Diff & Commit ✓' },
      ],
    },
    {
      eyebrow: 'Privacy & Open-Core',
      navTitle: 'Local-First Host Daemon + 3-Min Docker Self-Host',
      navSub: 'Outbound-only 443 WSS; code and credentials never leave your machine',
      title: 'Your machine stays the single source of truth',
      desc: 'Run a 6MB static Go daemon behind any home/office NAT with zero open ports. Use official hosted cloud or self-host the pure open-source relay in 3 minutes.',
      lines: [
        { cls: 'text-sky-300', text: 'musedesk-node -> Outbound WSS :443 (zero inbound ports)' },
        { cls: 'text-amber-300', text: 'Credentials & source code: 100% local on your host' },
        { cls: 'text-emerald-400', text: 'docker compose up -d -> Self-hosted ready in 3m ✓' },
      ],
    },
  ],
  marqueeTags: [
    'Anti-Amnesia Working Memory',
    '78% Safe-Point Handoff',
    'Compaction Rescue Shield',
    'Virtual Memory MCP',
    'Global Session Engine',
    'Local Memory MCP',
    'Zero Extra LLM Cost',
    'Hot-Swap AI Engines',
    'Smart Global Skills',
    'WriteLease Protection',
    'Live Work Logs',
    'Zero-Storage Local Image Viewer',
    '3-Min Docker Self-Host',
  ],
  deployBadge: 'Free for personal use · 2-minute setup',
  deployTitle1: 'Connect your',
  deployTitle2: 'machine now',
  deploySub: 'Sign in on musedesk.cc or clone the open-source repo to self-host on your own server.',
  deployCta: 'Sign In / Open Workbench',
  deployTabHost: 'Pair Machine (Mac / Linux)',
  deployTabSelfHost: 'Self-Host Server (Docker)',
  deployHintHost: 'Open the Workbench to grab your 8-character pair code, then run on your machine:',
  deployHintSelfHost: 'Deploy your own private MuseDesk relay on any 1-vCPU server in 3 minutes:',
  deployPlatforms: 'Supports macOS (Apple Silicon / Intel) · Linux (x64 / arm64)',
  footerApp: 'Workbench',
  footerDemo: 'Live Demo',
  footerInstall: 'Install Script',
  footerHealth: 'System Status',
  footerLegal: 'MuseDesk · Free for personal & noncommercial use (PolyForm Noncommercial 1.0.0) · Commercial license available for teams',
  rail: [
    ['why', 'Pain Points'],
    ['surface', 'Cross-Device'],
    ['features', 'Architecture'],
    ['privacy', 'Privacy'],
    ['deploy', 'Get Started'],
  ],
};

const ZH_COPY: LandingCopy = {
  heroDemos: {
    antigravity: [
      { role: 'user', text: '参考上周 Codex 聊的增长方案，帮我把官网首页痛点讲透，顺便套用我装的 Apple UI Skill。' },
      {
        role: 'ai',
        who: '产品设计搭档',
        chip: 'Antigravity · ACP',
        cite: '🔍 已按需查阅 1 条 Codex 历史会话 · 🧩 已自动调用 apple-ui Skill',
        text: '已通过本地 MCP 精准定位到上周的增长方案记录，并自动加载你的全局 UI 技能，首页 6 大痛点动画模块已重写完成。',
      },
    ],
    codex: [
      { role: 'user', text: '就在这条对话切给你接手：把全局会话游标同步和本地 MCP 单测补齐。' },
      {
        role: 'ai',
        who: '产品设计搭档（已切 Codex）',
        chip: 'Codex · app-server',
        cite: '🔄 游标增量同步已接力 · 0 额外 Worktree',
        text: '已无缝接手刚才的上下文与同一代码目录，完成跨引擎增量游标同步与 MCP 单元测试，全部 Go 单测通过。',
      },
    ],
    claude: [
      { role: 'user', text: '再切回 Claude 审查刚才 Codex 写的内容，没问题就发版。' },
      {
        role: 'ai',
        who: '产品设计搭档（切回 Claude）',
        chip: 'Claude Code · stream-json',
        cite: '🔄 仅补发中间 2 轮增量 · 零 Token 浪费',
        text: '已原会话续接并补齐 Codex 中间改动记录：WS 同源校验、跨租户隔离与 16MB 图片帧全部安全，可发版。',
      },
    ],
  },
  archSub: '实时架构演出 · 看懂底层如何零断层运转',
  surfaceEyebrow: '任何电脑与手机，打开网址即用',
  surfaceTitle: '远程操作本机，像发微信一样轻',
  surfaceDesktop: '桌面工作台',
  surfaceMobile: '手机远程审批',
  surfaceGroupLabel: '群聊',
  surfaceGroupName: '开发协同群',
  surfaceMembersCount: '3 人',
  surfaceAgents: [
    { name: '前端小助手', status: 'Antigravity' },
    { name: '后端老张', status: '待确认', warn: true },
    { name: '审查小王', status: 'Claude' },
  ],
  surfaceIsland: '后端老张 等你确认 · Antigravity 余量 97% · Codex 余量 5%',
  surfaceUserMsg: '登录页加 6 位动态验证码，前后端一起做完并跑测试。',
  surfaceLeadName: '前端小助手',
  surfaceLeadBadge: 'Antigravity · 组长',
  surfaceLeadMsg: '页面输入框和校验提示改好了，已把接口约定写入共享上下文，@后端老张 接着完成服务端校验。',
  surfaceApproveWho: '后端老张 (Codex) 请求确认：',
  surfaceReject: '拒绝',
  surfaceApprove: '允许执行',
  surfaceApproved: '已放行 ✓',
  surfaceApprovedLog: '✓ 迁移完成 · 24 个校验单测全绿 (0.82s) · 改动已同步到共享目录',
  featuresEyebrow: '核心架构与特性',
  featuresTitle1: '看不见的工程硬核，',
  featuresTitle2: '看得见的丝滑好用',
  featuresSub: '点击左侧任意特性，切换右侧架构卡片。从前端 React 19 到后端 Go Gin，每一层都按开源旗舰标准构建。',
  featureCards: [
    {
      eyebrow: '防失忆工作记忆引擎 · 零额外模型费',
      navTitle: '白盒 6 槽位账本 + 78% 安全点无损换血',
      navSub: '抢在原生 /compact 失忆前主动换血，锁定红线/避坑/原话时间线 + MCP 虚拟内存回溯',
      title: '长对话不再失忆、不忘红线、不重复踩坑',
      desc: '三家引擎实时上报单轮精准上下文水位，78% 安全点主动开启干净新会话：无损带走锁定红线、已证伪死胡同、文件 SHA 哈希防过期热文件与 100% 用户原话时间线；万一单轮飙穿撞原生压缩，压缩护盾立刻补血，更支持 `musedesk_read_turn(seq)` 按需精准调取历史原文。',
      lines: [
        { cls: 'text-amber-300', text: 'Context 78% -> 安全点无损换血 (Epoch #1 -> #2 · 水位回落至 12%)' },
        { cls: 'text-rose-300', text: '已带走: 2 条锁定红线 · 3 条避坑 · 4 个哈希锚定热文件 · 完整用户原话' },
        { cls: 'text-emerald-400', text: 'MCP -> musedesk_read_turn(seq=14) · 零额外模型费防失忆 ✓' },
      ],
    },
    {
      eyebrow: '全局会话引擎 · 核心壁垒',
      navTitle: '单聊随切引擎 + 群聊公共黑板',
      navSub: '分引擎增量同步游标，切去再切回永远零断层、不重复塞历史',
      title: '会话属于 MuseDesk，引擎只是可热插拔的大脑',
      desc: 'MuseDesk 维护独立主账本并为每个引擎记录同步游标：切给 Codex 时自动补上下文，切回 Claude 时仅补发中间漏掉的几轮增量，支持单聊接力与群聊 @ 协同。',
      lines: [
        { cls: 'text-zinc-400', text: '// 同一条会话：Claude(#2) -> Codex(#4) -> 切回 Claude' },
        { cls: 'text-sky-300', text: 'Watermark: claude_synced=2 < thread_len=4' },
        { cls: 'text-emerald-400', text: 'Inject Delta(#3..#4) -> Claude 原会话无损续接 ✓' },
      ],
    },
    {
      eyebrow: '本地 Memory MCP · 零额外模型费',
      navTitle: '跨端历史记忆，按需挑 1～3 条精读',
      navSub: '纯 Go + SQLite FTS5 本地建索引，借用当前引擎 AI 自主检索',
      title: '不花一分额外 API 费，让三个终端共享大脑',
      desc: '自动只读索引本机 CC / Codex / Antigravity 及 MuseDesk 的全部历史会话，暴露本地 MCP 工具给正在干活的引擎：简单问题 0 检索，复杂任务自主挑最相关的 1～3 条精读。',
      lines: [
        { cls: 'text-sky-300', text: 'MCP -> musedesk_search_sessions("增长定价方案")' },
        { cls: 'text-amber-300', text: 'Hit: [codex #104] Q1 定价讨论 · [claude #19] SSO 改造' },
        { cls: 'text-emerald-400', text: 'MCP -> musedesk_read_session(only_relevant_turns) · 0 额外模型费' },
      ],
    },
    {
      eyebrow: '全局 Skill 智能中枢',
      navTitle: '装一次同步三端，Agent 自行判断触发',
      navSub: '统一托管 ~/.agents/skills，无需背斜杠命令',
      title: '彻底告别三端重复安装 Skill 的繁琐',
      desc: '在工作台一键安装后自动镜像到 Claude Code、Codex（保留 .system）与 Antigravity，并通过 MCP 自动按需加载，让 Agent 自主调用对应技能。',
      lines: [
        { cls: 'text-sky-300', text: 'Install Once -> ~/.agents/skills (同步 Claude / Codex / Antigravity)' },
        { cls: 'text-amber-300', text: 'Auto-Matched -> musedesk_read_skill("ui-ux-pro-max")' },
        { cls: 'text-emerald-400', text: '无需手敲斜杠命令 · 三端实时共享 ✓' },
      ],
    },
    {
      eyebrow: '干净工作区 · 终结 Worktree 爆炸',
      navTitle: '单目录写入租约 + 自动过滤临时区',
      navSub: '同会话共享一份代码目录，不再堆积几十个残留分支目录',
      title: '多 Agent 协作同目录不撞车，硬盘永远清爽',
      desc: '自动识别并过滤临时工作区，纯聊写方案免绑代码目录；群聊共享同一目录并由写入租约（WriteLease）防并发写坏，改完一键看 Diff 提交。',
      lines: [
        { cls: 'text-sky-300', text: 'WriteLease acquired -> ~/projects/app (agent: backend)' },
        { cls: 'text-amber-300', text: 'Filtered pseudo workspaces: scratch-workspaces, Codex dates' },
        { cls: 'text-emerald-400', text: '0 残留 Worktree · 一键审查 Diff & Commit ✓' },
      ],
    },
    {
      eyebrow: '隐私优先 · Open-Core 架构',
      navTitle: '6MB 静态节点外连 + 3 分钟 Docker 自建',
      navSub: '仅 443 出站不开端口，源码与登录凭证 100% 留在本机',
      title: '你的电脑永远是唯一真相源',
      desc: '穿透公司与家庭 NAT 无需公网 IP；开源版可 3 分钟 Docker 私有部署，也支持官方托管云即开即用。',
      lines: [
        { cls: 'text-sky-300', text: 'musedesk-node -> Outbound WSS :443 (零入站端口)' },
        { cls: 'text-amber-300', text: '源码与各家登录凭证：100% 保存在本机' },
        { cls: 'text-emerald-400', text: 'docker compose up -d -> 3 分钟私有自建 ✓' },
      ],
    },
  ],
  marqueeTags: [
    '防失忆工作记忆',
    '78% 安全点无损换血',
    '原生压缩抢救护盾',
    '虚拟内存 MCP 回溯',
    '全局会话引擎',
    '零额外模型费',
    '三端随时热切引擎',
    '全局 Skill 智能调用',
    '写入租约防撞',
    '实时干活日志',
    '本机图片零存储直读',
    '3 分钟 Docker 自建',
  ],
  deployBadge: '个人非商用免费 · 2 分钟上手',
  deployTitle1: '立刻接入',
  deployTitle2: '你的主机',
  deploySub: '直接注册登录本平台，或将开源代码 clone 到你自己的服务器一行命令部署。',
  deployCta: '注册 / 登录工作台',
  deployTabHost: '接入本机 (Mac / Linux)',
  deployTabSelfHost: '开源自建服务端 (Docker)',
  deployHintHost: '先进入工作台获取 8 位配对码，在你的开发机终端运行：',
  deployHintSelfHost: '在任意 1 核 1G 云服务器上 3 分钟自建属于你自己的 MuseDesk：',
  deployPlatforms: '支持 macOS (Apple Silicon / Intel) · Linux (x64 / arm64)',
  footerApp: '工作台',
  footerDemo: '交互演示',
  footerInstall: '安装脚本',
  footerHealth: '服务状态',
  footerLegal: 'MuseDesk · 个人非商用免费（PolyForm Noncommercial 1.0.0）· 企业与商业用途请获取商业授权',
  rail: [
    ['why', '痛点'],
    ['surface', '跨端'],
    ['features', '特性'],
    ['privacy', '隐私'],
    ['deploy', '接入'],
  ],
};

export function getLandingCopy(locale: Locale): LandingCopy {
  return locale === 'zh-CN' ? ZH_COPY : EN_COPY;
}
