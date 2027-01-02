import {
  STARTER_TEAM_PRESETS,
  type StarterTeamPresetMeta,
} from '@/features/onboarding/starterTeamLogic';
import { getWorkflowTemplateById, resolveTemplateLineup } from '@/lib/workflowTemplates';
import type { Agent } from '@/types/musedesk';

export type StarterPickFn = (zh: string, en: string) => string;

export interface StarterPresetCardView {
  meta: StarterTeamPresetMeta;
  lineup: ReturnType<typeof resolveTemplateLineup> | null;
}

export function buildStarterPresetCardViews(hostAgents: Agent[], locale: string): StarterPresetCardView[] {
  return STARTER_TEAM_PRESETS.map((meta) => {
    const tpl = getWorkflowTemplateById(meta.templateId);
    return {
      meta,
      lineup: tpl ? resolveTemplateLineup(tpl, hostAgents, locale) : null,
    };
  });
}

export function canLaunchStarterTeam(creatingGroup: boolean, hasReadyEngine: boolean): boolean {
  return !creatingGroup && hasReadyEngine;
}

export function resolveStarterLaunchLabel(creatingGroup: boolean, pick: StarterPickFn): string {
  return creatingGroup
    ? pick('正在组建并进入群聊…', 'Creating squad…')
    : pick('1 键组建并进入群聊', 'Launch Squad & Open Chat');
}
