import { describe, expect, it } from 'vitest';
import { GENESIS_CHUNK_BYTES } from '@/lib/genesisDraft';
import {
  buildGenesisConfirmPayload,
  buildGenesisErrorSession,
  buildGenesisStartPayload,
  buildInitialGenesisSession,
  buildNodeUpgradeRequiredSession,
  computeGenesisTotalChunks,
} from '@/stores/slices/genesisActionHelpers';
import type { GenesisBasePresetInput } from '@/types/musedesk';

const BASE_PRESET: GenesisBasePresetInput = {
  presetId: 'pm', name: 'PM', role: 'Product Manager', summary: 'Owns roadmap',
  strengths: ['PRD'], redLines: [], instructions: 'Be concise',
  greeting: 'Hi', examplePrompts: [], skillRefs: [],
};

describe('genesisActionHelpers', () => {
  it('computes total chunks with minimum of 1 across file size boundaries', () => {
    expect(computeGenesisTotalChunks(0)).toBe(1);
    expect(computeGenesisTotalChunks(1)).toBe(1);
    expect(computeGenesisTotalChunks(GENESIS_CHUNK_BYTES)).toBe(1);
    expect(computeGenesisTotalChunks(GENESIS_CHUNK_BYTES + 1)).toBe(2);
    expect(computeGenesisTotalChunks(500, 200)).toBe(3);
  });

  it('builds node_upgrade_required session for create and specialize modes with optional version', () => {
    const createSess = buildNodeUpgradeRequiredSession({
      genesisId: 'g1', hostId: 'h1', startedAt: 100,
      payload: { mode: 'create', prompt: 'analyst', locale: 'zh-CN' }, nodeVersion: 'v0.5.9',
    });
    expect(createSess).toMatchObject({ act: 'act1_identity', status: 'error', errorCode: 'node_upgrade_required' });
    expect(createSess.message).toContain('(v0.5.9)');

    const specSess = buildNodeUpgradeRequiredSession({
      genesisId: 'g2', hostId: 'h1', startedAt: 200,
      payload: { mode: 'specialize', prompt: 'finance', locale: 'en-US', basePreset: BASE_PRESET },
    });
    expect(specSess).toMatchObject({ act: 'act2_skills', basePresetName: 'PM' });
    expect(specSess.message).not.toContain('(');
  });

  it('builds initial session and overlays error state cleanly', () => {
    const noFiles = buildInitialGenesisSession({
      genesisId: 'g1', hostId: 'h1', startedAt: 10,
      payload: { mode: 'create', prompt: 'coder', locale: 'zh-CN' },
    });
    expect(noFiles).toMatchObject({ status: 'running', progress: 8, act1Done: false, files: [] });

    const withFiles = buildInitialGenesisSession({
      genesisId: 'g2', hostId: 'h1', startedAt: 20,
      payload: {
        mode: 'specialize', prompt: 'coder', locale: 'zh-CN',
        files: [{ id: 'f1', name: 'spec.md', ext: '.md', size: 120, file: {} as File }],
      },
    });
    expect(withFiles).toMatchObject({
      status: 'uploading', progress: 4, act1Done: true,
      files: [{ fileId: 'f1', fileName: 'spec.md', status: 'studied' }],
    });
    expect(buildGenesisErrorSession(withFiles, 'upload_failed', 'boom')).toMatchObject({
      genesisId: 'g2', status: 'error', errorCode: 'upload_failed', message: 'boom',
    });
  });

  it('builds start and confirm WS payloads with engine mapping, profile normalization, and defaults', () => {
    expect(buildGenesisStartPayload('g1', { mode: 'create', prompt: 'hi', locale: '' }, [])).toEqual({
      genesisId: 'g1', mode: 'create', prompt: 'hi', locale: 'zh-CN',
    });
    expect(
      buildGenesisStartPayload(
        'g2',
        { mode: 'specialize', prompt: 'hi', engine: 'Claude', locale: 'en-US', basePreset: BASE_PRESET },
        ['f1'],
      ),
    ).toMatchObject({ genesisId: 'g2', engine: 'claude', locale: 'en-US', fileIds: ['f1'], basePreset: BASE_PRESET });

    expect(
      buildGenesisConfirmPayload({ genesisId: 'g1', name: 'Alice', role: 'Engineer', profile: { summary: '   ' } }),
    ).toEqual({ genesisId: 'g1', name: 'Alice', role: 'Engineer', includeCustomSkill: true });

    expect(
      buildGenesisConfirmPayload({
        genesisId: 'g2', name: 'Bob', role: 'PM', engine: 'Claude', workspacePath: '/tmp/ws',
        greeting: 'Hello', profile: { summary: 'Ship' }, includeCustomSkill: false,
      }),
    ).toEqual({
      genesisId: 'g2', name: 'Bob', role: 'PM', engine: 'claude', workspacePath: '/tmp/ws',
      greeting: 'Hello', profile: { summary: 'Ship' }, includeCustomSkill: false,
    });
  });
});
