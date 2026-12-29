import type { Agent } from './types';

export type IntentWorkflowScenarioId =
  | 'market-pain-research'
  | 'short-video-remake'
  | 'software-delivery'
  | 'content-growth'
  | 'customer-sales-support'
  | 'generic-goal';

export interface IntentAgentCandidate {
  id: string;
  rawId?: string;
  name: string;
  role: string;
  summary?: string;
  skills?: string[];
  workspace?: string;
  isPlatformAdmin?: boolean;
}

export interface IntentWorkflowStepDraft {
  stepId: string;
  title: string;
  role: string;
  prompt: string;
  recommendedSkillIds: string[];
  matchedAgentId: string | null;
  matchedAgentName: string | null;
  isReviewStep?: boolean;
}

export interface IntentWorkflowDraft {
  scenarioId: IntentWorkflowScenarioId;
  scenarioLabel: string;
  intent: string;
  groupName: string;
  description: string;
  workflowMode: 'workflow';
  steps: IntentWorkflowStepDraft[];
  matchedAgentIds: string[];
  unmatchedRoles: string[];
  leadAgentId: string | null;
  recommendedSkillIds: string[];
}

export interface IntentWorkflowExample {
  id: string;
  scenarioId: IntentWorkflowScenarioId;
  label: string;
  intent: string;
}

interface ScenarioStepBlueprint {
  stepId: string;
  title: string;
  role: string;
  roleKeywords: string[];
  promptTemplate: string;
  recommendedSkillIds: string[];
  isReviewStep?: boolean;
}

interface ScenarioBlueprint {
  id: Exclude<IntentWorkflowScenarioId, 'generic-goal'>;
  label: string;
  defaultGroupName: string;
  description: string;
  keywords: string[];
  recommendedSkillIds: string[];
  steps: ScenarioStepBlueprint[];
}

function makeStep(
  stepId: string,
  title: string,
  role: string,
  roleKeywords: string[],
  promptTemplate: string,
  recommendedSkillIds: string[],
  isReviewStep = false,
): ScenarioStepBlueprint {
  return { stepId, title, role, roleKeywords, promptTemplate, recommendedSkillIds, ...(isReviewStep ? { isReviewStep: true } : {}) };
}

