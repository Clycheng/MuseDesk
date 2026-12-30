import { mapEngineList, normalizeEngineCatalog } from '@/lib/constants';
import { isIsolatedTenantHost } from '@/features/team/teamApi';
import { compareSemver, isUpgradeBusyPhase, type NodeUpgradeState } from '@/lib/nodeUpgrade';
import { hostWS, sendHostSync } from '@/lib/ws';
import {
  parseWireReadCursors,
  reconcileCommittedUserMessages,
  reconcileRemoteReadCursors,
} from '@musedesk/core';
import {
  clearGenesisWatchdog,
  clearHandoffTimer,
  clearUpgradeFallbackTimer,
  rejectAllPendingUploads,
  saveHostReadState,
  scopedThreadKey,
} from '@/stores/slices/storeHelpers';
import {
  makeDefaultContextHealth,
  mapWireSkill,
  mergeContextHealth,
  mergeSkills,
} from '@/stores/slices/wireMappers';
import { handleGenesisEnvelope } from '@/stores/slices/wsDispatchGenesis';
import { handleHostStateEnvelope } from '@/stores/slices/wsDispatchHostState';
import { clearLoadingMapsForHost, handleMessagesPageEnvelope } from '@/stores/slices/wsDispatchMessagesPage';
import { handleFsAndArchiveEnvelope } from '@/stores/slices/wsDispatchFs';
import { handleEntityAndWorkspaceEnvelope } from '@/stores/slices/wsDispatchWorkspace';
import { dispatchMaintenanceEnvelope } from '@/stores/slices/maintenance';
import { handleDraftEnvelope } from '@/stores/slices/wsDispatchDrafts';
import { handleAgentEventEnvelope } from '@/stores/slices/wsDispatchAgentEvent';
import type { QueuedMessageItem, StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';
import type {
  ContextHealth,
  EngineInfo,
  InjectedDocSummary,
  MemoryItem,
  SessionEpoch,
  Skill,
} from '@/types/musedesk';

export type WsDispatchSlice = Pick<WorkspaceStore, 'handleEnvelope'>;

function formatDisconnectDiagnostic(code: string, reason: string): string {
  if (code === 'frame_too_large') {
    return '主机因单条同步数据超过上限已断开保护，正在自动恢复轻量同步';
  }
  if (code === 'write_timeout') {
    return '主机连接写入超时已断开，正在自动重连';
  }
  if (code === 'replaced_by_new_conn') {
    return '主机连接已被新会话接管';
  }
  return `主机已断开（${reason || code}）`;
}

export function createWsDispatchSlice(set: StoreSet, get: StoreGet): WsDispatchSlice {
  const lastDisconnectDiagByHost = new Map<string, string>();

  return {
    handleEnvelope: (env) => {
      const hostId = env.hostId || hostWS.currentHostId();
      const b = (env.body ?? {}) as Record<string, unknown>;

      let pluginHandled = false;
      if (typeof window !== 'undefined') {
        const ev = new CustomEvent('musedesk:ws-envelope', { detail: env, cancelable: true });
        pluginHandled = !window.dispatchEvent(ev);
      }

      if (env.type === 'error') {
        if (!pluginHandled) {
          const code = typeof b.code === 'string' ? b.code.trim().toLowerCase() : '';
          if (code === 'tenant_quota_exceeded') {
            get().flash('独立隔离区每日配额或上限已用尽，请联系主机拥有者调整');
          } else {
            get().flash(String(b.message || b.code || '操作未完成'));
          }
        }
        return;
      }

      if (env.type === 'envelope.oversized') {
        const sizeBytes = typeof b.sizeBytes === 'number' && b.sizeBytes > 0 ? b.sizeBytes : 0;
        const sizeLabel = sizeBytes > 0 ? `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB` : '超限';
        get().flash(`单条同步数据过大（${sizeLabel}），已触发防断连保护，请刷新或升级节点`);
        return;
      }

      if (env.type === 'host.status') {
        const online = Boolean(b.online);
        const disconnectCode = typeof b.disconnectCode === 'string' ? b.disconnectCode.trim() : '';
        const disconnectReason = typeof b.disconnectReason === 'string' ? b.disconnectReason.trim() : '';
        if (!online) {
          rejectAllPendingUploads('主机已离线，上传中断');
          clearGenesisWatchdog(hostId);
          clearLoadingMapsForHost(hostId, get, set);
        } else {
          lastDisconnectDiagByHost.delete(hostId);
        }
        set({
          hosts: get().hosts.map((h) => (h.id === hostId ? { ...h, status: online ? 'online' : 'offline' } : h)),
          probingEngines: online ? get().probingEngines : false,
        });
        if (online) {
          const h = get().hosts.find((x) => x.id === hostId);
          if (h) get().flash(`${h.name} 已在线`);
          sendHostSync();
        } else if (disconnectCode || disconnectReason) {
          const dedupKey = `${disconnectCode}|${disconnectReason}`;
          if (lastDisconnectDiagByHost.get(hostId) !== dedupKey) {
            lastDisconnectDiagByHost.set(hostId, dedupKey);
            get().flash(formatDisconnectDiagnostic(disconnectCode, disconnectReason));
          }
        }
        return;
      }

      if (env.type === 'host.probing') {
        set({ probingEngines: Boolean(b.probing) });
        return;
      }

      if (handleGenesisEnvelope(env, hostId, b, set, get)) return;

      if (env.type === 'node.upgrade.progress') {
        clearUpgradeFallbackTimer(hostId);
        const stage = String(b.stage || '').trim();
        const code = typeof b.code === 'string' ? b.code.trim() : '';
        const targetVersion = typeof b.targetVersion === 'string' ? b.targetVersion.trim() : undefined;
        const currentVersion = typeof b.currentVersion === 'string' ? b.currentVersion.trim() : undefined;
        const percent = typeof b.percent === 'number' ? b.percent : undefined;
        const activeTurns = typeof b.activeTurns === 'number' ? b.activeTurns : undefined;
        const message = typeof b.message === 'string' ? b.message : undefined;
        const prev = get().nodeUpgrades[hostId];

        let phase: NodeUpgradeState['phase'] = prev?.phase ?? 'checking';
        if (stage === 'checking' || stage === 'downloading' || stage === 'verifying' || stage === 'restarting' || stage === 'completed') {
          phase = stage;
        } else if (stage === 'failed') {
          phase = code === 'busy_active_turns' ? 'busy' : code === 'upgrade_in_progress' ? 'downloading' : 'error';
        }
        set({
          nodeUpgrades: {
            ...get().nodeUpgrades,
            [hostId]: {
              phase,
              targetVersion: targetVersion || prev?.targetVersion,
              currentVersion: currentVersion || prev?.currentVersion,
              percent: percent !== undefined ? percent : prev?.percent,
              activeTurns,
              code: code || undefined,
              message,
              updatedAt: Date.now(),
            },
          },
        });
        return;
      }

      if (env.type === 'skills.updated') {
        if (Array.isArray(b.skills)) {
          const localSkills = (b.skills as unknown[]).map(mapWireSkill).filter((x): x is Skill => x !== null);
          const cloudOnly = get().skills.filter((s) => s.source !== 'official' && !s.mountedEngines);
          set({ skills: mergeSkills(cloudOnly, localSkills) });
        }
        return;
      }

      if (env.type === 'host.capabilities') {
        const hasEngines = Array.isArray(b.engines);
        const rawEngines = hasEngines ? (b.engines as EngineInfo[]) : null;
        const mapped = rawEngines ? mapEngineList(rawEngines) : null;
        const catalog = rawEngines ? normalizeEngineCatalog(rawEngines) : null;
        const nv = typeof b.nodeVersion === 'string' ? b.nodeVersion.trim() : '';
        const prevUpgrade = get().nodeUpgrades[hostId];
        let nextUpgrades = get().nodeUpgrades;
        if (
          nv &&
          prevUpgrade &&
          isUpgradeBusyPhase(prevUpgrade.phase) &&
          (!prevUpgrade.targetVersion || compareSemver(nv, prevUpgrade.targetVersion) >= 0)
        ) {
          clearUpgradeFallbackTimer(hostId);
          nextUpgrades = {
            ...nextUpgrades,
            [hostId]: {
              ...prevUpgrade,
              phase: 'completed',
              currentVersion: nv,
              targetVersion: nv,
              percent: 100,
              updatedAt: Date.now(),
            },
          };
        }
        set({
          hosts: get().hosts.map((h) =>
            h.id === hostId
              ? { ...h, ...(mapped ? { engines: mapped } : {}), ...(catalog ? { engineCatalog: catalog } : {}), nodeVersion: nv || h.nodeVersion }
              : h,
          ),
          nodeUpgrades: nextUpgrades,
          ...(hasEngines ? { probingEngines: false } : {}),
        });
        return;
      }

      if (env.type === 'engines.list.result') {
        const targetHost = get().hosts.find((h) => h.id === hostId);
        if (targetHost && isIsolatedTenantHost(targetHost) && b.ok !== false && Array.isArray(b.customEngines)) {
          const rawEngines: EngineInfo[] = [];
          for (const item of b.customEngines as Array<Record<string, unknown>>) {
            if (!item || typeof item !== 'object') continue;
            const engineId = String(item.id || item.engine || '').trim();
            if (!engineId) continue;
            rawEngines.push({
              engine: engineId,
              installed: true,
              loggedIn: item.loggedIn !== false && item.enabled !== false,
              displayName: typeof item.displayName === 'string' ? item.displayName : undefined,
              kind: (typeof item.kind === 'string' && item.kind ? item.kind : 'api_openai') as EngineInfo['kind'],
              provider: typeof item.provider === 'string' ? item.provider : undefined,
              model: typeof item.model === 'string' ? item.model : undefined,
              accentColor: typeof item.accentColor === 'string' ? item.accentColor : undefined,
              contextWindow: typeof item.contextWindow === 'number' ? item.contextWindow : undefined,
              enabled: item.enabled !== false,
              capabilities: item.capabilities && typeof item.capabilities === 'object' ? (item.capabilities as EngineInfo['capabilities']) : undefined,
              source: typeof item.source === 'string' ? item.source : 'host_proxy',
            });
          }
          const mapped = mapEngineList(rawEngines);
          const catalog = normalizeEngineCatalog(rawEngines);
          set({
            hosts: get().hosts.map((h) => (h.id === hostId ? { ...h, engines: mapped, engineCatalog: catalog } : h)),
            probingEngines: false,
          });
        }
        return;
      }

      if (env.type === 'host.state') {
        handleHostStateEnvelope(hostId, b, set, get);
        return;
      }

      if (handleMessagesPageEnvelope(env, hostId, b, set, get)) return;

      if (env.type === 'memory.state') {
        const stateObj = (b.state && typeof b.state === 'object' ? b.state : b) as Record<string, unknown>;
        const rawTid = String(b.threadId || stateObj.threadId || env.threadId || '');
        if (rawTid) {
          const fullTid = scopedThreadKey(hostId, rawTid);
          const prev = get().threadMemories[fullTid];
          const items = Array.isArray(stateObj.items) ? (stateObj.items as MemoryItem[]) : prev?.items ?? [];
          const epochs = Array.isArray(stateObj.epochs) ? (stateObj.epochs as SessionEpoch[]) : prev?.epochs ?? [];
          const injectedDocs = Array.isArray(stateObj.injectedDocs)
            ? (stateObj.injectedDocs as InjectedDocSummary[])
            : prev?.injectedDocs;
          const workspaceId = typeof stateObj.workspaceId === 'string' ? stateObj.workspaceId : prev?.workspaceId;
          const health =
            stateObj.health && typeof stateObj.health === 'object'
              ? mergeContextHealth(rawTid, prev?.health, stateObj.health as Partial<ContextHealth>)
              : prev?.health ?? makeDefaultContextHealth(rawTid);
          set({
            threadMemories: {
              ...get().threadMemories,
              [fullTid]: {
                threadId: rawTid,
                ...(workspaceId ? { workspaceId } : {}),
                items,
                epochs,
                health,
                ...(injectedDocs ? { injectedDocs } : {}),
              },
            },
          });
        }
        return;
      }

      if (env.type === 'context.health') {
        const healthObj = (b.health && typeof b.health === 'object' ? b.health : b) as Record<string, unknown>;
        const rawTid = String(b.threadId || healthObj.threadId || env.threadId || '');
        if (rawTid) {
          const fullTid = scopedThreadKey(hostId, rawTid);
          const prev = get().threadMemories[fullTid];
          set({
            threadMemories: {
              ...get().threadMemories,
              [fullTid]: {
                threadId: rawTid,
                items: prev?.items ?? [],
                epochs: prev?.epochs ?? [],
                health: mergeContextHealth(rawTid, prev?.health, healthObj as Partial<ContextHealth>),
              },
            },
          });
        }
        return;
      }

      if (env.type === 'memory.handoff.result') {
        const rawTid = String(b.threadId || env.threadId || '');
        if (rawTid) {
          const fullTid = scopedThreadKey(hostId, rawTid);
          clearHandoffTimer(fullTid);
          clearHandoffTimer(rawTid);
          const nextLoading = { ...get().handoffLoading, [fullTid]: false };
          if (b.state && typeof b.state === 'object') {
            const st = b.state as Record<string, unknown>;
            const prev = get().threadMemories[fullTid];
            set({
              handoffLoading: nextLoading,
              threadMemories: {
                ...get().threadMemories,
                [fullTid]: {
                  threadId: rawTid,
                  items: Array.isArray(st.items) ? (st.items as MemoryItem[]) : prev?.items ?? [],
                  epochs: Array.isArray(st.epochs) ? (st.epochs as SessionEpoch[]) : prev?.epochs ?? [],
                  health:
                    st.health && typeof st.health === 'object'
                      ? mergeContextHealth(rawTid, prev?.health, st.health as Partial<ContextHealth>)
                      : prev?.health ?? makeDefaultContextHealth(rawTid),
                },
              },
            });
          } else {
            set({ handoffLoading: nextLoading });
          }
        } else {
          clearHandoffTimer();
          set({ handoffLoading: {} });
        }
        get().flash(b.ok ? '已整理记忆，保留重点并开启新一轮对话' : `整理失败：${String(b.error || b.message || '未知错误')}`);
        return;
      }

      if (env.type === 'thread.read.updated') {
        const remoteMap = parseWireReadCursors(b.cursors, (rawTid) => scopedThreadKey(hostId, rawTid));
        if (Object.keys(remoteMap).length > 0 && get().activeHostId === hostId) {
          const merged = reconcileRemoteReadCursors(get().readState, remoteMap);
          set({ readState: merged });
          saveHostReadState(get().user?.id, hostId, merged);
        }
        return;
      }

      if (env.type === 'thread.queue.updated') {
        const rawTid = String(b.threadId || env.threadId || '');
        if (rawTid) {
          const fullTid = `${hostId}:${rawTid}`;
          const items = Array.isArray(b.items) ? (b.items as QueuedMessageItem[]) : [];
          set({ queuedMessages: { ...get().queuedMessages, [fullTid]: items } });
        }
        return;
      }

      if (env.type === 'thread.userMessages.committed') {
        const rawTid = String(b.threadId || env.threadId || '');
        const rawMsgs = Array.isArray(b.messages) ? (b.messages as Array<Record<string, unknown>>) : [];
        if (rawTid && rawMsgs.length > 0) {
          const fullTid = `${hostId}:${rawTid}`;
          const targetThread = get().threads.find((t) => t.id === fullTid);
          if (targetThread) {
            const prevQueue = get().queuedMessages[fullTid] || [];
            const res = reconcileCommittedUserMessages(targetThread.messages, prevQueue, rawMsgs);
            const patch: Partial<WorkspaceStore> = {};
            if (res.messagesChanged) {
              patch.threads = get().threads.map((t) => (t.id === fullTid ? { ...t, messages: res.nextMessages } : t));
            }
            if (res.queueChanged) {
              patch.queuedMessages = { ...get().queuedMessages, [fullTid]: res.nextQueue };
            }
            if (patch.threads || patch.queuedMessages) set(patch);
          }
        }
        return;
      }

      if (handleFsAndArchiveEnvelope(env, hostId, b, set, get)) return;
      if (handleDraftEnvelope(env, hostId, b, set, get)) return;
      if (handleEntityAndWorkspaceEnvelope(env, hostId, b, set, get)) return;
      if (dispatchMaintenanceEnvelope(env, hostId, b, set, get)) return;

      if (env.type !== 'agent.event') return;
      handleAgentEventEnvelope(env, hostId, b, set, get);
    },
  };
}
