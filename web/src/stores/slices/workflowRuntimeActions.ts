import { buildOptimisticAutopilotState, validateAutopilotConstitutionPath } from '@/features/group/drawers/groupAutopilotHelpers';
import { useI18nStore } from '@/lib/i18n';
import { hostWS } from '@/lib/ws';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';

export type WorkflowRuntimeActionsSlice = Pick<
  WorkspaceStore,
  | 'runtimeRecoveryByThread'
  | 'sendRelayCheckpointAction'
  | 'setGroupRelayLimit'
  | 'setThreadRunMode'
  | 'setThreadAutopilot'
  | 'initAutopilotConstitution'
  | 'sendRuntimeResume'
  | 'clearRuntimeStall'
  | 'switchGroupToExecutionAndContinue'
>;

export function createWorkflowRuntimeActions(set: StoreSet, get: StoreGet): WorkflowRuntimeActionsSlice {
  const isZh = () => useI18nStore.getState().locale === 'zh-CN';
  const flashLoc = (zh: string, en: string) => get().flash(isZh() ? zh : en);

  return {
    runtimeRecoveryByThread: {},

    sendRelayCheckpointAction: (threadId, action) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t) return;
      const rawTid = t.rawId || t.id;
      if (!hostWS.send('relay.checkpoint.action', rawTid, '', { threadId: rawTid, action })) {
        flashLoc('当前主机离线，恢复连接后可继续或结束。', 'Host is offline. Reconnect to continue or stop.');
      }
    },

    setGroupRelayLimit: (threadId, maxTurns) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t || t.type !== 'group' || t.workflow) return;
      const rawTid = t.rawId || t.id;
      if (!hostWS.send('group.setRelayLimit', rawTid, '', { threadId: rawTid, maxTurns })) {
        flashLoc('主机当前离线，恢复在线后可调整协作轮次上限。', 'Host is offline. Reconnect to change the relay turn limit.');
        return;
      }
      set({ threads: get().threads.map((x) => (x.id === threadId ? { ...x, relayMaxTurns: maxTurns } : x)) });
      const msgs: Record<number, [string, string]> = {
        [-1]: ['已设为不按轮暂停（无轮次暂停限制）', 'Set to No Turn Pause (unlimited)'],
        30: ['已设为长程讨论（30 轮暂停确认）', 'Set to Extended Discussion (pause at 30 turns)'],
        15: ['已设为深度讨论（15 轮暂停确认）', 'Set to Deep Discussion (pause at 15 turns)'],
      };
      const [zh, en] = msgs[maxTurns] ?? ['已设为紧凑确认（8 轮暂停确认）', 'Set to Compact (pause at 8 turns)'];
      flashLoc(zh, en);
    },

    setThreadRunMode: (threadId, runMode) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t) return false;
      const rawTid = t.rawId || t.id;
      if (!hostWS.send('runtime.setMode', rawTid, '', { threadId: rawTid, runMode })) {
        flashLoc('主机当前离线，恢复在线后可切换协作运行模式。', 'Host is offline. Reconnect to switch group run mode.');
        return false;
      }
      const disableAutopilot = runMode === 'discussion' && Boolean(t.autopilot?.enabled);
      set({
        threads: get().threads.map((x) =>
          x.id === threadId
            ? {
                ...x,
                runMode,
                ...(runMode === 'discussion' && x.autopilot?.enabled
                  ? { autopilot: { ...x.autopilot, enabled: false, lastStopReason: '已切回讨论模式，全自动进化已关闭' } }
                  : {}),
              }
            : x,
        ),
      });
      flashLoc(
        runMode === 'execution'
          ? '已切为持续执行模式（取消 8/10/15 轮中途暂停，30 轮安全阀兜底）'
          : disableAutopilot
            ? '已切回讨论模式，全自动进化已关闭'
            : '已切为讨论模式（按协作轮次阶段暂停确认）',
        runMode === 'execution'
          ? 'Switched to Continuous Execution mode (no 8/10/15-turn pauses; 30-turn safety valve active)'
          : disableAutopilot
            ? 'Switched to Discussion mode (Wave Autopilot disabled)'
            : 'Switched to Discussion mode (checkpoint pauses enabled)',
      );
      return true;
    },

    setThreadAutopilot: (threadId, enabled, config) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t || t.type !== 'group' || t.workflow) return false;
      const { config: nextConfig, nextState } = buildOptimisticAutopilotState(t.autopilot, enabled, config);
      const rawTid = t.rawId || t.id;
      const ok = hostWS.send('runtime.setAutopilot', rawTid, '', {
        threadId: rawTid,
        enabled,
        ...(config ? { config: nextConfig } : {}),
      });
      if (!ok) {
        flashLoc('主机当前离线，恢复在线后可调整全自动进化设置。', 'Host is offline. Reconnect to update Wave Autopilot.');
        return false;
      }
      const wasEnabled = Boolean(t.autopilot?.enabled);
      set({
        threads: get().threads.map((x) =>
          x.id === threadId
            ? {
                ...x,
                autopilot: nextState,
                ...(enabled
                  ? {
                      runMode: 'execution' as const,
                      runPausedReason: '',
                      ...(x.runStatus === 'stalled' || x.runStatus === 'user_stopped' ? { runStatus: 'idle' as const } : {}),
                    }
                  : {}),
              }
            : x,
        ),
      });
      if (config && enabled === wasEnabled) {
        flashLoc('已更新全自动进化预算配置', 'Updated Wave Autopilot budget settings');
      } else if (enabled) {
        flashLoc('已开启全自动进化（自动切换持续执行模式）', 'Wave Autopilot enabled (switched to Continuous Execution)');
      } else {
        flashLoc('已关闭全自动进化', 'Wave Autopilot disabled');
      }
      return true;
    },

    initAutopilotConstitution: (threadId, constitutionPath) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t || t.type !== 'group' || t.workflow) return false;
      const rawTarget = constitutionPath !== undefined ? constitutionPath : t.autopilot?.config.constitutionPath;
      const check = validateAutopilotConstitutionPath(rawTarget);
      if (!check.ok) {
        flashLoc('宪法路径不合法，请使用工作区内非敏感相对路径。', 'Invalid constitution path. Use a safe workspace-relative path.');
        return false;
      }
      const rawTid = t.rawId || t.id;
      if (!hostWS.send('runtime.initAutopilotConstitution', rawTid, '', { threadId: rawTid, constitutionPath: check.value })) {
        flashLoc('主机当前离线，恢复在线后可创建默认宪法模板。', 'Host is offline. Reconnect to create default constitution template.');
        return false;
      }
      flashLoc(`正在创建默认模板 ${check.value}…`, `Creating default template ${check.value}…`);
      return true;
    },

    sendRuntimeResume: (threadId, action) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t) return false;
      const rawTid = t.rawId || t.id;
      if (!hostWS.send('runtime.resume', rawTid, '', { threadId: rawTid, action })) {
        flashLoc('当前主机离线，恢复连接后可继续或停止。', 'Host is offline. Reconnect to resume or stop.');
        return false;
      }
      set({ runtimeRecoveryByThread: { ...get().runtimeRecoveryByThread, [threadId]: null } });
      return true;
    },

    clearRuntimeStall: (threadId) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t) return false;
      const rawTid = t.rawId || t.id;
      if (!hostWS.send('runtime.clearStall', rawTid, '', { threadId: rawTid })) {
        flashLoc('当前主机离线，恢复连接后可解除挂起。', 'Host is offline. Reconnect to clear stall.');
        return false;
      }
      set({
        threads: get().threads.map((x) => (x.id === threadId ? { ...x, runStatus: 'idle', runPausedReason: '' } : x)),
        runtimeRecoveryByThread: { ...get().runtimeRecoveryByThread, [threadId]: null },
      });
      return true;
    },

    switchGroupToExecutionAndContinue: (threadId) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t || t.type !== 'group' || t.workflow) return false;
      const rawTid = t.rawId || t.id;
      if (!hostWS.send('runtime.setMode', rawTid, '', { threadId: rawTid, runMode: 'execution' })) {
        flashLoc('当前主机离线，恢复连接后可切换并继续。', 'Host is offline. Reconnect to switch and continue.');
        return false;
      }
      set({ threads: get().threads.map((x) => (x.id === threadId ? { ...x, runMode: 'execution' } : x)) });
      if (!hostWS.send('relay.checkpoint.action', rawTid, '', { threadId: rawTid, action: 'continue' })) {
        flashLoc(
          '已切换为持续执行模式，但继续指令发送失败，请重连后重试。',
          'Switched to Continuous Execution mode, but failed to resume. Reconnect and try again.',
        );
        return false;
      }
      flashLoc('已切为持续执行模式并继续推进（不再按 10 轮拉闸）', 'Switched to Continuous Execution mode and resumed');
      return true;
    },
  };
}