const SCENARIO_BLUEPRINTS: ScenarioBlueprint[] = [
  {
    id: 'market-pain-research',
    label: '市场痛点挖掘与竞品调研',
    defaultGroupName: '市场痛点与竞品调研组',
    description: '从合规公开信源挖掘真实用户痛点与付费意愿信号，筛选机会并输出可验证 MVP 排期。',
    keywords: ['痛点', '调研', '竞品', '市场', '选品', '用户需求', 'market', 'research', 'pain', '付费意愿', 'wtp', '机会挖掘', '行业分析'],
    recommendedSkillIds: ['market-pain-miner', 'market-research', 'competitor-analysis'],
    steps: [
      makeStep('step_pain_mining', '痛点情报挖掘', '市场痛点调研员', ['痛点', '调研', '市场', '情报', '用户研究', '分析师', 'market', 'research', 'pain', 'analyst'], '围绕「{intent}」，按合规公开信源挖掘真实用户高频吐槽、替代方案成本与 WTP 付费意愿信号，输出带来源链接的证据表。', ['market-pain-miner', 'market-research']),
      makeStep('step_opportunity_sizing', '机会筛选与商业论证', '竞品与商业分析师', ['竞品', '商业', '战略', '分析师', '市场', '产品', 'competitor', 'business', 'strategy'], '基于上一环节的痛点证据，对标 3-5 个直接/替代竞品，完成定价毛利粗算并筛选 Top 3 切入机会。', ['market-research', 'competitor-analysis', 'decision-memo']),
      makeStep('step_validation_plan', '验证方案与落地排期', '产品规划与评审', ['产品', '规划', '评审', '项目', '负责人', 'pm', 'product', 'review', 'lead'], '把入选机会落成 7-14 天最低成本验证方案、MVP 范围与否定假设（Kill Criteria），复核逻辑漏洞后定稿。', ['prd-spec-writer', 'proposal-audit'], true),
    ],
  },
  {
    id: 'short-video-remake',
    label: '短视频拆片与爆款复刻',
    defaultGroupName: '短视频爆款复刻组',
    description: '围绕参考爆款完成链接拉取、逐镜拉片拆解、分镜脚本改编与成片复刻质检。',
    keywords: ['短视频', '抖音', '小红书', '视频', '拆片', '复刻', '剪辑', 'video', 'reels', '拉片', '分镜', '口播', 'tiktok', 'shorts'],
    recommendedSkillIds: ['short-video-fetch', 'short-video-deconstruct', 'social-copywriting', 'editorial-critique'],
    steps: [
      makeStep('step_video_deconstruct', '爆款链接抓取与拉片拆解', '短视频拉片分析师', ['短视频', '拉片', '拆片', '视频', '抖音', '小红书', '素材', 'video', 'deconstruct', 'fetch'], '围绕「{intent}」，合规拉取或接收参考视频，按镜头切分、前 3 秒钩子与节奏结构输出拉片拆解表。', ['short-video-fetch', 'short-video-deconstruct']),
      makeStep('step_storyboard_script', '分镜脚本与素材清单', '短视频编导与文案', ['编导', '脚本', '文案', '分镜', '口播', '内容', 'director', 'script', 'copy'], '基于拉片结构重写本土化分镜脚本、口播台词、字幕节奏与待拍/待配素材清单。', ['social-copywriting', 'plain-tone-polish']),
      makeStep('step_remake_qa', '成片复刻与质检', '短视频质检主编', ['质检', '审稿', '主编', '复刻', '剪辑', '审核', 'editorial', 'review', 'qa'], '逐条核对节奏卡点、信息密度、合规表述与转化钩子，不达标则指出具体修改秒数与替换台词。', ['editorial-critique'], true),
    ],
  },
  {
    id: 'software-delivery',
    label: '软件产品研发与发版闭环',
    defaultGroupName: '产品研发交付闭环组',
    description: '覆盖需求边界确认、编码实现、代码审查与独立测试验收的完整软件交付流水线。',
    keywords: ['开发', '研发', '代码', '写程序', 'bug', '测试', '上线', '网站', 'app', 'dev', 'code', '前端', '后端', '全栈', '接口', '重构', '发版'],
    recommendedSkillIds: ['prd-spec-writer', 'code-review-guard', 'proposal-audit'],
    steps: [
      makeStep('step_spec_boundary', '需求与边界确认', '产品经理', ['产品', '需求', 'prd', 'pm', '规划', 'product', 'spec'], '围绕「{intent}」，拆解功能范围、边界条件、非目标与可量化验收标准。', ['prd-spec-writer', 'decision-memo']),
      makeStep('step_coding_impl', '编码实现', '研发工程师', ['研发', '开发', '工程', '前端', '后端', '全栈', '代码', '架构', 'dev', 'engineer', 'coder'], '按确认后的需求与验收标准完成最小清晰实现、补齐单元测试并自跑本地校验。', ['code-review-guard']),
      makeStep('step_code_review', '代码审查', '代码审查员', ['审查', 'review', '架构', '安全', 'guard', 'architect'], '重点核查安全、并发、数据一致性、边界条件与代码洁癖，存在阻塞缺陷则退回修复。', ['code-review-guard'], true),
      makeStep('step_independent_qa', '独立测试验收', '测试工程师', ['测试', 'qa', '验收', '质量', 'test', 'verify'], '对照验收标准逐项执行真实回归与异常路径验证，附可复现证据并给出放行或打回结论。', ['proposal-audit'], true),
    ],
  },
  {
    id: 'content-growth',
    label: '内容增长与自媒体运营',
    defaultGroupName: '内容增长运营组',
    description: '串联受众痛点选题、平台原生文案起草与分发转化复盘，稳定产出高转化内容。',
    keywords: ['公众号', '运营', '选题', '文案', '增长', '获客', '推广', 'seo', 'content', 'growth', '自媒体', '文章', '推文', '种草', '流量'],
    recommendedSkillIds: ['market-pain-miner', 'social-copywriting', 'plain-tone-polish', 'editorial-critique'],
    steps: [
      makeStep('step_topic_positioning', '选题与受众痛点定位', '增长策划与选题官', ['选题', '增长', '策划', '运营', '获客', '调研', 'seo', 'growth', 'research'], '围绕「{intent}」，提炼目标受众最急迫的 3 个场景痛点与差异化切入角度，锁定核心选题与转化动作。', ['market-pain-miner', 'market-research']),
      makeStep('step_content_drafting', '内容起草与视觉包装', '内容主笔与文案', ['文案', '主笔', '写作', '内容', '公众号', '编辑', 'copy', 'writer', 'content'], '撰写自然流畅、去 AI 套话的正文初稿，并配套 3 组标题、封面文案与配图/排版建议。', ['social-copywriting', 'plain-tone-polish']),
      makeStep('step_distribution_review', '分发复盘与转化优化', '主编审稿与转化复盘', ['审稿', '主编', '复盘', '转化', '数据', '运营', 'editorial', 'review', 'analytics'], '从开头钩子、逻辑密度与 CTA 转化逐项把关，输出发布检查表与后续数据复盘指标。', ['editorial-critique', 'spreadsheet-insights'], true),
    ],
  },
  {
    id: 'customer-sales-support',
    label: '客户支持与线索转化',
    defaultGroupName: '客户支持与转化组',
    description: '把客户工单与商机线索拆成事实核查、方案回复起草与根因复盘三步闭环。',
    keywords: ['客服', '工单', '销售', '线索', '客户', '售后', 'support', 'sales', '客诉', '跟进', '报价', '谈判', 'crm', 'bd'],
    recommendedSkillIds: ['doc-structuring', 'business-email', 'weekly-report'],
    steps: [
      makeStep('step_ticket_triage', '问题归类与事实核查', '客户支持专员', ['客服', '支持', '工单', '售后', '客户', '排查', 'support', 'service'], '围绕「{intent}」，梳理客户背景、诉求分级与已核实事实，标清待确认信息与紧急度。', ['doc-structuring', 'meeting-minutes']),
      makeStep('step_solution_reply', '方案拟定与回复起草', '销售与客户成功顾问', ['销售', '线索', '商务', '客户成功', 'bd', '顾问', '沟通', 'sales', 'email', 'outreach'], '针对已核实情况给出可执行解决方案、报价/推进节奏与得体清晰的对外沟通回复稿。', ['business-email', 'proposal-audit']),
      makeStep('step_root_cause_retro', '根因沉淀与复盘', '服务质量复盘专员', ['复盘', '质量', '审核', '运营', '分析', '总结', 'review', 'qa', 'analyst'], '复核对外承诺边界与风险条款，提炼高频问题 FAQ、流失/卡点根因与下阶段改进项。', ['weekly-report', 'spreadsheet-insights'], true),
    ],
  },
];

