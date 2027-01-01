import { blankUsage, mapEngineList, normalizeEngineCatalog } from '@/lib/constants';
import { emptyArchiveStats, type WorkspaceStore } from '@/stores/slices/types';
import { mergeSkills } from '@/stores/slices/wireMappers';
import { EMPTY_MESSAGES_PAGE_STATE } from '@/stores/slices/wsDispatchMessagesPage';
import type { ApiHostDTO, DownloadsManifest, Host, Skill, Thread } from '@/types/musedesk';

export const EMPTY_HOST_SCOPED_RESET: Partial<WorkspaceStore> = {
  creatingGroup: false,
  createGroupError: null,
  workspaces: [],
  archiveStats: emptyArchiveStats,
  archiveSessions: [],
  sharedDocs: [],
  threadMemories: {},
  handoffLoading: {},
  readState: {},
  readStateHydratedHostKey: null,
  pendingJump: null,
  runtimeRecoveryByThread: {},
  draftActionBusyById: {},
  ...EMPTY_MESSAGES_PAGE_STATE,
};

export const EMPTY_UNAUTH_RESET: Partial<WorkspaceStore> = {
  ...EMPTY_HOST_SCOPED_RESET,
  user: null,
  hosts: [],
  activeHostId: '',
  agents: [],
  threads: [],
  activeThreadId: null,
  pendingSelectThreadId: null,
  skills: [],
};

export function mapCloudSkills(skRes: { ok: boolean; data?: { skills?: Skill[] } }): Skill[] {
  if (!skRes.ok || !Array.isArray(skRes.data?.skills)) return [];
  return skRes.data.skills.map((s) => ({
    name: s.name,
    displayName: s.displayName,
    displayNameEn: s.displayNameEn,
    category: s.category,
    source: s.source || 'private',
    version: s.version,
    readonly: s.readonly,
    description: s.description || (s.source ? `来自 ${s.source}` : ''),
    descriptionEn: s.descriptionEn,
    enabled: s.enabled !== false,
  }));
}

export function mergeSyncedSkills(cloudSkills: Skill[], existingSkills: Skill[]): Skill[] {
  const existingLocalSkills = existingSkills.filter(
    (s) => s.source === 'official' || s.source === 'agent' || Boolean(s.mountedEngines),
  );
  return existingLocalSkills.length > 0 ? mergeSkills(cloudSkills, existingLocalSkills) : cloudSkills;
}

export function resolveNextDownloadsManifest(
  manifestRes: { ok: boolean; data?: DownloadsManifest },
  fallback: DownloadsManifest | null,
): DownloadsManifest | null {
  return manifestRes.ok &&
    manifestRes.data &&
    typeof manifestRes.data.version === 'string' &&
    Array.isArray(manifestRes.data.files)
    ? manifestRes.data
    : fallback;
}

export function mergeSyncedHosts(rawHosts: ApiHostDTO[], prevHosts: Host[]): Host[] {
  const prevMap = new Map(prevHosts.map((h) => [h.id, h]));
  return rawHosts.map((rh) => {
    const old = prevMap.get(rh.id);
    return {
      id: rh.id,
      name: rh.name,
      kind: rh.kind || 'mac',
      os: rh.os || '',
      arch: rh.arch || '',
      status: rh.status || 'offline',
      nodeVersion: rh.nodeVersion || old?.nodeVersion,
      accessRole: rh.accessRole || old?.accessRole || 'owner',
      accessMode: rh.accessMode || old?.accessMode,
      tenantId: rh.tenantId || old?.tenantId,
      sharedScope: rh.sharedScope || old?.sharedScope,
      ownerName: rh.ownerName || old?.ownerName,
      engines: mapEngineList(rh.engines),
      engineCatalog: normalizeEngineCatalog(rh.engines),
      usage: old ? old.usage : blankUsage(),
    };
  });
}

export function resolveNextActiveHostId(
  hosts: Host[],
  preferredHostId: string | undefined,
  currentHostId: string,
): string {
  if (preferredHostId && hosts.some((h) => h.id === preferredHostId)) return preferredHostId;
  if (hosts.some((h) => h.id === currentHostId)) return currentHostId;
  return hosts[0]?.id ?? '';
}

export function pickDefaultThreadForHost(threads: Thread[], hostId: string): Thread | null {
  return (
    threads.find((t) => t.type === 'group' && t.hostId === hostId) ??
    threads.find((t) => t.hostId === hostId) ??
    null
  );
}
