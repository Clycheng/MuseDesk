import { api } from '@/lib/api';
import { findUpgradeTarget, isUpgradeBusyPhase } from '@/lib/nodeUpgrade';
import { hostWS } from '@/lib/ws';
import {
  applyInstalledSkill,
  buildCreateWorkspaceWirePayload,
  buildNextAutoHandoffMemory,
  buildNodeUpgradeChecking,
  buildNodeUpgradeError,
  classifySkillDelete,
  rollbackAutoHandoffMemory,
} from '@/stores/slices/memoryAndUpgradeHelpers';
import {
  clearHandoffTimer,
  clearUpgradeFallbackTimer,
  handoffTimers,
  pendingWorkspaceCreates,
  resolveRawThreadId,
  upgradeFallbackTimers,
} from '@/stores/slices/storeHelpers';
import type { CreateWorkspaceResult, StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';

export type MemoryAndUpgradeActionsSlice = Pick<
  WorkspaceStore,
  | 'fetchThreadMemory' | 'upsertMemoryItem' | 'deleteMemoryItem'
  | 'toggleMemoryLock' | 'setMemoryItemStatus' | 'updateWorkspaceConfig'
  | 'createWorkspace' | 'copyWorkspaceStyle' | 'triggerContextHandoff'
  | 'setAutoHandoff' | 'installSkill' | 'toggleSkill' | 'deleteSkill'
  | 'triggerNodeUpgrade' | 'dismissNodeUpgrade' | 'clearNodeUpgradeState'
>;

function sendThreadMemoryOp(get: StoreGet, threadId: string, action: string, extra: Record<string, unknown>, offlineMsg?: string) {
  if (!threadId) return;
  const rawId = resolveRawThreadId(get().threads, threadId);
  if (!rawId) return;
  if (!hostWS.send(action, rawId, '', { threadId: rawId, ...extra }) && offlineMsg) get().flash(offlineMsg);
}

export function createMemoryAndUpgradeActionsSlice(set: StoreSet, get: StoreGet): MemoryAndUpgradeActionsSlice {
  return {
    fetchThreadMemory: (threadId) => sendThreadMemoryOp(get, threadId, 'memory.get', {}),

    upsertMemoryItem: (threadId, payload) => {
      const content = payload.content.trim();
      if (!content) return;
      sendThreadMemoryOp(
        get,
        threadId,
        'memory.upsert',
        { ...(payload.id ? { id: payload.id } : {}), slot: payload.slot, content, ...(payload.locked !== undefined ? { locked: payload.locked } : {}) },
        '主机当前未在线，无法保存工作记忆',
      );
    },

    deleteMemoryItem: (threadId, id) => {
      if (id) sendThreadMemoryOp(get, threadId, 'memory.delete', { id }, '主机当前未在线，无法删除工作记忆');
    },
    toggleMemoryLock: (threadId, id, locked) => {
      if (id) sendThreadMemoryOp(get, threadId, 'memory.toggleLock', { id, locked }, '主机当前未在线，无法修改锁定状态');
    },
    setMemoryItemStatus: (threadId, id, status) => {
      if (id) sendThreadMemoryOp(get, threadId, 'memory.setStatus', { id, status }, '主机当前未在线，无法更新记忆状态');
    },
    updateWorkspaceConfig: (payload) => {
      if (payload.workspaceId && !hostWS.send('workspace.updateConfig', '', '', payload as unknown as Record<string, unknown>)) {
        get().flash('主机当前未在线，无法保存空间隔离配置');
      }
    },

    createWorkspace: (payload) => {
      const prepared = buildCreateWorkspaceWirePayload(payload);
      if (!prepared.ok) return Promise.resolve({ ok: false, error: prepared.error });
      const { reqId, switchActive, wireBody } = prepared;
      return new Promise<CreateWorkspaceResult>((resolve) => {
        const timer = setTimeout(() => {
          if (pendingWorkspaceCreates.has(reqId)) {
            pendingWorkspaceCreates.delete(reqId);
            resolve({ ok: false, error: '创建空间超时，请检查主机连接后重试' });
          }
        }, 10_000);
        pendingWorkspaceCreates.set(reqId, { switchActive, resolve, timer });
        if (!hostWS.send('workspace.create', '', '', wireBody)) {
          clearTimeout(timer);
          pendingWorkspaceCreates.delete(reqId);
          const err = '主机当前未在线，无法创建空间';
          get().flash(err);
          resolve({ ok: false, error: err });
        }
      });
    },

    copyWorkspaceStyle: (payload) => {
      if (payload.sourceWorkspaceId && payload.targetWorkspaceId && !hostWS.send('workspace.copyStyle', '', '', payload as unknown as Record<string, unknown>)) {
        get().flash('主机当前未在线，无法复制风格快照');
      }
    },

    triggerContextHandoff: (threadId) => {
      if (!threadId) return;
      const rawId = resolveRawThreadId(get().threads, threadId);
      if (!rawId) return;
      clearHandoffTimer(threadId);
      set({ handoffLoading: { ...get().handoffLoading, [threadId]: true } });
      if (!hostWS.send('memory.handoff', rawId, '', { threadId: rawId, reason: 'manual' })) {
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
      const { existing, nextMemories } = buildNextAutoHandoffMemory(get().threadMemories, threadId, rawId, enabled);
      set({ threadMemories: nextMemories });
      if (!hostWS.send('memory.setAutoHandoff', rawId, '', { threadId: rawId, enabled })) {
        set({ threadMemories: rollbackAutoHandoffMemory(get().threadMemories, threadId, existing) });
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
      set({ skills: applyInstalledSkill(get().skills, r.data.skill) });
      get().flash(`已安装并同步 ${r.data.skill.name}`);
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
      const { target, officialOnly } = classifySkillDelete(get().skills, name);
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
      if (!hostWS.send('node.upgrade', '', '', {})) {
        const errState = buildNodeUpgradeError({
          targetVersion, currentVersion: host.nodeVersion, code: 'host_offline', message: 'Host is offline',
        });
        set({ nodeUpgrades: { ...get().nodeUpgrades, [hostId]: errState } });
        return;
      }
      const nextDismissed = { ...get().dismissedUpgrades };
      delete nextDismissed[hostId];
      set({
        dismissedUpgrades: nextDismissed,
        nodeUpgrades: { ...get().nodeUpgrades, [hostId]: buildNodeUpgradeChecking(targetVersion, host.nodeVersion) },
      });
      clearUpgradeFallbackTimer(hostId);
      upgradeFallbackTimers[hostId] = window.setTimeout(() => {
        delete upgradeFallbackTimers[hostId];
        const cur = get().nodeUpgrades[hostId];
        if (cur && cur.phase === 'checking') {
          const timeoutErr = buildNodeUpgradeError({
            prev: cur, code: 'unsupported', message: 'Node did not respond to node.upgrade (legacy version)',
          });
          set({ nodeUpgrades: { ...get().nodeUpgrades, [hostId]: timeoutErr } });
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
