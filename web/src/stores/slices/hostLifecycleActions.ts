import { flattenApiHostsResponse } from '@/features/team/teamApi';
import { api } from '@/lib/api';
import { hostWS, requestHostSyncDebounced } from '@/lib/ws';
import {
  clearAllCompletionTimers, clearCreateGroupTimer, clearHandoffTimer, clearUpgradeFallbackTimer,
  connectHostSocket, loadHostReadState, loadHostSelectedWorkspaceId, rejectAllPendingUploads,
} from '@/stores/slices/storeHelpers';
import { emptyArchiveStats, type StoreGet, type StoreSet, type WorkspaceStore } from '@/stores/slices/types';
import type { DownloadsManifest } from '@/types/musedesk';
import {
  EMPTY_HOST_SCOPED_RESET, EMPTY_UNAUTH_RESET, mapCloudSkills, mergeSyncedHosts,
  mergeSyncedSkills, pickDefaultThreadForHost, resolveNextActiveHostId, resolveNextDownloadsManifest,
} from './hostLifecycleHelpers';

export type HostLifecycleActionsSlice = Pick<
  WorkspaceStore,
  'flash' | 'boot' | 'setUser' | 'syncServer' | 'logout' | 'selectHost' | 'reconnectActiveHost' | 'refreshQuotas' | 'deleteHost'
>;

let flashTimer: number | null = null;

function clearSessionTimers() {
  clearHandoffTimer();
  clearCreateGroupTimer();
  clearAllCompletionTimers();
}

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
        clearSessionTimers();
        set(EMPTY_UNAUTH_RESET);
        return;
      }

      const [skRes, hostRes, manifestRes] = await Promise.all([
        api.listSkills(),
        api.listHosts(),
        api.getDownloadsManifest().catch(() => ({ ok: false, status: 0, data: {} as DownloadsManifest })),
      ]);
      const skills = mergeSyncedSkills(mapCloudSkills(skRes), get().skills);
      const nextManifest = resolveNextDownloadsManifest(manifestRes, get().downloadsManifest);
      const rawHosts = hostRes.ok ? flattenApiHostsResponse(hostRes.data) : [];
      const hosts = mergeSyncedHosts(rawHosts, get().hosts);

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

      const nextHostId = resolveNextActiveHostId(hosts, preferredHostId, get().activeHostId);
      set({ user: identity, skills, downloadsManifest: nextManifest, hosts, activeHostId: nextHostId });
      if (hostWS.currentHostId() !== nextHostId) {
        set({ probingEngines: true });
        connectHostSocket(nextHostId, set, get);
      }
    },

    logout: async () => {
      await api.logout();
      hostWS.disconnect();
      clearUpgradeFallbackTimer();
      clearSessionTimers();
      rejectAllPendingUploads('会话已退出，上传取消');
      set({
        ...EMPTY_UNAUTH_RESET,
        nodeUpgrades: {}, dismissedUpgrades: {}, wsStatus: 'idle',
        probingEngines: false, creatingAgent: false, selectedWorkspaceId: 'all', pendingDraftsByHost: {},
      });
    },

    selectHost: (hostId) => {
      clearSessionTimers();
      rejectAllPendingUploads('已切换主机，上传取消');
      if (!hostId) {
        hostWS.disconnect();
        set({ ...EMPTY_HOST_SCOPED_RESET, activeHostId: '', activeThreadId: null, wsStatus: 'idle', probingEngines: false });
        return;
      }
      const { threads, hosts, user } = get();
      const loadedRead = loadHostReadState(user?.id, hostId);
      const first = pickDefaultThreadForHost(threads, hostId);
      set({
        activeHostId: hostId, activeThreadId: first ? first.id : null, pendingSelectThreadId: null,
        probingEngines: true, creatingGroup: false, createGroupError: null,
        selectedWorkspaceId: loadHostSelectedWorkspaceId(hostId), workspaces: [],
        archiveStats: emptyArchiveStats, archiveSessions: [], sharedDocs: [], threadMemories: {},
        handoffLoading: {}, readState: loadedRead.map, readStateHydratedHostKey: null, pendingJump: null,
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
      window.setTimeout(() => { if (get().probingEngines) set({ probingEngines: false }); }, 28000);
    },

    deleteHost: async (hostId) => {
      const target = get().hosts.find((h) => h.id === hostId);
      const r = await api.deleteHost(hostId);
      if (!r.ok) { get().flash(r.data.message || '解绑失败'); return false; }
      const remaining = get().hosts.filter((h) => h.id !== hostId);
      set({
        hosts: remaining,
        agents: get().agents.filter((a) => a.hostId !== hostId),
        threads: get().threads.filter((t) => t.hostId !== hostId),
      });
      get().selectHost(remaining.length > 0 ? remaining[0].id : '');
      if (target) get().flash(`已解绑 ${target.name}`);
      return true;
    },
  };
}
