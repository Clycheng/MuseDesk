import { useI18nStore } from '@/lib/i18n';
import { hostWS } from '@/lib/ws';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';

export type WorkflowRuntimeActionsSlice = Pick<
  WorkspaceStore,
  | 'runtimeRecoveryByThread'
  | 'sendRelayCheckpointAction'
  | 'setGroupRelayLimit'
  | 'setThreadRunMode'
  | 'sendRuntimeResume'
  | 'clearRuntimeStall'
  | 'switchGroupToExecutionAndContinue'
>;

export function createWorkflowRuntimeActions(set: StoreSet, get: StoreGet): WorkflowRuntimeActionsSlice {
  return {
    runtimeRecoveryByThread: {},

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
        runtimeRecoveryByThread: { ...get().runtimeRecoveryByThread, [threadId]: null },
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
        runtimeRecoveryByThread: { ...get().runtimeRecoveryByThread, [threadId]: null },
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
  };
}
