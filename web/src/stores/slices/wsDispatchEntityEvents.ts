import { resolveAvatarGradIndex } from '@/lib/avatarIdentity';
import { normalizeAgentProfile, toUIEngineKey } from '@/lib/constants';
import { useI18nStore } from '@/lib/i18n';
import { requestHostSyncDebounced } from '@/lib/ws';
import { extractRelayMaxTurnsFromWire } from '@musedesk/core';
import { clearCreateGroupTimer, scopedThreadKey, viewerState } from '@/stores/slices/storeHelpers';
import { buildClearedThreadMemory, mapRelayCheckpointFromWire } from '@/stores/slices/wireMappers';
import { handleDiagnosticsAndWorkflowEnvelope } from '@/stores/slices/wsDispatchWorkflowEvents';
import type { StoreGet, StoreSet } from '@/stores/slices/types';
import type { AgentProfile, WsEnvelope } from '@/types/musedesk';

export function handleEntityLifecycleEnvelope(
  env: WsEnvelope,
  hostId: string,
  b: Record<string, unknown>,
  set: StoreSet,
  get: StoreGet,
): boolean {
  if (env.type === 'thread.cleared') {
    const rawTid = String(b.threadId || env.threadId || '');
    if (rawTid) {
      const fullTid = scopedThreadKey(hostId, rawTid);
      const prevMem = get().threadMemories[fullTid];
      set({
        creatingAgent: false,
        threads: get().threads.map((t) =>
          t.id === fullTid
            ? {
                ...t,
                typing: [],
                runStatus: 'idle',
                runPausedReason: '',
                runHasSideEffect: false,
                hasMoreBefore: false,
                totalMessages: 0,
                lastMessageId: undefined,
                lastMessageFrom: undefined,
                lastMessagePreview: undefined,
                lastMessageAt: undefined,
                messages: [{ id: `sys_${Date.now()}`, from: 'system', text: '对话记录已清空，开启全新话题。' }],
              }
            : t,
        ),
        threadMemories: { ...get().threadMemories, [fullTid]: buildClearedThreadMemory(rawTid, prevMem) },
      });
      get().fetchThreadMemory(fullTid);
    } else {
      set({ creatingAgent: false });
    }
    return true;
  }

  if (env.type === 'agent.created') {
    if (b.source === 'platform_admin') {
      requestHostSyncDebounced(800);
      return true;
    }
    const rawThread = b.thread as Record<string, unknown> | undefined;
    const rawTid = String(env.threadId || rawThread?.id || '');
    set({
      creatingAgent: false,
      ...(rawTid && !get().creatingGroup ? { pendingSelectThreadId: `${hostId}:${rawTid}` } : {}),
    });
    requestHostSyncDebounced(800);
    return true;
  }

  if (env.type === 'agent.updated' && b.agent && typeof b.agent === 'object') {
    const a = b.agent as Record<string, unknown>;
    const rawAid = String(a.id || env.agentId || '');
    if (rawAid) {
      const fullAid = `${hostId}:${rawAid}`;
      const nextTrusted = Array.isArray(a.trustedRelayTargets)
        ? (a.trustedRelayTargets as unknown[]).map((tid) => String(tid || '').trim()).filter(Boolean).map((tid) => scopedThreadKey(hostId, tid))
        : undefined;
      const parsedProfile = a.profile !== undefined ? normalizeAgentProfile(a.profile as AgentProfile | undefined) : undefined;
      const nextName = a.name ? String(a.name) : undefined;
      const nextWorkspace = a.workspacePath ? String(a.workspacePath) : undefined;
      const nextEngine = a.engine ? toUIEngineKey(String(a.engine)) : undefined;
      set({
        creatingAgent: false,
        agents: get().agents.map((x) =>
          x.id === fullAid
            ? {
                ...x,
                ...(nextName ? { name: nextName } : {}),
                ...(a.role ? { role: String(a.role) } : {}),
                ...(nextEngine ? { engine: nextEngine } : {}),
                ...(a.model !== undefined
                  ? { model: typeof a.model === 'string' && a.model.trim() ? a.model.trim() : undefined }
                  : {}),
                ...(nextWorkspace ? { workspace: nextWorkspace } : {}),
                ...(a.permissionMode === 'ask' || a.permissionMode === 'readonly' || a.permissionMode === 'auto'
                  ? { permissionMode: a.permissionMode }
                  : {}),
                ...(a.profile !== undefined ? { profile: parsedProfile } : {}),
                ...(typeof parsedProfile?.grad === 'number' ? { grad: resolveAvatarGradIndex(rawAid, parsedProfile.grad) } : {}),
                ...(nextTrusted !== undefined ? { trustedRelayTargets: nextTrusted } : {}),
                ...(typeof a.isPlatformAdmin === 'boolean' ? { isPlatformAdmin: a.isPlatformAdmin } : {}),
              }
            : x,
        ),
        ...(nextName || nextWorkspace
          ? {
              threads: get().threads.map((t) =>
                t.type === 'dm' && t.agentId === fullAid
                  ? { ...t, ...(nextName ? { name: nextName } : {}), ...(nextWorkspace ? { workspace: nextWorkspace } : {}) }
                  : t,
              ),
            }
          : {}),
      });
    }
    return true;
  }

  if (env.type === 'relay.checkpoint.updated') {
    const rawTid = String(b.threadId || env.threadId || '');
    const fullTid = rawTid ? scopedThreadKey(hostId, rawTid) : '';
    if (fullTid) {
      const nextCp = b.checkpoint ? (mapRelayCheckpointFromWire(b.checkpoint) ?? null) : null;
      set({ threads: get().threads.map((t) => (t.id === fullTid ? { ...t, relayCheckpoint: nextCp } : t)) });
      if (
        nextCp?.status === 'paused' &&
        viewerState.visible &&
        (typeof document === 'undefined' || !document.hidden) &&
        get().activeThreadId === fullTid &&
        viewerState.atBottom
      ) {
        get().markThreadRead(fullTid);
      }
    }
    return true;
  }

  if (env.type === 'group.relayLimit.updated') {
    const rawTid = String(b.threadId || env.threadId || '');
    const fullTid = rawTid ? scopedThreadKey(hostId, rawTid) : '';
    const maxTurns = extractRelayMaxTurnsFromWire(b);
    if (fullTid && maxTurns !== undefined) {
      set({ threads: get().threads.map((t) => (t.id === fullTid ? { ...t, relayMaxTurns: maxTurns } : t)) });
    }
    return true;
  }

  if (handleDiagnosticsAndWorkflowEnvelope(env, hostId, b, set, get)) {
    return true;
  }

  if (env.type === 'group.create.failed') {
    clearCreateGroupTimer();
    const isZh = useI18nStore.getState().locale === 'zh-CN';
    const errMsg = String(b.error || '').trim() || (isZh ? '组建项目群失败，请检查提示后重试' : 'Failed to create group. Check the details and try again.');
    set({ creatingGroup: false, createGroupError: errMsg });
    return true;
  }

  if (env.type === 'group.created' || env.type === 'group.updated' || env.type === 'agent.updated' || env.type === 'agent.deleted' || env.type === 'group.deleted') {
    if (env.type === 'group.created') {
      if (b.source === 'platform_admin') { requestHostSyncDebounced(800); return true; }
      clearCreateGroupTimer();
      const rawTid = b.thread && typeof b.thread === 'object' ? String((b.thread as Record<string, unknown>).id || env.threadId || '') : String(env.threadId || '');
      set({ creatingAgent: false, creatingGroup: false, createGroupError: null, ...(rawTid ? { pendingSelectThreadId: scopedThreadKey(hostId, rawTid) } : {}) });
      requestHostSyncDebounced(800);
      return true;
    }
    if (env.type === 'group.deleted') {
      const rawTid = String(b.threadId || env.threadId || '');
      if (rawTid) {
        const fullTid = scopedThreadKey(hostId, rawTid);
        const remaining = get().threads.filter((t) => t.id !== fullTid);
        set({
          creatingAgent: false,
          threads: remaining,
          activeThreadId: get().activeThreadId === fullTid ? (remaining.find((t) => t.hostId === hostId)?.id ?? null) : get().activeThreadId,
        });
        return true;
      }
    }
    set({ creatingAgent: false });
    requestHostSyncDebounced(800);
    return true;
  }

  return false;
}
