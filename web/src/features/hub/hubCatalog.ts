import {
  CURATED_EMPLOYEE_CATEGORIES,
  CURATED_EMPLOYEES,
  type CuratedEmployee,
  type CuratedEmployeeCategory,
  getCuratedEmployeeById,
  getCuratedEmployeeCopy,
  WORKFLOW_TEMPLATES,
  type WorkflowTemplate,
} from '@musedesk/core';
import {
  TEAM_BUNDLE_KIND,
  TEAM_BUNDLE_SCHEMA_VERSION,
  type TeamBundle,
  type TeamBundleAgent,
  type TeamBundleWorkflowStep,
} from '@/features/workspace/teamBundleSchema';

export { CURATED_EMPLOYEE_CATEGORIES, CURATED_EMPLOYEES, type CuratedEmployee, type CuratedEmployeeCategory };

export interface HubSquadMemberSpec {
  localRef: string;
  nameZh: string; nameEn: string; roleZh: string; roleEn: string; grad: number;
  summaryZh: string; summaryEn: string; instructionsZh: string; instructionsEn: string;
  boundSkills: string[]; presetId?: string;
}
export interface HubSquadStepSpec {
  titleZh: string; titleEn: string; memberRef: string; isReviewStep?: boolean; rejectTargetStepIndex?: number;
}
export interface HubSquadRecipe {
  recipeId: string; nameZh: string; nameEn: string; badgeZh: string; badgeEn: string; descZh: string; descEn: string;
  category: 'content' | 'research' | 'office' | 'engineering'; maxBounces: number;
  members: HubSquadMemberSpec[]; steps: HubSquadStepSpec[]; skillIds: string[];
}

function dedupeSlugs(list: string[]): string[] {
  return [...new Set(list.map((s) => s.trim().toLowerCase()).filter(Boolean))];
}

function mapWorkflowTemplateToRecipe(tpl: WorkflowTemplate): HubSquadRecipe {
  const byPreset = new Map<string, HubSquadMemberSpec>();
  const steps: HubSquadStepSpec[] = [];
  for (const st of tpl.steps) {
    let mem = byPreset.get(st.presetId);
    if (!mem) {
      const emp = getCuratedEmployeeById(st.presetId);
      mem = {
        localRef: `member_${byPreset.size + 1}`,
        nameZh: emp?.zh.name || st.presetId,
        nameEn: emp?.en.name || st.presetId,
        roleZh: emp?.zh.role || st.shortTitleZh,
        roleEn: emp?.en.role || st.shortTitleEn,
        grad: emp?.grad ?? st.grad,
        summaryZh: emp?.zh.summary || st.titleZh,
        summaryEn: emp?.en.summary || st.titleEn,
        instructionsZh: emp?.zh.instructions || '',
        instructionsEn: emp?.en.instructions || '',
        boundSkills: emp ? emp.skillRefs.map((r) => r.id) : [],
        presetId: st.presetId,
      };
      byPreset.set(st.presetId, mem);
    }
    steps.push({
      titleZh: st.titleZh,
      titleEn: st.titleEn,
      memberRef: mem.localRef,
      ...(st.isReviewStep ? { isReviewStep: true } : {}),
      ...(typeof st.rejectTargetStepIndex === 'number' ? { rejectTargetStepIndex: st.rejectTargetStepIndex } : {}),
    });
  }
  const members = [...byPreset.values()];
  const category = tpl.templateId === 'tpl-content-studio' ? 'content' : tpl.templateId === 'tpl-dev-delivery' ? 'engineering' : 'office';
  return {
    recipeId: tpl.templateId,
    nameZh: tpl.nameZh,
    nameEn: tpl.nameEn,
    badgeZh: tpl.badgeZh,
    badgeEn: tpl.badgeEn,
    descZh: tpl.descZh,
    descEn: tpl.descEn,
    category,
    maxBounces: tpl.maxBounces,
    members,
    steps,
    skillIds: dedupeSlugs(members.flatMap((m) => m.boundSkills)),
  };
}

