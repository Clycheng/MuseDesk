import {
  MAX_AUTOPILOT_CONSTITUTION_BYTES,
  measureUtf8Bytes,
} from '@/features/group/drawers/autopilotConstitutionHelpers';
import { validateAutopilotConstitutionPath } from '@/features/group/drawers/groupAutopilotHelpers';
import { useI18nStore } from '@/lib/i18n';
import { hostWS } from '@/lib/ws';
import type { StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';

export type AutopilotConstitutionActionsSlice = Pick<
  WorkspaceStore,
  | 'autopilotConstitutionByThread'
  | 'readAutopilotConstitution'
  | 'saveAutopilotConstitution'
  | 'triggerAutopilotWave'
  | 'previewAutopilotSignals'
>;

export function createAutopilotConstitutionActions(
  _set: StoreSet,
  get: StoreGet,
): AutopilotConstitutionActionsSlice {
  const isZh = () => useI18nStore.getState().locale === 'zh-CN';
  const flashLoc = (zh: string, en: string) => get().flash(isZh() ? zh : en);

  return {
    autopilotConstitutionByThread: {},

    readAutopilotConstitution: (threadId, constitutionPath) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t || t.type !== 'group' || t.workflow) return false;
      const rawTarget = constitutionPath !== undefined ? constitutionPath : t.autopilot?.config.constitutionPath;
      const check = validateAutopilotConstitutionPath(rawTarget);
      if (!check.ok) {
        flashLoc('宪法路径不合法，请使用工作区内非敏感相对路径。', 'Invalid constitution path. Use a safe workspace-relative path.');
        return false;
      }
      const rawTid = t.rawId || t.id;
      if (!hostWS.send('runtime.readAutopilotConstitution', rawTid, '', { threadId: rawTid, constitutionPath: check.value })) {
        flashLoc('主机当前离线，恢复在线后可查看或编辑宪法文件。', 'Host is offline. Reconnect to view or edit the constitution file.');
        return false;
      }
      return true;
    },

    saveAutopilotConstitution: (threadId, constitutionPath, content, expectedSha256) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t || t.type !== 'group' || t.workflow) return false;
      const rawTarget = constitutionPath.trim() ? constitutionPath : t.autopilot?.config.constitutionPath;
      const check = validateAutopilotConstitutionPath(rawTarget);
      if (!check.ok) {
        flashLoc('宪法路径不合法，请使用工作区内非敏感相对路径。', 'Invalid constitution path. Use a safe workspace-relative path.');
        return false;
      }
      if (measureUtf8Bytes(content) > MAX_AUTOPILOT_CONSTITUTION_BYTES) {
        flashLoc('正文超过 32 KiB（32,768 B）上限，请精简后再保存。', 'Content exceeds the 32 KiB (32,768 B) limit.');
        return false;
      }
      const rawTid = t.rawId || t.id;
      const sent = hostWS.send('runtime.saveAutopilotConstitution', rawTid, '', {
        threadId: rawTid,
        constitutionPath: check.value,
        content,
        expectedSha256: expectedSha256.trim(),
      });
      if (!sent) {
        flashLoc('主机当前离线，恢复在线后可保存宪法文件。', 'Host is offline. Reconnect to save the constitution file.');
        return false;
      }
      return true;
    },

    triggerAutopilotWave: (threadId, options) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t || t.type !== 'group' || t.workflow) return false;
      const resetBreakers = Boolean(options?.resetBreakers);
      const resetOnly = Boolean(options?.resetOnly);
      const rawTid = t.rawId || t.id;
      const sent = hostWS.send('runtime.triggerAutopilotWave', rawTid, '', {
        threadId: rawTid,
        resetBreakers,
        resetOnly,
      });
      if (!sent) {
        flashLoc(
          resetOnly
            ? '主机当前离线，请恢复主机连接后再解除熔断。'
            : '主机当前离线，请恢复主机连接后再启动下一波。',
          resetOnly
            ? 'Host is offline. Reconnect your host before resetting the breaker.'
            : 'Host is offline. Reconnect your host before starting the next wave.',
        );
        return false;
      }
      flashLoc(
        resetOnly ? '已发送解除熔断指令，正在清零失败计数…' : '已发送立即开波指令，正在启动下一波…',
        resetOnly ? 'Breaker reset requested. Clearing failure counters…' : 'Next wave requested. Starting wave now…',
      );
      return true;
    },

    previewAutopilotSignals: (threadId) => {
      const t = get().threads.find((x) => x.id === threadId);
      if (!t || t.type !== 'group' || t.workflow) return false;
      const rawTid = t.rawId || t.id;
      if (!hostWS.send('runtime.previewAutopilotSignals', rawTid, '', { threadId: rawTid })) {
        flashLoc(
          '主机当前离线，请恢复主机连接后再刷新巡检信号。',
          'Host is offline. Reconnect your host before refreshing signals.',
        );
        return false;
      }
      flashLoc('正在扫描当前工作区巡检信号…', 'Scanning workspace patrol signals…');
      return true;
    },
  };
}
