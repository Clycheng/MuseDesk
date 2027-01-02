import { describe, expect, it } from 'vitest';
import type { Host, Thread, User } from '@/types/musedesk';
import {
  type ChatHeaderVisibilityInput,
  getCounterButtonWidthClass,
  resolveChatHeaderVisibility,
  resolveWorkspaceEngineOptions,
} from './chatHeaderActionsModel';

const SAMPLE_USER: User = { id: 'u1', email: 'owner@example.com', displayName: 'Owner' };
const SAMPLE_THREAD = { id: 't1', changes: 2 } as Thread;

function makeHost(overrides: Partial<Host> = {}): Host {
  return {
    id: 'h1', name: 'Mac Studio', kind: 'mac', os: 'darwin', arch: 'arm64', status: 'online',
    accessRole: 'owner',
    engines: {
      Claude: { logged: true, installed: true, account: 'local@mac', displayName: 'Claude Local' },
      Codex: { logged: true, installed: true, account: 'codex@mac' },
    },
    usage: {},
    engineCatalog: [
      { engine: 'claude', installed: true, loggedIn: true, kind: 'builtin_cli', displayName: 'Claude Local' },
      { engine: 'my_cli', installed: true, loggedIn: true, kind: 'plugin_cli', displayName: 'Local CLI' },
      { engine: 'ds_api', installed: true, loggedIn: true, kind: 'api_openai', displayName: 'DeepSeek API' },
      { engine: 'ant_api', installed: true, loggedIn: true, kind: 'api_anthropic' },
    ],
    ...overrides,
  };
}

function makeInput(overrides: Partial<ChatHeaderVisibilityInput> = {}): ChatHeaderVisibilityInput {
  return {
    user: SAMPLE_USER, activeHost: makeHost(), activeThread: SAMPLE_THREAD,
    activeGenesis: undefined, showGenesisFloatingPill: false, isSimple: false, showGitDiffEntry: true,
    ...overrides,
  };
}

describe('chatHeaderActionsModel', () => {
  it('hides host controls and shows demo link when unauthenticated or host is null', () => {
    const vis = resolveChatHeaderVisibility(makeInput({ user: null, activeHost: null, showGenesisFloatingPill: true }));
    expect(vis).toMatchObject({
      showDemoLink: true, showNotificationBell: false, showWorkspaceIsolationBar: false,
      showDocsButton: false, showOverflowMenu: false, showLanguageSwitcher: true, languageWrapperClass: 'shrink-0',
    });
    expect(resolveWorkspaceEngineOptions(null)).toEqual([]);
  });

  it('enables full owner controls and exposes all host engines', () => {
    const ownerHost = makeHost();
    const vis = resolveChatHeaderVisibility(makeInput({ activeHost: ownerHost }));
    expect(vis).toMatchObject({
      isSharedMember: false, isNonOwner: false, isIsolatedTenant: false,
      showNotificationBell: true, showLowDiskAlert: true, showDemoLink: false,
      showWorkspaceIsolationBar: true, showTeamCenter: false, showWorkspaceTools: true,
      showContextHealth: true, showFilesButton: true, showDocsButton: true,
      showDiffButton: true, showOverflowMenu: true, showLanguageSwitcher: false, languageWrapperClass: 'hidden',
    });
    expect(resolveWorkspaceEngineOptions(ownerHost)).toEqual([
      { id: 'Claude', label: 'Claude Local' },
      { id: 'Codex', label: 'Codex' },
    ]);
  });

  it('restricts shared-scope member controls while keeping docs and overflow menu', () => {
    const sharedHost = makeHost({ accessRole: 'member', accessMode: 'shared_scope' });
    const vis = resolveChatHeaderVisibility(makeInput({ activeHost: sharedHost }));
    expect(vis).toMatchObject({
      isSharedMember: true, isNonOwner: true, isIsolatedTenant: false,
      showNotificationBell: true, showLowDiskAlert: false, showWorkspaceIsolationBar: false,
      showTeamCenter: false, showWorkspaceTools: false, showContextHealth: false,
      showFilesButton: false, showDocsButton: true, showDiffButton: false, showOverflowMenu: true,
    });
  });

  it('exposes only custom API engines to isolated tenants and hides owner-only controls', () => {
    const tenantHost = makeHost({ accessRole: 'member', accessMode: 'isolated_tenant' });
    const vis = resolveChatHeaderVisibility(makeInput({ activeHost: tenantHost }));
    expect(vis).toMatchObject({
      isSharedMember: false, isNonOwner: true, isIsolatedTenant: true,
      showLowDiskAlert: false, showTeamCenter: false, showDiffButton: false,
      showWorkspaceIsolationBar: true, showWorkspaceTools: true, showFilesButton: true, showDocsButton: true,
    });
    expect(resolveWorkspaceEngineOptions(tenantHost)).toEqual([
      { id: 'ds_api', label: 'DeepSeek API' },
      { id: 'ant_api', label: 'ant_api' },
    ]);
  });

  it('hides context health pill in simple mode and switches counter button width classes', () => {
    const vis = resolveChatHeaderVisibility(makeInput({ isSimple: true, showGitDiffEntry: false }));
    expect(vis.showContextHealth).toBe(false);
    expect(vis.showDiffButton).toBe(false);
    expect(getCounterButtonWidthClass(0)).toBe('w-8 px-0 xl:w-auto xl:px-2.5');
    expect(getCounterButtonWidthClass(3)).toBe('px-2 xl:px-2.5');
  });
});
