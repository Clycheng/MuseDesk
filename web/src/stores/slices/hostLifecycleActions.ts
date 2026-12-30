import { flattenApiHostsResponse } from '@/features/team/teamApi';
import { api } from '@/lib/api';
import { blankUsage, mapEngineList, normalizeEngineCatalog } from '@/lib/constants';
import { hostWS, requestHostSyncDebounced } from '@/lib/ws';
import {
  clearAllCompletionTimers,
  clearCreateGroupTimer,
  clearHandoffTimer,
  clearUpgradeFallbackTimer,
  connectHostSocket,
  loadHostReadState,
  loadHostSelectedWorkspaceId,
  rejectAllPendingUploads,
} from '@/stores/slices/storeHelpers';
import { emptyArchiveStats, type StoreGet, type StoreSet, type WorkspaceStore } from '@/stores/slices/types';
import { mergeSkills } from '@/stores/slices/wireMappers';
import { EMPTY_MESSAGES_PAGE_STATE } from '@/stores/slices/wsDispatchMessagesPage';
import type { DownloadsManifest, Host, Skill } from '@/types/musedesk';

export type HostLifecycleActionsSlice = Pick<
  WorkspaceStore,
  'flash' | 'boot' | 'setUser' | 'syncServer' | 'logout' | 'selectHost' | 'reconnectActiveHost' | 'refreshQuotas' | 'deleteHost'
>;

let flashTimer: number | null = null;

const EMPTY_HOST_SCOPED_RESET: Partial<WorkspaceStore> = {
  creatingGroup: false, createGroupError: null, workspaces: [], archiveStats: emptyArchiveStats,
  archiveSessions: [], sharedDocs: [], threadMemories: {}, handoffLoading: {},
  readState: {}, readStateHydratedHostKey: null, pendingJump: null,
  runtimeRecoveryByThread: {}, draftActionBusyById: {}, ...EMPTY_MESSAGES_PAGE_STATE,
};

