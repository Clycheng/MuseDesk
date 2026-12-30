import { reconcileSelectedWorkspaceId } from '@/features/sidebar/workspaceScope';
import { showDesktopNotification } from '@/lib/browserNotifications';
import { resolveAvatarGradIndex } from '@/lib/avatarIdentity';
import { normalizeAgentProfile, toUIEngineKey } from '@/lib/constants';
import { useI18nStore } from '@/lib/i18n';
import { requestHostSyncDebounced } from '@/lib/ws';
import {
  buildDesensitizedNotification,
  extractRelayMaxTurnsFromWire,
  mapDiagnosticsReportFromWire,
} from '@musedesk/core';
import {
  clearCompletionTimer,
  clearCreateGroupTimer,
  clearDiagnosticsTimer,
  getNotificationLang,
  resolveThreadDisplayName,
  saveHostSelectedWorkspaceId,
  scopedThreadKey,
  settleWorkspaceCreate,
  shouldPushBrowserNotification,
  viewerState,
} from '@/stores/slices/storeHelpers';
import {
  buildClearedThreadMemory,
  mapRelayCheckpointFromWire,
  mapWorkflowFromWire,
  mapWorkflowMetaFromWire,
} from '@/stores/slices/wireMappers';
import { handleRuntimeEnvelope } from '@/stores/slices/wsDispatchRuntime';
import type { StoreGet, StoreSet } from '@/stores/slices/types';
import type { AgentProfile, WorkspaceInfo, WsEnvelope } from '@/types/musedesk';

