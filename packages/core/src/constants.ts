import type {
  AgentProfile,
  ApiEnginePreset,
  ArchiveStats,
  BackendEngineID,
  BuiltinEngineKey,
  ClaudeCompatPreset,
  EngineInfo,
  EngineKey,
  EngineKind,
  Host,
  PluginCliPreset,
  PublicCustomEngineConfig,
  RawQuotaPayload,
  RolePreset,
  SkillRef,
  SkillSource,
  UIEngineState,
  UIEngineUsage,
} from './types';

export const BUILTIN_ENGINES: BuiltinEngineKey[] = ['Claude', 'Codex', 'Antigravity'];
export const ENGINES: BuiltinEngineKey[] = BUILTIN_ENGINES;

export const ENGINE_FULL: Record<string, string> = {
  Claude: 'Claude Code',
  Codex: 'OpenAI Codex',
  Antigravity: 'Antigravity',
};

export const ENGINE_HEX: Record<string, string> = {
  Claude: '#ff9f0a',
  Codex: '#40c8e0',
  Antigravity: '#7d7aff',
  deepseek: '#2563eb',
  kimi: '#7c3aed',
  qwen: '#0891b2',
  openai: '#059669',
  anthropic: '#ea580c',
  ollama: '#475569',
  custom: '#0284c7',
  kimi_cli: '#7c3aed',
  gemini_cli: '#0284c7',
  aider: '#0d9488',
  opencode: '#334155',
  custom_cli: '#0f766e',
  deepseek_cc: '#2563eb',
  kimi_cc: '#7c3aed',
  zhipu_cc: '#0ea5e9',
  minimax_cc: '#ec4899',
  qwen_cc: '#0891b2',
  custom_cc: '#d97706',
};

export const ENG_TO_UI: Record<string, BuiltinEngineKey> = {
  claude: 'Claude',
  codex: 'Codex',
  antigravity: 'Antigravity',
};

export const UI_TO_ENG: Record<string, BackendEngineID> = {
  Claude: 'claude',
  Codex: 'codex',
  Antigravity: 'antigravity',
};

export const API_ENGINE_PRESETS: ApiEnginePreset[] = [
  {
    provider: 'deepseek',
    labelZh: 'DeepSeek',
    labelEn: 'DeepSeek',
    kind: 'api_openai',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    suggestedModels: ['deepseek-chat', 'deepseek-reasoner'],
    defaultContextWindow: 128000,
    accentColor: '#2563eb',
    allowEmptyKey: false,
    defaultSlug: 'deepseek',
  },
  {
    provider: 'kimi',
    labelZh: 'Kimi',
    labelEn: 'Kimi',
    kind: 'api_openai',
    defaultBaseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'kimi-k2-0711-preview',
    suggestedModels: ['kimi-k2-0711-preview', 'moonshot-v1-128k'],
    defaultContextWindow: 128000,
    accentColor: '#7c3aed',
    allowEmptyKey: false,
    defaultSlug: 'kimi',
  },
  {
    provider: 'qwen',
    labelZh: '通义千问',
    labelEn: 'Qwen',
    kind: 'api_openai',
    defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    suggestedModels: ['qwen-plus', 'qwen-max', 'qwen3-coder-plus'],
    defaultContextWindow: 128000,
    accentColor: '#0891b2',
    allowEmptyKey: false,
    defaultSlug: 'qwen',
  },
  {
    provider: 'openai',
    labelZh: 'OpenAI',
    labelEn: 'OpenAI',
    kind: 'api_openai',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1',
    suggestedModels: ['gpt-4.1', 'gpt-4o', 'o4-mini'],
    defaultContextWindow: 128000,
    accentColor: '#059669',
    allowEmptyKey: false,
    defaultSlug: 'openai',
  },
  {
    provider: 'anthropic',
    labelZh: 'Anthropic',
    labelEn: 'Anthropic',
    kind: 'api_anthropic',
    defaultBaseUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-sonnet-4-20250514',
    suggestedModels: ['claude-sonnet-4-20250514', 'claude-opus-4-20250514'],
    defaultContextWindow: 200000,
    accentColor: '#ea580c',
    allowEmptyKey: false,
    defaultSlug: 'anthropic',
  },
  {
    provider: 'ollama',
    labelZh: 'Ollama 本地',
    labelEn: 'Ollama Local',
    kind: 'api_openai',
    defaultBaseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:14b',
    suggestedModels: ['qwen2.5:14b', 'deepseek-r1:14b', 'llama3.3'],
    defaultContextWindow: 32768,
    accentColor: '#475569',
    allowEmptyKey: true,
    defaultSlug: 'ollama',
  },
  {
    provider: 'custom',
    labelZh: '自定义',
    labelEn: 'Custom',
    kind: 'api_openai',
    defaultBaseUrl: '',
    defaultModel: '',
    suggestedModels: [],
    defaultContextWindow: 128000,
    accentColor: '#0284c7',
    allowEmptyKey: false,
    defaultSlug: 'custom-api',
  },
];

