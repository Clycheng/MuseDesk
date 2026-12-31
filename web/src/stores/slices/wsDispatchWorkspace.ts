import { reconcileSelectedWorkspaceId } from '@/features/sidebar/workspaceScope';
import {
  saveHostSelectedWorkspaceId,
  scopedThreadKey,
  settleWorkspaceCreate,
} from '@/stores/slices/storeHelpers';
import { handleEntityLifecycleEnvelope } from '@/stores/slices/wsDispatchEntityEvents';
import { handleRuntimeEnvelope } from '@/stores/slices/wsDispatchRuntime';
import type { StoreGet, StoreSet } from '@/stores/slices/types';
import type { WorkspaceInfo, WsEnvelope } from '@/types/musedesk';

export function handleEntityAndWorkspaceEnvelope(
  env: WsEnvelope,
  hostId: string,
  b: Record<string, unknown>,
  set: StoreSet,
  get: StoreGet,
): boolean {
  if (handleRuntimeEnvelope(env, hostId, b, set, get)) {
    return true;
  }

  if (handleEntityLifecycleEnvelope(env, hostId, b, set, get)) {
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
        if (switchActive) {
          saveHostSelectedWorkspaceId(hostId, ws.id);
          set({ workspaces: merged, selectedWorkspaceId: ws.id });
        } else {
          set({ workspaces: merged });
        }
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
