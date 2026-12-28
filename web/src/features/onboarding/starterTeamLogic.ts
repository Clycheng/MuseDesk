import { buildTemplateWorkflowPayload } from '@/features/group/modals/groupWorkflowHelpers';
import type { Locale } from '@/lib/i18n';
import { getWorkflowTemplateById, resolveTemplateLineup } from '@/lib/workflowTemplates';
import type { WsConnectionStatus } from '@/lib/ws';
import type {
  Agent,
  GroupWorkflowCreateInput,
  Host,
  WorkflowAutoHirePreset,
} from '@/types/musedesk';

export type StarterTeamTemplateId = 'tpl-content-studio' | 'tpl-dev-delivery';

export interface StarterTeamPresetMeta {
  templateId: StarterTeamTemplateId;
  recommended?: boolean;
  titleZh: string;
  titleEn: string;
  subtitleZh: string;
  subtitleEn: string;
  badgeZh: string;
  badgeEn: string;
}

export const STARTER_TEAM_PRESETS: readonly StarterTeamPresetMeta[] = [
  {
    templateId: 'tpl-content-studio',
    recommended: true,
    titleZh: '商业决策与内容组',
    titleEn: 'Business & Content Squad',
    subtitleZh: '苏念选题调研 → 林悦爆款初稿 → 顾言毒舌审稿，3 步含自动质检与关键节点拍板',
    subtitleEn: 'Research → Draft → Editorial review with built-in sign-off checkpoints',
    badgeZh: '默认推荐 · 3 步闭环',
    badgeEn: 'Recommended · 3 steps',
  },
  {
    templateId: 'tpl-dev-delivery',
    titleZh: '全栈研发交付组',
    titleEn: 'Full-Stack Delivery Squad',
    subtitleZh: '许知需求拆解 → 周航方案与实现自测 → 陈默边界审查，4 步含边界打回验收',
    subtitleEn: 'Spec → Design → Build & self-test → Boundary review with rejection loop',
    badgeZh: '工程交付 · 4 步闭环',
    badgeEn: 'Engineering · 4 steps',
  },
];

export function shouldShowStarterTeamWizard(params: {
  hostStatus?: Host['status'] | null;
  wsStatus: WsConnectionStatus;
  probingEngines: boolean;
  totalHostAgents: number;
  totalHostGroups: number;
  skipped: boolean;
}): boolean {
  if (params.hostStatus !== 'online') return false;
  if (params.wsStatus !== 'connected') return false;
  if (params.probingEngines) return false;
  if (params.totalHostAgents > 0 || params.totalHostGroups > 0) return false;
  if (params.skipped) return false;
  return true;
}

export interface StarterTeamCreatePayload {
  finalName: string;
  memberRawIds: string[];
  leadRawId: string;
  workspacePath?: string;
  workflow: GroupWorkflowCreateInput;
  autoHirePresets: WorkflowAutoHirePreset[];
}

export function buildStarterTeamCreatePayload(params: {
  templateId: StarterTeamTemplateId;
  existingAgents: Agent[];
  locale: Locale;
  workspacePath?: string;
}): StarterTeamCreatePayload | null {
  const { templateId, existingAgents, locale, workspacePath } = params;
  const template = getWorkflowTemplateById(templateId);
  const presetMeta = STARTER_TEAM_PRESETS.find((p) => p.templateId === templateId);
  if (!template || !presetMeta) return null;

  const isZh = locale === 'zh-CN';
  const lineup = resolveTemplateLineup(template, existingAgents, locale);
  const { finalName, memberRawIds, workflow } = buildTemplateWorkflowPayload({
    name: isZh ? presetMeta.titleZh : presetMeta.titleEn,
    template,
    resolvedSteps: lineup.resolvedSteps,
    gateMode: 'checkpoint',
    isZh,
  });

  return {
    finalName,
    memberRawIds,
    leadRawId: memberRawIds[0] || '',
    workspacePath: workspacePath?.trim() || undefined,
    workflow,
    autoHirePresets: lineup.missingPresets,
  };
}
