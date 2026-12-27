import {
  buildCuratedEmployeeProfile,
  getCuratedEmployeeById,
  getCuratedEmployeeCopy,
  type CuratedEmployee,
} from './curatedEmployees';
import type { Agent, WorkflowAutoHirePreset } from './types';

export interface WorkflowTemplateStep {
  stepId: string;
  presetId: string;
  grad: number;
  titleZh: string;
  titleEn: string;
  shortTitleZh: string;
  shortTitleEn: string;
  isReviewStep: boolean;
  rejectTargetStepIndex?: number;
}

export interface WorkflowTemplate {
  templateId: string;
  nameZh: string;
  nameEn: string;
  badgeZh: string;
  badgeEn: string;
  descZh: string;
  descEn: string;
  maxBounces: number;
  steps: WorkflowTemplateStep[];
  examplePromptsZh: [string, string];
  examplePromptsEn: [string, string];
}

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    templateId: 'tpl-content-studio',
    nameZh: '爆款内容生产组',
    nameEn: 'Content Production Squad',
    badgeZh: '3 步 · 含自动审稿',
    badgeEn: '3 steps · Auto review',
    descZh: '公众号、小红书与口播稿从选题调研到审稿定稿',
    descEn: 'Research, draft, and review articles or social posts',
    maxBounces: 2,
    steps: [
      {
        stepId: 'step_research',
        presetId: 'preset-sunian',
        grad: 1,
        titleZh: '选题与受众调研',
        titleEn: 'Audience Research',
        shortTitleZh: '选题调研',
        shortTitleEn: 'Research',
        isReviewStep: false,
      },
      {
        stepId: 'step_draft',
        presetId: 'preset-linyue',
        grad: 4,
        titleZh: '爆款初稿撰写',
        titleEn: 'First Draft',
        shortTitleZh: '爆款初稿',
        shortTitleEn: 'Draft',
        isReviewStep: false,
      },
      {
        stepId: 'step_review',
        presetId: 'preset-guyan',
        grad: 3,
        titleZh: '毒舌审稿把关',
        titleEn: 'Editorial Review',
        shortTitleZh: '毒舌审稿',
        shortTitleEn: 'Review',
        isReviewStep: true,
        rejectTargetStepIndex: 1,
      },
    ],
    examplePromptsZh: [
      '帮我写一篇面向职场新人的小红书笔记，主题是如何用 AI 整理会议纪要，最后定稿并附 3 个标题。',
      '把我们下周要上线的新功能整理成一篇公众号推文，要求有真实场景、没有空话。',
    ],
    examplePromptsEn: [
      'Write a social post for early-career professionals on organizing meeting minutes with AI, finalized with 3 headline options.',
      'Turn next week’s product update into an engaging newsletter post grounded in real workflows and zero fluff.',
    ],
  },
  {
    templateId: 'tpl-proposal-review',
    nameZh: '方案与合同评审组',
    nameEn: 'Proposal & Contract Review',
    badgeZh: '3 步 · 含风险挑刺',
    badgeEn: '3 steps · Risk audit',
    descZh: '业务方案、合作协议或汇报材料的结构梳理、挑刺与拍板纪要',
    descEn: 'Structure review, risk audit, and decision memo',
    maxBounces: 2,
    steps: [
      {
        stepId: 'step_structure',
        presetId: 'preset-luyuan',
        grad: 5,
        titleZh: '材料结构梳理',
        titleEn: 'Structure Review',
        shortTitleZh: '材料梳理',
        shortTitleEn: 'Structure',
        isReviewStep: false,
      },
      {
        stepId: 'step_audit',
        presetId: 'preset-chenmo',
        grad: 2,
        titleZh: '风险与漏洞挑刺',
        titleEn: 'Risk Audit',
        shortTitleZh: '风险挑刺',
        shortTitleEn: 'Audit',
        isReviewStep: false,
      },
      {
        stepId: 'step_memo',
        presetId: 'preset-xuzhi',
        grad: 0,
        titleZh: '拍板纪要与行动清单',
        titleEn: 'Decision Memo',
        shortTitleZh: '拍板纪要',
        shortTitleEn: 'Memo',
        isReviewStep: false,
      },
    ],
    examplePromptsZh: [
      '帮我评审这份季度合作方案，理清核心逻辑、标出高风险条款，并给出老板拍板清单。',
      '把这份供应商报价合同拆出隐性成本和违约风险，整理成一页谈判备忘录。',
    ],
    examplePromptsEn: [
      'Review this quarterly partnership proposal: clarify the logic, flag high-risk clauses, and list sign-off items.',
      'Break down hidden costs and default risks in this vendor quote contract into a one-page negotiation memo.',
    ],
  },
  {
    templateId: 'tpl-dev-delivery',
    nameZh: '个人需求交付组',
    nameEn: 'Solo Delivery Squad',
    badgeZh: '4 步 · 含边界验收',
    badgeEn: '4 steps · Edge review',
    descZh: '从需求拆解、方案设计、实现自测到边界审查的个人交付闭环',
    descEn: 'Spec breakdown, technical design, build & self-test, and edge-case review',
    maxBounces: 2,
    steps: [
      {
        stepId: 'step_spec',
        presetId: 'preset-xuzhi',
        grad: 0,
        titleZh: '需求拆解与验收标准',
        titleEn: 'Spec & Criteria',
        shortTitleZh: '需求拆解',
        shortTitleEn: 'Spec',
        isReviewStep: false,
      },
      {
        stepId: 'step_design',
        presetId: 'preset-zhouhang',
        grad: 2,
        titleZh: '技术方案与接口设计',
        titleEn: 'Technical Design',
        shortTitleZh: '方案设计',
        shortTitleEn: 'Design',
        isReviewStep: false,
      },
      {
        stepId: 'step_impl',
        presetId: 'preset-zhouhang',
        grad: 2,
        titleZh: '核心实现与自测说明',
        titleEn: 'Build & Self-Test',
        shortTitleZh: '实现自测',
        shortTitleEn: 'Build',
        isReviewStep: false,
      },
      {
        stepId: 'step_verify',
        presetId: 'preset-chenmo',
        grad: 2,
        titleZh: '边界审查与交付验收',
        titleEn: 'Boundary Review',
        shortTitleZh: '边界审查',
        shortTitleEn: 'Verify',
        isReviewStep: true,
        rejectTargetStepIndex: 2,
      },
    ],
    examplePromptsZh: [
      '帮我把「导出的报表支持按月份筛选」拆清需求、写好实现方案，并做一轮边界审查。',
      '帮我规划并实现一个本地 CSV 清洗脚本，重点检查空值、乱码和重复行边界。',
    ],
    examplePromptsEn: [
      'Break down "filter exported reports by month", write the implementation plan, and run an edge-case review.',
      'Plan and implement a local CSV cleanup script focusing on nulls, encoding issues, and duplicate rows.',
    ],
  },
];