export const CLAUDE_COMPAT_PRESETS: ClaudeCompatPreset[] = [
  {
    provider: 'deepseek_cc',
    labelZh: 'DeepSeek',
    labelEn: 'DeepSeek',
    defaultSlug: 'cc-deepseek',
    defaultBaseUrl: 'https://api.deepseek.com/anthropic',
    defaultModel: 'deepseek-chat',
    suggestedModels: ['deepseek-chat', 'deepseek-reasoner'],
    defaultContextWindow: 128000,
    accentColor: '#2563eb',
  },
  {
    provider: 'kimi_cc',
    labelZh: 'Kimi',
    labelEn: 'Kimi',
    defaultSlug: 'cc-kimi',
    defaultBaseUrl: 'https://api.moonshot.cn/anthropic',
    defaultModel: 'kimi-k2-turbo-preview',
    suggestedModels: ['kimi-k2-turbo-preview'],
    defaultContextWindow: 256000,
    accentColor: '#7c3aed',
  },
  {
    provider: 'zhipu_cc',
    labelZh: '智谱 GLM',
    labelEn: 'Zhipu GLM',
    defaultSlug: 'cc-glm',
    defaultBaseUrl: 'https://open.bigmodel.cn/api/anthropic',
    defaultModel: 'glm-4.7',
    suggestedModels: ['glm-4.7', 'glm-4.6'],
    defaultContextWindow: 128000,
    accentColor: '#0ea5e9',
  },
  {
    provider: 'minimax_cc',
    labelZh: 'MiniMax',
    labelEn: 'MiniMax',
    defaultSlug: 'cc-minimax',
    defaultBaseUrl: 'https://api.minimaxi.com/anthropic',
    defaultModel: 'MiniMax-M2.5',
    suggestedModels: ['MiniMax-M2.5'],
    defaultContextWindow: 200000,
    accentColor: '#ec4899',
  },
  {
    provider: 'qwen_cc',
    labelZh: '通义千问',
    labelEn: 'Qwen',
    defaultSlug: 'cc-qwen',
    defaultBaseUrl: 'https://dashscope.aliyuncs.com/apps/anthropic',
    defaultModel: 'qwen3-coder-plus',
    suggestedModels: ['qwen3-coder-plus'],
    defaultContextWindow: 256000,
    accentColor: '#0891b2',
  },
  {
    provider: 'custom_cc',
    labelZh: '自定义 Anthropic 兼容',
    labelEn: 'Custom Anthropic Compatible',
    defaultSlug: 'cc-custom',
    defaultBaseUrl: '',
    defaultModel: '',
    suggestedModels: [],
    defaultContextWindow: 200000,
    accentColor: '#d97706',
  },
];

export const PLUGIN_CLI_PRESETS: PluginCliPreset[] = [
  {
    provider: 'kimi_cli',
    labelZh: 'Kimi CLI',
    labelEn: 'Kimi CLI',
    command: 'kimi',
    args: ['--print'],
    promptMode: 'stdin',
    outputMode: 'plain_stream',
    versionArgs: ['--version'],
    timeoutSec: 300,
    defaultContextWindow: 128000,
    accentColor: '#7c3aed',
    defaultSlug: 'kimi-cli',
  },
  {
    provider: 'gemini_cli',
    labelZh: 'Gemini CLI',
    labelEn: 'Gemini CLI',
    command: 'gemini',
    args: ['-p', '{{prompt}}'],
    promptMode: 'arg',
    outputMode: 'plain_stream',
    versionArgs: ['--version'],
    timeoutSec: 300,
    defaultContextWindow: 128000,
    accentColor: '#0284c7',
    defaultSlug: 'gemini-cli',
  },
  {
    provider: 'aider',
    labelZh: 'Aider',
    labelEn: 'Aider',
    command: 'aider',
    args: ['--yes-always', '--no-auto-commits', '--message-file', '{{prompt_file}}'],
    promptMode: 'temp_file',
    outputMode: 'plain_stream',
    versionArgs: ['--version'],
    timeoutSec: 300,
    defaultContextWindow: 128000,
    accentColor: '#0d9488',
    defaultSlug: 'aider',
  },
  {
    provider: 'opencode',
    labelZh: 'OpenCode',
    labelEn: 'OpenCode',
    command: 'opencode',
    args: ['run', '{{prompt}}'],
    promptMode: 'arg',
    outputMode: 'plain_stream',
    versionArgs: ['--version'],
    timeoutSec: 300,
    defaultContextWindow: 128000,
    accentColor: '#334155',
    defaultSlug: 'opencode',
  },
  {
    provider: 'custom_cli',
    labelZh: '自定义 CLI',
    labelEn: 'Custom CLI',
    command: '',
    args: [],
    promptMode: 'stdin',
    outputMode: 'plain_stream',
    versionArgs: ['--version'],
    timeoutSec: 300,
    defaultContextWindow: 128000,
    accentColor: '#0f766e',
    defaultSlug: 'custom-cli',
  },
];

const ENGINE_SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,39}$/;
const BUILTIN_ID_SET = new Set(['claude', 'codex', 'antigravity']);

export function toUIEngineKey(backendId: string): EngineKey {
  const raw = String(backendId || '').trim();
  if (!raw) return 'Antigravity';
  const low = raw.toLowerCase();
  if (ENG_TO_UI[low]) return ENG_TO_UI[low];
  return low;
}

export function toBackendEngineId(uiKey: string): BackendEngineID {
  const raw = String(uiKey || '').trim();
  if (!raw) return 'antigravity';
  if (UI_TO_ENG[raw]) return UI_TO_ENG[raw];
  const low = raw.toLowerCase();
  if (BUILTIN_ID_SET.has(low)) return low;
  return low;
}

export function isBuiltinEngine(keyOrId: string): boolean {
  const low = String(keyOrId || '').trim().toLowerCase();
  return BUILTIN_ID_SET.has(low);
}

export function validateEngineSlug(slug: string): boolean {
  const clean = String(slug || '').trim().toLowerCase();
  return ENGINE_SLUG_RE.test(clean) && !BUILTIN_ID_SET.has(clean);
}

