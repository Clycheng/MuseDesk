import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import type { GenesisSlotState } from './GenesisStageConstants';

export interface GenesisArtifactPresetCopy {
  name: string;
  role: string;
  redLines?: string[];
}

export interface GenesisArtifactViewModel {
  name: string;
  role: string;
  redLines: string[];
  specFiles: NonNullable<GenesisSessionView['files']>;
  officialIds: string[];
  customSkill: GenesisSessionView['customSkill'];
  rehearsal: GenesisSessionView['rehearsal'];
  slot2CollapsedMobile: boolean;
  slot3CollapsedMobile: boolean;
}

export function deriveGenesisArtifactViewModel(params: {
  session?: GenesisSessionView;
  presetCopy: GenesisArtifactPresetCopy | null;
  isSpec: boolean;
  isMobile: boolean;
  slot2State: GenesisSlotState;
  slot3State: GenesisSlotState;
}): GenesisArtifactViewModel {
  const { session, presetCopy, isSpec, isMobile, slot2State, slot3State } = params;
  const redLines = (session?.identity?.redLines || session?.draft?.redLines || presetCopy?.redLines || []).slice(0, 3);
  const name = session?.identity?.name || session?.draft?.name || (isSpec ? presetCopy?.name || session?.basePresetName || '' : '');
  const role = session?.identity?.role || session?.draft?.role || (isSpec ? presetCopy?.role || '' : '');
  const specFiles = isSpec && session?.files && session.files.length > 0 ? session.files.slice(0, 3) : [];
  const officialIds = (session?.matchedOfficialSkillIds || session?.draft?.matchedOfficialSkillIds || []).slice(0, 4);
  const customSkill = session?.customSkill || session?.draft?.customSkill;
  const rehearsal = session?.rehearsal || session?.draft?.rehearsal;

  return {
    name,
    role,
    redLines,
    specFiles,
    officialIds,
    customSkill,
    rehearsal,
    slot2CollapsedMobile: isMobile && slot2State === 'pending',
    slot3CollapsedMobile: isMobile && slot3State === 'pending',
  };
}

export function resolveGenesisSlotBorderColor(
  slot: 'identity' | 'skills' | 'rehearsal',
  state: GenesisSlotState,
): string {
  if (state !== 'done') return 'var(--gen-glass-border)';
  if (slot === 'identity') return 'rgba(52, 211, 153, 0.34)';
  if (slot === 'skills') return 'rgba(56, 189, 248, 0.36)';
  return 'rgba(52, 211, 153, 0.36)';
}