const EXTRA_HUB_RECIPES: HubSquadRecipe[] = [
  {
    recipeId: 'hub-short-video-remake',
    nameZh: '短视频拆解与爆款复刻组',
    nameEn: 'Short-Video Deconstruct & Remake Squad',
    badgeZh: '3 步 · 含审稿打回',
    badgeEn: '3 steps · Review loop',
    descZh: '拉片拆解对标爆款镜头与结构，复刻高留存口播脚本，并由毒舌审稿逐句把关',
    descEn: 'Deconstruct viral short videos into shot formulas, draft high-retention scripts, and critique ruthlessly',
    category: 'content',
    maxBounces: 2,
    members: [
      {
        localRef: 'member_1', nameZh: '拉片拆解员', nameEn: 'Shot Deconstructor', roleZh: '爆款拉片与分镜拆解', roleEn: 'Viral Video Deconstructor', grad: 1,
        summaryZh: '抓取对标短视频并逐镜拆解前3秒钩子、情绪起伏、镜头节奏与反转结构。',
        summaryEn: 'Downloads reference short videos and breaks down hooks, pacing, and shot structure.',
        instructionsZh: '先提取视频基础信息与逐镜结构表（时间轴/画面/台词/留存钩子），严禁只写空泛观后感。',
        instructionsEn: 'Output a structured shot-by-shot breakdown (timeline, visual, spoken line, retention hook).',
        boundSkills: ['short-video-fetch', 'short-video-deconstruct'],
      },
      {
        localRef: 'member_2', nameZh: '爆款脚本手', nameEn: 'Viral Scriptwriter', roleZh: '口播与分镜脚本创作', roleEn: 'Short-Form Scriptwriter', grad: 4,
        summaryZh: '按拆解骨架复刻新选题的黄金前3秒开场、口播台词与镜头提示。',
        summaryEn: 'Adapts proven shot formulas into crisp spoken scripts with 3-second hooks.',
        instructionsZh: '严格按拉片骨架写出可直接开拍的分镜口播稿，附 3 组可测标题与封面大字。',
        instructionsEn: 'Deliver shoot-ready spoken scripts mapped to the proven pacing formula plus 3 testable hooks.',
        boundSkills: ['social-copywriting'],
      },
      {
        localRef: 'member_3', nameZh: '毒舌审稿', nameEn: 'Tough Script Critic', roleZh: '留存节奏与转化把关', roleEn: 'Retention & Copy Critic', grad: 3,
        summaryZh: '逐句挑刺脚本划走点与废话，不合格直接打回重写。',
        summaryEn: 'Flags weak hooks and filler lines, rejecting subpar drafts for rewrite.',
        instructionsZh: '从前3秒完播、信息密度、口语自然度打分；低于 8 分明确指出致命伤并打回修改。',
        instructionsEn: 'Score the 3-second hook, density, and spoken flow; reject with concrete rewrites if below 8/10.',
        boundSkills: ['editorial-critique'],
      },
    ],
    steps: [
      { titleZh: '对标视频抓取与拉片拆解', titleEn: 'Fetch & Shot Breakdown', memberRef: 'member_1' },
      { titleZh: '爆款分镜与口播脚本复刻', titleEn: 'Remake Script Draft', memberRef: 'member_2' },
      { titleZh: '毒舌审稿把关', titleEn: 'Editorial Review Gate', memberRef: 'member_3', isReviewStep: true, rejectTargetStepIndex: 1 },
    ],
    skillIds: ['short-video-fetch', 'short-video-deconstruct', 'social-copywriting', 'editorial-critique'],
  },
  {
    recipeId: 'hub-market-pain-radar',
    nameZh: '市场痛点与竞品雷达组',
    nameEn: 'Market Pain & Competitor Radar Squad',
    badgeZh: '3 步 · 含证伪打回',
    badgeEn: '3 steps · Evidence gate',
    descZh: '先挖真实用户高频痛点，再做四级信源竞品与毛利拆解，最后汇总一页纸拍板结论',
    descEn: 'Mine real user pains, build evidence-graded competitor matrices, and distill a one-page decision memo',
    category: 'research',
    maxBounces: 2,
    members: [
      {
        localRef: 'member_1', nameZh: '痛点挖掘官', nameEn: 'Pain-Point Miner', roleZh: '用户痛点与需求洞察', roleEn: 'User Pain Researcher', grad: 5,
        summaryZh: '围绕真实场景聚类高频吐槽、付费意愿信号与未被满足的刚需缺口。',
        summaryEn: 'Clusters recurring user complaints, willingness-to-pay signals, and unmet gaps.',
        instructionsZh: '每条痛点必须附具体场景、触发频率与现网替代方案成本，严禁拍脑袋编造需求。',
        instructionsEn: 'Back every pain point with concrete scenarios, frequency, and workaround cost.',
        boundSkills: ['market-pain-miner'],
      },
      {
        localRef: 'member_2', nameZh: '竞品研究员', nameEn: 'Competitor Analyst', roleZh: '竞品矩阵与定价毛利拆解', roleEn: 'Competitive Intelligence', grad: 1,
        summaryZh: '按四级信源输出竞品功能/定价/短板对比矩阵与差异化切入点。',
        summaryEn: 'Builds sourced competitor comparisons covering pricing, margins, and differentiation wedges.',
        instructionsZh: '严格标注信源级别，无检索证据时诚实降级声明，绝不编造市场规模数字。',
        instructionsEn: 'Grade all evidence sources honestly; never fabricate market sizes or citations.',
        boundSkills: ['market-research'],
      },
      {
        localRef: 'member_3', nameZh: '决策参谋', nameEn: 'Decision Strategist', roleZh: '一页纸拍板备忘录', roleEn: 'Decision Memo Lead', grad: 0,
        summaryZh: '核验事实与假设边界，提炼 2–3 套备选方案与最低成本验证实验，论据薄弱则打回补证。',
        summaryEn: 'Verifies fact vs. assumption boundaries and distills a one-page executive call.',
        instructionsZh: '核查事实与假设是否混写；若缺少反例或定价测算直接打回竞品研究员补齐，再出 3 行拍板结论。',
        instructionsEn: 'Reject back to research if assumptions lack counter-evidence; output a crisp executive recommendation.',
        boundSkills: ['decision-memo'],
      },
    ],
    steps: [
      { titleZh: '真实用户痛点聚类挖掘', titleEn: 'User Pain Mining', memberRef: 'member_1' },
      { titleZh: '竞品矩阵与定价短板调研', titleEn: 'Competitor Matrix Research', memberRef: 'member_2' },
      { titleZh: '论据核验与一页纸决策备忘录', titleEn: 'Evidence Gate & Decision Memo', memberRef: 'member_3', isReviewStep: true, rejectTargetStepIndex: 1 },
    ],
    skillIds: ['market-pain-miner', 'market-research', 'decision-memo'],
  },
  {
    recipeId: 'hub-ideas-inbox',
    nameZh: '老板想法收件箱',
    nameEn: 'Founder Ideas Inbox',
    badgeZh: '3 步 · 含挑刺打回',
    badgeEn: '3 steps · Challenge gate',
    descZh: '随时随地丢进碎片想法：先去重与价值定级，再拆出 MVP 排期，最后由毒舌挑战官挑刺把关立项',
    descEn: 'Drop rough ideas anytime: dedupe and score ROI, scope an MVP schedule, and stress-test with tough critiques before greenlighting',
    category: 'office',
    maxBounces: 2,
    members: [
      {
        localRef: 'member_1', nameZh: '想法评估官', nameEn: 'Idea Evaluator', roleZh: '想法去重与投入产出定级', roleEn: 'Idea Triage & ROI Analyst', grad: 2,
        summaryZh: '把零散想法去重归类，量化投入产出、前置依赖与机会成本，淘汰伪紧急事项。',
        summaryEn: 'Deduplicates rough ideas, scores ROI and prerequisites, and filters out false urgency.',
        instructionsZh: '先把输入想法去重归类，输出投入产出、前置依赖与优先级定级表，严禁照单全收或空喊口号。',
        instructionsEn: 'Deduplicate and categorize incoming ideas with ROI, prerequisites, and priority tiering; never rubber-stamp everything.',
        boundSkills: ['doc-structuring', 'decision-memo'],
      },
      {
        localRef: 'member_2', nameZh: '方案排期官', nameEn: 'Scope & Roadmap Planner', roleZh: 'MVP 边界与验收排期', roleEn: 'MVP Scope & Schedule Lead', grad: 1,
        summaryZh: '把高优想法拆解为最小可行边界、先后顺序与可量化验收清单。',
        summaryEn: 'Turns top-ranked ideas into crisp MVP boundaries, execution order, and measurable checklists.',
        instructionsZh: '给出最小 MVP 范围、明确不做清单、先后排期与可验证验收标准，杜绝范围蔓延。',
        instructionsEn: 'Define minimal MVP scope, explicit non-goals, phased sequence, and verifiable acceptance criteria.',
        boundSkills: ['prd-spec-writer', 'weekly-report'],
      },
      {
        localRef: 'member_3', nameZh: '毒舌挑战官', nameEn: 'Devil’s Advocate Reviewer', roleZh: '漏洞挑刺与伪需求拦截', roleEn: 'Proposal Auditor & Risk Gate', grad: 3,
        summaryZh: '先找至少 2 个漏洞或伪需求前提，不扎实直接打回重拆，绝不顺着说好听话。',
        summaryEn: 'Surfaces at least 2 concrete flaws or shaky assumptions first and rejects weak plans back for rescoping.',
        instructionsZh: '先挑刺再给结论：必须列出至少 2 个逻辑漏洞、隐含前提或伪需求风险；不扎实直接打回方案排期官重拆，严禁吹捧。',
        instructionsEn: 'Critique first: list at least 2 concrete flaws, hidden assumptions, or fake-need risks; reject back to planner if unconvincing.',
        boundSkills: ['proposal-audit'],
      },
    ],
    steps: [
      { titleZh: '想法去重与价值定级', titleEn: 'Dedupe & Value Scoring', memberRef: 'member_1' },
      { titleZh: 'MVP 范围与排期拆解', titleEn: 'MVP Scope & Sequencing', memberRef: 'member_2' },
      { titleZh: '漏洞挑刺与立项拍板', titleEn: 'Flaw Challenge & Go/No-Go', memberRef: 'member_3', isReviewStep: true, rejectTargetStepIndex: 1 },
    ],
    skillIds: ['doc-structuring', 'decision-memo', 'prd-spec-writer', 'weekly-report', 'proposal-audit'],
  },
  {
    recipeId: 'hub-startup-validation',
    nameZh: '创业选题与痛点验证群',
    nameEn: 'Startup Idea & Pain Validation Squad',
    badgeZh: '4 步 · 含证伪打回',
    badgeEn: '4 steps · Kill-criteria gate',
    descZh: '从社区真实原话取证到 14 天 MVP 立项闸门：采痛点 → 拆竞品定价 → 写 ICP 与 MVP 规格 → 证伪挑刺定 Kill Criteria',
    descEn: 'From real user quotes to a 14-day MVP greenlight: mine pains, dissect competitor pricing, write an ICP/MVP spec, and enforce Kill Criteria',
    category: 'research',
    maxBounces: 2,
    members: [
      {
        localRef: 'member_1', nameZh: '实证痛点采证官', nameEn: 'Pain Evidence Miner', roleZh: '公开社区原话取证与付费信号分级', roleEn: 'Community Pain & WTP Miner', grad: 5,
        summaryZh: '从公开社区原话采集高频吐槽与替代成本，按 L1/L2/L3 标注付费意愿并保留可追溯链接。',
        summaryEn: 'Collects verifiable user quotes from public sources and grades L1/L2/L3 willingness-to-pay signals.',
        instructionsZh: '每条痛点必须附原文摘录、来源链接与 WTP 信号级别；无外网或限流时诚实声明降级，严禁编造访谈原话。',
        instructionsEn: 'Back every pain point with verbatim quotes, source URLs, and WTP grades; declare degradation honestly if rate-limited.',
        boundSkills: ['market-pain-miner'],
      },
      {
        localRef: 'member_2', nameZh: '竞品与定价拆解官', nameEn: 'Competitor & Pricing Analyst', roleZh: '竞品定价短板与差异化切入点', roleEn: 'Competitive Pricing & Wedge Analyst', grad: 1,
        summaryZh: '围绕已采证痛点拆解竞品功能短板、定价档位与可切入的差异化楔子。',
        summaryEn: 'Maps competitor feature gaps, pricing tiers, and sharp differentiation wedges against mined pains.',
        instructionsZh: '按信源分级输出竞品定价与短板矩阵，明确列出已有替代方案与转换成本，严禁拍脑袋编造市场规模。',
        instructionsEn: 'Deliver source-graded competitor pricing and gap tables with switching costs; never fabricate market sizes.',
        boundSkills: ['market-research'],
      },
      {
        localRef: 'member_3', nameZh: 'MVP 规格架构师', nameEn: '14-Day MVP Spec Lead', roleZh: 'ICP 锁定与 14 天最小可行规格', roleEn: 'ICP & 14-Day MVP Spec Writer', grad: 2,
        summaryZh: '基于痛点证据锁定首批 ICP，写出 14 天可上线的最小功能清单、明确不做项与验收标准。',
        summaryEn: 'Locks the initial ICP and writes a 14-day shippable MVP spec with explicit non-goals and acceptance metrics.',
        instructionsZh: '只保留验证核心假设必需的最小闭环，写清 14 天排期、明确不做清单与可量化留存/付费门槛。',
        instructionsEn: 'Keep only what validates the core hypothesis in 14 days, including explicit non-goals and quantitative pass thresholds.',
        boundSkills: ['prd-spec-writer'],
      },
      {
        localRef: 'member_4', nameZh: '证伪与拍板审校官', nameEn: 'Kill-Criteria Reviewer', roleZh: '伪需求挑刺与立项止损拍板', roleEn: 'Falsification & Go/No-Go Gate', grad: 3,
        summaryZh: '先找至少 2 个反例或伪需求漏洞，证据不足直接打回重写 MVP 规格，通过则输出 Kill Criteria 拍板单。',
        summaryEn: 'Finds at least 2 counter-examples or shaky assumptions first; rejects weak specs or issues a Kill Criteria decision memo.',
        instructionsZh: '先挑刺再给结论：检查痛点原话、定价测算与 14 天 MVP 是否脱节；不扎实打回第 3 步重写，通过则定清止损红线。',
        instructionsEn: 'Challenge assumptions first; reject back to step 3 if evidence is thin, or issue a crisp Go/No-Go memo with Kill Criteria.',
        boundSkills: ['proposal-audit', 'decision-memo'],
      },
    ],
    steps: [
      { titleZh: '真实社区原话痛点采集', titleEn: 'Real Community Pain Evidence Mining', memberRef: 'member_1' },
      { titleZh: '竞品定价短板与切入点拆解', titleEn: 'Competitor Pricing & Wedge Analysis', memberRef: 'member_2' },
      { titleZh: 'ICP 与 14 天 MVP 规格书', titleEn: 'ICP & 14-Day MVP Specification', memberRef: 'member_3' },
      { titleZh: '证伪挑刺与 Kill Criteria 拍板', titleEn: 'Falsification Audit & Kill Criteria Gate', memberRef: 'member_4', isReviewStep: true, rejectTargetStepIndex: 2 },
    ],
    skillIds: ['market-pain-miner', 'market-research', 'prd-spec-writer', 'proposal-audit', 'decision-memo'],
  },
];