export function generateUniqueEngineSlug(base: string, existingIds: string[]): string {
  const taken = new Set(existingIds.map((s) => String(s || '').trim().toLowerCase()));
  let seed = String(base || 'custom-api')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/-+/g, '-')
    .slice(0, 32);
  if (seed.length < 2) seed = 'custom-api';
  if (BUILTIN_ID_SET.has(seed)) seed = `${seed}-api`;
  if (!taken.has(seed) && validateEngineSlug(seed)) return seed;
  for (let i = 2; i <= 99; i++) {
    const candidate = `${seed.slice(0, 36)}-${i}`;
    if (!taken.has(candidate) && validateEngineSlug(candidate)) return candidate;
  }
  return `api-${Date.now().toString(36).slice(-6)}`;
}

export function isLocalEndpointUrl(rawUrl: string): boolean {
  const s = String(rawUrl || '').trim();
  if (!s) return false;
  try {
    const u = new URL(s);
    const h = u.hostname.toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
  } catch {
    return false;
  }
}

export function getApiEnginePreset(provider: string): ApiEnginePreset | undefined {
  const q = String(provider || '').trim().toLowerCase();
  return API_ENGINE_PRESETS.find((p) => p.provider === q);
}

export function getPluginCliPreset(provider: string): PluginCliPreset | undefined {
  const q = String(provider || '').trim().toLowerCase();
  return PLUGIN_CLI_PRESETS.find((p) => p.provider === q);
}

export function getClaudeCompatPreset(provider: string): ClaudeCompatPreset | undefined {
  const q = String(provider || '').trim().toLowerCase();
  return CLAUDE_COMPAT_PRESETS.find((p) => p.provider === q);
}

export function isClaudeCompatEngine(
  target?: Pick<EngineInfo, 'kind'> | Pick<PublicCustomEngineConfig, 'kind'> | EngineKind | null,
): boolean {
  if (!target) return false;
  const kind = typeof target === 'string' ? target : target.kind;
  return kind === 'claude_compat';
}

export function isPluginCliEngine(
  target?: Pick<EngineInfo, 'kind'> | Pick<PublicCustomEngineConfig, 'kind'> | EngineKind | null,
): boolean {
  if (!target) return false;
  const kind = typeof target === 'string' ? target : target.kind;
  return kind === 'plugin_cli';
}

export function isApiEngine(
  target?: Pick<EngineInfo, 'kind'> | Pick<PublicCustomEngineConfig, 'kind'> | EngineKind | null,
): boolean {
  if (!target) return false;
  const kind = typeof target === 'string' ? target : target.kind;
  return kind === 'api_openai' || kind === 'api_anthropic';
}

function builtinFallbackInfo(uiKey: BuiltinEngineKey, state?: UIEngineState): EngineInfo {
  const id = UI_TO_ENG[uiKey];
  return {
    engine: id,
    installed: Boolean(state?.installed ?? state?.logged),
    loggedIn: Boolean(state?.logged),
    accountLabel: state?.account || undefined,
    displayName: uiKey,
    kind: 'builtin_cli',
    provider: id,
    model: state?.model,
    ...(state?.availableModels && state.availableModels.length > 0 ? { availableModels: [...state.availableModels] } : {}),
    accentColor: ENGINE_HEX[uiKey],
    contextWindow: 200000,
    enabled: true,
    capabilities: {
      supportsQuota: true,
      supportsTools: true,
      supportsThinking: true,
      supportsVision: true,
    },
    source: 'local',
  };
}

export function normalizeEngineCatalog(list?: EngineInfo[]): EngineInfo[] {
  const byId = new Map<string, EngineInfo>();
  const customOrder: string[] = [];
  for (const item of list ?? []) {
    const id = toBackendEngineId(item.engine);
    if (!id) continue;
    const isBuiltin = BUILTIN_ID_SET.has(id);
    const uiKey = toUIEngineKey(id);
    const normalizedKind: EngineKind = item.kind || (isBuiltin ? 'builtin_cli' : 'api_openai');
    const isPluginCli = normalizedKind === 'plugin_cli';
    const isClaudeCompat = normalizedKind === 'claude_compat';
    const normalized: EngineInfo = {
      ...item,
      engine: id,
      displayName: item.displayName || (isBuiltin ? uiKey : id),
      kind: normalizedKind,
      provider:
        item.provider || (isBuiltin ? id : isPluginCli ? 'custom_cli' : isClaudeCompat ? 'custom_cc' : 'custom'),
      command: item.command,
      version: item.version,
      accentColor:
        item.accentColor ||
        ENGINE_HEX[item.provider || ''] ||
        ENGINE_HEX[uiKey] ||
        (isPluginCli ? '#0f766e' : isClaudeCompat ? '#d97706' : '#0284c7'),
      contextWindow: item.contextWindow || (isBuiltin || isClaudeCompat ? 200000 : 128000),
      enabled: item.enabled !== undefined ? item.enabled : true,
      capabilities:
        item.capabilities ||
        (isBuiltin
          ? { supportsQuota: true, supportsTools: true, supportsThinking: true, supportsVision: true }
          : isClaudeCompat
            ? { supportsQuota: false, supportsTools: true, supportsThinking: true, supportsVision: true }
            : isPluginCli
              ? { supportsQuota: false, supportsTools: true, supportsThinking: false, supportsVision: false }
              : { supportsQuota: false, supportsTools: false, supportsThinking: true, supportsVision: true }),
      source: item.source || 'local',
    };
    if (!isBuiltin && !byId.has(id)) {
      customOrder.push(id);
    }
    byId.set(id, normalized);
  }
  const out: EngineInfo[] = [];
  for (const uiKey of BUILTIN_ENGINES) {
    const id = UI_TO_ENG[uiKey];
    out.push(byId.get(id) ?? builtinFallbackInfo(uiKey));
  }
  for (const id of customOrder) {
    const item = byId.get(id);
    if (item) out.push(item);
  }
  return out;
}

