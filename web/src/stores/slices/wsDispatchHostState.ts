import { isIsolatedTenantHost } from '@/features/team/teamApi';
import { resolveAvatarGradIndex } from '@/lib/avatarIdentity';
import { normalizeAgentProfile, toUIEngineKey } from '@/lib/constants';
import { hostWS } from '@/lib/ws';
import { scopedThreadKey } from '@/stores/slices/storeHelpers';
import { clearLoadingMapsForHost, getMaxDbId } from '@/stores/slices/wsDispatchMessagesPage';
import { buildHostStatePatch } from '@/stores/slices/wsHostStatePatch';
import { cmpWireRawId, mapHostStateThreads } from '@/stores/slices/wsHostStateThreads';
import type { StoreGet, StoreSet } from '@/stores/slices/types';
import type { Agent, AgentProfile } from '@/types/musedesk';

function mapHostStateAgents(hostId: string, b: Record<string, unknown>, wsDefault: string): Agent[] {
  const rawAgents = [...((b.agents as Array<Record<string, unknown>>) || [])].sort(cmpWireRawId);
  return rawAgents.map((a) => {
    const parsedProfile = normalizeAgentProfile(a.profile as AgentProfile | undefined);
    const rawTrusted = Array.isArray(a.trustedRelayTargets)
      ? (a.trustedRelayTargets as unknown[])
          .map((tid) => String(tid || '').trim())
          .filter(Boolean)
          .map((tid) => scopedThreadKey(hostId, tid))
      : [];
    return {
      id: `${hostId}:${String(a.id)}`,
      rawId: String(a.id),
      hostId,
      name: String(a.name || 'Agent'),
      role: String(a.role || '开发助手'),
      engine: a.engine ? toUIEngineKey(String(a.engine)) : 'Antigravity',
      ...(typeof a.model === 'string' && a.model.trim() ? { model: a.model.trim() } : {}),
      grad: resolveAvatarGradIndex(String(a.id || ''), parsedProfile?.grad),
      workspace: String(a.workspacePath || wsDefault),
      permissionMode:
        a.permissionMode === 'ask' ? 'ask' : a.permissionMode === 'readonly' ? 'readonly' : 'auto',
      status: (a.status as Agent['status']) || 'idle',
      ...(parsedProfile ? { profile: parsedProfile } : {}),
      ...(rawTrusted.length > 0 ? { trustedRelayTargets: rawTrusted } : {}),
      ...(a.isPlatformAdmin ? { isPlatformAdmin: true } : {}),
    };
  });
}

export function handleHostStateEnvelope(
  hostId: string,
  b: Record<string, unknown>,
  set: StoreSet,
  get: StoreGet,
): void {
  const wsDefault = String(b.workspace || '主机工作区');
  const newAgents = mapHostStateAgents(hostId, b, wsDefault);
  const newThreads = mapHostStateThreads(hostId, b, wsDefault, newAgents, get().threads);
  const { patch, finalMergedThreads } = buildHostStatePatch(hostId, b, newAgents, newThreads, get());

  set(patch);
  clearLoadingMapsForHost(hostId, get, set);

  const resolvedActiveTid = patch.activeThreadId as string | null;
  if (resolvedActiveTid) {
    const activeT = finalMergedThreads.find((t) => t.id === resolvedActiveTid && t.hostId === hostId);
    if (activeT?.historyPaged === true) {
      const nonStreaming = activeT.messages.filter((m) => !m.streaming);
      const maxDbId = getMaxDbId(nonStreaming);
      if (maxDbId > 0) {
        get().fetchThreadMessages(activeT.id, { afterId: maxDbId, limit: 50 });
      } else if (nonStreaming.length === 0 && (activeT.totalMessages === undefined || activeT.totalMessages > 0)) {
        get().fetchThreadMessages(activeT.id, { limit: 30 });
      } else if (nonStreaming.length > 0 && (activeT.totalMessages ?? 0) > 0) {
        get().fetchThreadMessages(activeT.id, { limit: 30 });
      }
    }
  }

  if (b.syncMode === 'emergency_light') {
    const notice =
      typeof b.syncNotice === 'string' && b.syncNotice.trim()
        ? b.syncNotice.trim()
        : '已进入轻量保活同步模式以防止断连';
    get().flash(notice);
  }

  const activeHost = get().hosts.find((h) => h.id === hostId);
  const isMemberView = b.accessRole === 'member' || activeHost?.accessRole === 'member';
  if (!isMemberView) {
    hostWS.send('agent.genesis.status', '', '', {});
  } else if (isIsolatedTenantHost(activeHost)) {
    hostWS.send('engines.list', '', '', {});
  }
}
