import { hostWS, requestHostSyncDebounced } from '@/lib/ws';
import {
  clearGenesisWatchdog,
  GENESIS_STAGE_STALL_TIMEOUT_MS,
  genesisWatchdogTimers,
  pendingGenesisUploadAcks,
} from '@/stores/slices/storeHelpers';
import type { GenesisSessionView, StoreGet, StoreSet } from '@/stores/slices/types';
import type { GenesisEvent, WsEnvelope } from '@/types/musedesk';

export function handleGenesisEnvelope(
  env: WsEnvelope,
  hostId: string,
  b: Record<string, unknown>,
  set: StoreSet,
  get: StoreGet,
): boolean {
  if (env.type === 'agent.genesis.uploadAck') {
    const gid = String(b.genesisId || '');
    const fid = String(b.fileId || '');
    const ci = Number(b.chunkIndex ?? -1);
    const key = `${gid}:${fid}:${ci}`;
    const pending = pendingGenesisUploadAcks.get(key);
    if (pending) {
      window.clearTimeout(pending.timer);
      pendingGenesisUploadAcks.delete(key);
      pending.resolve({
        ok: Boolean(b.ok),
        error: typeof b.error === 'string' ? b.error : undefined,
        done: Boolean(b.done),
      });
    }
    return true;
  }

  if (env.type === 'agent.genesis.event') {
    const ev = b as unknown as GenesisEvent;
    const gid = String(ev.genesisId || '');
    if (!gid) return true;
    clearGenesisWatchdog(hostId);
    const prev = get().genesisByHost[hostId];
    if (ev.status === 'cancelled') {
      const next = { ...get().genesisByHost };
      delete next[hostId];
      set({ genesisByHost: next });
      return true;
    }
    if (ev.status === 'error' && ev.errorCode === 'genesis_in_progress') {
      set({
        genesisByHost: {
          ...get().genesisByHost,
          [hostId]: {
            ...(prev ?? {
              genesisId: gid,
              hostId,
              mode: ev.mode || 'create',
              startedAt: Date.now() - (ev.elapsedMs || 0),
              minimized: false,
              prompt: '',
            }),
            genesisId: gid,
            status: 'running',
            act: ev.act || prev?.act || 'act1_identity',
            progress: typeof ev.progress === 'number' ? ev.progress : prev?.progress ?? 10,
            elapsedMs: typeof ev.elapsedMs === 'number' ? ev.elapsedMs : prev?.elapsedMs ?? 0,
            errorCode: 'genesis_in_progress',
            message: ev.message,
          },
        },
      });
      hostWS.send('agent.genesis.status', '', '', {});
      return true;
    }

    const nextStatus: GenesisSessionView['status'] =
      ev.status === 'error'
        ? 'error'
        : ev.act === 'act4_ready' && ev.status === 'completed'
          ? 'ready'
          : 'running';

    const merged: GenesisSessionView = {
      genesisId: gid,
      hostId,
      mode: ev.mode || prev?.mode || 'create',
      status: nextStatus,
      act: ev.act || prev?.act || 'act1_identity',
      progress: typeof ev.progress === 'number' ? ev.progress : prev?.progress ?? 0,
      startedAt: prev?.genesisId === gid ? prev.startedAt : Date.now() - (ev.elapsedMs || 0),
      elapsedMs: typeof ev.elapsedMs === 'number' ? ev.elapsedMs : prev?.elapsedMs ?? 0,
      minimized: prev?.genesisId === gid ? prev.minimized : false,
      prompt: prev?.genesisId === gid ? prev.prompt : '',
      basePresetName: prev?.genesisId === gid ? prev.basePresetName : undefined,
      message: ev.message ?? prev?.message,
      errorCode: ev.status === 'error' ? ev.errorCode : undefined,
      degraded: ev.degraded ?? prev?.degraded,
      degradedReason: ev.degradedReason ?? prev?.degradedReason,
      identity: ev.identity ?? prev?.identity,
      files: ev.files ?? prev?.files,
      matchedOfficialSkillIds: ev.matchedOfficialSkillIds ?? prev?.matchedOfficialSkillIds,
      customSkill: ev.customSkill ?? prev?.customSkill,
      rehearsal: ev.rehearsal ?? prev?.rehearsal,
      draft: ev.draft ?? prev?.draft,
      act1Done:
        (prev?.genesisId === gid && prev.act1Done) ||
        (ev.act === 'act1_identity' && ev.status === 'completed') ||
        ev.act === 'act2_skills' ||
        ev.act === 'act3_rehearsal' ||
        ev.act === 'act4_ready',
      act2Done:
        (prev?.genesisId === gid && prev.act2Done) ||
        (ev.act === 'act2_skills' && (ev.status === 'completed' || ev.status === 'skipped')) ||
        ev.act === 'act3_rehearsal' ||
        ev.act === 'act4_ready',
      act2Skipped:
        (prev?.genesisId === gid && prev.act2Skipped) || (ev.act === 'act2_skills' && ev.status === 'skipped'),
      act3Done:
        (prev?.genesisId === gid && prev.act3Done) ||
        (ev.act === 'act3_rehearsal' && (ev.status === 'completed' || ev.status === 'skipped')) ||
        ev.act === 'act4_ready',
      act3Skipped:
        (prev?.genesisId === gid && prev.act3Skipped) || (ev.act === 'act3_rehearsal' && ev.status === 'skipped'),
    };

    set({
      genesisByHost: {
        ...get().genesisByHost,
        [hostId]: merged,
      },
    });
    if (nextStatus === 'running') {
      genesisWatchdogTimers[hostId] = window.setTimeout(() => {
        delete genesisWatchdogTimers[hostId];
        const cur = get().genesisByHost[hostId];
        if (!cur || cur.genesisId !== gid || cur.status !== 'running') return;
        set({
          genesisByHost: {
            ...get().genesisByHost,
            [hostId]: {
              ...cur,
              status: 'error',
              errorCode: 'genesis_stalled',
              message: '本机 AI 引擎响应超时，请检查本机模型状态或切换引擎后重试。',
            },
          },
        });
      }, GENESIS_STAGE_STALL_TIMEOUT_MS);
    }
    return true;
  }

  if (env.type === 'agent.genesis.confirmed') {
    clearGenesisWatchdog(hostId);
    const ok = Boolean(b.ok);
    const rawThread = b.thread as Record<string, unknown> | undefined;
    const rawTid = String(env.threadId || rawThread?.id || '');
    const nextMap = { ...get().genesisByHost };
    if (ok) {
      delete nextMap[hostId];
    } else if (nextMap[hostId]) {
      nextMap[hostId] = {
        ...nextMap[hostId],
        status: 'ready',
        message: typeof b.error === 'string' ? b.error : '确认上岗失败，请重试',
      };
    }
    set({
      genesisByHost: nextMap,
      ...(ok && rawTid ? { pendingSelectThreadId: `${hostId}:${rawTid}` } : {}),
    });
    if (ok) {
      requestHostSyncDebounced(800);
    }
    return true;
  }

  if (env.type === 'agent.genesis.cancelled') {
    clearGenesisWatchdog(hostId);
    const next = { ...get().genesisByHost };
    delete next[hostId];
    set({ genesisByHost: next });
    return true;
  }

  return false;
}