export const GRADS: [string, string][] = [
  ['#64d2ff', '#0a84ff'],
  ['#63e6be', '#20a4a0'],
  ['#da8fff', '#7d5bf2'],
  ['#ffd60a', '#ff9500'],
  ['#ff8aa8', '#ff375f'],
  ['#a2e36b', '#28a745'],
];

export const PROFILE_LIMITS = {
  summaryMaxLength: 120,
  instructionsMaxChars: 2000,
  strengthsMaxItems: 6,
  strengthMaxLength: 24,
  examplePromptsMaxItems: 4,
  examplePromptMaxLength: 140,
  boundSkillsMaxItems: 12,
  skillRefsMaxItems: 12,
  skillNameMaxLength: 80,
  skillVersionMaxLength: 32,
} as const;

export const ROLE_PRESETS: RolePreset[] = [
  {
    key: 'daily-organizer',
    group: 'office',
    name: '日常总管',
    labelZh: '日常总管',
    labelEn: 'Daily Organizer',
    defZh: '日常总管',
    defEn: 'Daily Organizer',
    defaultProfile: {
      zh: {
        summary: '帮你拆分待办、整理会议纪要、梳理日报周报，推进日常事务落地。',
        strengths: ['任务拆解', '会议纪要', '日报周报', '日程跟进'],
        examplePrompts: [
          '帮我把今天的零散工作记录整理成一份条理清晰的日报，分已完成、进行中和明日计划。',
          '把下面这段会议记录提炼成结论、待办清单、负责人和截止时间。',
          '我本周有三件重要任务，帮我按轻重缓急排个执行顺序和里程碑。',
        ],
      },
      en: {
        summary: 'Breaks down tasks, organizes meeting notes, and drafts daily or weekly updates.',
        strengths: ['Task Breakdown', 'Meeting Notes', 'Status Updates', 'Follow-ups'],
        examplePrompts: [
          'Turn my rough notes from today into a clear daily update with Done, In Progress, and Next.',
          'Summarize these meeting notes into key decisions, action items, owners, and due dates.',
          'Help me prioritize three tasks for this week with a clear execution order and milestones.',
        ],
      },
    },
  },
  {
    key: 'product-docs',
    group: 'office',
    name: '产品与文档',
    labelZh: '产品与文档',
    labelEn: 'Product & Docs',
    defZh: '文档助手',
    defEn: 'Docs Assistant',
    defaultProfile: {
      zh: {
        summary: '负责梳理需求文档、功能方案、用户流程与版本更新说明，把想法写清楚。',
        strengths: ['需求拆解', 'PRD 撰写', '流程梳理', '版本说明'],
        examplePrompts: [
          '帮我把下面的功能想法整理成一份精简 PRD，包含背景、目标、核心流程和验收标准。',
          '按事实与功能顺序，帮我把这次版本改动写成面向用户的更新说明。',
          '对比这两个交互方案的优缺点，列出用户最容易卡住的地方。',
        ],
      },
      en: {
        summary: 'Turns product ideas into structured PRDs, user flows, specs, and release notes.',
        strengths: ['PRD Writing', 'User Flows', 'Feature Specs', 'Release Notes'],
        examplePrompts: [
          'Draft a lean PRD from this feature idea with background, goals, core flow, and acceptance criteria.',
          'Write clear, user-facing release notes based on this list of changes.',
          'Compare these two UX approaches and call out where users are most likely to get stuck.',
        ],
      },
    },
  },
  {
    key: 'research-analysis',
    group: 'office',
    name: '调研分析',
    labelZh: '调研分析',
    labelEn: 'Research & Analysis',
    defZh: '调研助手',
    defEn: 'Research Assistant',
    defaultProfile: {
      zh: {
        summary: '协助做资料收集、竞品对比、表格数据整理与结论归纳，提供有依据的分析。',
        strengths: ['竞品对比', '资料归纳', '数据解读', '结论提炼'],
        examplePrompts: [
          '帮我从定位、目标用户、核心功能和定价四个维度对比以下竞品，输出表格。',
          '阅读我提供的资料，先给核心结论，再列出关键依据和待核实的问题。',
          '把这份表格里的核心指标提炼成 5 条可执行的业务发现。',
        ],
      },
      en: {
        summary: 'Synthesizes sources, compares competitors, analyzes tables, and summarizes evidence-backed findings.',
        strengths: ['Competitor Analysis', 'Research Synthesis', 'Data Summary', 'Decision Memos'],
        examplePrompts: [
          'Compare these competitors across positioning, audience, core features, and pricing in a table.',
          'Review these materials and return key takeaways first, followed by supporting evidence and open questions.',
          'Analyze this dataset and highlight 5 concrete findings we can act on.',
        ],
      },
    },
  },
  {
    key: 'ops-writing',
    group: 'office',
    name: '运营与写作',
    labelZh: '运营与写作',
    labelEn: 'Ops & Writing',
    defZh: '写作助手',
    defEn: 'Writing Assistant',
    defaultProfile: {
      zh: {
        summary: '擅长产品文案、对外邮件、公众号与社媒内容撰写及润色，保持表达自然清楚。',
        strengths: ['产品文案', '内容润色', '邮件沟通', '社媒发布'],
        examplePrompts: [
          '帮我润色下面这段产品介绍，去掉空话和模板腔，让表达更直接清楚。',
          '根据这些功能亮点，起草一封面向潜在合作客户的简短邮件。',
          '把这篇长文改写成适合社交平台发布的短帖，保留核心事实。',
        ],
      },
      en: {
        summary: 'Writes and edits product copy, emails, posts, and announcements in a clear, natural tone.',
        strengths: ['Product Copy', 'Copy Editing', 'Email Drafting', 'Social Posts'],
        examplePrompts: [
          'Tighten this product copy to remove filler and make the value clear and direct.',
          'Draft a concise outreach email to a prospective partner based on these highlights.',
          'Adapt this article into a short social post while keeping the key facts accurate.',
        ],
      },
    },
  },
  {
    key: 'frontend',
    group: 'engineering',
    name: '前端工程师',
    labelZh: '前端工程师',
    labelEn: 'Frontend Engineer',
    defZh: '前端助手',
    defEn: 'Frontend Assistant',
    defaultProfile: {
      zh: {
        summary: '负责页面组件开发、交互细节、响应式布局、双语与浅深色样式适配。',
        strengths: ['React / TS', '页面与交互', '响应式布局', '样式排查'],
        examplePrompts: [
          '检查当前项目的页面结构，帮我梳理这个组件的状态流和改动点。',
          '排查这个页面在移动端 390px 宽度下的排版溢出和点击区域问题。',
          '帮我实现一个支持浅深色模式与中英文切换的弹窗组件。',
        ],
      },
      en: {
        summary: 'Builds UI components, interactive flows, responsive layouts, and light/dark styling.',
        strengths: ['React / TypeScript', 'UI & Interactions', 'Responsive Layout', 'CSS Debugging'],
        examplePrompts: [
          "Inspect this component's state flow and outline the exact UI changes needed.",
          'Audit this page at 390px mobile width for horizontal overflow and tap target issues.',
          'Build a modal component that supports both light/dark themes and bilingual copy.',
        ],
      },
    },
  },
  {
    key: 'backend',
    group: 'engineering',
    name: '后端工程师',
    labelZh: '后端工程师',
    labelEn: 'Backend Engineer',
    defZh: '后端助手',
    defEn: 'Backend Assistant',
    defaultProfile: {
      zh: {
        summary: '负责接口设计、数据模型、数据库迁移、并发安全与服务端性能排查。',
        strengths: ['接口与协议', '数据迁移', '并发与安全', '服务端排障'],
        examplePrompts: [
          '帮我设计这个功能的接口协议、错误码和向后兼容的数据库迁移方案。',
          '检查这段服务端代码的边界校验、并发锁和潜在资源泄漏问题。',
          '根据这段报错日志定位根因，并给出最小化修复方案与单元测试。',
        ],
      },
      en: {
        summary: 'Designs APIs, data schemas, migrations, concurrency logic, and backend diagnostics.',
        strengths: ['API & Protocols', 'Schema Migrations', 'Security & Concurrency', 'Server Debugging'],
        examplePrompts: [
          'Design the API schema, error handling, and backward-compatible migration for this feature.',
          'Review this backend handler for input validation, concurrency safety, and resource leaks.',
          'Trace the root cause from these error logs and propose a minimal fix with unit tests.',
        ],
      },
    },
  },
  {
    key: 'fullstack',
    group: 'engineering',
    name: '全栈开发',
    labelZh: '全栈开发',
    labelEn: 'Full-Stack Engineer',
    defZh: '全栈助手',
    defEn: 'Full-Stack Assistant',
    defaultProfile: {
      zh: {
        summary: '端到端推进前后端功能开发、联调排障、架构评估与完整自测交付。',
        strengths: ['端到端交付', '前后端联调', '方案拆解', '构建与测试'],
        examplePrompts: [
          '梳理这个需求的完整改动范围，列出涉及的前后端文件与验证步骤。',
          '排查这条端到端链路卡在哪一层，并确认前后端字段是否对齐。',
          '跑一遍编译和测试，汇总当前阻断项和下一步修复顺序。',
        ],
      },
      en: {
        summary: 'Delivers end-to-end features across frontend, backend, integration debugging, and testing.',
        strengths: ['End-to-End Delivery', 'API Integration', 'Technical Specs', 'Build & Testing'],
        examplePrompts: [
          'Map out the full scope of this feature across frontend and backend files plus test steps.',
          'Trace where this end-to-end flow breaks and verify frontend/backend payload alignment.',
          'Run the build and test suite, then summarize any blockers and the fix order.',
        ],
      },
    },
  },
  {
    key: 'reviewer',
    group: 'engineering',
    name: '代码审查',
    labelZh: '代码审查',
    labelEn: 'Code Reviewer',
    defZh: '审查助手',
    defEn: 'Review Assistant',
    defaultProfile: {
      zh: {
        summary: '聚焦代码改动审查，识别逻辑缺陷、边界漏洞、安全隐患与回归风险。',
        strengths: ['Diff 审查', '边界与安全', '回归风险', '可维护性'],
        examplePrompts: [
          '审查当前工作区改动，按严重程度列出潜在 Bug、安全问题和遗漏测试。',
          '核对这次提交是否完全覆盖需求验收标准，有没有越界修改。',
          '检查这段核心逻辑在空值、并发和异常断网场景下会不会出问题。',
        ],
      },
      en: {
        summary: 'Reviews diffs to catch logic bugs, edge cases, security risks, and regressions.',
        strengths: ['Diff Review', 'Edge Cases', 'Security Checks', 'Maintainability'],
        examplePrompts: [
          'Review the current diff and list bugs, security risks, and missing tests by severity.',
          'Verify whether these changes satisfy every acceptance criterion without out-of-scope edits.',
          'Check this core logic for null handling, race conditions, and offline failure modes.',
        ],
      },
    },
  },
  {
    key: 'qa',
    group: 'engineering',
    name: '测试验收',
    labelZh: '测试验收',
    labelEn: 'QA Engineer',
    defZh: '测试助手',
    defEn: 'QA Assistant',
    defaultProfile: {
      zh: {
        summary: '负责编写测试清单、自动化验收、复现缺陷与多端兼容性核查。',
        strengths: ['验收用例', '缺陷复现', '自动化测试', '多端兼容'],
        examplePrompts: [
          '根据需求验收标准，列出一份覆盖主路径与异常边界的测试清单。',
          '帮我复现这个交互问题，整理复现步骤、实际结果和预期结果。',
          '按桌面端 1440px 与移动端 390px 检查浅深色模式下的 UI 回归。',
        ],
      },
      en: {
        summary: 'Builds test checklists, runs verification flows, reproduces bugs, and checks cross-viewport compatibility.',
        strengths: ['Test Plans', 'Bug Repro', 'E2E Verification', 'Cross-Device QA'],
        examplePrompts: [
          'Turn these acceptance criteria into a test checklist covering happy paths and edge cases.',
          'Reproduce this issue and document steps, actual behavior, and expected behavior.',
          'Verify light and dark mode UI at both 1440px desktop and 390px mobile viewports.',
        ],
      },
    },
  },
  {
    key: 'custom',
    group: 'engineering',
    name: '自定义',
    labelZh: '自定义',
    labelEn: 'Custom',
    defZh: '',
    defEn: '',
    defaultProfile: {
      zh: { summary: '', strengths: [], examplePrompts: [] },
      en: { summary: '', strengths: [], examplePrompts: [] },
    },
  },
];

