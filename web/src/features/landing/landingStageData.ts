import type { Agent, EngineInfo, EngineKey } from '@/types/musedesk';

export const ANDROID_APK_URL = 'https://musedesk.cc/downloads/MuseDesk-android.apk';
export const GITHUB_REPO_URL = 'https://github.com/Clycheng/MuseDesk';
export const GITHUB_RELEASES_URL = 'https://github.com/Clycheng/MuseDesk/releases/latest';

export interface BiText {
  zh: string;
  en: string;
}

export interface HeroWorkspaceSeed {
  id: string;
  name: BiText;
  color: string;
  groupName: BiText;
  memberCount: number;
  summaryMd: BiText;
  approvalTitle: BiText;
  approvalDetail: BiText;
  approvedResult: BiText;
  agents: Array<{
    rawId: string;
    name: BiText;
    role: BiText;
    engine: EngineKey;
    status: Agent['status'];
    grad: number;
  }>;
}

export const HERO_ENGINE_INFO: Record<string, EngineInfo> = {
  Claude: { engine: 'claude', installed: true, loggedIn: true, displayName: 'Claude Code', provider: 'claude' },
  Codex: { engine: 'codex', installed: true, loggedIn: true, displayName: 'Codex', provider: 'codex' },
  DeepSeek: { engine: 'deepseek', installed: true, loggedIn: true, displayName: 'DeepSeek', provider: 'deepseek' },
  Kimi: { engine: 'kimi', installed: true, loggedIn: true, displayName: 'Kimi', provider: 'kimi' },
};

export const HERO_WORKSPACES: HeroWorkspaceSeed[] = [
  {
    id: 'ws_growth',
    name: { zh: '增长空间', en: 'Growth Space' },
    color: '#0055E5',
    groupName: { zh: '新品调研群', en: 'Launch Research Group' },
    memberCount: 2,
    summaryMd: {
      zh: '已核对 3 家竞品官网价格与核心差异：\n\n| 产品 | 公开月费 | 关键短板 |\n| :--- | :--- | :--- |\n| 竞品 A | ¥199 / 月 | 只支持单模型，无本机隔离 |\n| 竞品 B | ¥299 / 月 | 手机端只能看消息，不能审批 |\n| MuseDesk | 工作台免费 | 自带账号直连，文件留本机 |',
      en: 'Checked public pricing across 3 competitors:\n\n| Product | Public Plan | Gap |\n| :--- | :--- | :--- |\n| Tool A | $29 / mo | Single model, no local isolation |\n| Tool B | $45 / mo | Mobile read-only, no approvals |\n| MuseDesk | Free Workbench | Bring your own AI keys, local files |',
    },
    approvalTitle: { zh: '写入调研简报到本机空间？', en: 'Save brief to local workspace?' },
    approvalDetail: { zh: '将生成 `launch-brief.md` 并同步给群内 2 位同事', en: 'Writes `launch-brief.md` and shares with 2 teammates' },
    approvedResult: { zh: '已确认执行 · 简报已保存到「增长空间」本机目录', en: 'Approved · Brief saved into local Growth Space' },
    agents: [
      { rawId: 'researcher', name: { zh: '调研员', en: 'Researcher' }, role: { zh: '查价格与差评', en: 'Pricing & reviews' }, engine: 'Claude', status: 'working', grad: 1 },
      { rawId: 'editor', name: { zh: '产品编辑', en: 'Editor' }, role: { zh: '整理对比表', en: 'Comparison brief' }, engine: 'DeepSeek', status: 'idle', grad: 4 },
      { rawId: 'secretary', name: { zh: '平台秘书', en: 'Secretary' }, role: { zh: '分派与提醒', en: 'Dispatch & alerts' }, engine: 'Kimi', status: 'idle', grad: 2 },
    ],
  },
  {
    id: 'ws_product',
    name: { zh: '产品空间', en: 'Product Space' },
    color: '#0D9488',
    groupName: { zh: '版本发布群', en: 'Release Group' },
    memberCount: 3,
    summaryMd: {
      zh: '本次发版前检查已完成，只剩 1 项需你确认：\n\n- 单元测试与构建已全部通过\n- 安装包校验和已核对一致\n- 等待你点确认后推送更新日志',
      en: 'Pre-release checks completed with 1 step awaiting sign-off:\n\n- Unit tests and production build passed\n- Package checksum verified\n- Ready to publish changelog on approval',
    },
    approvalTitle: { zh: '发布 v0.6.36 更新说明？', en: 'Publish v0.6.36 release notes?' },
    approvalDetail: { zh: '仅更新版本说明文档，不触碰线上配置', en: 'Updates release notes only; zero config changes' },
    approvedResult: { zh: '已确认执行 · 更新说明已写入「产品空间」', en: 'Approved · Release notes saved in Product Space' },
    agents: [
      { rawId: 'dev', name: { zh: '工程师', en: 'Engineer' }, role: { zh: '修问题跑测试', en: 'Fixes & tests' }, engine: 'Codex', status: 'working', grad: 3 },
      { rawId: 'qa', name: { zh: '测试员', en: 'QA' }, role: { zh: '复测主流程', en: 'Flow checks' }, engine: 'Claude', status: 'idle', grad: 5 },
      { rawId: 'pm', name: { zh: '产品经理', en: 'PM' }, role: { zh: '整理更新说明', en: 'Release notes' }, engine: 'DeepSeek', status: 'idle', grad: 0 },
    ],
  },
];