const GENERIC_STEPS: ScenarioStepBlueprint[] = [
  makeStep('step_scope_breakdown', '信息梳理与方案拆解', '方案梳理专员', ['梳理', '规划', '产品', '助理', '秘书', '分析', 'pm', 'analyst', 'plan'], '围绕「{intent}」，整理现有背景与约束条件，拆解关键子任务、依赖项与交付标准。', ['doc-structuring', 'decision-memo']),
  makeStep('step_core_execution', '核心执行与产出', '核心执行专员', ['执行', '研发', '开发', '文案', '运营', '设计', '制作', 'builder', 'writer', 'specialist'], '按拆解方案推进核心交付物制作，确保事实可核查、步骤清晰且可直接落地。', ['plain-tone-polish', 'spreadsheet-insights']),
  makeStep('step_quality_delivery', '质量复核与交付汇总', '质量复核专员', ['复核', '审查', '质检', '审稿', '测试', '负责人', 'review', 'audit', 'qa', 'lead'], '对照目标逐项检查遗漏、口径矛盾与边界风险，汇总最终可交付成品与下一步行动清单。', ['proposal-audit', 'weekly-report'], true),
];

export const INTENT_WORKFLOW_EXAMPLES: IntentWorkflowExample[] = [
  { id: 'ex-market-pain', scenarioId: 'market-pain-research', label: '挖掘市场痛点与竞品机会', intent: '挖掘目标行业真实用户痛点、付费意愿信号与竞品短板，输出可验证 MVP 机会' },
  { id: 'ex-short-video', scenarioId: 'short-video-remake', label: '短视频拆片复刻', intent: '拉取抖音和小红书爆款短视频做逐镜拆片、分镜脚本与成片复刻质检' },
  { id: 'ex-software-dev', scenarioId: 'software-delivery', label: '产品研发测试闭环', intent: '围绕新功能完成需求边界确认、编码实现、代码审查与独立测试验收上线' },
  { id: 'ex-content-growth', scenarioId: 'content-growth', label: '内容增长运营', intent: '制定公众号与自媒体选题定位、爆款文案起草与分发转化复盘' },
];

