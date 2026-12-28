import { useI18nStore } from '@/lib/i18n';
import { hostWS } from '@/lib/ws';
import {
  clearCreateGroupTimer,
  clearDiagnosticsTimer,
  diagnosticsTimers,
  setCreateGroupTimer,
} from '@/stores/slices/storeHelpers';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';

export type WorkflowsSlice = Pick<
  WorkspaceStore,
  | 'clearCreateGroupError'
  | 'createGroup'
  | 'setWorkflowGateMode'
  | 'sendWorkflowAction'
  | 'sendRelayCheckpointAction'
  | 'setGroupRelayLimit'
  | 'runtimeRecoveryByThread'
  | 'setThreadRunMode'
  | 'sendRuntimeResume'
  | 'clearRuntimeStall'
  | 'switchGroupToExecutionAndContinue'
  | 'requestHostDiagnostics'
  | 'updateGroup'
>;

export function createWorkflowsSlice(set: StoreSet, get: StoreGet): WorkflowsSlice {
  return {
    runtimeRecoveryByThread: {},

    clearCreateGroupError: () => set({ createGroupError: null }),

    createGroup: (name, memberRawIds, leadRawId, workspacePath, workflow, autoHirePresets) => {
      const isZh = useI18nStore.getState().locale === 'zh-CN';
      clearCreateGroupTimer();
      set({ createGroupError: null });
      const ok = hostWS.send('group.create', '', '', {
        name,
        members: memberRawIds,
        leadAgentId: leadRawId,
        ...(workspacePath ? { workspacePath } : {}),
        ...(workflow ? { workflow } : {}),
        ...(autoHirePresets && autoHirePresets.length > 0 ? { autoHirePresets } : {}),
      });
      if (!ok) {
        const msg = isZh ? '电脑当前未在线，无法创建项目群' : 'Computer is offline. Cannot create group.';
        set({ creatingGroup: false, createGroupError: msg });
        get().flash(msg);
        return false;
      }
      set({ creatingGroup: true, createGroupError: null });
      setCreateGroupTimer(
        window.setTimeout(() => {
          setCreateGroupTimer(null);
          if (get().creatingGroup) {
            const curZh = useI18nStore.getState().locale === 'zh-CN';
            set({
              creatingGroup: false,
              createGroupError: curZh
                ? '建群请求超时，请检查电脑连接后重试'
                : 'Group creation timed out. Check your computer connection and try again.',
            });
          }
        }, 8000),
      );
      get().flash(
        workflow
          ? isZh
            ? '正在组建项目群…'
            : 'Creating project group…'
          : isZh
            ? '正在创建群聊…'
            : 'Creating group…',
      );
      return true;
    },

    setWorkflowGateMode: (threadId, gateMode) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t || !t.workflow) return;
      set({
        threads: get().threads.map((x) =>
          x.id === threadId && x.workflow
            ? { ...x, workflow: { ...x.workflow, gateMode, updatedAt: Date.now() } }
            : x,
        ),
      });
      hostWS.send('workflow.setGateMode', t.rawId || t.id, '', {
        threadId: t.rawId || t.id,
        gateMode,
      });
    },

    sendWorkflowAction: (threadId, action) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t || !t.workflow) return;
      hostWS.send('workflow.action', t.rawId || t.id, '', {
        threadId: t.rawId || t.id,
        action,
      });
    },

    sendRelayCheckpointAction: (threadId, action) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t) return;
      const ok = hostWS.send('relay.checkpoint.action', t.rawId || t.id, '', {
        threadId: t.rawId || t.id,
        action,
      });
      if (!ok) {
        const isZh = useI18nStore.getState().locale === 'zh-CN';
        get().flash(isZh ? '当前主机离线，恢复连接后可继续或结束。' : 'Host is offline. Reconnect to continue or stop.');
      }
    },

    setGroupRelayLimit: (threadId, maxTurns) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t || t.type !== 'group' || t.workflow) return;
      const ok = hostWS.send('group.setRelayLimit', t.rawId || t.id, '', {
        threadId: t.rawId || t.id,
        maxTurns,
      });
      const isZh = useI18nStore.getState().locale === 'zh-CN';
      if (!ok) {
        get().flash(
          isZh
            ? '主机当前离线，恢复在线后可调整协作轮次上限。'
            : 'Host is offline. Reconnect to change the relay turn limit.',
        );
        return;
      }
      set({
        threads: get().threads.map((x) => (x.id === threadId ? { ...x, relayMaxTurns: maxTurns } : x)),
      });
      get().flash(
        maxTurns === -1
          ? isZh
            ? '已设为不按轮暂停（无轮次暂停限制）'
            : 'Set to No Turn Pause (unlimited)'
          : maxTurns === 30
            ? isZh
              ? '已设为长程讨论（30 轮暂停确认）'
              : 'Set to Extended Discussion (pause at 30 turns)'
            : maxTurns === 15
              ? isZh
                ? '已设为深度讨论（15 轮暂停确认）'
                : 'Set to Deep Discussion (pause at 15 turns)'
              : isZh
                ? '已设为紧凑确认（8 轮暂停确认）'
                : 'Set to Compact (pause at 8 turns)',
      );
    },

    setThreadRunMode: (threadId, runMode) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t) return false;
      const isZh = useI18nStore.getState().locale === 'zh-CN';
      const ok = hostWS.send('runtime.setMode', t.rawId || t.id, '', {
        threadId: t.rawId || t.id,
        runMode,
      });
      if (!ok) {
        get().flash(
          isZh
            ? '主机当前离线，恢复在线后可切换协作运行模式。'
            : 'Host is offline. Reconnect to switch group run mode.',
        );
        return false;
      }
      set({
        threads: get().threads.map((x) => (x.id === threadId ? { ...x, runMode } : x)),
      });
      get().flash(
        runMode === 'execution'
          ? isZh
            ? '已切为持续执行模式（取消 8/10/15 轮中途暂停，30 轮安全阀兜底）'
            : 'Switched to Continuous Execution mode (no 8/10/15-turn pauses; 30-turn safety valve active)'
          : isZh
            ? '已切为讨论模式（按协作轮次阶段暂停确认）'
            : 'Switched to Discussion mode (checkpoint pauses enabled)',
      );
      return true;
    },

    sendRuntimeResume: (threadId, action) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t) return false;
      const isZh = useI18nStore.getState().locale === 'zh-CN';
      const ok = hostWS.send('runtime.resume', t.rawId || t.id, '', {
        threadId: t.rawId || t.id,
        action,
      });
      if (!ok) {
        get().flash(isZh ? '当前主机离线，恢复连接后可继续或停止。' : 'Host is offline. Reconnect to resume or stop.');
        return false;
      }
      set({
        runtimeRecoveryByThread: {
          ...get().runtimeRecoveryByThread,
          [threadId]: null,
        },
      });
      return true;
    },

    clearRuntimeStall: (threadId) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t) return false;
      const isZh = useI18nStore.getState().locale === 'zh-CN';
      const ok = hostWS.send('runtime.clearStall', t.rawId || t.id, '', {
        threadId: t.rawId || t.id,
      });
      if (!ok) {
        get().flash(isZh ? '当前主机离线，恢复连接后可解除挂起。' : 'Host is offline. Reconnect to clear stall.');
        return false;
      }
      set({
        threads: get().threads.map((x) =>
          x.id === threadId ? { ...x, runStatus: 'idle', runPausedReason: '' } : x,
        ),
        runtimeRecoveryByThread: {
          ...get().runtimeRecoveryByThread,
          [threadId]: null,
        },
      });
      return true;
    },

    switchGroupToExecutionAndContinue: (threadId) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t || t.type !== 'group' || t.workflow) return false;
      const isZh = useI18nStore.getState().locale === 'zh-CN';
      const modeOk = hostWS.send('runtime.setMode', t.rawId || t.id, '', {
        threadId: t.rawId || t.id,
        runMode: 'execution',
      });
      if (!modeOk) {
        get().flash(isZh ? '当前主机离线，恢复连接后可切换并继续。' : 'Host is offline. Reconnect to switch and continue.');
        return false;
      }
      set({
        threads: get().threads.map((x) => (x.id === threadId ? { ...x, runMode: 'execution' } : x)),
      });
      const resumeOk = hostWS.send('relay.checkpoint.action', t.rawId || t.id, '', {
        threadId: t.rawId || t.id,
        action: 'continue',
      });
      if (!resumeOk) {
        get().flash(
          isZh
            ? '已切换为持续执行模式，但继续指令发送失败，请重连后重试。'
            : 'Switched to Continuous Execution mode, but failed to resume. Reconnect and try again.',
        );
        return false;
      }
      get().flash(
        isZh
          ? '已切为持续执行模式并继续推进（不再按 10 轮拉闸）'
          : 'Switched to Continuous Execution mode and resumed',
      );
      return true;
    },

    requestHostDiagnostics: (hostId) => {
      const host = get().hosts.find((h) => h.id === hostId);
      if (!host || host.status !== 'online') return;
      clearDiagnosticsTimer(hostId);
      const prev = get().hostDiagnosticsByHostId[hostId];
      set({
        hostDiagnosticsByHostId: {
          ...get().hostDiagnosticsByHostId,
          [hostId]: {
            ...prev,
            status: 'loading',
            error: undefined,
          },
        },
      });
      const ok = hostWS.send('host.diagnostics', '', '', {});
      if (!ok) {
        set({
          hostDiagnosticsByHostId: {
            ...get().hostDiagnosticsByHostId,
            [hostId]: {
              ...prev,
              status: 'error',
              error: 'host_offline',
              updatedAt: Date.now(),
            },
          },
        });
        return;
      }
      diagnosticsTimers[hostId] = window.setTimeout(() => {
        delete diagnosticsTimers[hostId];
        const cur = get().hostDiagnosticsByHostId[hostId];
        if (!cur || cur.status !== 'loading') return;
        set({
          hostDiagnosticsByHostId: {
            ...get().hostDiagnosticsByHostId,
            [hostId]: {
              ...cur,
              status: 'error',
              error: 'timeout',
              updatedAt: Date.now(),
            },
          },
        });
      }, 10_000);
    },

    updateGroup: (threadId, action, agentRawId) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t) return;
      hostWS.send('group.update', t.rawId || t.id, '', {
        threadId: t.rawId || t.id,
        action,
        agentId: agentRawId,
      });
      get().flash(action === 'add' ? '已邀请成员进群' : action === 'remove' ? '已移出群聊' : '已更换组长');
    },
  };
}