export const HUB_SQUAD_RECIPES: HubSquadRecipe[] = [...WORKFLOW_TEMPLATES.map(mapWorkflowTemplateToRecipe), ...EXTRA_HUB_RECIPES];

export function buildHubEmployeeBundle(employee: CuratedEmployee, locale: string): TeamBundle {
  const copy = getCuratedEmployeeCopy(employee, locale);
  return {
    schemaVersion: TEAM_BUNDLE_SCHEMA_VERSION,
    kind: TEAM_BUNDLE_KIND,
    bundleName: copy.name.slice(0, 48),
    description: copy.summary.slice(0, 240),
    exportedAt: new Date().toISOString(),
    agents: [{
      localRef: 'member_1', name: copy.name, role: copy.role, grad: employee.grad, permissionMode: 'ask',
      profile: {
        summary: copy.summary, instructions: copy.instructions, strengths: [...copy.strengths],
        examplePrompts: [...copy.examplePrompts], boundSkills: dedupeSlugs(employee.skillRefs.map((r) => r.id)), presetId: employee.presetId,
      },
    }],
    groups: [],
  };
}

export function buildHubRecipeBundle(recipe: HubSquadRecipe, locale: string): TeamBundle {
  const isZh = locale === 'zh-CN';
  const agents: TeamBundleAgent[] = recipe.members.map((m) => ({
    localRef: m.localRef, name: isZh ? m.nameZh : m.nameEn, role: isZh ? m.roleZh : m.roleEn, grad: m.grad, permissionMode: 'ask',
    profile: {
      summary: isZh ? m.summaryZh : m.summaryEn, instructions: isZh ? m.instructionsZh : m.instructionsEn,
      boundSkills: dedupeSlugs(m.boundSkills), ...(m.presetId ? { presetId: m.presetId } : {}),
    },
  }));
  const steps: TeamBundleWorkflowStep[] = recipe.steps.map((s) => ({
    title: isZh ? s.titleZh : s.titleEn, memberRef: s.memberRef,
    ...(s.isReviewStep ? { isReviewStep: true } : {}),
    ...(typeof s.rejectTargetStepIndex === 'number' ? { rejectTargetStepIndex: s.rejectTargetStepIndex } : {}),
  }));
  return {
    schemaVersion: TEAM_BUNDLE_SCHEMA_VERSION,
    kind: TEAM_BUNDLE_KIND,
    bundleName: (isZh ? recipe.nameZh : recipe.nameEn).slice(0, 48),
    description: (isZh ? recipe.descZh : recipe.descEn).slice(0, 240),
    exportedAt: new Date().toISOString(),
    agents,
    groups: [{
      name: isZh ? recipe.nameZh : recipe.nameEn, memberRefs: agents.map((a) => a.localRef), leadRef: agents[0]?.localRef,
      workflow: { gateMode: 'checkpoint', maxBounces: recipe.maxBounces, steps },
    }],
  };
}

export function getMissingOfficialSkills(skillIds: string[], installedOfficialNames: ReadonlySet<string> | null): string[] {
  if (!installedOfficialNames || installedOfficialNames.size === 0) return [];
  return dedupeSlugs(skillIds).filter((id) => !installedOfficialNames.has(id));
}