function uniqueStrings(items: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function deriveGenericGroupName(intent: string): string {
  const cleaned = intent
    .replace(/^(请)?(帮我|帮忙|我想|我们需要|我要|帮我们|希望|想要|做一个|搭建一个|建立一个|创建一个|拉一个|拉群做)/u, '')
    .replace(/[，。！？、；：:,.!?\s]+/gu, ' ')
    .trim();
  if (!cleaned) return '自定义业务协作组';
  const compact = cleaned.split(' ')[0] || cleaned;
  const stem = compact.length > 14 ? compact.slice(0, 14) : compact;
  return stem.endsWith('组') || stem.endsWith('队') ? stem : `${stem}协作组`;
}

function matchScenarioBlueprint(normalizedIntent: string): ScenarioBlueprint | null {
  if (!normalizedIntent) return null;
  let best: ScenarioBlueprint | null = null;
  let bestScore = 0;
  for (const bp of SCENARIO_BLUEPRINTS) {
    let score = 0;
    for (const kw of bp.keywords) {
      if (normalizedIntent.includes(kw.toLowerCase())) score += kw.length >= 3 ? 2 : 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = bp;
    }
  }
  return bestScore > 0 ? best : null;
}

function scoreAgentForStep(
  agent: IntentAgentCandidate,
  step: ScenarioStepBlueprint,
  scenarioKeywords: string[],
  alreadyAssigned: boolean,
): number {
  const roleText = (agent.role || '').toLowerCase();
  const nameText = (agent.name || '').toLowerCase();
  const summaryText = (agent.summary || '').toLowerCase();
  const skillsSet = new Set((agent.skills || []).map((s) => s.trim().toLowerCase()).filter(Boolean));
  let directScore = 0;

  for (const skillId of step.recommendedSkillIds) {
    if (skillsSet.has(skillId.toLowerCase())) directScore += 6;
  }
  for (const kw of step.roleKeywords) {
    const low = kw.toLowerCase();
    if (roleText.includes(low)) directScore += 4;
    if (nameText.includes(low)) directScore += 3;
    if (summaryText.includes(low)) directScore += 2;
  }
  if (directScore === 0) return 0;

  let domainHits = 0;
  for (const kw of scenarioKeywords) {
    const low = kw.toLowerCase();
    if (roleText.includes(low) || summaryText.includes(low)) {
      domainHits += 1;
      if (domainHits >= 2) break;
    }
  }
  const total = directScore + domainHits;
  return alreadyAssigned ? total - 6 : total;
}

export function toIntentAgentCandidates(agents: Agent[]): IntentAgentCandidate[] {
  return agents
    .filter((a) => !a.isPlatformAdmin)
    .map((a) => ({
      id: a.rawId || a.id,
      rawId: a.rawId,
      name: a.name,
      role: a.role,
      summary: a.profile?.summary,
      skills: uniqueStrings([...(a.profile?.boundSkills ?? []), ...(a.profile?.skillRefs?.map((ref) => ref.id) ?? [])]),
      workspace: a.workspace,
      isPlatformAdmin: a.isPlatformAdmin,
    }));
}

export function buildIntentWorkflowDraft(intent: string, availableAgents: IntentAgentCandidate[]): IntentWorkflowDraft {
  const trimmedIntent = (intent || '').trim();
  const matchedScenario = matchScenarioBlueprint(trimmedIntent.toLowerCase());
  const scenarioId: IntentWorkflowScenarioId = matchedScenario ? matchedScenario.id : 'generic-goal';
  const scenarioLabel = matchedScenario ? matchedScenario.label : '通用自定义目标';
  const groupName = matchedScenario ? matchedScenario.defaultGroupName : deriveGenericGroupName(trimmedIntent);
  const description = matchedScenario
    ? matchedScenario.description
    : trimmedIntent
      ? `围绕「${trimmedIntent.slice(0, 60)}」自动生成三段式协作流水线，可按需调整成员与步骤。`
      : '围绕自定义目标生成三段式协作流水线，可按需调整成员与步骤。';

  const stepBlueprints = matchedScenario ? matchedScenario.steps : GENERIC_STEPS;
  const scenarioKeywords = matchedScenario ? matchedScenario.keywords : [];
  const promptTarget = trimmedIntent || groupName;
  // Strictly operate on caller-provided current-workspace agent candidates (excluding platform admin).
  const eligibleAgents = (availableAgents || []).filter((a) => Boolean(a?.id?.trim()) && !a.isPlatformAdmin);
  const assignedIds = new Set<string>();
  const unmatchedRoles: string[] = [];

  const steps: IntentWorkflowStepDraft[] = stepBlueprints.map((bp) => {
    let bestAgent: IntentAgentCandidate | null = null;
    let bestScore = 0;
    for (const candidate of eligibleAgents) {
      const score = scoreAgentForStep(candidate, bp, scenarioKeywords, assignedIds.has(candidate.id));
      if (score > bestScore) {
        bestScore = score;
        bestAgent = candidate;
      }
    }
    const matched = bestAgent && bestScore >= 2 ? bestAgent : null;
    if (matched) assignedIds.add(matched.id);
    else unmatchedRoles.push(bp.role);
    return {
      stepId: bp.stepId,
      title: bp.title,
      role: bp.role,
      prompt: bp.promptTemplate.replace('{intent}', promptTarget),
      recommendedSkillIds: [...bp.recommendedSkillIds],
      matchedAgentId: matched ? matched.id : null,
      matchedAgentName: matched ? matched.name : null,
      ...(bp.isReviewStep ? { isReviewStep: true } : {}),
    };
  });

  const matchedAgentIds = uniqueStrings(steps.map((s) => s.matchedAgentId).filter((id): id is string => Boolean(id)));
  const recommendedSkillIds = uniqueStrings([
    ...(matchedScenario ? matchedScenario.recommendedSkillIds : []),
    ...steps.flatMap((s) => s.recommendedSkillIds),
  ]);

  return {
    scenarioId,
    scenarioLabel,
    intent: trimmedIntent,
    groupName,
    description,
    workflowMode: 'workflow',
    steps,
    matchedAgentIds,
    unmatchedRoles: uniqueStrings(unmatchedRoles),
    leadAgentId: matchedAgentIds[0] ?? null,
    recommendedSkillIds,
  };
}