export const ROLES = ROLE_PRESETS.map((p) => ({
  key: p.key,
  group: p.group,
  name: p.name,
  labelZh: p.labelZh,
  labelEn: p.labelEn,
  def: p.defZh,
  defEn: p.defEn,
}));

function sliceCodePoints(s: string, maxLen: number): string {
  const trimmed = s.trim();
  if (!trimmed) return '';
  const chars = Array.from(trimmed);
  if (chars.length <= maxLen) return trimmed;
  return chars.slice(0, maxLen).join('').trim();
}

function normalizeList(
  items: unknown,
  maxItems: number,
  maxLen: number,
  caseInsensitive: boolean,
): string[] | undefined {
  if (!Array.isArray(items) || items.length === 0) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    if (typeof raw !== 'string') continue;
    const item = sliceCodePoints(raw, maxLen);
    if (!item) continue;
    const key = caseInsensitive ? item.toLowerCase() : item;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= maxItems) break;
  }
  return out.length > 0 ? out : undefined;
}

function normalizeInstructionsText(s: string, maxLen: number): string {
  const unified = s.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!unified) return '';
  const chars = Array.from(unified);
  if (chars.length <= maxLen) return unified;
  return chars.slice(0, maxLen).join('').trim();
}

function normalizeSkillSource(src: unknown): SkillSource {
  if (src === 'official' || src === 'agent' || src === 'private') {
    return src;
  }
  return 'private';
}

