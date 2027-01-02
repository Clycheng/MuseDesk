import { isIsolatedTenantHost, isNonOwnerHost, isSharedScopeMemberHost } from '@/features/team/teamApi';
import { getCustomApiEngines } from '@/lib/constants';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import type { Host, Thread, User } from '@/types/musedesk';

export interface WorkspaceEngineOption {
  id: string;
  label: string;
}

export interface ChatHeaderVisibilityInput {
  user: User | null;
  activeHost: Host | null;
  activeThread: Thread | null;
  activeGenesis: GenesisSessionView | undefined;
  showGenesisFloatingPill: boolean;
  isSimple: boolean;
  showGitDiffEntry: boolean;
}

export interface ChatHeaderVisibility {
  isSharedMember: boolean;
  isNonOwner: boolean;
  isIsolatedTenant: boolean;
  showNotificationBell: boolean;
  showLowDiskAlert: boolean;
  showGenesisPill: boolean;
  showDemoLink: boolean;
  showWorkspaceIsolationBar: boolean;
  showTeamCenter: boolean;
  showWorkspaceTools: boolean;
  showContextHealth: boolean;
  showFilesButton: boolean;
  showDocsButton: boolean;
  showDiffButton: boolean;
  showOverflowMenu: boolean;
  showLanguageSwitcher: boolean;
  languageWrapperClass: string;
}

export function resolveWorkspaceEngineOptions(activeHost: Host | null): WorkspaceEngineOption[] {
  if (!activeHost) return [];
  if (isIsolatedTenantHost(activeHost)) {
    return getCustomApiEngines(activeHost).map((ce) => ({
      id: ce.engine,
      label: ce.displayName || ce.engine,
    }));
  }
  return Object.entries(activeHost.engines).map(([id, engine]) => ({
    id,
    label: engine.displayName || id,
  }));
}

export function resolveChatHeaderVisibility(input: ChatHeaderVisibilityInput): ChatHeaderVisibility {
  const { user, activeHost, activeThread, activeGenesis, showGenesisFloatingPill, isSimple, showGitDiffEntry } = input;
  const isSharedMember = isSharedScopeMemberHost(activeHost);
  const isNonOwner = isNonOwnerHost(activeHost);
  const isIsolatedTenant = isIsolatedTenantHost(activeHost);
  const hasHost = Boolean(activeHost);

  return {
    isSharedMember,
    isNonOwner,
    isIsolatedTenant,
    showNotificationBell: Boolean(user && activeHost),
    showLowDiskAlert: Boolean(user && activeHost && !isNonOwner),
    showGenesisPill: Boolean(showGenesisFloatingPill && activeGenesis && activeHost),
    showDemoLink: !user || !activeHost,
    showWorkspaceIsolationBar: hasHost && !isSharedMember,
    showTeamCenter: false,
    showWorkspaceTools: hasHost && !isSharedMember,
    showContextHealth: Boolean(!isSimple && activeHost && !isSharedMember && activeThread),
    showFilesButton: hasHost && !isSharedMember,
    showDocsButton: hasHost,
    showDiffButton: Boolean(showGitDiffEntry && !isNonOwner && activeThread),
    showOverflowMenu: hasHost,
    showLanguageSwitcher: !hasHost,
    languageWrapperClass: hasHost ? 'hidden' : 'shrink-0',
  };
}

export function getCounterButtonWidthClass(count: number): string {
  return count > 0 ? 'px-2 xl:px-2.5' : 'w-8 px-0 xl:w-auto xl:px-2.5';
}
