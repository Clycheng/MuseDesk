import type { GroupWorkflowCreateInput, WorkflowAutoHirePreset } from '@/types/musedesk';

export interface ZeroEngineQuickPreset {
  id: string;
  provider: string;
  slug: string;
  labelZh: string;
  labelEn: string;
  badgeZh: string;
  badgeEn: string;
  baseUrl: string;
  defaultModel: string;
  suggestedModels: readonly string[];
  requiresKey: boolean;
  keyHintZh: string;
  keyHintEn: string;
  accentColor: string;
  contextWindow: number;
}

export const ZERO_ENGINE_QUICK_PRESETS: readonly ZeroEngineQuickPreset[] = [
  {
    id: 'deepseek', provider: 'deepseek', slug: 'deepseek', labelZh: 'DeepSeek', labelEn: 'DeepSeek',
    badgeZh: '高性价比', badgeEn: 'Best value', baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat', suggestedModels: ['deepseek-chat', 'deepseek-reasoner'],
    requiresKey: true, keyHintZh: '在 platform.deepseek.com 复制 sk-... 密钥', keyHintEn: 'Copy sk-... from platform.deepseek.com',
    accentColor: '#2563eb', contextWindow: 128000,
  },
  {
    id: 'kimi', provider: 'kimi', slug: 'kimi', labelZh: 'Kimi', labelEn: 'Kimi',
    badgeZh: '长上下文', badgeEn: 'Long context', baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'kimi-k2-turbo-preview', suggestedModels: ['kimi-k2-turbo-preview', 'kimi-k2-0905-preview', 'moonshot-v1-128k'],
    requiresKey: true, keyHintZh: '在 platform.moonshot.cn 复制 sk-... 密钥', keyHintEn: 'Copy sk-... from platform.moonshot.cn',
    accentColor: '#7c3aed', contextWindow: 128000,
  },
  {
    id: 'glm', provider: 'glm', slug: 'glm', labelZh: '智谱 GLM', labelEn: 'Zhipu GLM',
    badgeZh: '国内直连', badgeEn: 'Direct CN', baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4.7', suggestedModels: ['glm-4.7', 'glm-4.5-air', 'glm-4-plus'],
    requiresKey: true, keyHintZh: '在 bigmodel.cn 控制台复制 API Key', keyHintEn: 'Copy API key from bigmodel.cn',
    accentColor: '#0284c7', contextWindow: 128000,
  },
  {
    id: 'siliconflow', provider: 'siliconflow', slug: 'siliconflow', labelZh: '硅基流动', labelEn: 'SiliconFlow',
    badgeZh: '多模型聚合', badgeEn: 'Multi-model', baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'deepseek-ai/DeepSeek-V3', suggestedModels: ['deepseek-ai/DeepSeek-V3', 'deepseek-ai/DeepSeek-R1', 'Qwen/Qwen2.5-Coder-32B-Instruct'],
    requiresKey: true, keyHintZh: '在 cloud.siliconflow.cn 复制 sk-... 密钥', keyHintEn: 'Copy sk-... from cloud.siliconflow.cn',
    accentColor: '#0d9488', contextWindow: 128000,
  },
  {
    id: 'ollama', provider: 'ollama', slug: 'ollama', labelZh: '本机 Ollama', labelEn: 'Local Ollama',
    badgeZh: '免 Key 离线', badgeEn: 'No key · Local', baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5-coder:14b', suggestedModels: ['qwen2.5-coder:14b', 'deepseek-r1:14b', 'llama3.1:8b'],
    requiresKey: false, keyHintZh: '本机运行无需 API Key，点「测通并启用」自动拉取已装模型', keyHintEn: 'No API key needed locally; click Test & Enable to fetch models',
    accentColor: '#334155', contextWindow: 65536,
  },
];

export interface FirstSquadStarterPrompt {
  id: string;
  labelZh: string;
  labelEn: string;
  promptZh: string;
  promptEn: string;
}

export const FIRST_SQUAD_STARTER_PROMPTS: readonly FirstSquadStarterPrompt[] = [
  {
    id: 'audit', labelZh: '巡检当前项目并出行动清单', labelEn: 'Audit this repo & propose action plan',
    promptZh: '请三位先快速熟悉当前工作区目录结构：产品经理梳理核心功能与用户痛点，全栈开发评估代码架构与可快速落地的改进点，代码审查补充稳定性与安全检查项，最后由产品经理汇总成 3 条今天就能落地的行动清单。',
    promptEn: 'Please inspect this workspace together: PM summarizes key product flows and gaps, Full-Stack Engineer proposes concrete architectural wins, and Code Reviewer highlights reliability/security checks. PM concludes with a 3-item action plan for today.',
  },
  {
    id: 'feature', labelZh: '一起拆解一个新功能并出方案', labelEn: 'Design a new feature together',
    promptZh: '我们准备做一个新需求：请产品经理先给出 1 页精简需求与验收标准，全栈开发给出模块拆分与接口方案，代码审查提前列出 3 个最容易踩坑的边界条件。',
    promptEn: 'We are planning a new feature: PM drafts a lean 1-page spec with acceptance criteria, Full-Stack Engineer outlines module and API design, and Code Reviewer lists the top 3 edge cases to guard against.',
  },
];

export function isMobileOnboardingContext(input?: { userAgent?: string; innerWidth?: number }): boolean {
  const ua = input?.userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const width = input?.innerWidth ?? (typeof window !== 'undefined' ? window.innerWidth : 1280);
  if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua)) return true;
  return width > 0 && width < 768;
}

export function buildFirstSquadGroupPayload(isEn: boolean): {
  groupName: string;
  workflow: GroupWorkflowCreateInput;
  autoHirePresets: WorkflowAutoHirePreset[];
} {
  const autoHirePresets: WorkflowAutoHirePreset[] = [
    { presetId: 'starter-pm', name: isEn ? 'Product Manager' : '产品经理', role: isEn ? 'Product Manager' : '产品经理' },
    { presetId: 'starter-dev', name: isEn ? 'Full-Stack Dev' : '全栈开发', role: isEn ? 'Full-Stack Engineer' : '全栈开发' },
    { presetId: 'starter-reviewer', name: isEn ? 'Code Reviewer' : '代码审查', role: isEn ? 'Code Reviewer' : '代码审查' },
  ];
  return {
    groupName: isEn ? '3-Agent AI Squad' : '3 人 AI 协作小组',
    workflow: {
      templateId: 'starter_trio_squad',
      gateMode: 'auto',
      steps: [
        { stepId: 's1', title: isEn ? 'Clarify Scope' : '梳理目标与方案', presetId: 'starter-pm' },
        { stepId: 's2', title: isEn ? 'Build & Verify' : '工程实现与自测', presetId: 'starter-dev' },
        { stepId: 's3', title: isEn ? 'Review & Harden' : '质量审查与兜底', presetId: 'starter-reviewer', isReviewStep: true, rejectTargetStepIndex: 1 },
      ],
    },
    autoHirePresets,
  };
}

export function resolveOllamaPreProbeModel(
  res: { ok: boolean; source?: string; models: string[]; warning?: string; error?: string },
  currentModel: string,
): { ok: true; model: string; models: string[] } | { ok: false; reason: 'unreachable' | 'empty'; detail?: string } {
  if (!res.ok) return { ok: false, reason: 'unreachable', detail: res.error };
  if (res.source !== 'live' || res.models.length === 0) {
    return { ok: false, reason: 'empty', detail: res.warning };
  }
  const cur = currentModel.trim();
  return { ok: true, model: cur && res.models.includes(cur) ? cur : res.models[0], models: res.models };
}