export function createHostLifecycleActionsSlice(set: StoreSet, get: StoreGet): HostLifecycleActionsSlice {
  return {
    flash: (text) => {
      set({ flashText: text });
      if (flashTimer !== null) window.clearTimeout(flashTimer);
      flashTimer = window.setTimeout(() => set({ flashText: null }), 2600);
    },

    boot: async () => {
      try {
        const h = await api.health();
        if (h.ok) set({ initialized: Boolean(h.data.initialized) });
        await get().syncServer();
      } finally {
        set({ booted: true });
      }
    },

    setUser: (user) => {
      if (user?.id !== get().user?.id) {
        clearAllCompletionTimers();
        set({ user, readState: {}, readStateHydratedHostKey: null, pendingJump: null });
        return;
      }
      set({ user });
    },

    syncServer: async (preferredHostId) => {
      const identity = await api.checkSession();
      if (!identity) {
        hostWS.disconnect();
        clearHandoffTimer();
        clearCreateGroupTimer();
        clearAllCompletionTimers();
        set({
          ...EMPTY_HOST_SCOPED_RESET,
          user: null, hosts: [], activeHostId: '', agents: [], threads: [],
          activeThreadId: null, pendingSelectThreadId: null, skills: [],
        });
        return;
      }

      const [skRes, hostRes, manifestRes] = await Promise.all([
        api.listSkills(),
        api.listHosts(),
        api.getDownloadsManifest().catch(() => ({ ok: false, status: 0, data: {} as DownloadsManifest })),
      ]);
      const cloudSkills: Skill[] =
        skRes.ok && Array.isArray(skRes.data.skills)
          ? skRes.data.skills.map((s) => ({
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
            }))
          : [];
      const existingLocalSkills = get().skills.filter(
        (s) => s.source === 'official' || s.source === 'agent' || Boolean(s.mountedEngines),
      );
      const skills = existingLocalSkills.length > 0 ? mergeSkills(cloudSkills, existingLocalSkills) : cloudSkills;
      const nextManifest: DownloadsManifest | null =
        manifestRes.ok &&
        manifestRes.data &&
        typeof manifestRes.data.version === 'string' &&
        Array.isArray(manifestRes.data.files)
          ? manifestRes.data
          : get().downloadsManifest;

      const prevMap = new Map(get().hosts.map((h) => [h.id, h]));
      const rawHosts = hostRes.ok ? flattenApiHostsResponse(hostRes.data) : [];
      const hosts: Host[] = rawHosts.map((rh) => {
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

      if (hosts.length === 0) {
        hostWS.disconnect();
        clearCreateGroupTimer();
        set({
          user: identity, skills, downloadsManifest: nextManifest, hosts: [], activeHostId: '',
          agents: [], threads: [], activeThreadId: null, creatingGroup: false, createGroupError: null,
          runtimeRecoveryByThread: {}, pendingDraftsByHost: {}, draftActionBusyById: {},
        });
        return;
      }

      const curHost = get().activeHostId;
      const nextHostId =
        preferredHostId && hosts.some((h) => h.id === preferredHostId)
          ? preferredHostId
          : hosts.some((h) => h.id === curHost)
            ? curHost
            : hosts[0].id;

      set({ user: identity, skills, downloadsManifest: nextManifest, hosts, activeHostId: nextHostId });

      if (hostWS.currentHostId() !== nextHostId) {
        set({ probingEngines: true });
        connectHostSocket(nextHostId, set, get);
      }
    },

    logout: async () => {
      await api.logout();
      hostWS.disconnect();
      clearHandoffTimer();
      clearUpgradeFallbackTimer();
      clearCreateGroupTimer();
      clearAllCompletionTimers();
      rejectAllPendingUploads('会话已退出，上传取消');
      set({
        ...EMPTY_HOST_SCOPED_RESET,
        user: null, hosts: [], activeHostId: '', agents: [], threads: [], activeThreadId: null,
        pendingSelectThreadId: null, skills: [], nodeUpgrades: {}, dismissedUpgrades: {},
        wsStatus: 'idle', probingEngines: false, creatingAgent: false, selectedWorkspaceId: 'all', pendingDraftsByHost: {},
      });
    },

    selectHost: (hostId) => {
      clearHandoffTimer();
      clearCreateGroupTimer();
      clearAllCompletionTimers();
      rejectAllPendingUploads('已切换主机，上传取消');
      if (!hostId) {
        hostWS.disconnect();
        set({ ...EMPTY_HOST_SCOPED_RESET, activeHostId: '', activeThreadId: null, wsStatus: 'idle', probingEngines: false });
        return;
      }
      const { threads, hosts, user } = get();
      const loadedRead = loadHostReadState(user?.id, hostId);
      const first =
        threads.find((t) => t.type === 'group' && t.hostId === hostId) ??
        threads.find((t) => t.hostId === hostId) ??
        null;
      set({
        activeHostId: hostId,
        activeThreadId: first ? first.id : null,
        pendingSelectThreadId: null,
        probingEngines: true,
        creatingGroup: false,
        createGroupError: null,
        selectedWorkspaceId: loadHostSelectedWorkspaceId(hostId),
        workspaces: [],
        archiveStats: emptyArchiveStats,
        archiveSessions: [],
        sharedDocs: [],
        threadMemories: {},
        handoffLoading: {},
        readState: loadedRead.map,
        readStateHydratedHostKey: null,
        pendingJump: null,
      });
      connectHostSocket(hostId, set, get);
      const h = hosts.find((x) => x.id === hostId);
      if (h) get().flash(`已切换到 ${h.name}`);
    },

    reconnectActiveHost: () => {
      const state = get();
      const hostId = state.activeHostId || hostWS.currentHostId();
      if (!hostId || state.wsStatus === 'connecting') return;
      if (state.wsStatus === 'connected' && hostWS.currentHostId() === hostId) {
        requestHostSyncDebounced(800);
        return;
      }
      connectHostSocket(hostId, set, get);
    },

    refreshQuotas: () => {
      set({ probingEngines: true });
      hostWS.send('quota.refresh', '', '', {});
      get().flash('正在检测三个终端并刷新额度…');
      window.setTimeout(() => {
        if (get().probingEngines) set({ probingEngines: false });
      }, 28000);
    },

    deleteHost: async (hostId) => {
      const target = get().hosts.find((h) => h.id === hostId);
      const r = await api.deleteHost(hostId);
      if (!r.ok) {
        get().flash(r.data.message || '解绑失败');
        return false;
      }
      const remaining = get().hosts.filter((h) => h.id !== hostId);
      set({
        hosts: remaining,
        agents: get().agents.filter((a) => a.hostId !== hostId),
        threads: get().threads.filter((t) => t.hostId !== hostId),
      });
      if (remaining.length > 0) get().selectHost(remaining[0].id);
      else get().selectHost('');
      if (target) get().flash(`已解绑 ${target.name}`);
      return true;
    },
  };
}