export function getWorkflowTemplateById(templateId?: string): WorkflowTemplate | undefined {
  if (!templateId) return undefined;
  return WORKFLOW_TEMPLATES.find((t) => t.templateId === templateId);
}

export interface ResolvedTemplateStep {
  step: WorkflowTemplateStep;
  title: string;
  shortTitle: string;
  agent?: Agent;
  preset?: CuratedEmployee;
  displayName: string;
  displayRole: string;
  grad: number;
  needsAutoHire: boolean;
}

export interface ResolvedTemplateLineup {
  resolvedSteps: ResolvedTemplateStep[];
  missingPresets: WorkflowAutoHirePreset[];
  missingNames: string[];
}

export function resolveTemplateLineup(
  template: WorkflowTemplate,
  existingAgents: Agent[],
  locale: string,
): ResolvedTemplateLineup {
  const isZh = locale === 'zh-CN';
  const missingPresets: WorkflowAutoHirePreset[] = [];
  const missingNames: string[] = [];
  const seenMissing = new Set<string>();

  const resolvedSteps: ResolvedTemplateStep[] = template.steps.map((step) => {
    const preset = getCuratedEmployeeById(step.presetId);
    const presetCopy = preset ? getCuratedEmployeeCopy(preset, locale) : undefined;
    const zhName = preset?.zh.name;
    const enName = preset?.en.name;

    // 1) Prefer exact presetId match
    let matched = existingAgents.find((a) => a.profile?.presetId === step.presetId);
    // 2) Fallback to exact name match in either zh/en
    if (!matched && (presetCopy || zhName || enName)) {
      const candidates = new Set(
        [presetCopy?.name, zhName, enName]
          .filter((s): s is string => Boolean(s))
          .map((s) => s.trim().toLowerCase()),
      );
      matched = existingAgents.find((a) => candidates.has(a.name.trim().toLowerCase()));
    }

    const displayName = matched?.name || presetCopy?.name || step.presetId;
    const displayRole = matched?.role || presetCopy?.role || '';
    const grad = matched?.grad ?? preset?.grad ?? step.grad;
    const needsAutoHire = !matched;

    if (needsAutoHire && preset && presetCopy && !seenMissing.has(preset.presetId)) {
      seenMissing.add(preset.presetId);
      missingPresets.push({
        presetId: preset.presetId,
        name: presetCopy.name,
        role: presetCopy.role,
        greeting: presetCopy.greeting,
        profile: buildCuratedEmployeeProfile(preset, locale),
      });
      missingNames.push(presetCopy.name);
    }

    return {
      step,
      title: isZh ? step.titleZh : step.titleEn,
      shortTitle: isZh ? step.shortTitleZh : step.shortTitleEn,
      agent: matched,
      preset,
      displayName,
      displayRole,
      grad,
      needsAutoHire,
    };
  });

  return { resolvedSteps, missingPresets, missingNames };
}

export function defaultCustomStepTitle(stepIndex: number, totalSteps: number, locale: string): string {
  const isZh = locale === 'zh-CN';
  const titles =
    totalSteps <= 2
      ? isZh
        ? ['起草与产出', '审核与定稿']
        : ['Draft & Produce', 'Review & Finalize']
      : totalSteps === 3
        ? isZh
          ? ['调研与拆解', '起草与执行', '审核与定稿']
          : ['Research & Scope', 'Draft & Execute', 'Review & Finalize']
        : totalSteps === 4
          ? isZh
            ? ['调研与拆解', '方案与设计', '执行与产出', '审核与定稿']
            : ['Research & Scope', 'Design & Plan', 'Build & Produce', 'Review & Finalize']
          : isZh
            ? ['调研与拆解', '方案与设计', '核心执行', '润色与补全', '审核与定稿']
            : ['Research & Scope', 'Design & Plan', 'Core Execution', 'Polish & Complete', 'Review & Finalize'];
  const clamped = Math.max(0, Math.min(stepIndex, titles.length - 1));
  return titles[clamped];
}
