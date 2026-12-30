import { normalizeAgentProfile, toBackendEngineId } from '@/lib/constants';
import { fileToChunkBase64, GENESIS_CHUNK_BYTES } from '@/lib/genesisDraft';
import { hostWS } from '@/lib/ws';
import {
  clearGenesisWatchdog,
  clearPendingGenesisUploadAcks,
  GENESIS_START_ACK_TIMEOUT_MS,
  genesisWatchdogTimers,
  isNodeVersionBelow,
  pendingGenesisUploadAcks,
} from '@/stores/slices/storeHelpers';
import type { GenesisSessionView, StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';

export type GenesisActionsSlice = Pick<
  WorkspaceStore,
  | 'startGenesis'
  | 'confirmGenesis'
  | 'cancelGenesis'
  | 'setGenesisMinimized'
  | 'clearGenesisSession'
  | 'requestGenesisStatus'
>;

export function createGenesisActionsSlice(set: StoreSet, get: StoreGet): GenesisActionsSlice {
  return {
    startGenesis: async (hostId, payload) => {
      if (!hostId) return false;
      const genesisId = `gen_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const files = payload.files ?? [];
      const startedAt = Date.now();
      clearGenesisWatchdog(hostId);

      const targetHost = get().hosts.find((h) => h.id === hostId);
      if (isNodeVersionBelow(targetHost?.nodeVersion, 0, 6, 0)) {
        const verLabel = targetHost?.nodeVersion ? ` (${targetHost.nodeVersion})` : '';
        set({
          genesisByHost: {
            ...get().genesisByHost,
            [hostId]: {
              genesisId,
              hostId,
              mode: payload.mode,
              status: 'error',
              act: payload.mode === 'specialize' ? 'act2_skills' : 'act1_identity',
              progress: 0,
              startedAt,
              elapsedMs: 0,
              minimized: false,
              prompt: payload.prompt,
              basePresetName: payload.basePreset?.name,
              errorCode: 'node_upgrade_required',
              message: `当前电脑端版本${verLabel}暂不支持 AI 员工创生，请先将本机 musedesk-node 升级至 v0.6.0 及以上后再试。`,
            },
          },
        });
        return false;
      }

      const initialSession: GenesisSessionView = {
        genesisId,
        hostId,
        mode: payload.mode,
        status: files.length > 0 ? 'uploading' : 'running',
        act: payload.mode === 'specialize' ? 'act2_skills' : 'act1_identity',
        progress: files.length > 0 ? 4 : 8,
        startedAt,
        elapsedMs: 0,
        minimized: false,
        prompt: payload.prompt,
        basePresetName: payload.basePreset?.name,
        act1Done: payload.mode === 'specialize',
        files: files.map((f) => ({ fileId: f.id, fileName: f.name, status: 'studied' })),
      };
      set({ genesisByHost: { ...get().genesisByHost, [hostId]: initialSession } });

      const getLiveSession = (): GenesisSessionView | null => {
        const cur = get().genesisByHost[hostId];
        return cur && cur.genesisId === genesisId ? cur : null;
      };

      const uploadedFileIds: string[] = [];
      for (let fi = 0; fi < files.length; fi++) {
        const f = files[fi];
        const totalChunks = Math.max(1, Math.ceil(f.file.size / GENESIS_CHUNK_BYTES));
        for (let ci = 0; ci < totalChunks; ci++) {
          if (!getLiveSession()) return false;
          const dataBase64 = await fileToChunkBase64(f.file, ci, GENESIS_CHUNK_BYTES);
          if (!getLiveSession()) return false;
          const ackKey = `${genesisId}:${f.id}:${ci}`;
          const ackPromise = new Promise<{ ok: boolean; error?: string; done?: boolean }>((resolve) => {
            const timer = window.setTimeout(() => {
              pendingGenesisUploadAcks.delete(ackKey);
              resolve({ ok: false, error: 'upload_timeout' });
            }, 15000);
            pendingGenesisUploadAcks.set(ackKey, { resolve, timer });
          });
          const sent = hostWS.send('agent.genesis.uploadChunk', '', '', {
            genesisId,
            fileId: f.id,
            fileName: f.name,
            totalSize: f.file.size,
            chunkIndex: ci,
            totalChunks,
            dataBase64,
          });
          if (!sent) {
            clearPendingGenesisUploadAcks('disconnected', genesisId);
            const liveOnFail = getLiveSession();
            if (!liveOnFail) return false;
            set({
              genesisByHost: {
                ...get().genesisByHost,
                [hostId]: { ...liveOnFail, status: 'error', errorCode: 'disconnected', message: '电脑连接已断开，请重连后再试。' },
              },
            });
            return false;
          }
          const ack = await ackPromise;
          const liveAfterAck = getLiveSession();
          if (!liveAfterAck) return false;
          if (!ack.ok) {
            set({
              genesisByHost: {
                ...get().genesisByHost,
                [hostId]: { ...liveAfterAck, status: 'error', errorCode: 'upload_failed', message: ack.error || '本地资料传输失败，请重试。' },
              },
            });
            return false;
          }
        }
        uploadedFileIds.push(f.id);
      }

      if (!getLiveSession()) return false;
      const ok = hostWS.send('agent.genesis.start', '', '', {
        genesisId,
        mode: payload.mode,
        prompt: payload.prompt,
        ...(payload.engine ? { engine: toBackendEngineId(payload.engine) } : {}),
        locale: payload.locale || 'zh-CN',
        ...(payload.basePreset ? { basePreset: payload.basePreset } : {}),
        ...(uploadedFileIds.length > 0 ? { fileIds: uploadedFileIds } : {}),
      });
      const liveAfterStart = getLiveSession();
      if (!liveAfterStart) return false;
      if (!ok) {
        set({
          genesisByHost: {
            ...get().genesisByHost,
            [hostId]: { ...liveAfterStart, status: 'error', errorCode: 'disconnected', message: '电脑未在线，无法启动创生。' },
          },
        });
        return false;
      }
      set({
        genesisByHost: {
          ...get().genesisByHost,
          [hostId]: { ...liveAfterStart, status: liveAfterStart.status === 'uploading' ? 'running' : liveAfterStart.status },
        },
      });
      clearGenesisWatchdog(hostId);
      genesisWatchdogTimers[hostId] = window.setTimeout(() => {
        delete genesisWatchdogTimers[hostId];
        const cur = get().genesisByHost[hostId];
        if (!cur || cur.genesisId !== genesisId || cur.status !== 'running') return;
        set({
          genesisByHost: {
            ...get().genesisByHost,
            [hostId]: {
              ...cur,
              status: 'error',
              errorCode: 'genesis_start_timeout',
              message: '电脑端 12 秒内未响应创生请求（可能仍运行旧版 musedesk-node 或连接异常），请升级电脑端后重试。',
            },
          },
        });
      }, GENESIS_START_ACK_TIMEOUT_MS);
      return true;
    },

    confirmGenesis: (hostId, payload) => {
      const cur = get().genesisByHost[hostId];
      const normalizedProfile = normalizeAgentProfile(payload.profile);
      const ok = hostWS.send('agent.genesis.confirm', '', '', {
        genesisId: payload.genesisId,
        name: payload.name,
        role: payload.role,
        ...(payload.engine ? { engine: toBackendEngineId(payload.engine) } : {}),
        ...(payload.workspacePath ? { workspacePath: payload.workspacePath } : {}),
        ...(payload.greeting ? { greeting: payload.greeting } : {}),
        ...(normalizedProfile ? { profile: normalizedProfile } : {}),
        includeCustomSkill: payload.includeCustomSkill !== false,
      });
      if (!ok) {
        get().flash('电脑未在线，暂时无法确认上岗');
        return false;
      }
      if (cur) {
        set({ genesisByHost: { ...get().genesisByHost, [hostId]: { ...cur, status: 'confirming' } } });
      }
      return true;
    },

    cancelGenesis: (hostId, genesisId) => {
      clearGenesisWatchdog(hostId);
      const cur = get().genesisByHost[hostId];
      const targetId = genesisId || cur?.genesisId || '';
      const next = { ...get().genesisByHost };
      delete next[hostId];
      set({ genesisByHost: next });
      clearPendingGenesisUploadAcks('cancelled', targetId || undefined);
      if (targetId) hostWS.send('agent.genesis.cancel', '', '', { genesisId: targetId });
    },

    setGenesisMinimized: (hostId, minimized) => {
      const cur = get().genesisByHost[hostId];
      if (!cur) return;
      set({ genesisByHost: { ...get().genesisByHost, [hostId]: { ...cur, minimized } } });
    },

    clearGenesisSession: (hostId) => {
      clearGenesisWatchdog(hostId);
      const next = { ...get().genesisByHost };
      delete next[hostId];
      set({ genesisByHost: next });
    },

    requestGenesisStatus: () => {
      hostWS.send('agent.genesis.status', '', '', {});
    },
  };
}