export interface VoicePreset {
  id: string;
  durationSec: number;
  spoken: BiText;
  secretaryReply: BiText;
  assignedTo: BiText;
  approvalAction: BiText;
  approvedMsg: BiText;
}

export const VOICE_PRESETS: VoicePreset[] = [
  {
    id: 'voice_pricing',
    durationSec: 4,
    spoken: { zh: '帮我查 5 家竞品定价，整理成对比表放进增长空间。', en: 'Check 5 competitor pricing pages and save a comparison table in Growth Space.' },
    secretaryReply: { zh: '收到，已分派给「调研员」查官网价格、「产品编辑」汇总成表。', en: 'Got it. Assigned Researcher to gather pricing and Editor to build the table.' },
    assignedTo: { zh: '新品调研群 · 2 位 AI 员工', en: 'Launch Group · 2 AI Agents' },
    approvalAction: { zh: '保存对比表并通知群内同事', en: 'Save comparison sheet and notify group' },
    approvedMsg: { zh: '已批准 · 对比表已保存到本机增长空间', en: 'Approved · Saved to local Growth Space' },
  },
  {
    id: 'voice_fix',
    durationSec: 5,
    spoken: { zh: '看看昨晚打包为什么失败，先给原因和改法，别直接提交。', en: 'Check why last night build failed. Explain the fix first, do not commit yet.' },
    secretaryReply: { zh: '收到，已让「工程师」在只读模式下查日志并准备补丁草案。', en: 'Assigned Engineer in read-only mode to inspect logs and draft a patch.' },
    assignedTo: { zh: '版本发布群 · 只读排查', en: 'Release Group · Read-only check' },
    approvalAction: { zh: '应用补丁并在本机重跑测试', en: 'Apply patch and re-run local tests' },
    approvedMsg: { zh: '已批准 · 本机测试正在重新运行', en: 'Approved · Local test run started' },
  },
  {
    id: 'voice_weekly',
    durationSec: 3,
    spoken: { zh: '把本周项目进展整理成一页周报，发群前让我确认。', en: 'Draft a one-page weekly summary and wait for my sign-off before posting.' },
    secretaryReply: { zh: '已汇总本周 4 项进展草稿，发群前已锁定等待你拍板。', en: 'Drafted 4 weekly highlights and paused before sending.' },
    assignedTo: { zh: '产品空间 · 周报草稿', en: 'Product Space · Weekly draft' },
    approvalAction: { zh: '发送周报终稿到项目群', en: 'Post weekly summary to project group' },
    approvedMsg: { zh: '已批准 · 周报已发送到项目群', en: 'Approved · Posted to project group' },
  },
];