export function handleEntityAndWorkspaceEnvelope(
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
    const isCreatingGroup = get().creatingGroup;
    set({
      creatingAgent: false,
      ...(rawTid && !isCreatingGroup ? { pendingSelectThreadId: `${hostId}:${rawTid}` } : {}),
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
                ...(nextWorkspace ? { workspace: nextWorkspace } : {}),
                ...(a.permissionMode === 'ask' || a.permissionMode === 'readonly' || a.permissionMode === 'auto'
                  ? { permissionMode: a.permissionMode }
                  : {}),
                ...(a.profile !== undefined ? { profile: parsedProfile } : {}),
                ...(typeof parsedProfile?.grad === 'number'
                  ? { grad: resolveAvatarGradIndex(rawAid, parsedProfile.grad) }
                  : {}),
                ...(nextTrusted !== undefined ? { trustedRelayTargets: nextTrusted } : {}),
                ...(typeof a.isPlatformAdmin === 'boolean' ? { isPlatformAdmin: a.isPlatformAdmin } : {}),
              }
            : x,
        ),
        ...(nextName || nextWorkspace
          ? {
              threads: get().threads.map((t) =>
                t.type === 'dm' && t.agentId === fullAid
                  ? {
                      ...t,
                      ...(nextName ? { name: nextName } : {}),
                      ...(nextWorkspace ? { workspace: nextWorkspace } : {}),
                    }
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

  if (handleRuntimeEnvelope(env, hostId, b, set, get)) {
    return true;
  }

  if (env.type === 'host.diagnostics.result') {
    clearDiagnosticsTimer(hostId);
    const prev = get().hostDiagnosticsByHostId[hostId];
    if (b.ok === false || !b.report) {
      set({
        hostDiagnosticsByHostId: {
          ...get().hostDiagnosticsByHostId,
          [hostId]: { ...prev, status: 'error', error: String(b.error || 'diagnostics_failed'), updatedAt: Date.now() },
        },
      });
      return true;
    }
    const report = mapDiagnosticsReportFromWire(b.report);
    set({
      hostDiagnosticsByHostId: {
        ...get().hostDiagnosticsByHostId,
        [hostId]: report
          ? { status: 'ready', report, updatedAt: Date.now() }
          : { ...prev, status: 'error', error: 'invalid_report', updatedAt: Date.now() },
      },
    });
    return true;
  }

  if (env.type === 'workflow.updated') {
    const rawTid = String(b.threadId || env.threadId || '');
    const fullTid = rawTid ? scopedThreadKey(hostId, rawTid) : '';
    const nextWf = mapWorkflowFromWire(hostId, b.workflow);
    const rawMetaUpdates = Array.isArray(b.messageMetaUpdates) ? (b.messageMetaUpdates as Array<Record<string, unknown>>) : [];
    if (fullTid && nextWf) {
      const prevWfStatus = get().threads.find((t) => t.id === fullTid)?.workflow?.status;
      set({
        threads: get().threads.map((t) => {
          if (t.id !== fullTid) return t;
          let nextMessages = t.messages;
          if (rawMetaUpdates.length > 0) {
            nextMessages = [...t.messages];
            for (const upd of rawMetaUpdates) {
              const rawFrom = String(upd.from || '');
              const fullFrom = rawFrom === 'user' || rawFrom === 'system' || rawFrom === 'relay' ? rawFrom : `${hostId}:${rawFrom}`;
              const ts = typeof upd.ts === 'number' ? upd.ts : 0;
              const parsedMeta = mapWorkflowMetaFromWire(upd.workflowMeta);
              if (!parsedMeta) continue;
              let idx = -1;
              if (ts > 0) {
                for (let i = nextMessages.length - 1; i >= 0; i--) {
                  const m = nextMessages[i];
                  if (m.from === fullFrom && m.ts && Math.abs(m.ts - ts) <= 2000) {
                    idx = i;
                    break;
                  }
                }
              }
              if (idx < 0) {
                for (let i = nextMessages.length - 1; i >= 0; i--) {
                  const m = nextMessages[i];
                  if (m.from === fullFrom && !m.streaming) {
                    idx = i;
                    break;
                  }
                }
              }
              if (idx >= 0) nextMessages[idx] = { ...nextMessages[idx], workflowMeta: parsedMeta };
            }
          }
          return { ...t, workflow: nextWf, messages: nextMessages };
        }),
      });
      if (prevWfStatus !== nextWf.status && (nextWf.status === 'waiting_approval' || nextWf.status === 'blocked')) {
        clearCompletionTimer(fullTid);
        if (get().notifyLevel !== 'mute' && shouldPushBrowserNotification()) {
          const freshThread = get().threads.find((t) => t.id === fullTid);
          const payload = buildDesensitizedNotification(
            'workflow_gate',
            resolveThreadDisplayName(freshThread, get().agents),
            undefined,
            getNotificationLang(),
          );
          showDesktopNotification({ ...payload, tag: `musedesk-thread-${fullTid}` }, () =>
            get().requestJumpToThread(fullTid, 'workflow_gate'),
          );
        }
      }
    }
    return true;
  }

  if (env.type === 'group.create.failed') {
    clearCreateGroupTimer();
    const isZh = useI18nStore.getState().locale === 'zh-CN';
    const errMsg =
      String(b.error || '').trim() ||
      (isZh ? '组建项目群失败，请检查提示后重试' : 'Failed to create group. Check the details and try again.');
    set({ creatingGroup: false, createGroupError: errMsg });
    return true;
  }

  if (
    env.type === 'group.created' ||
    env.type === 'group.updated' ||
    env.type === 'agent.updated' ||
    env.type === 'agent.deleted' ||
    env.type === 'group.deleted'
  ) {
    if (env.type === 'group.created') {
      if (b.source === 'platform_admin') {
        requestHostSyncDebounced(800);
        return true;
      }
      clearCreateGroupTimer();
      const rawTid =
        b.thread && typeof b.thread === 'object'
          ? String((b.thread as Record<string, unknown>).id || env.threadId || '')
          : String(env.threadId || '');
      set({
        creatingAgent: false,
        creatingGroup: false,
        createGroupError: null,
        ...(rawTid ? { pendingSelectThreadId: scopedThreadKey(hostId, rawTid) } : {}),
      });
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
          activeThreadId:
            get().activeThreadId === fullTid
              ? remaining.find((t) => t.hostId === hostId)?.id ?? null
              : get().activeThreadId,
        });
        return true;
      }
    }
    set({ creatingAgent: false });
    requestHostSyncDebounced(800);
    return true;
  }

  if (env.type === 'workspace.diff.result' && b.diff) {
    const d = b.diff as { branch?: string; changedFiles?: string[]; diffText?: string };
    const rawTid = String(env.threadId || '');
    const diffThreadId = rawTid ? scopedThreadKey(hostId, rawTid) : get().diff.threadId;
    set({
      diff: {
        loading: false,
        threadId: diffThreadId,
        branch: d.branch || 'HEAD',
        changedFiles: d.changedFiles || [],
        diffText: d.diffText || '',
      },
    });
    return true;
  }

  if (env.type === 'workspace.commit.result') {
    const ok = Boolean(b.ok);
    get().flash(ok ? '代码已在主机提交' : `提交失败：${String(b.error || '')}`);
    if (ok && get().activeThreadId) {
      set({ threads: get().threads.map((t) => (t.id === get().activeThreadId ? { ...t, changes: 0 } : t)) });
    }
    return true;
  }

  if (env.type === 'workspaces.updated' && Array.isArray(b.workspaces)) {
    const nextWorkspaces = b.workspaces as WorkspaceInfo[];
    if (get().activeHostId === hostId) {
      const nextSelected = reconcileSelectedWorkspaceId(get().selectedWorkspaceId, nextWorkspaces);
      if (nextSelected !== get().selectedWorkspaceId) {
        saveHostSelectedWorkspaceId(hostId, nextSelected);
      }
      set({ workspaces: nextWorkspaces, selectedWorkspaceId: nextSelected });
    } else {
      set({ workspaces: nextWorkspaces });
    }
    return true;
  }

  if (env.type === 'workspace.updateConfig.result') {
    get().flash(Boolean(b.ok) ? '已保存空间隔离与身份设置' : `保存失败：${String(b.error || '')}`);
    return true;
  }

  if (env.type === 'workspace.create.result') {
    const reqId = typeof b.requestId === 'string' ? b.requestId : undefined;
    if (Boolean(b.ok)) {
      const ws = b.workspace as WorkspaceInfo | undefined;
      const copied = typeof b.copiedStyle === 'number' ? b.copiedStyle : 0;
      const { switchActive } = settleWorkspaceCreate(reqId, { ok: true, workspace: ws });
      if (ws?.id) {
        const cur = get().workspaces;
        const merged = cur.some((w) => w.id === ws.id) ? cur.map((w) => (w.id === ws.id ? ws : w)) : [...cur, ws];
        if (switchActive) { saveHostSelectedWorkspaceId(hostId, ws.id); set({ workspaces: merged, selectedWorkspaceId: ws.id }); }
        else set({ workspaces: merged });
      }
      get().flash(copied > 0 ? `已创建隔离空间，并单向复制 ${copied} 条沟通风格规则` : '已创建隔离空间');
    } else {
      const err = String(b.error || '');
      settleWorkspaceCreate(reqId, { ok: false, error: err || '创建空间失败' });
      get().flash(`创建空间失败：${err}`);
    }
    return true;
  }

  if (env.type === 'workspace.copyStyle.result') {
    const copied = typeof b.copied === 'number' ? b.copied : 0;
    get().flash(
      Boolean(b.ok)
        ? copied > 0
          ? `已单向复制 ${copied} 条沟通风格规则快照（与原空间零联动）`
          : '来源空间暂无可复制的沟通风格规则'
        : `复制风格快照失败：${String(b.error || '')}`,
    );
    return true;
  }

  return false;
}
