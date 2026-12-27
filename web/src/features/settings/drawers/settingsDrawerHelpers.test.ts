import { describe, expect, it } from 'vitest';
import {
  cloneDraftProfile,
  computeHasProfileChanges,
  computeTrustedRelayState,
  filterRealWorkspaces,
  isGeneralWorkspacePath,
} from '@/features/settings/drawers/settingsDrawerHelpers';
import type { Agent, Thread, WorkspaceInfo } from '@/types/musedesk';

const baseAgent: Agent = {
  id: 'h1:a1',
  rawId: 'a1',
  hostId: 'h1',
  name: 'Alice',
  role: 'PM',
  engine: 'claude',
  workspace: '/Users/dev/.musedesk/general',
  grad: 0,
  status: 'idle',
  permissionMode: 'auto',
  trustedRelayTargets: ['h1:dm-a2', 'h1:stale-thread'],
  profile: {
    summary: 'Product specs',
    instructions: 'Be concise',
    strengths: ['PRD'],
    examplePrompts: ['Draft spec'],
    boundSkills: ['prd-spec-writer'],
  },
};

const partnerThread: Thread = {
  id: 'h1:dm-a2',
  rawId: 'dm-a2',
  hostId: 'h1',
  type: 'dm',
  name: 'Bob',
  agentId: 'h1:a2',
  members: ['h1:a2'],
  lead: 'h1:a2',
  workspace: '/code/app',
  writer: null,
  changes: 0,
  typing: [],
  messages: [],
};

describe('settingsDrawerHelpers', () => {
  it('detects general workspace paths and filters temporary workspaces', () => {
    expect(isGeneralWorkspacePath('__general__')).toBe(true);
    expect(isGeneralWorkspacePath('/Users/dev/.musedesk/general')).toBe(true);
    expect(isGeneralWorkspacePath('/code/musedesk')).toBe(false);

    const list: WorkspaceInfo[] = [
      { id: 'ws_shared', name: 'Shared', rootPath: '/tmp/s', sessionCount: 0, docCount: 0, lastActiveAt: 0 },
      { id: 'ws_tmp', name: 'Codex 任务区', rootPath: '/tmp/c', sessionCount: 0, docCount: 0, lastActiveAt: 0 },
      { id: 'ws_real', name: 'MuseDesk', rootPath: '/code/musedesk', sessionCount: 3, docCount: 1, lastActiveAt: 10 },
    ];
    expect(filterRealWorkspaces(list).map((w) => w.id)).toEqual(['ws_real']);
  });

  it('computes trusted relay diff and flags stale targets', () => {
    const state = computeTrustedRelayState(baseAgent, ['h1:dm-a2'], [partnerThread]);
    expect(state.hasStaleSavedTrusted).toBe(true);
    expect(state.trustedChanged).toBe(false);
    expect(state.activeTrustedThreads.map((t) => t.id)).toEqual(['h1:dm-a2']);

    const changed = computeTrustedRelayState(baseAgent, [], [partnerThread]);
    expect(changed.trustedChanged).toBe(true);
  });

  it('tracks profile and geek-only field changes accurately', () => {
    const draft = cloneDraftProfile(baseAgent.profile);
    const unchanged = computeHasProfileChanges({
      dmAgent: baseAgent,
      isSimple: false,
      nameInput: 'Alice',
      roleInput: 'PM',
      engineInput: 'claude',
      permInput: 'auto',
      wsInput: '__general__',
      profileDraft: draft,
      trustedChanged: false,
    });
    expect(unchanged.hasProfileChanges).toBe(false);

    // Simple mode ignores engine/permission/workspace changes
    const simpleIgnored = computeHasProfileChanges({
      dmAgent: baseAgent,
      isSimple: true,
      nameInput: 'Alice',
      roleInput: 'PM',
      engineInput: 'codex',
      permInput: 'readonly',
      wsInput: '/code/other',
      profileDraft: draft,
      trustedChanged: false,
    });
    expect(simpleIgnored.hasProfileChanges).toBe(false);

    // Geek mode catches permission change
    const geekChanged = computeHasProfileChanges({
      dmAgent: baseAgent,
      isSimple: false,
      nameInput: 'Alice',
      roleInput: 'PM',
      engineInput: 'claude',
      permInput: 'readonly',
      wsInput: '__general__',
      profileDraft: draft,
      trustedChanged: false,
    });
    expect(geekChanged.hasProfileChanges).toBe(true);
  });
});
