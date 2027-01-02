import type { Agent, MemoryItem, Thread } from '@/types/musedesk';
import {
  MAX_BUNDLE_AGENTS,
  MAX_BUNDLE_GROUPS,
  MAX_BUNDLE_RULES,
  TEAM_BUNDLE_KIND,
  TEAM_BUNDLE_SCHEMA_VERSION,
  VALID_BUNDLE_SKILL_SLUG_RE,
  type TeamBundle,
  type TeamBundleAgent,
  type TeamBundleGroup,
  type TeamBundleProfile,
  type TeamBundleWorkflowStep,
} from './teamBundleTypes';

export * from './teamBundleTypes';
export { redactBundleSecrets, scanBundleSecrets, SECRET_PATTERNS, walkBundleTextFields } from './teamBundleSecrets';
export { parseAndValidateTeamBundle } from './teamBundleParse';

function normalizePermission(mode?: string): 'auto' | 'ask' | 'readonly' {
  if (mode === 'auto' || mode === 'ask' || mode === 'readonly') return mode;
  return 'ask';
}

export function buildSanitizedTeamBundle(input: {
  bundleName: string;
  description?: string;
  agents: Agent[];
  groups: Thread[];
  workspaceRules?: MemoryItem[];
  includeRules?: boolean;
}): TeamBundle {
  const agentIdToRef = new Map<string, string>();
  const agents: TeamBundleAgent[] = input.agents.slice(0, MAX_BUNDLE_AGENTS).map((a, idx) => {
    const localRef = `member_${idx + 1}`;
    agentIdToRef.set(a.id, localRef);
    const boundSkills = (a.profile?.boundSkills ?? [])
      .map((s) => s.trim().toLowerCase())
      .filter((s) => VALID_BUNDLE_SKILL_SLUG_RE.test(s));
    const profile: TeamBundleProfile = {};
    if (a.profile?.summary?.trim()) profile.summary = a.profile.summary.trim();
    if (a.profile?.instructions?.trim()) profile.instructions = a.profile.instructions.trim();
    if (a.profile?.strengths?.length) profile.strengths = a.profile.strengths.map((s) => s.trim()).filter(Boolean);
    if (a.profile?.examplePrompts?.length) profile.examplePrompts = a.profile.examplePrompts.map((s) => s.trim()).filter(Boolean);
    if (boundSkills.length) profile.boundSkills = [...new Set(boundSkills)];
    if (a.profile?.presetId?.trim()) profile.presetId = a.profile.presetId.trim();
    return {
      localRef,
      name: a.name.trim(),
      role: (a.role || '').trim(),
      permissionMode: normalizePermission(a.permissionMode),
      ...(typeof a.grad === 'number' && Number.isFinite(a.grad) ? { grad: a.grad } : {}),
      ...(Object.keys(profile).length > 0 ? { profile } : {}),
    };
  });

  const groups: TeamBundleGroup[] = [];
  for (const g of input.groups) {
    if (groups.length >= MAX_BUNDLE_GROUPS) break;
    if (g.type !== 'group') continue;
    const memberRefs = [...new Set((g.members ?? []).map((id) => agentIdToRef.get(id)).filter((r): r is string => Boolean(r)))];
    if (memberRefs.length < 2) continue;
    const leadRef = g.lead ? agentIdToRef.get(g.lead) : undefined;
    const grp: TeamBundleGroup = {
      name: g.name.trim(),
      memberRefs,
      leadRef: leadRef && memberRefs.includes(leadRef) ? leadRef : memberRefs[0],
    };
    if (g.relayMaxTurns && g.relayMaxTurns > 0) grp.relayMaxTurns = g.relayMaxTurns;
    if (g.workflow && g.workflow.steps.length >= 2 && g.workflow.steps.length <= 5) {
      const mappedSteps: TeamBundleWorkflowStep[] = [];
      let allMapped = true;
      for (const st of g.workflow.steps) {
        const ref = agentIdToRef.get(st.agentId);
        if (!ref) { allMapped = false; break; }
        mappedSteps.push({
          title: st.title.trim(),
          memberRef: ref,
          ...(st.isReviewStep ? { isReviewStep: true } : {}),
          ...(typeof st.rejectTargetStepIndex === 'number' ? { rejectTargetStepIndex: st.rejectTargetStepIndex } : {}),
        });
      }
      if (allMapped) {
        grp.workflow = {
          gateMode: g.workflow.gateMode === 'auto' ? 'auto' : 'checkpoint',
          ...(g.workflow.maxBounces ? { maxBounces: g.workflow.maxBounces } : {}),
          steps: mappedSteps,
        };
      }
    }
    groups.push(grp);
  }

  const bundle: TeamBundle = {
    schemaVersion: TEAM_BUNDLE_SCHEMA_VERSION,
    kind: TEAM_BUNDLE_KIND,
    bundleName: input.bundleName.trim().slice(0, 48) || '我的 AI 团队班底',
    exportedAt: new Date().toISOString(),
    agents,
    groups,
  };
  if (input.description?.trim()) bundle.description = input.description.trim().slice(0, 240);
  if (input.includeRules && input.workspaceRules?.length) {
    bundle.workspaceRules = input.workspaceRules
      .filter((r) => r.status !== 'archived' && r.content.trim())
      .slice(0, MAX_BUNDLE_RULES)
      .map((r) => ({ content: r.content.trim().slice(0, 300), locked: Boolean(r.locked) }));
  }
  return bundle;
}
