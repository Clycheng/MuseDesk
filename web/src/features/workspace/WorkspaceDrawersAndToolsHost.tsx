import { ChannelsModal } from '@/components/ChannelsModal';
import { DiffDrawer, SettingsDrawer } from '@/components/Drawers';
import { KeyboardShortcutsModal } from '@/components/KeyboardShortcutsModal';
import { LocalFilePreviewModal, LocalImageLightbox, LocalMediaDrawer } from '@/components/LocalMediaDrawer';
import { MemorySyncModal } from '@/components/MemorySyncModal';
import { SchedulesModal } from '@/components/SchedulesModal';
import { ShareEmployeeModal } from '@/components/ShareEmployeeModal';
import { isLegacyDefaultWelcomeText } from '@/features/chat/chatHelpers';
import { CommandPalette } from '@/features/sidebar/CommandPalette';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, Thread } from '@/types/musedesk';
import type { WorkspaceAttentionState } from './useWorkspaceAttentionEffects';
import type { WorkspaceChatActionsState } from './useWorkspaceChatActions';
import type { WorkspaceModalsAndNavState } from './useWorkspaceModalsAndNav';

export function resolveShareEmployeeGreeting(
  threads: Thread[],
  targetAgent: Agent | null | undefined,
): string {
  if (!targetAgent) return '';
  const dm = threads.find((th) => th.type === 'dm' && th.agentId === targetAgent.id);
  const first = dm?.messages.find((m) => m.from !== 'system' && m.from !== 'user');
  return !first || isLegacyDefaultWelcomeText(first.text) ? '' : first.text;
}

export interface WorkspaceDrawersAndToolsHostProps {
  nav: WorkspaceModalsAndNavState;
  attention: WorkspaceAttentionState;
  chat: WorkspaceChatActionsState;
  isNonOwner: boolean;
}

