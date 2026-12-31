import {
  buildCuratedBasePresetInput,
  type CuratedEmployee,
} from '@/lib/curatedEmployees';
import type { GenesisPendingFile } from '@/lib/genesisDraft';
import type { Locale } from '@/lib/i18n';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import type { EngineKey } from '@/types/musedesk';
import type { TalentStudioProps } from './talentStudioTypes';

export type StartGenesisPayload = Parameters<TalentStudioProps['onStartGenesis']>[0];

export interface DraftFormInit {
  name: string;
  role: string;
  grad: number;
  summary: string;
  instructions: string;
  officialIds: string[];
  includeCustomSkill: boolean;
}

export const EMPTY_DRAFT_FORM: DraftFormInit = {
  name: '', role: '', grad: 0, summary: '', instructions: '', officialIds: [], includeCustomSkill: true,
};

export function extractDraftFormInit(draft: NonNullable<GenesisSessionView['draft']>): DraftFormInit {
  return {
    name: draft.name || '',
    role: draft.role || '',
    grad: typeof draft.grad === 'number' ? draft.grad : 0,
    summary: draft.summary || '',
    instructions: draft.instructions || '',
    officialIds:
      draft.matchedOfficialSkillIds && draft.matchedOfficialSkillIds.length > 0
        ? draft.matchedOfficialSkillIds
        : (draft.skillRefs || []).filter((r) => r.source === 'official').map((r) => r.id),
    includeCustomSkill: Boolean(draft.customSkill),
  };
}

export function buildRetryGenesisPayload(params: {
  cached: StartGenesisPayload | null;
  readyEngine: EngineKey | null;
  locale: Locale;
  sessionMode?: 'create' | 'specialize';
  sessionPrompt?: string;
  prompt: string;
  specializePrompt: string;
  files: GenesisPendingFile[];
  specializeFiles: GenesisPendingFile[];
  selectedPreset: CuratedEmployee | null;
}): StartGenesisPayload | null {
  const { cached, readyEngine, locale, sessionMode, sessionPrompt, prompt, specializePrompt, files, specializeFiles, selectedPreset } = params;
  if (cached) return { ...cached, engine: readyEngine || cached.engine, locale };
  const mode = sessionMode || 'create';
  const fallbackPrompt = (mode === 'specialize' ? specializePrompt.trim() : prompt.trim()) || sessionPrompt?.trim() || '';
  const fallbackFiles = mode === 'specialize' ? specializeFiles : files;
  if (!fallbackPrompt && fallbackFiles.length === 0) return null;
  return {
    mode,
    prompt: fallbackPrompt,
    engine: readyEngine || undefined,
    locale,
    files: fallbackFiles,
    ...(mode === 'specialize' && selectedPreset
      ? { basePreset: buildCuratedBasePresetInput(selectedPreset, locale) }
      : {}),
  };
}

export function shouldMinimizeOnStageBack(session: GenesisSessionView | null | undefined): boolean {
  return Boolean(
    session &&
      (session.errorCode === 'genesis_in_progress' ||
        session.status === 'running' ||
        session.status === 'uploading' ||
        session.status === 'ready' ||
        session.status === 'confirming'),
  );
}

export function shouldMinimizeOnModalClose(session: GenesisSessionView | null | undefined): boolean {
  return Boolean(
    session &&
      (session.status === 'uploading' || session.status === 'running' || session.status === 'ready'),
  );
}

export function computeGenesisElapsedSec(
  session: Pick<GenesisSessionView, 'startedAt'> | null | undefined,
  nowTick: number,
): number {
  if (!session) return 0;
  return Math.max(1, Math.floor((Math.max(nowTick, session.startedAt) - session.startedAt) / 1000));
}

export function getConvergeStepSchedule(reducedMotion: boolean): {
  initialStep: 1 | 4;
  steps: Array<{ step: 2 | 3 | 4; delayMs: number }>;
  finishDelayMs: number;
} {
  if (reducedMotion) return { initialStep: 4, steps: [], finishDelayMs: 150 };
  return {
    initialStep: 1,
    steps: [
      { step: 2, delayMs: 240 },
      { step: 3, delayMs: 480 },
      { step: 4, delayMs: 700 },
    ],
    finishDelayMs: 960,
  };
}

export function getQuickHireStepSchedule(reducedMotion: boolean): {
  steps: Array<{ step: 2 | 3 | 4; delayMs: number }>;
  finishDelayMs: number;
} {
  return {
    steps: [
      { step: 2, delayMs: reducedMotion ? 120 : 320 },
      { step: 3, delayMs: reducedMotion ? 240 : 680 },
      { step: 4, delayMs: reducedMotion ? 360 : 1020 },
    ],
    finishDelayMs: reducedMotion ? 520 : 1480,
  };
}
