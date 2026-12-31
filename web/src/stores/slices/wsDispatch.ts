import { hostWS } from '@/lib/ws';
import { dispatchMaintenanceEnvelope } from '@/stores/slices/maintenance';
import { handleAgentEventEnvelope } from '@/stores/slices/wsDispatchAgentEvent';
import { handleDraftEnvelope } from '@/stores/slices/wsDispatchDrafts';
import { handleFsAndArchiveEnvelope } from '@/stores/slices/wsDispatchFs';
import { handleGenesisEnvelope } from '@/stores/slices/wsDispatchGenesis';
import { handleHostLifecycleEnvelope } from '@/stores/slices/wsDispatchHostLifecycle';
import { handleHostStateEnvelope } from '@/stores/slices/wsDispatchHostState';
import { handleMemoryAndThreadEnvelope } from '@/stores/slices/wsDispatchMemoryAndThread';
import { handleMessagesPageEnvelope } from '@/stores/slices/wsDispatchMessagesPage';
import { handleEntityAndWorkspaceEnvelope } from '@/stores/slices/wsDispatchWorkspace';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';

export type WsDispatchSlice = Pick<WorkspaceStore, 'handleEnvelope'>;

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

      if (handleHostLifecycleEnvelope(env, hostId, b, set, get, lastDisconnectDiagByHost)) return;
      if (handleGenesisEnvelope(env, hostId, b, set, get)) return;

      if (env.type === 'host.state') {
        handleHostStateEnvelope(hostId, b, set, get);
        return;
      }

      if (handleMessagesPageEnvelope(env, hostId, b, set, get)) return;
      if (handleMemoryAndThreadEnvelope(env, hostId, b, set, get)) return;
      if (handleFsAndArchiveEnvelope(env, hostId, b, set, get)) return;
      if (handleDraftEnvelope(env, hostId, b, set, get)) return;
      if (handleEntityAndWorkspaceEnvelope(env, hostId, b, set, get)) return;
      if (dispatchMaintenanceEnvelope(env, hostId, b, set, get)) return;

      if (env.type !== 'agent.event') return;
      handleAgentEventEnvelope(env, hostId, b, set, get);
    },
  };
}
