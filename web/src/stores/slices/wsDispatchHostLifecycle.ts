import { isIsolatedTenantHost } from '@/features/team/teamApi';
import { mapEngineList, normalizeEngineCatalog } from '@/lib/constants';
import { compareSemver, isUpgradeBusyPhase, type NodeUpgradeState } from '@/lib/nodeUpgrade';
import { sendHostSync } from '@/lib/ws';
import {
  clearGenesisWatchdog,
  clearUpgradeFallbackTimer,
  rejectAllPendingUploads,
} from '@/stores/slices/storeHelpers';
import { mapWireSkill, mergeSkills } from '@/stores/slices/wireMappers';
import { clearLoadingMapsForHost } from '@/stores/slices/wsDispatchMessagesPage';
import type { StoreGet, StoreSet } from '@/stores/slices/types';
import type { EngineInfo, Skill, WsEnvelope } from '@/types/musedesk';

export function formatDisconnectDiagnostic(code: string, reason: string): string {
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

export function handleHostLifecycleEnvelope(
  env: WsEnvelope,
  hostId: string,
  b: Record<string, unknown>,
  set: StoreSet,
  get: StoreGet,
  lastDisconnectDiagByHost: Map<string, string>,
): boolean {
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
    return true;
  }

  if (env.type === 'host.probing') {
    set({ probingEngines: Boolean(b.probing) });
    return true;
  }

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
    return true;
  }

  if (env.type === 'skills.updated') {
    if (Array.isArray(b.skills)) {
      const localSkills = (b.skills as unknown[]).map(mapWireSkill).filter((x): x is Skill => x !== null);
      const cloudOnly = get().skills.filter((s) => s.source !== 'official' && !s.mountedEngines);
      set({ skills: mergeSkills(cloudOnly, localSkills) });
    }
    return true;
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
        [hostId]: { ...prevUpgrade, phase: 'completed', currentVersion: nv, targetVersion: nv, percent: 100, updatedAt: Date.now() },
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
    return true;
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
          ...(Array.isArray(item.availableModels)
            ? { availableModels: (item.availableModels as unknown[]).filter((m): m is string => typeof m === 'string' && Boolean(m.trim())) }
            : {}),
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
    return true;
  }

  return false;
}
