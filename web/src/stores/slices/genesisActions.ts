import { fileToChunkBase64, GENESIS_CHUNK_BYTES } from '@/lib/genesisDraft';
import { hostWS } from '@/lib/ws';
import {
  buildGenesisConfirmPayload, buildGenesisErrorSession, buildGenesisStartPayload,
  buildInitialGenesisSession, buildNodeUpgradeRequiredSession, computeGenesisTotalChunks,
} from '@/stores/slices/genesisActionHelpers';
import {
  clearGenesisWatchdog, clearPendingGenesisUploadAcks, GENESIS_START_ACK_TIMEOUT_MS,
  genesisWatchdogTimers, isNodeVersionBelow, pendingGenesisUploadAcks,
} from '@/stores/slices/storeHelpers';
import type { GenesisSessionView, StoreGet, StoreSet, WorkspaceStore } from '@/stores/slices/types';

export type GenesisActionsSlice = Pick<
  WorkspaceStore,
  'startGenesis' | 'confirmGenesis' | 'cancelGenesis' | 'setGenesisMinimized' | 'clearGenesisSession' | 'requestGenesisStatus'
>;

export function createGenesisActionsSlice(set: StoreSet, get: StoreGet): GenesisActionsSlice {
  const setHostSession = (hostId: string, session: GenesisSessionView) => {
    set({ genesisByHost: { ...get().genesisByHost, [hostId]: session } });
  };
  const removeHostSession = (hostId: string) => {
    const next = { ...get().genesisByHost };
    delete next[hostId];
    set({ genesisByHost: next });
  };
  const failLiveSession = (hostId: string, genesisId: string, errorCode: string, message: string): false => {
    const cur = get().genesisByHost[hostId];
    if (cur && cur.genesisId === genesisId) {
      setHostSession(hostId, buildGenesisErrorSession(cur, errorCode, message));
    }
    return false;
  };

  return {
    startGenesis: async (hostId, payload) => {
      if (!hostId) return false;
      const genesisId = `gen_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const files = payload.files ?? [];
      const startedAt = Date.now();
      clearGenesisWatchdog(hostId);

      const targetHost = get().hosts.find((h) => h.id === hostId);
      if (isNodeVersionBelow(targetHost?.nodeVersion, 0, 6, 0)) {
        setHostSession(hostId, buildNodeUpgradeRequiredSession({
          genesisId, hostId, startedAt, payload, nodeVersion: targetHost?.nodeVersion,
        }));
        return false;
      }

      setHostSession(hostId, buildInitialGenesisSession({ genesisId, hostId, startedAt, payload }));

      const getLiveSession = (): GenesisSessionView | null => {
        const cur = get().genesisByHost[hostId];
        return cur && cur.genesisId === genesisId ? cur : null;
      };

      const uploadedFileIds: string[] = [];
      for (const f of files) {
        const totalChunks = computeGenesisTotalChunks(f.file.size);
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
            genesisId, fileId: f.id, fileName: f.name, totalSize: f.file.size,
            chunkIndex: ci, totalChunks, dataBase64,
          });
          if (!sent) {
            clearPendingGenesisUploadAcks('disconnected', genesisId);
            return failLiveSession(hostId, genesisId, 'disconnected', '电脑连接已断开，请重连后再试。');
          }
          const ack = await ackPromise;
          if (!getLiveSession()) return false;
          if (!ack.ok) {
            return failLiveSession(hostId, genesisId, 'upload_failed', ack.error || '本地资料传输失败，请重试。');
          }
        }
        uploadedFileIds.push(f.id);
      }

      if (!getLiveSession()) return false;
      const ok = hostWS.send('agent.genesis.start', '', '', buildGenesisStartPayload(genesisId, payload, uploadedFileIds));
      const liveAfterStart = getLiveSession();
      if (!liveAfterStart) return false;
      if (!ok) return failLiveSession(hostId, genesisId, 'disconnected', '电脑未在线，无法启动创生。');
      setHostSession(hostId, {
        ...liveAfterStart, status: liveAfterStart.status === 'uploading' ? 'running' : liveAfterStart.status,
      });
      clearGenesisWatchdog(hostId);
      genesisWatchdogTimers[hostId] = window.setTimeout(() => {
        delete genesisWatchdogTimers[hostId];
        const cur = get().genesisByHost[hostId];
        if (!cur || cur.genesisId !== genesisId || cur.status !== 'running') return;
        setHostSession(hostId, buildGenesisErrorSession(
          cur, 'genesis_start_timeout',
          '电脑端 12 秒内未响应创生请求（可能仍运行旧版 musedesk-node 或连接异常），请升级电脑端后重试。',
        ));
      }, GENESIS_START_ACK_TIMEOUT_MS);
      return true;
    },

    confirmGenesis: (hostId, payload) => {
      const cur = get().genesisByHost[hostId];
      const ok = hostWS.send('agent.genesis.confirm', '', '', buildGenesisConfirmPayload(payload));
      if (!ok) {
        get().flash('电脑未在线，暂时无法确认上岗');
        return false;
      }
      if (cur) setHostSession(hostId, { ...cur, status: 'confirming' });
      return true;
    },

    cancelGenesis: (hostId, genesisId) => {
      clearGenesisWatchdog(hostId);
      const targetId = genesisId || get().genesisByHost[hostId]?.genesisId || '';
      removeHostSession(hostId);
      clearPendingGenesisUploadAcks('cancelled', targetId || undefined);
      if (targetId) hostWS.send('agent.genesis.cancel', '', '', { genesisId: targetId });
    },

    setGenesisMinimized: (hostId, minimized) => {
      const cur = get().genesisByHost[hostId];
      if (cur) setHostSession(hostId, { ...cur, minimized });
    },

    clearGenesisSession: (hostId) => {
      clearGenesisWatchdog(hostId);
      removeHostSession(hostId);
    },

    requestGenesisStatus: () => {
      hostWS.send('agent.genesis.status', '', '', {});
    },
  };
}