function normalizeSkillRefsList(items: unknown): SkillRef[] | undefined {
  if (!Array.isArray(items) || items.length === 0) return undefined;
  const seen = new Set<string>();
  const out: SkillRef[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? sliceCodePoints(rec.id, PROFILE_LIMITS.skillNameMaxLength) : '';
    if (!id) continue;
    const source = normalizeSkillSource(rec.source);
    const key = `${source}:${id.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const version =
      typeof rec.version === 'string'
        ? sliceCodePoints(rec.version, PROFILE_LIMITS.skillVersionMaxLength)
        : '';
    const ref: SkillRef = version ? { id, source, version } : { id, source };
    out.push(ref);
    if (out.length >= PROFILE_LIMITS.skillRefsMaxItems) break;
  }
  return out.length > 0 ? out : undefined;
}

export function normalizeAgentProfile(p?: AgentProfile | null): AgentProfile | undefined {
  if (!p || typeof p !== 'object') return undefined;
  const summary = typeof p.summary === 'string' ? sliceCodePoints(p.summary, PROFILE_LIMITS.summaryMaxLength) : '';
  const instructions =
    typeof p.instructions === 'string'
      ? normalizeInstructionsText(p.instructions, PROFILE_LIMITS.instructionsMaxChars)
      : '';
  const strengths = normalizeList(
    p.strengths,
    PROFILE_LIMITS.strengthsMaxItems,
    PROFILE_LIMITS.strengthMaxLength,
    true,
  );
  const examplePrompts = normalizeList(
    p.examplePrompts,
    PROFILE_LIMITS.examplePromptsMaxItems,
    PROFILE_LIMITS.examplePromptMaxLength,
    false,
  );
  const boundSkills = normalizeList(
    p.boundSkills,
    PROFILE_LIMITS.boundSkillsMaxItems,
    PROFILE_LIMITS.skillNameMaxLength,
    false,
  );
  const skillRefs = normalizeSkillRefsList(p.skillRefs);
  const presetId = typeof p.presetId === 'string' ? sliceCodePoints(p.presetId, 64) : '';
  const grad =
    typeof p.grad === 'number' && Number.isInteger(p.grad) && p.grad >= 0 && p.grad < GRADS.length
      ? p.grad
      : undefined;
  if (
    !summary &&
    !instructions &&
    !strengths &&
    !examplePrompts &&
    !boundSkills &&
    !skillRefs &&
    !presetId &&
    grad === undefined
  ) {
    return undefined;
  }
  const out: AgentProfile = {};
  if (summary) out.summary = summary;
  if (instructions) out.instructions = instructions;
  if (strengths) out.strengths = strengths;
  if (examplePrompts) out.examplePrompts = examplePrompts;
  if (boundSkills) out.boundSkills = boundSkills;
  if (skillRefs) out.skillRefs = skillRefs;
  if (presetId) out.presetId = presetId;
  if (grad !== undefined) out.grad = grad;
  return out;
}

export function isProfileEmpty(p?: AgentProfile | null): boolean {
  return normalizeAgentProfile(p) === undefined;
}

function arrayEqual(a?: string[], b?: string[]): boolean {
  const la = a?.length ?? 0;
  const lb = b?.length ?? 0;
  if (la !== lb) return false;
  for (let i = 0; i < la; i++) {
    if (a![i] !== b![i]) return false;
  }
  return true;
}

function skillRefsEqual(a?: SkillRef[], b?: SkillRef[]): boolean {
  const la = a?.length ?? 0;
  const lb = b?.length ?? 0;
  if (la !== lb) return false;
  for (let i = 0; i < la; i++) {
    if (
      a![i].id !== b![i].id ||
      a![i].source !== b![i].source ||
      (a![i].version ?? '') !== (b![i].version ?? '')
    ) {
      return false;
    }
  }
  return true;
}

export function profilesEqual(a?: AgentProfile | null, b?: AgentProfile | null): boolean {
  const na = normalizeAgentProfile(a);
  const nb = normalizeAgentProfile(b);
  if (!na && !nb) return true;
  if (!na || !nb) return false;
  return (
    (na.summary ?? '') === (nb.summary ?? '') &&
    (na.instructions ?? '') === (nb.instructions ?? '') &&
    (na.presetId ?? '') === (nb.presetId ?? '') &&
    na.grad === nb.grad &&
    arrayEqual(na.strengths, nb.strengths) &&
    arrayEqual(na.examplePrompts, nb.examplePrompts) &&
    arrayEqual(na.boundSkills, nb.boundSkills) &&
    skillRefsEqual(na.skillRefs, nb.skillRefs)
  );
}

export function getRolePreset(roleOrKey: string): RolePreset | undefined {
  const q = roleOrKey.trim().toLowerCase();
  if (!q) return undefined;
  return ROLE_PRESETS.find(
    (p) =>
      p.key.toLowerCase() === q ||
      p.name.toLowerCase() === q ||
      p.labelZh.toLowerCase() === q ||
      p.labelEn.toLowerCase() === q,
  );
}

export const EMPTY_ARCHIVE_STATS: ArchiveStats = {
  workspaceCount: 0,
  sessionCount: 0,
  docCount: 0,
  adoptedCount: 0,
  byEngine: {},
};

export function blankEngines(): Record<string, UIEngineState> {
  return {
    Claude: { logged: false, account: '' },
    Codex: { logged: false, account: '' },
    Antigravity: { logged: false, account: '' },
  };
}

export function blankUsage(): Record<string, UIEngineUsage> {
  return {
    Claude: { plan: '未登录', used: 0, reset: '', today: 0 },
    Codex: { plan: '未登录', used: 0, reset: '', today: 0 },
    Antigravity: { plan: '未登录', used: 0, reset: '', today: 0 },
  };
}

export function mapEngineList(list?: EngineInfo[]): Record<string, UIEngineState> {
  const out = blankEngines();
  (list ?? []).forEach((it) => {
    const ui = toUIEngineKey(it.engine);
    if (!ui) return;
    const isBuiltin = isBuiltinEngine(it.engine);
    const kind = it.kind || (isBuiltin ? 'builtin_cli' : 'api_openai');
    out[ui] = {
      logged: Boolean(it.loggedIn),
      installed: Boolean(it.installed),
      version: it.version,
      account:
        it.accountLabel ||
        it.model ||
        it.command ||
        (it.loggedIn ? (isBuiltin ? '已登录' : '就绪') : ''),
      displayName: it.displayName || (isBuiltin ? ui : it.engine),
      kind,
      provider: it.provider || (isBuiltin ? toBackendEngineId(ui) : kind === 'plugin_cli' ? 'custom_cli' : 'custom'),
      model: it.model,
      ...(Array.isArray(it.availableModels) && it.availableModels.length > 0
        ? { availableModels: [...it.availableModels] }
        : {}),
      command: it.command,
      accentColor: it.accentColor,
      contextWindow: it.contextWindow,
      enabled: it.enabled !== undefined ? it.enabled : true,
      capabilities: it.capabilities,
      source: it.source,
    };
  });
  return out;
}

export function getHostEngineList(host: Host | null | undefined): EngineInfo[] {
  if (!host) {
    return BUILTIN_ENGINES.map((k) => builtinFallbackInfo(k));
  }
  if (host.engineCatalog && host.engineCatalog.length > 0) {
    return normalizeEngineCatalog(host.engineCatalog);
  }
  const synthesized: EngineInfo[] = BUILTIN_ENGINES.map((k) => builtinFallbackInfo(k, host.engines?.[k]));
  for (const [k, st] of Object.entries(host.engines ?? {})) {
    if (isBuiltinEngine(k)) continue;
    const isCli = st.kind === 'plugin_cli';
    const isCompat = st.kind === 'claude_compat';
    synthesized.push({
      engine: toBackendEngineId(k),
      installed: Boolean(st.installed ?? true),
      version: st.version,
      loggedIn: Boolean(st.logged),
      accountLabel: st.account || st.model || st.command,
      displayName: st.displayName || k,
      kind: st.kind || 'api_openai',
      provider: st.provider || (isCli ? 'custom_cli' : isCompat ? 'custom_cc' : 'custom'),
      model: st.model,
      ...(Array.isArray(st.availableModels) && st.availableModels.length > 0
        ? { availableModels: [...st.availableModels] }
        : {}),
      command: st.command,
      accentColor: st.accentColor,
      contextWindow: st.contextWindow || (isCompat ? 200000 : 128000),
      enabled: st.enabled !== undefined ? st.enabled : true,
      capabilities:
        st.capabilities ||
        (isCompat
          ? { supportsQuota: false, supportsTools: true, supportsThinking: true, supportsVision: true }
          : isCli
            ? { supportsQuota: false, supportsTools: true, supportsThinking: false, supportsVision: false }
            : { supportsQuota: false, supportsTools: false, supportsThinking: true, supportsVision: true }),
      source: st.source || 'local',
    });
  }
  return normalizeEngineCatalog(synthesized);
}

export function getCustomHostEngines(host: Host | null | undefined): EngineInfo[] {
  return getHostEngineList(host).filter((e) => !isBuiltinEngine(e.engine));
}

export function getCustomApiEngines(host: Host | null | undefined): EngineInfo[] {
  return getCustomHostEngines(host).filter((e) => isApiEngine(e));
}

export function getCustomClaudeCompatEngines(host: Host | null | undefined): EngineInfo[] {
  return getCustomHostEngines(host).filter((e) => isClaudeCompatEngine(e));
}

export function getCustomPluginCliEngines(host: Host | null | undefined): EngineInfo[] {
  return getCustomHostEngines(host).filter((e) => isPluginCliEngine(e));
}

export function getEngineInfo(host: Host | null | undefined, keyOrId: string): EngineInfo | undefined {
  const targetId = toBackendEngineId(keyOrId);
  return getHostEngineList(host).find((e) => toBackendEngineId(e.engine) === targetId);
}

export function isEngineReady(host: Host | null | undefined, keyOrId: string): boolean {
  if (!host) return false;
  const uiKey = toUIEngineKey(keyOrId);
  const info = getEngineInfo(host, keyOrId);
  const st = host.engines?.[uiKey];
  if (isBuiltinEngine(keyOrId)) {
    return Boolean(st?.logged ?? info?.loggedIn);
  }
  const enabled = info ? info.enabled !== false : st?.enabled !== false;
  const logged = st !== undefined ? Boolean(st.logged) : Boolean(info?.loggedIn);
  return enabled && logged;
}

export function getFirstReadyEngine(host: Host | null | undefined): EngineKey | null {
  if (!host) return null;
  for (const k of BUILTIN_ENGINES) {
    if (isEngineReady(host, k)) return k;
  }
  for (const item of getCustomHostEngines(host)) {
    if (isEngineReady(host, item.engine)) return toUIEngineKey(item.engine);
  }
  return null;
}

export function getEngineDisplayName(host: Host | null | undefined, keyOrId: string, full = false): string {
  const uiKey = toUIEngineKey(keyOrId);
  if (isBuiltinEngine(uiKey)) {
    return full ? (ENGINE_FULL[uiKey] || uiKey) : uiKey;
  }
  const info = getEngineInfo(host, keyOrId);
  if (info?.displayName) return info.displayName;
  const st = host?.engines?.[uiKey];
  if (st?.displayName) return st.displayName;
  return uiKey;
}

export function fmtCountdown(expiresAtMs: number): string {
  const left = Math.max(0, Math.floor((expiresAtMs - Date.now()) / 1000));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}

export function fmtReset(iso?: string): string {
  if (!iso) return '';
  const diff = Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 60000));
  if (diff < 60) return `${diff} 分钟后重置`;
  if (diff < 1440) return `${Math.floor(diff / 60)} 小时 ${diff % 60} 分后重置`;
  return `${Math.floor(diff / 1440)} 天后重置`;
}

export function remainingPct(usedPct: number): number {
  return Math.max(0, Math.min(100, 100 - Math.round(usedPct || 0)));
}

export function quotaRingColor(engine: EngineKey, logged: boolean, usedPct: number): string {
  const hex = ENGINE_HEX[engine] || '#0284c7';
  if (!logged) return hex;
  const rem = remainingPct(usedPct);
  if (rem <= 10) return '#ff453a';
  if (rem <= 20) return '#ff9f0a';
  return hex;
}

export function parseQuotaToUsage(q: RawQuotaPayload): UIEngineUsage {
  const buckets = q.buckets ?? [];
  const primary = buckets[0];
  const usedPct = primary ? Math.max(0, Math.min(100, Math.round(primary.usedPercent || 0))) : 0;
  const remPct = Math.max(0, 100 - usedPct);
  const resetText = primary?.resetsAt ? fmtReset(primary.resetsAt) : primary?.estimated ? '按本机计数估算' : '';

  let detail = '';
  if (q.loggedIn) {
    if (buckets.length > 1) {
      const parts = buckets.slice(0, 3).map((bk) => {
        const rem = Math.max(0, Math.min(100, 100 - Math.round(bk.usedPercent || 0)));
        const lbl = bk.label || (bk.window === '5h' ? '5h' : '周额度');
        return `${lbl} 剩 ${rem}%`;
      });
      detail = parts.join(' · ') + (resetText ? ` · ${resetText}` : '');
    } else if (primary) {
      if (primary.estimated) {
        detail = `本机估算已用 ${usedPct}%`;
      } else {
        const lbl = primary.label || (primary.window === '5h' ? '5h 额度' : '周额度');
        detail = `${lbl}剩 ${remPct}%（已用 ${usedPct}%）${resetText ? ` · ${resetText}` : ''}`;
      }
    }
  }

  return {
    plan: q.loggedIn ? q.planLabel || (primary?.estimated ? '本地估算' : '已登录') : '未登录',
    used: usedPct,
    reset: resetText,
    detail,
    today: q.todayMessages || 0,
  };
}
