import { describe, expect, it } from 'vitest';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import {
  deriveGenesisArtifactViewModel,
  resolveGenesisSlotBorderColor,
} from './genesisArtifactSlotsHelpers';

const BASE_SESSION: GenesisSessionView = {
  genesisId: 'g1',
  hostId: 'h1',
  mode: 'create',
  status: 'running',
  act: 'act2_skills',
  progress: 50,
  startedAt: 1,
  elapsedMs: 1000,
  minimized: false,
  prompt: 'test',
  basePresetName: 'Base Preset',
  files: [
    { fileId: 'f1', fileName: 'a.md', status: 'studied' },
    { fileId: 'f2', fileName: 'b.md', status: 'studied' },
    { fileId: 'f3', fileName: 'c.md', status: 'studied' },
    { fileId: 'f4', fileName: 'd.md', status: 'studied' },
  ],
  matchedOfficialSkillIds: ['s1', 's2', 's3', 's4', 's5'],
};

describe('genesisArtifactSlotsHelpers (pure Node)', () => {
  it('derives create vs spec fallback fields and caps redLines, specFiles, and officialIds', () => {
    const createVm = deriveGenesisArtifactViewModel({
      session: BASE_SESSION,
      presetCopy: { name: 'Preset Name', role: 'Preset Role', redLines: ['r1', 'r2', 'r3', 'r4'] },
      isSpec: false,
      isMobile: true,
      slot2State: 'pending',
      slot3State: 'active',
    });
    expect(createVm.name).toBe('');
    expect(createVm.role).toBe('');
    expect(createVm.redLines).toEqual(['r1', 'r2', 'r3']);
    expect(createVm.specFiles).toEqual([]);
    expect(createVm.officialIds).toEqual(['s1', 's2', 's3', 's4']);
    expect(createVm.slot2CollapsedMobile).toBe(true);
    expect(createVm.slot3CollapsedMobile).toBe(false);

    const specVm = deriveGenesisArtifactViewModel({
      session: BASE_SESSION,
      presetCopy: { name: 'Preset Name', role: 'Preset Role' },
      isSpec: true,
      isMobile: false,
      slot2State: 'pending',
      slot3State: 'pending',
    });
    expect(specVm.name).toBe('Preset Name');
    expect(specVm.role).toBe('Preset Role');
    expect(specVm.specFiles.map((f) => f.fileId)).toEqual(['f1', 'f2', 'f3']);
    expect(specVm.slot2CollapsedMobile).toBe(false);
    expect(specVm.slot3CollapsedMobile).toBe(false);

    const basePresetFallback = deriveGenesisArtifactViewModel({
      session: BASE_SESSION,
      presetCopy: null,
      isSpec: true,
      isMobile: false,
      slot2State: 'done',
      slot3State: 'done',
    });
    expect(basePresetFallback.name).toBe('Base Preset');
  });

  it('resolves slot border colors for done vs active/pending states', () => {
    expect(resolveGenesisSlotBorderColor('identity', 'done')).toBe('rgba(52, 211, 153, 0.34)');
    expect(resolveGenesisSlotBorderColor('skills', 'done')).toBe('rgba(56, 189, 248, 0.36)');
    expect(resolveGenesisSlotBorderColor('rehearsal', 'done')).toBe('rgba(52, 211, 153, 0.36)');
    expect(resolveGenesisSlotBorderColor('identity', 'active')).toBe('var(--gen-glass-border)');
    expect(resolveGenesisSlotBorderColor('skills', 'pending')).toBe('var(--gen-glass-border)');
  });
});
