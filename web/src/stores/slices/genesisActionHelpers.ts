import { normalizeAgentProfile, toBackendEngineId } from '@/lib/constants';
import { GENESIS_CHUNK_BYTES } from '@/lib/genesisDraft';
import type { GenesisSessionView, WorkspaceStore } from '@/stores/slices/types';

export type GenesisStartPayloadInput = Parameters<WorkspaceStore['startGenesis']>[1];
export type GenesisConfirmPayloadInput = Parameters<WorkspaceStore['confirmGenesis']>[1];

export function computeGenesisTotalChunks(fileSize: number, chunkBytes = GENESIS_CHUNK_BYTES): number {
  return Math.max(1, Math.ceil(fileSize / chunkBytes));
}

export function buildNodeUpgradeRequiredSession(params: {
  genesisId: string;
  hostId: string;
  startedAt: number;
  payload: GenesisStartPayloadInput;
  nodeVersion?: string;
}): GenesisSessionView {
  const { genesisId, hostId, startedAt, payload, nodeVersion } = params;
  const verLabel = nodeVersion ? ` (${nodeVersion})` : '';
  return {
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
  };
}

export function buildInitialGenesisSession(params: {
  genesisId: string;
  hostId: string;
  startedAt: number;
  payload: GenesisStartPayloadInput;
}): GenesisSessionView {
  const { genesisId, hostId, startedAt, payload } = params;
  const files = payload.files ?? [];
  return {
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
}

export function buildGenesisErrorSession(
  session: GenesisSessionView,
  errorCode: string,
  message: string,
): GenesisSessionView {
  return { ...session, status: 'error', errorCode, message };
}

export function buildGenesisStartPayload(
  genesisId: string,
  payload: GenesisStartPayloadInput,
  uploadedFileIds: string[],
): Record<string, unknown> {
  return {
    genesisId,
    mode: payload.mode,
    prompt: payload.prompt,
    ...(payload.engine ? { engine: toBackendEngineId(payload.engine) } : {}),
    locale: payload.locale || 'zh-CN',
    ...(payload.basePreset ? { basePreset: payload.basePreset } : {}),
    ...(uploadedFileIds.length > 0 ? { fileIds: uploadedFileIds } : {}),
  };
}

export function buildGenesisConfirmPayload(payload: GenesisConfirmPayloadInput): Record<string, unknown> {
  const normalizedProfile = normalizeAgentProfile(payload.profile);
  return {
    genesisId: payload.genesisId,
    name: payload.name,
    role: payload.role,
    ...(payload.engine ? { engine: toBackendEngineId(payload.engine) } : {}),
    ...(payload.workspacePath ? { workspacePath: payload.workspacePath } : {}),
    ...(payload.greeting ? { greeting: payload.greeting } : {}),
    ...(normalizedProfile ? { profile: normalizedProfile } : {}),
    includeCustomSkill: payload.includeCustomSkill !== false,
  };
}
