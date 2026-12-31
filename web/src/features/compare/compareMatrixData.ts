import type { SeoLocale } from '@/content/seoRegistry';

export interface CompareMatrixRow {
  id: 'handoff' | 'isolation' | 'cleanup' | 'mobile' | 'api';
  need: { zh: string; en: string };
  musedesk: { zh: string; en: string };
  officialRc: { zh: string; en: string };
  claudeSwap: { zh: string; en: string };
  ccHaha: { zh: string; en: string };
  amux: { zh: string; en: string };
}

export const COMPARE_COLUMNS: Record<SeoLocale, [string, string, string, string, string, string]> = {
  'zh-CN': ['关注点', 'MuseDesk', '官方 /rc', 'claude-swap', 'cc-haha', 'amux'],
  en: ['Need', 'MuseDesk', 'Official /rc', 'claude-swap', 'cc-haha', 'amux'],
};

export const COMPARE_MATRIX_ROWS: CompareMatrixRow[] = [
  {
    id: 'handoff',
    need: { zh: '限流换模型', en: 'Rate-limit handoff' },
    musedesk: { zh: '✓ 同对话', en: '✓ Same thread' },
    officialRc: { zh: '✗ 单引擎', en: '✗ Claude only' },
    claudeSwap: { zh: '✗ 单引擎', en: '✗ Claude only' },
    ccHaha: { zh: '✓ 多引擎', en: '✓ Multi-CLI' },
    amux: { zh: '△ 并行', en: '△ Parallel' },
  },
  {
    id: 'isolation',
    need: { zh: '双号独立库', en: 'Separate local DBs' },
    musedesk: { zh: '✓ 独立库', en: '✓ Per space' },
    officialRc: { zh: '✗ 共用目录', en: '✗ Shared dir' },
    claudeSwap: { zh: '✗ 换凭据', en: '✗ Swaps creds' },
    ccHaha: { zh: '✗ 单工作区', en: '✗ Single space' },
    amux: { zh: '✗ 仅分支', en: '✗ Worktrees' },
  },
  {
    id: 'cleanup',
    need: { zh: '防膨胀清缓存', en: 'Auto cache cleanup' },
    musedesk: { zh: '✓ 内置', en: '✓ Built-in' },
    officialRc: { zh: '✗ 无', en: '✗ No' },
    claudeSwap: { zh: '✗ 无', en: '✗ No' },
    ccHaha: { zh: '✗ 手动迁', en: '✗ Manual' },
    amux: { zh: '△ 较激进', en: '△ Aggressive' },
  },
  {
    id: 'mobile',
    need: { zh: '手机与微信', en: 'Mobile & WeChat' },
    musedesk: { zh: '安卓/微信', en: 'Android/Web' },
    officialRc: { zh: '官方双端', en: 'iOS & Android' },
    claudeSwap: { zh: '✗ 无', en: '✗ CLI only' },
    ccHaha: { zh: '双端+微信', en: 'iOS/And/IM' },
    amux: { zh: '原生iOS', en: 'Native iOS' },
  },
  {
    id: 'api',
    need: { zh: 'API / 代理', en: 'API keys & proxies' },
    musedesk: { zh: '✓ 支持', en: '✓ Yes' },
    officialRc: { zh: '✗ 仅订阅', en: '✗ Plans only' },
    claudeSwap: { zh: '✗ 仅订阅', en: '✗ Plans only' },
    ccHaha: { zh: '✓ 支持', en: '✓ Yes' },
    amux: { zh: '✓ 支持', en: '✓ Yes' },
  },
];

export const COMPARE_HONEST_FOOTNOTE: Record<SeoLocale, string> = {
  'zh-CN':
    'MuseDesk 源码公开（PolyForm NC 1.0，非 OSI），暂无原生 iOS App（iPhone 走 Safari 网页或微信）；macOS/Linux 节点约 17 MB，Windows 现走 WSL2，桌面签名包准备中。',
  en: 'Source-available (PolyForm NC 1.0, not OSI). No native iOS app yet (iPhone uses Safari Web/PWA or WeChat). macOS/Linux host binary ~17 MB; Windows runs via WSL2 while signed desktop installers roll out.',
};

export interface DeepCompareEntry {
  path: string;
  label: string;
  note: string;
}

export const DEEP_COMPARE_LINKS: Record<SeoLocale, DeepCompareEntry[]> = {
  en: [
    { path: '/vs/claude-code-remote-control', label: 'MuseDesk vs Official /rc', note: 'API keys, reconnects, Codex handoff & iOS trade-offs' },
    { path: '/vs/claude-swap', label: 'MuseDesk vs claude-swap', note: 'Credential rotation vs separate local SQLite databases' },
    { path: '/vs/tailscale-tmux-ssh', label: 'MuseDesk vs Tailscale + tmux + SSH', note: 'Terminal SSH on mobile vs diff cards & tap approvals' },
    { path: '/vs/amux', label: 'MuseDesk vs amux', note: 'Native Apple apps vs Windows/Android/WeChat & DB isolation' },
    { path: '/faq', label: 'Full FAQ (16 Q&As)', note: 'Privacy, licensing, multi-account & platform boundaries' },
  ],
  'zh-CN': [
    { path: '/zh/vs/cc-haha', label: 'MuseDesk vs cc-haha 实测对比', note: '多端生态与双号分库、轻量化占用的真实取舍' },
    { path: '/zh/guides/weixin-yuancheng-kongzhi-claude-code', label: '微信与手机远程指挥 4 方案横评', note: '官方 /rc、cc-haha、Tailscale+SSH 与 MuseDesk 对比' },
    { path: '/zh/guides/claude-code-xianliu-qiehuan-codex', label: 'Claude Code 限流切 Codex 指南', note: '零依赖脚本与同对话无缝切换对比' },
    { path: '/zh/guides/yiji-duozhanghao-claude-code-geli', label: '一台电脑双号分库隔离指南', note: '为什么只设 CLAUDE_CONFIG_DIR 还会串记忆' },
    { path: '/zh/faq', label: '常见问题（16 条直答）', note: '数据隐私、iOS 现状与 PolyForm NC 1.0 免费边界' },
  ],
};