export interface SwapEngineOption {
  key: EngineKey;
  label: string;
  note: BiText;
  reply: BiText;
}

export const SWAP_ENGINE_OPTIONS: SwapEngineOption[] = [
  {
    key: 'Claude',
    label: 'Claude Code',
    note: { zh: '长文档与结构梳理', en: 'Long docs & structure' },
    reply: { zh: '已续接第 14 轮上下文，直接按你刚才定的 3 点继续写终稿。', en: 'Continued from turn 14 using your 3 confirmed points.' },
  },
  {
    key: 'Codex',
    label: 'Codex',
    note: { zh: '快速改代码与跑测试', en: 'Fast edits & tests' },
    reply: { zh: '无缝接手同一会话上下文，无需重讲背景，正在跑本地校验。', en: 'Picked up the exact thread context with zero re-explaining.' },
  },
  {
    key: 'DeepSeek',
    label: 'DeepSeek',
    note: { zh: '高性价比日常问答', en: 'Cost-effective daily tasks' },
    reply: { zh: '主账号额度用完自动切过来，前面聊过的需求与文件都在。', en: 'Switched cleanly when primary quota hit limit; context intact.' },
  },
  {
    key: 'Kimi',
    label: 'Kimi',
    note: { zh: '中文长文本整理', en: 'Long Chinese documents' },
    reply: { zh: '已读取本空间历史纪要，接着上一条结论往下整理。', en: 'Loaded workspace notes and continued right where it left off.' },
  },
];

export interface ScheduledTaskDemo {
  id: string;
  cron: BiText;
  title: BiText;
  target: BiText;
  defaultOn: boolean;
}

export const SCHEDULED_TASKS_DEMO: ScheduledTaskDemo[] = [
  {
    id: 'cron_daily_scan',
    cron: { zh: '每天 09:00', en: 'Daily 09:00' },
    title: { zh: '整理行业动态与竞品变动', en: 'Morning market & competitor scan' },
    target: { zh: '增长空间 · 新品调研群', en: 'Growth Space · Research Group' },
    defaultOn: true,
  },
  {
    id: 'cron_friday_report',
    cron: { zh: '每周五 17:00', en: 'Fridays 17:00' },
    title: { zh: '生成本周进展简报草稿', en: 'Draft weekly progress summary' },
    target: { zh: '产品空间 · 版本发布群', en: 'Product Space · Release Group' },
    defaultOn: true,
  },
  {
    id: 'cron_night_check',
    cron: { zh: '每晚 22:30', en: 'Nightly 22:30' },
    title: { zh: '检查本机仓库未提交改动提醒', en: 'Remind uncommitted local repo changes' },
    target: { zh: '产品空间 · 工程师', en: 'Product Space · Engineer' },
    defaultOn: false,
  },
];

export const PRIVACY_FACT_ROWS: Array<{
  item: BiText;
  local: BiText;
  tunnel: BiText;
  thirdParty: BiText;
}> = [
  {
    item: { zh: '聊天记录', en: 'Chat history' },
    local: { zh: '✓ 存在本机', en: '✓ On your machine' },
    tunnel: { zh: '仅转发不存', en: 'Forward only' },
    thirdParty: { zh: '—', en: '—' },
  },
  {
    item: { zh: '项目文件与经验', en: 'Project files & notes' },
    local: { zh: '✓ 存在本机', en: '✓ On your machine' },
    tunnel: { zh: '—', en: '—' },
    thirdParty: { zh: '—', en: '—' },
  },
  {
    item: { zh: '账号与密钥', en: 'Accounts & API keys' },
    local: { zh: '✓ 存在本机', en: '✓ On your machine' },
    tunnel: { zh: '—', en: '—' },
    thirdParty: { zh: '—', en: '—' },
  },
];
