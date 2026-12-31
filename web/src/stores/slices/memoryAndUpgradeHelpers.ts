import type { NodeUpgradeState } from '@/lib/nodeUpgrade';
import type { CreateWorkspaceInput } from '@/stores/slices/types';
import { makeDefaultContextHealth } from '@/stores/slices/wireMappers';
import type { Skill, ThreadMemoryState } from '@/types/musedesk';

export type CreateWorkspaceWirePayloadResult =
  | { ok: false; error: string }
  | { ok: true; reqId: string; switchActive: boolean; wireBody: Record<string, unknown> };

export function buildCreateWorkspaceWirePayload(
  payload: CreateWorkspaceInput,
  fallbackRequestId?: () => string,
): CreateWorkspaceWirePayloadResult {
  const cleanName = (payload.name || '').trim();
  const cleanRoot = (payload.rootPath || '').trim();
  if (!cleanName && !cleanRoot) {
    return { ok: false, error: '请输入空间名称' };
  }
  const reqId =
    payload.requestId?.trim() ||
    (fallbackRequestId ? fallbackRequestId() : `wsc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const switchActive = payload.switchActive !== false;
  const wireBody: Record<string, unknown> = {
    name: cleanName,
    rootPath: cleanRoot,
    allowedRoots: payload.allowedRoots ?? [],
    defaultEngine: payload.defaultEngine ?? '',
    gitAuthorName: payload.gitAuthorName ?? '',
    gitAuthorEmail: payload.gitAuthorEmail ?? '',
    accentColor: payload.accentColor ?? '',
    requestId: reqId,
    ...(payload.copyStyleFromWorkspaceId ? { copyStyleFromWorkspaceId: payload.copyStyleFromWorkspaceId } : {}),
  };
  return { ok: true, reqId, switchActive, wireBody };
}

export function buildNextAutoHandoffMemory(
  prevMemories: Record<string, ThreadMemoryState>,
  threadId: string,
  rawId: string,
  enabled: boolean,
): { existing: ThreadMemoryState | undefined; nextMemories: Record<string, ThreadMemoryState> } {
  const existing = prevMemories[threadId];
  const nextState: ThreadMemoryState = existing
    ? { ...existing, health: { ...existing.health, autoHandoff: enabled } }
    : { threadId: rawId, items: [], epochs: [], health: { ...makeDefaultContextHealth(rawId), autoHandoff: enabled } };
  return { existing, nextMemories: { ...prevMemories, [threadId]: nextState } };
}

export function rollbackAutoHandoffMemory(
  currentMemories: Record<string, ThreadMemoryState>,
  threadId: string,
  existing: ThreadMemoryState | undefined,
): Record<string, ThreadMemoryState> {
  const rolledBack = { ...currentMemories };
  if (existing) rolledBack[threadId] = existing;
  else delete rolledBack[threadId];
  return rolledBack;
}

export function classifySkillDelete(
  skills: Skill[],
  name: string,
): { target: Skill | undefined; officialOnly: boolean } {
  const target = skills.find((s) => s.name === name && s.source !== 'official' && !s.readonly);
  const officialOnly = !target && skills.some((s) => s.name === name && (s.source === 'official' || s.readonly));
  return { target, officialOnly };
}

export function applyInstalledSkill(
  skills: Skill[],
  skill: { name: string; source?: string; description: string; enabled?: boolean },
): Skill[] {
  return [
    { name: skill.name, source: skill.source, description: skill.description, enabled: skill.enabled !== false },
    ...skills.filter((x) => x.name !== skill.name),
  ];
}

export function buildNodeUpgradeChecking(
  targetVersion: string,
  currentVersion: string | undefined,
  now = Date.now(),
): NodeUpgradeState {
  return { phase: 'checking', targetVersion, currentVersion, percent: 0, updatedAt: now };
}

export function buildNodeUpgradeError(params: {
  targetVersion?: string;
  currentVersion?: string;
  code: string;
  message: string;
  prev?: NodeUpgradeState;
  now?: number;
}): NodeUpgradeState {
  const { targetVersion, currentVersion, code, message, prev, now = Date.now() } = params;
  return {
    ...(prev ?? {}),
    phase: 'error',
    ...(targetVersion !== undefined ? { targetVersion } : {}),
    ...(currentVersion !== undefined ? { currentVersion } : {}),
    code,
    message,
    updatedAt: now,
  };
}