export function WorkspaceDrawersAndToolsHost({
  nav,
  attention,
  chat,
  isNonOwner,
}: WorkspaceDrawersAndToolsHostProps) {
  const {
    agents, threads, activeThreadId, skills, diff, wsStatus, workspaces, selectedWorkspaceId,
    localFS, localImageCache, localImageLoading, localImageViewer, localFileViewer,
    selectThread, switchAgentEngine, setAgentPermission, setAgentWorkspace, setAgentPlatformAdmin,
    updateAgentProfile, deleteAgent, setGroupRelayLimit, updateGroup, deleteGroup, clearThread,
    commitWorkspace, listLocalDir, uploadLocalFile, openLocalImage, closeLocalImage, openLocalFile,
    closeLocalFile, clearLocalImageCache,
  } = useWorkspaceStore();

  const { activeHost, activeThread } = nav;
  const shareGreeting = resolveShareEmployeeGreeting(threads, nav.shareTargetAgent);

  return (
    <>
      <SettingsDrawer
        open={nav.settingsOpen}
        onClose={() => { nav.setSettingsOpen(false); nav.setSettingsEditOnOpen(false); }}
        host={activeHost}
        thread={activeThread}
        agents={agents}
        threads={threads}
        workspaces={workspaces}
        skills={skills}
        initialEditProfile={nav.settingsEditOnOpen}
        uiMode={nav.uiMode}
        canDirectSendExample={nav.canDirectSendExample}
        exampleDisabledReason={nav.exampleDisabledReason}
        onRunExamplePrompt={chat.handleExamplePrompt}
        onSwitchEngine={switchAgentEngine}
        onSetPermission={setAgentPermission}
        onSetWorkspace={setAgentWorkspace}
        onUpdateProfile={updateAgentProfile}
        onSetPlatformAdmin={(aid, enabled) => setAgentPlatformAdmin(aid, enabled, nav.uiMode)}
        onClearThread={clearThread}
        onDeleteAgent={deleteAgent}
        onDeleteGroup={deleteGroup}
        onGotoThread={(tid) => selectThread(tid)}
        onUpdateGroup={updateGroup}
        onSetGroupRelayLimit={setGroupRelayLimit}
        onShareEmployee={(a) => nav.setShareTargetAgent(a)}
      />

      <ShareEmployeeModal
        open={Boolean(nav.shareTargetAgent)}
        onClose={() => nav.setShareTargetAgent(null)}
        agent={nav.shareTargetAgent}
        greeting={shareGreeting}
        officialSkills={skills}
      />

      <DiffDrawer
        open={nav.diffOpen}
        onClose={() => nav.setDiffOpen(false)}
        diff={diff}
        onCommit={() => activeThread && commitWorkspace(activeThread.id)}
      />

      <LocalMediaDrawer
        open={nav.mediaOpen}
        onClose={() => { nav.setMediaOpen(false); clearLocalImageCache(); }}
        hostName={activeHost?.name || 'Host'}
        workspacePath={activeThread?.workspace || ''}
        path={localFS.path}
        parentPath={localFS.parentPath}
        shortcuts={localFS.shortcuts}
        entries={localFS.entries}
        loading={localFS.loading}
        error={localFS.error}
        imageCache={localImageCache}
        imageLoading={localImageLoading}
        uiMode={nav.uiMode}
        isGitRepo={activeThread?.isGitRepo ?? localFS.isGitRepo}
        hostOnline={Boolean(activeHost?.status === 'online' && wsStatus === 'connected')}
        canCite={Boolean(activeThread)}
        hasTopOverlay={localFileViewer.open || localImageViewer.open}
        onCiteFile={chat.handleCiteFile}
        onUploadFile={(dirPath, file, onProgress) =>
          uploadLocalFile(dirPath, file, { workspacePath: activeThread?.workspace || '', onProgress })
        }
        onNavigate={(dir, hidden) => listLocalDir(dir || '', activeThread?.workspace || '', Boolean(hidden))}
        onOpenImage={(p, list) => openLocalImage(p, list)}
        onOpenFile={(p, meta) => openLocalFile(p, meta)}
      />

      <LocalFilePreviewModal
        viewer={localFileViewer}
        onClose={closeLocalFile}
        uiMode={nav.uiMode}
        canCite={Boolean(activeThread)}
        onCiteFile={chat.handleCiteFile}
        workspaceRoot={nav.topbarWorkspace?.rootPath || nav.activeWorkspace?.rootPath || activeThread?.workspace || ''}
        onOpenLocalFile={(p) => openLocalFile(p)}
      />

      <LocalImageLightbox
        open={localImageViewer.open}
        path={localImageViewer.path}
        list={localImageViewer.list}
        error={localImageViewer.error}
        imageCache={localImageCache}
        imageLoading={localImageLoading}
        uiMode={nav.uiMode}
        canCite={Boolean(activeThread)}
        onCiteFile={chat.handleCiteFile}
        onSelectPath={(nextPath) => openLocalImage(nextPath, localImageViewer.list)}
        onClose={closeLocalImage}
      />

      <ChannelsModal open={nav.channelsOpen && !isNonOwner} onClose={() => nav.setChannelsOpen(false)} threads={nav.hostThreads} agents={nav.hostAgents} />
      <SchedulesModal open={nav.schedulesOpen} onClose={() => nav.setSchedulesOpen(false)} threads={nav.hostThreads} agents={nav.hostAgents} />
      <MemorySyncModal open={nav.memorySyncOpen && !isNonOwner} onClose={() => nav.setMemorySyncOpen(false)} hostName={activeHost?.name} />

      <CommandPalette
        open={nav.cmdPaletteOpen}
        onOpenChange={nav.setCmdPaletteOpen}
        activeHost={activeHost}
        hostAgents={nav.hostAgents}
        hostThreads={nav.hostThreads}
        workspaces={workspaces}
        selectedWorkspaceId={selectedWorkspaceId}
        activeThreadId={activeThreadId}
        attentionByThreadId={attention.attentionSummary.byThreadId}
        onSelectThread={(tid) => {
          nav.setTalentStudioOpen(false);
          if (nav.isSimple && nav.simpleTab === 'team') nav.setSimpleTab('chats');
          selectThread(tid);
          nav.setSbOpen(false);
        }}
        onOpenShortcuts={() => nav.setShortcutsModal(true)}
      />

      <KeyboardShortcutsModal open={nav.shortcutsModal} onClose={() => nav.setShortcutsModal(false)} />
    </>
  );
}
