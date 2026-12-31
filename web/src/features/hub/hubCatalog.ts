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
import { EXTRA_HUB_RECIPES } from './hubExtraRecipes';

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
