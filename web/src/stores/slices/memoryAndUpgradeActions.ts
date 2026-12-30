import { api } from '@/lib/api';
import { findUpgradeTarget, isUpgradeBusyPhase } from '@/lib/nodeUpgrade';
import { hostWS } from '@/lib/ws';
import {
  clearHandoffTimer,
  clearUpgradeFallbackTimer,
  handoffTimers,
  pendingWorkspaceCreates,
  resolveRawThreadId,
  upgradeFallbackTimers,
} from '@/stores/slices/storeHelpers';
import type { CreateWorkspaceResult, StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import { makeDefaultContextHealth } from '@/stores/slices/wireMappers';
import type { ThreadMemoryState } from '@/types/musedesk';

export type MemoryAndUpgradeActionsSlice = Pick<
  WorkspaceStore,
  | 'fetchThreadMemory'
  | 'upsertMemoryItem'
  | 'deleteMemoryItem'
  | 'toggleMemoryLock'
  | 'setMemoryItemStatus'
  | 'updateWorkspaceConfig'
  | 'createWorkspace'
  | 'copyWorkspaceStyle'
  | 'triggerContextHandoff'
  | 'setAutoHandoff'
  | 'installSkill'
  | 'toggleSkill'
  | 'deleteSkill'
  | 'triggerNodeUpgrade'
  | 'dismissNodeUpgrade'
  | 'clearNodeUpgradeState'
>;

export function createMemoryAndUpgradeActionsSlice(set: StoreSet, get: StoreGet): MemoryAndUpgradeActionsSlice {
  return {
    fetchThreadMemory: (threadId) => {
      if (!threadId) return;
      const rawId = resolveRawThreadId(get().threads, threadId);
      if (!rawId) return;
      hostWS.send('memory.get', rawId, '', { threadId: rawId });
    },

    upsertMemoryItem: (threadId, payload) => {
      if (!threadId) return;
      const content = payload.content.trim();
      if (!content) return;
      const rawId = resolveRawThreadId(get().threads, threadId);
      if (!rawId) return;
      const sent = hostWS.send('memory.upsert', rawId, '', {
        threadId: rawId,
        ...(payload.id ? { id: payload.id } : {}),
        slot: payload.slot,
        content,
        ...(payload.locked !== undefined ? { locked: payload.locked } : {}),
      });
      if (!sent) get().flash('主机当前未在线，无法保存工作记忆');
    },

    deleteMemoryItem: (threadId, id) => {
      if (!threadId || !id) return;
      const rawId = resolveRawThreadId(get().threads, threadId);
      if (!rawId) return;
      const sent = hostWS.send('memory.delete', rawId, '', { threadId: rawId, id });
      if (!sent) get().flash('主机当前未在线，无法删除工作记忆');
    },

    toggleMemoryLock: (threadId, id, locked) => {
      if (!threadId || !id) return;
      const rawId = resolveRawThreadId(get().threads, threadId);
      if (!rawId) return;
      const sent = hostWS.send('memory.toggleLock', rawId, '', { threadId: rawId, id, locked });
      if (!sent) get().flash('主机当前未在线，无法修改锁定状态');
    },

    setMemoryItemStatus: (threadId, id, status) => {
      if (!threadId || !id) return;
      const rawId = resolveRawThreadId(get().threads, threadId);
      if (!rawId) return;
      const sent = hostWS.send('memory.setStatus', rawId, '', { threadId: rawId, id, status });
      if (!sent) get().flash('主机当前未在线，无法更新记忆状态');
    },

    updateWorkspaceConfig: (payload) => {
      if (!payload.workspaceId) return;
      const sent = hostWS.send('workspace.updateConfig', '', '', payload as unknown as Record<string, unknown>);
      if (!sent) get().flash('主机当前未在线，无法保存空间隔离配置');
    },

    createWorkspace: (payload) => {
      const cleanName = (payload.name || '').trim();
      const cleanRoot = (payload.rootPath || '').trim();
      if (!cleanName && !cleanRoot) {
        return Promise.resolve({ ok: false, error: '请输入空间名称' });
      }
      const reqId = payload.requestId?.trim() || `wsc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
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
      return new Promise<CreateWorkspaceResult>((resolve) => {
        const timer = setTimeout(() => {
          if (pendingWorkspaceCreates.has(reqId)) {
            pendingWorkspaceCreates.delete(reqId);
            resolve({ ok: false, error: '创建空间超时，请检查主机连接后重试' });
          }
        }, 10_000);
        pendingWorkspaceCreates.set(reqId, { switchActive, resolve, timer });
        const sent = hostWS.send('workspace.create', '', '', wireBody);
        if (!sent) {
          clearTimeout(timer);
          pendingWorkspaceCreates.delete(reqId);
          const err = '主机当前未在线，无法创建空间';
          get().flash(err);
          resolve({ ok: false, error: err });
        }
      });
    },

    copyWorkspaceStyle: (payload) => {
      if (!payload.sourceWorkspaceId || !payload.targetWorkspaceId) return;
      const sent = hostWS.send('workspace.copyStyle', '', '', payload as unknown as Record<string, unknown>);
      if (!sent) get().flash('主机当前未在线，无法复制风格快照');
    },

    triggerContextHandoff: (threadId) => {
      if (!threadId) return;
      const rawId = resolveRawThreadId(get().threads, threadId);
      if (!rawId) return;
      clearHandoffTimer(threadId);
      set({ handoffLoading: { ...get().handoffLoading, [threadId]: true } });
      const sent = hostWS.send('memory.handoff', rawId, '', { threadId: rawId, reason: 'manual' });
      if (!sent) {
        set({ handoffLoading: { ...get().handoffLoading, [threadId]: false } });
        get().flash('主机当前未在线，暂时无法整理对话记忆');
        return;
      }
      handoffTimers[threadId] = window.setTimeout(() => {
        delete handoffTimers[threadId];
        if (get().handoffLoading[threadId]) {
          set({ handoffLoading: { ...get().handoffLoading, [threadId]: false } });
        }
      }, 15_000);
    },

    setAutoHandoff: (threadId, enabled) => {
      if (!threadId) return false;
      const rawId = resolveRawThreadId(get().threads, threadId);
      if (!rawId) return false;
      const prevMemories = get().threadMemories;
      const existing = prevMemories[threadId];
      const nextState: ThreadMemoryState = existing
        ? { ...existing, health: { ...existing.health, autoHandoff: enabled } }
        : { threadId: rawId, items: [], epochs: [], health: { ...makeDefaultContextHealth(rawId), autoHandoff: enabled } };
      set({ threadMemories: { ...prevMemories, [threadId]: nextState } });
      const sent = hostWS.send('memory.setAutoHandoff', rawId, '', { threadId: rawId, enabled });
      if (!sent) {
        const rolledBack = { ...get().threadMemories };
        if (existing) rolledBack[threadId] = existing;
        else delete rolledBack[threadId];
        set({ threadMemories: rolledBack });
        get().flash('主机当前未在线，暂时无法修改自动整理设置');
        return false;
      }
      return true;
    },

    installSkill: async (source) => {
      const trimmed = source.trim();
      if (!trimmed) return false;
      const r = await api.installSkill(trimmed, `来自 ${trimmed}，自动同步到所有在线主机`);
      if (!r.ok || !r.data.skill) {
        get().flash(r.data.message || '安装失败');
        return false;
      }
      const sk = r.data.skill;
      set({
        skills: [
          { name: sk.name, source: sk.source, description: sk.description, enabled: sk.enabled !== false },
          ...get().skills.filter((x) => x.name !== sk.name),
        ],
      });
      get().flash(`已安装并同步 ${sk.name}`);
      return true;
    },

    toggleSkill: async (name, enabled) => {
      const target = get().skills.find((s) => s.name === name);
      set({ skills: get().skills.map((s) => (s.name === name ? { ...s, enabled } : s)) });
      hostWS.send('skill.sync', '', '', { action: 'toggle', name, enabled });
      if (!target || (target.source !== 'official' && !target.readonly)) {
        await api.toggleSkill(name, enabled).catch(() => {});
      }
    },

    deleteSkill: async (name) => {
      const target = get().skills.find((s) => s.name === name && s.source !== 'official' && !s.readonly);
      const officialOnly = !target && get().skills.some((s) => s.name === name && (s.source === 'official' || s.readonly));
      if (officialOnly) {
        get().flash('官方内置技能为只读资源，仅支持关闭，无法删除');
        return;
      }
      hostWS.send('skill.sync', '', '', { action: 'remove', name });
      const r = await api.deleteSkill(name).catch(() => ({ ok: false, status: 0, data: {} }));
      if (r.ok || target) {
        set({ skills: get().skills.filter((s) => !(s.name === name && s.source !== 'official' && !s.readonly)) });
        get().flash(`已移除技能 ${name}`);
      }
    },

    triggerNodeUpgrade: (hostId) => {
      const host = get().hosts.find((h) => h.id === hostId);
      if (!host) return;
      const prev = get().nodeUpgrades[hostId];
      if (prev && isUpgradeBusyPhase(prev.phase)) return;
      const target = findUpgradeTarget(host, get().downloadsManifest);
      const targetVersion = target?.targetVersion || get().downloadsManifest?.version || '';
      const sent = hostWS.send('node.upgrade', '', '', {});
      if (!sent) {
        set({
          nodeUpgrades: {
            ...get().nodeUpgrades,
            [hostId]: {
              phase: 'error',
              targetVersion,
              currentVersion: host.nodeVersion,
              code: 'host_offline',
              message: 'Host is offline',
              updatedAt: Date.now(),
            },
          },
        });
        return;
      }
      const nextDismissed = { ...get().dismissedUpgrades };
      delete nextDismissed[hostId];
      set({
        dismissedUpgrades: nextDismissed,
        nodeUpgrades: {
          ...get().nodeUpgrades,
          [hostId]: { phase: 'checking', targetVersion, currentVersion: host.nodeVersion, percent: 0, updatedAt: Date.now() },
        },
      });
      clearUpgradeFallbackTimer(hostId);
      upgradeFallbackTimers[hostId] = window.setTimeout(() => {
        delete upgradeFallbackTimers[hostId];
        const cur = get().nodeUpgrades[hostId];
        if (cur && cur.phase === 'checking') {
          set({
            nodeUpgrades: {
              ...get().nodeUpgrades,
              [hostId]: {
                ...cur,
                phase: 'error',
                code: 'unsupported',
                message: 'Node did not respond to node.upgrade (legacy version)',
                updatedAt: Date.now(),
              },
            },
          });
        }
      }, 12000);
    },

    dismissNodeUpgrade: (hostId, targetVersion) => {
      set({ dismissedUpgrades: { ...get().dismissedUpgrades, [hostId]: targetVersion } });
    },

    clearNodeUpgradeState: (hostId) => {
      clearUpgradeFallbackTimer(hostId);
      const next = { ...get().nodeUpgrades };
      delete next[hostId];
      set({ nodeUpgrades: next });
    },
  };
}
