import { profilesEqual } from '@/lib/constants';
import type { Agent, AgentProfile, EngineKey, Thread, WorkspaceInfo } from '@/types/musedesk';

export function isGeneralWorkspacePath(p: string): boolean {
  return p === '__general__' || p.includes('/.musedesk/general');
}

export function cloneDraftProfile(p?: AgentProfile): AgentProfile {
  return {
    ...(p?.presetId ? { presetId: p.presetId } : {}),
    ...(typeof p?.grad === 'number' ? { grad: p.grad } : {}),
    summary: p?.summary ?? '',
    instructions: p?.instructions ?? '',
    strengths: [...(p?.strengths ?? [])],
    examplePrompts: [...(p?.examplePrompts ?? [])],
    boundSkills: [...(p?.boundSkills ?? [])],
    skillRefs: p?.skillRefs ? p.skillRefs.map((r) => ({ ...r })) : [],
  };
}

export function filterRealWorkspaces(workspaces: WorkspaceInfo[]): WorkspaceInfo[] {
  return workspaces.filter(
    (w) => w.id !== 'ws_shared' && w.rootPath && w.name !== 'Codex 任务区' && w.name !== 'Claude 临时工作区',
  );
}

export function computeTrustedRelayState(
  dmAgent: Agent | undefined,
  trustedDraft: string[],
  hostPartnerCandidates: Thread[],
) {
  const candidateThreadMap = new Map(hostPartnerCandidates.map((t) => [t.id, t]));
  const normalizedSavedTrusted = Array.from(
    new Set((dmAgent?.trustedRelayTargets ?? []).filter((tid) => candidateThreadMap.has(tid))),
  ).sort();
  const normalizedDraftTrusted = Array.from(
    new Set(trustedDraft.filter((tid) => candidateThreadMap.has(tid))),
  ).sort();
  const hasStaleSavedTrusted = Boolean(
    dmAgent && (dmAgent.trustedRelayTargets ?? []).some((tid) => !candidateThreadMap.has(tid)),
  );
  const trustedChanged = Boolean(
    dmAgent &&
      (normalizedSavedTrusted.length !== normalizedDraftTrusted.length ||
        normalizedSavedTrusted.some((tid, idx) => tid !== normalizedDraftTrusted[idx])),
  );
  const activeTrustedThreads = normalizedSavedTrusted
    .map((tid) => candidateThreadMap.get(tid))
    .filter((t): t is Thread => Boolean(t));
  return {
    normalizedSavedTrusted,
    normalizedDraftTrusted,
    hasStaleSavedTrusted,
    trustedChanged,
    activeTrustedThreads,
  };
}

export function computeHasProfileChanges(params: {
  dmAgent: Agent | undefined;
  isSimple: boolean;
  nameInput: string;
  roleInput: string;
  engineInput: EngineKey;
  modelInput?: string;
  permInput: 'auto' | 'ask' | 'readonly';
  wsInput: string;
  profileDraft: AgentProfile;
  trustedChanged: boolean;
}): { profileChanged: boolean; hasProfileChanges: boolean } {
  const { dmAgent, isSimple, nameInput, roleInput, engineInput, modelInput = '', permInput, wsInput, profileDraft, trustedChanged } = params;
  const currentPerm = dmAgent?.permissionMode ?? 'auto';
  const profileChanged = Boolean(dmAgent && !profilesEqual(profileDraft, dmAgent.profile));
  const modelChanged = Boolean(dmAgent && modelInput.trim() !== (dmAgent.model || ''));
  const hasProfileChanges = Boolean(
    dmAgent &&
      (nameInput.trim() !== dmAgent.name ||
        roleInput.trim() !== dmAgent.role ||
        profileChanged ||
        trustedChanged ||
        (!isSimple &&
          (engineInput !== dmAgent.engine ||
            modelChanged ||
            permInput !== currentPerm ||
            (wsInput.trim() !== '' &&
              wsInput.trim() !== dmAgent.workspace &&
              !(wsInput.trim() === '__general__' && isGeneralWorkspacePath(dmAgent.workspace)))))),
  );
  return { profileChanged, hasProfileChanges };
}
