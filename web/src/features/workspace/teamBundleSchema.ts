import type { Agent, MemoryItem, Thread } from '@/types/musedesk';

export const TEAM_BUNDLE_SCHEMA_VERSION = 1 as const;
export const TEAM_BUNDLE_KIND = 'musedesk.team_bundle' as const;
export const MAX_TEAM_BUNDLE_BYTES = 256 * 1024;
export const MAX_BUNDLE_AGENTS = 12;
export const MAX_BUNDLE_GROUPS = 5;
export const MAX_BUNDLE_RULES = 30;
export const VALID_BUNDLE_SKILL_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export interface TeamBundleProfile {
  summary?: string;
  instructions?: string;
  strengths?: string[];
  examplePrompts?: string[];
  boundSkills?: string[];
  presetId?: string;
}

export interface TeamBundleAgent {
  localRef: string;
  name: string;
  role: string;
  grad?: number;
  permissionMode: 'auto' | 'ask' | 'readonly';
  profile?: TeamBundleProfile;
}

export interface TeamBundleWorkflowStep {
  title: string;
  memberRef: string;
  isReviewStep?: boolean;
  rejectTargetStepIndex?: number;
}

export interface TeamBundleWorkflow {
  gateMode: 'checkpoint' | 'auto';
  maxBounces?: number;
  steps: TeamBundleWorkflowStep[];
}

export interface TeamBundleGroup {
  name: string;
  memberRefs: string[];
  leadRef?: string;
  relayMaxTurns?: number;
  workflow?: TeamBundleWorkflow;
}

export interface TeamBundleRule {
  content: string;
  locked: boolean;
}

export interface TeamBundle {
  schemaVersion: 1;
  kind: 'musedesk.team_bundle';
  bundleName: string;
  description?: string;
  exportedAt: string;
  agents: TeamBundleAgent[];
  groups: TeamBundleGroup[];
  workspaceRules?: TeamBundleRule[];
}

export interface SecretFinding {
  field: string;
  kind: 'api_key' | 'token' | 'email' | 'local_path';
  sample: string;
}

export type TeamBundleValidationResult =
  | { ok: true; bundle: TeamBundle; warnings: string[] }
  | { ok: false; error: string };

const SECRET_PATTERNS: Array<{ kind: SecretFinding['kind']; re: RegExp }> = [
  { kind: 'api_key', re: /\bsk-[A-Za-z0-9_-]{8,}\b/g },
  { kind: 'api_key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: 'token', re: /\bghp_[A-Za-z0-9]{10,}\b/g },
  { kind: 'token', re: /\bBearer\s+[A-Za-z0-9._-]{8,}\b/gi },
  { kind: 'email', re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  { kind: 'local_path', re: /(?:\/Users\/[^\s"',)]+|\/home\/[^\s"',)]+|[A-Za-z]:\\Users\\[^\s"',)]+)/g },
];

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
        if (!ref) {
          allMapped = false;
          break;
        }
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

function walkBundleTextFields(bundle: TeamBundle, visit: (field: string, val: string) => string): TeamBundle {
  return {
    ...bundle,
    bundleName: visit('bundleName', bundle.bundleName),
    ...(bundle.description ? { description: visit('description', bundle.description) } : {}),
    agents: bundle.agents.map((a, idx) => ({
      ...a,
      name: visit(`agents[${idx}].name`, a.name),
      role: visit(`agents[${idx}].role`, a.role),
      ...(a.profile
        ? {
            profile: {
              ...a.profile,
              ...(a.profile.summary ? { summary: visit(`agents[${idx}].profile.summary`, a.profile.summary) } : {}),
              ...(a.profile.instructions ? { instructions: visit(`agents[${idx}].profile.instructions`, a.profile.instructions) } : {}),
              ...(a.profile.strengths ? { strengths: a.profile.strengths.map((s, si) => visit(`agents[${idx}].profile.strengths[${si}]`, s)) } : {}),
              ...(a.profile.examplePrompts ? { examplePrompts: a.profile.examplePrompts.map((s, si) => visit(`agents[${idx}].profile.examplePrompts[${si}]`, s)) } : {}),
            },
          }
        : {}),
    })),
    groups: bundle.groups.map((g, gi) => ({
      ...g,
      name: visit(`groups[${gi}].name`, g.name),
      ...(g.workflow ? { workflow: { ...g.workflow, steps: g.workflow.steps.map((s, si) => ({ ...s, title: visit(`groups[${gi}].workflow.steps[${si}].title`, s.title) })) } } : {}),
    })),
    ...(bundle.workspaceRules ? { workspaceRules: bundle.workspaceRules.map((r, ri) => ({ ...r, content: visit(`workspaceRules[${ri}].content`, r.content) })) } : {}),
  };
}

export function scanBundleSecrets(bundle: TeamBundle): SecretFinding[] {
  const findings: SecretFinding[] = [];
  walkBundleTextFields(bundle, (field, val) => {
    for (const pat of SECRET_PATTERNS) {
      pat.re.lastIndex = 0;
      for (const m of val.match(pat.re) ?? []) {
        findings.push({ field, kind: pat.kind, sample: m.length > 24 ? `${m.slice(0, 12)}…${m.slice(-6)}` : m });
      }
    }
    return val;
  });
  return findings;
}

export function redactBundleSecrets(bundle: TeamBundle): TeamBundle {
  return walkBundleTextFields(bundle, (_field, val) => {
    let clean = val;
    for (const pat of SECRET_PATTERNS) {
      pat.re.lastIndex = 0;
      clean = clean.replace(pat.re, '[REDACTED]');
    }
    return clean;
  });
}

export { parseAndValidateTeamBundle } from './teamBundleParse';
