import { ArchiveModal } from '@/components/ArchiveModal';
import { ChannelsModal } from '@/components/ChannelsModal';
import { DocsDrawer } from '@/components/DocsDrawer';
import { DiffDrawer, SettingsDrawer } from '@/components/Drawers';
import { EnginesModal } from '@/components/EnginesModal';
import { LocalFilePreviewModal, LocalImageLightbox, LocalMediaDrawer } from '@/components/LocalMediaDrawer';
import { MemoryDrawer } from '@/components/MemoryDrawer';
import { MemorySyncModal } from '@/components/MemorySyncModal';
import { AccountModal, AddHostWizardModal, CreateAgentModal, CreateGroupModal, HostDetailModal, SkillsModal } from '@/components/Modals';
import { SchedulesModal } from '@/components/SchedulesModal';
import { ShareEmployeeModal } from '@/components/ShareEmployeeModal';
import { TalentStudio } from '@/components/TalentStudio';
import { isLegacyDefaultWelcomeText } from '@/features/chat/chatHelpers';
import { ImageLightbox } from '@/features/chat/ImageLightbox';
import { CommandPalette } from '@/features/sidebar/CommandPalette';
import { isNonOwnerHost } from '@/features/team/teamApi';
import type { UIMode } from '@/lib/uiMode';
import { AccessGateModal, WorkspaceOverlaySlot } from '@/plugins/edition';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { WorkspaceAttentionState } from './useWorkspaceAttentionEffects';
import type { WorkspaceChatActionsState } from './useWorkspaceChatActions';
import type { WorkspaceModalsAndNavState } from './useWorkspaceModalsAndNav';

export interface WorkspaceModalsHostProps {
  nav: WorkspaceModalsAndNavState;
  attention: WorkspaceAttentionState;
  chat: WorkspaceChatActionsState;
  onChangeUIMode: (nextMode: UIMode) => void;
}

export function WorkspaceModalsHost({ nav, attention, chat, onChangeUIMode }: WorkspaceModalsHostProps) {
  const {
    initialized, booted, user, hosts, agents, threads, activeThreadId, skills, diff, wsStatus,
    probingEngines, creatingAgent, creatingGroup, createGroupError, workspaces, selectedWorkspaceId,
    archiveStats, archiveSessions, archiveLoading, archivePreview, adoptingSessionId, sharedDocs,
    docReader, localFS, localImageCache, localImageLoading, localImageViewer, localFileViewer,
    hostDiagnosticsByHostId, hostMaintenanceByHostId, syncServer, setUser, logout, selectThread, flash, createAgent,
    switchAgentEngine, setAgentPermission, setAgentWorkspace, setAgentPlatformAdmin,
    updateAgentProfile, deleteAgent, createGroup, clearCreateGroupError, setGroupRelayLimit,
    requestHostDiagnostics, requestMaintenanceStatus, runMaintenanceDryRun, runMaintenanceClean,
    updateMaintenanceConfig, updateGroup, deleteGroup, clearThread, commitWorkspace, refreshQuotas,
    scanArchive, listArchive, previewSession, adoptSession, readDoc, clearDocReader, pinDoc,
    saveDoc, listLocalDir, uploadLocalFile, openLocalImage, closeLocalImage, openLocalFile,
    closeLocalFile, clearLocalImageCache, fetchThreadMemory, upsertMemoryItem, deleteMemoryItem,
    toggleMemoryLock, setMemoryItemStatus, triggerContextHandoff, setAutoHandoff, installSkill,
    toggleSkill, deleteSkill, deleteHost, triggerNodeUpgrade, startGenesis, confirmGenesis,
    cancelGenesis, setGenesisMinimized,
  } = useWorkspaceStore();

  const { activeHost, activeThread } = nav;
  const isNonOwner = isNonOwnerHost(activeHost);
  const shareGreeting = (() => {
    if (!nav.shareTargetAgent) return '';
    const dm = threads.find((th) => th.type === 'dm' && th.agentId === nav.shareTargetAgent!.id);
    const first = dm?.messages.find((m) => m.from !== 'system' && m.from !== 'user');
    return !first || isLegacyDefaultWelcomeText(first.text) ? '' : first.text;
  })();

  return (
    <>
      <ImageLightbox url={nav.lightboxUrl} onClose={() => nav.setLightboxUrl(null)} />

      {booted && !user && (
        <AccessGateModal
          defaultMode={initialized ? 'login' : 'register'}
          onSuccess={async (u) => {
            setUser(u);
            await syncServer();
            flash(`欢迎，${u.displayName || u.email}`);
          }}
        />
      )}

      <CreateAgentModal
        open={nav.agentModal}
        onClose={() => nav.setAgentModal(false)}
        host={activeHost}
        existingCount={nav.hostAgents.length}
        workspaces={workspaces}
        skills={skills}
        defaultWorkspacePath={nav.activeWorkspace?.rootPath || ''}
        wsStatus={wsStatus}
        probingEngines={probingEngines}
        creating={creatingAgent}
        uiMode={nav.uiMode}
        onSwitchToGeek={() => onChangeUIMode('geek')}
        onOpenTalentStudio={() => {
          nav.setAgentModal(false);
          if (activeHost) setGenesisMinimized(activeHost.id, false);
          nav.setTalentStudioOpen(true);
        }}
        onOpenEngines={isNonOwner ? undefined : () => nav.setEnginesModal(true)}
        onRefreshEngines={isNonOwner ? undefined : refreshQuotas}
        onCreate={(n, r, e, wsPath, profile) => createAgent(n, r, e, wsPath, profile)}
      />

      <TalentStudio
        variant="modal"
        open={nav.talentStudioOpen}
        host={activeHost}
        agents={nav.hostAgents}
        skills={skills}
        wsStatus={wsStatus}
        uiMode={nav.uiMode}
        defaultWorkspacePath={nav.activeWorkspace?.rootPath || ''}
        genesisSession={nav.activeGenesis}
        onClose={() => nav.setTalentStudioOpen(false)}
        onSwitchToGeek={() => { nav.setTalentStudioOpen(false); onChangeUIMode('geek'); }}
        onOpenManualCreate={() => { nav.setTalentStudioOpen(false); nav.setAgentModal(true); }}
        onOpenEngines={() => {
          if (!isNonOwner) nav.setEnginesModal(true);
        }}
        onOpenWizard={() => { nav.setTalentStudioOpen(false); nav.setWizardModal(true); }}
        onTriggerNodeUpgrade={activeHost && !isNonOwner ? () => triggerNodeUpgrade(activeHost.id) : undefined}
        canOnlineUpgrade={Boolean(!isNonOwner && nav.activeUpgradeTarget && wsStatus === 'connected')}
        onCreateCurated={(n, r, e, wsPath, profile, greeting) => createAgent(n, r, e, wsPath, profile, greeting)}
        onStartGenesis={(payload) => (activeHost ? startGenesis(activeHost.id, payload) : Promise.resolve(false))}
        onConfirmGenesis={(payload) => (activeHost ? confirmGenesis(activeHost.id, payload) : false)}
        onCancelGenesis={(gid) => activeHost && cancelGenesis(activeHost.id, gid)}
        onMinimizeGenesis={() => {
          if (activeHost) setGenesisMinimized(activeHost.id, true);
          nav.setTalentStudioOpen(false);
        }}
        onResumeGenesisView={() => activeHost && setGenesisMinimized(activeHost.id, false)}
      />

      <ArchiveModal
        open={nav.archiveModal && !isNonOwner}
        onClose={() => nav.setArchiveModal(false)}
        host={activeHost}
        workspaces={workspaces}
        stats={archiveStats}
        sessions={archiveSessions}
        loading={archiveLoading}
        preview={archivePreview}
        adoptingSessionId={adoptingSessionId}
        initialWorkspaceId={selectedWorkspaceId}
        onList={listArchive}
        onScan={scanArchive}
        onPreview={previewSession}
        onAdopt={adoptSession}
      />

      <DocsDrawer
        open={nav.docsOpen}
        onClose={() => nav.setDocsOpen(false)}
        workspaces={workspaces}
        activeWorkspaceId={nav.activeDocsWorkspaceId}
        docs={sharedDocs}
        reader={docReader}
        isNonOwner={isNonOwner}
        onRead={readDoc}
        onClearReader={clearDocReader}
        onPin={pinDoc}
        onSave={saveDoc}
        onOpenLocalFile={(p) => openLocalFile(p)}
      />

      <MemoryDrawer
        open={nav.showMemory}
        onClose={() => nav.setShowMemory(false)}
        threadId={activeThread?.id ?? null}
        threadName={nav.activeThreadTitle}
        workspaceName={nav.activeWorkspace?.name}
        memory={nav.activeMemory}
        handoffLoading={Boolean(nav.activeHandoffLoading)}
        onRefresh={() => activeThread && fetchThreadMemory(activeThread.id)}
        onUpsert={(p) => activeThread && upsertMemoryItem(activeThread.id, p)}
        onDelete={(id) => activeThread && deleteMemoryItem(activeThread.id, id)}
        onToggleLock={(id, locked) => activeThread && toggleMemoryLock(activeThread.id, id, locked)}
        onSetStatus={(id, status) => activeThread && setMemoryItemStatus(activeThread.id, id, status)}
        onHandoff={() => activeThread && triggerContextHandoff(activeThread.id)}
        onToggleAutoHandoff={(en) => activeThread && setAutoHandoff(activeThread.id, en)}
      />

      <CreateGroupModal
        open={nav.groupModal}
        onClose={() => { clearCreateGroupError(); nav.setGroupModal(false); }}
        agents={nav.hostAgents}
        host={activeHost}
        workspaceName={nav.activeWorkspace?.name}
        wsStatus={wsStatus}
        creating={creatingGroup}
        createError={createGroupError}
        onClearCreateError={clearCreateGroupError}
        uiMode={nav.uiMode}
        onOpenEngines={isNonOwner ? undefined : () => nav.setEnginesModal(true)}
        onOpenTalentStudio={() => nav.openHireFlow()}
        onCreate={(n, members, lead, workflow, autoHires) =>
          createGroup(n, members, lead, undefined, workflow, autoHires)
        }
      />

      <SkillsModal open={nav.skillsModal} onClose={() => nav.setSkillsModal(false)} skills={skills} uiMode={nav.uiMode} onInstall={installSkill} onToggle={toggleSkill} onDelete={deleteSkill} />
      <AddHostWizardModal open={nav.wizardModal} onClose={() => nav.setWizardModal(false)} existingHostIds={hosts.map((h) => h.id)} uiMode={nav.uiMode} onPaired={async (hostId) => { await syncServer(hostId); }} onCreateAgent={() => nav.openHireFlow()} />

      <HostDetailModal
        open={nav.hostModal && !isNonOwner}
        onClose={() => { nav.setHostModal(false); nav.setHostDetailFocus('default'); }}
        host={activeHost}
        agentCount={nav.hostAgents.length}
        enabledSkillCount={nav.enabledSkillsCount}
        uiMode={nav.uiMode}
        upgradeTarget={nav.activeUpgradeTarget}
        upgradeState={nav.activeUpgradeState}
        diagnosticsState={activeHost ? hostDiagnosticsByHostId[activeHost.id] : undefined}
        maintenanceState={activeHost ? hostMaintenanceByHostId[activeHost.id] : undefined}
        focusMaintenance={nav.hostDetailFocus === 'maintenance'}
        onTriggerUpgrade={activeHost ? () => triggerNodeUpgrade(activeHost.id) : undefined}
        onRequestDiagnostics={activeHost ? () => requestHostDiagnostics(activeHost.id) : undefined}
        onRequestMaintenanceStatus={activeHost ? () => requestMaintenanceStatus(activeHost.id) : undefined}
        onRunMaintenanceDryRun={activeHost ? (inc) => runMaintenanceDryRun(activeHost.id, inc) : undefined}
        onRunMaintenanceClean={activeHost ? () => runMaintenanceClean(activeHost.id) : undefined}
        onUpdateMaintenanceConfig={activeHost ? (p) => updateMaintenanceConfig(activeHost.id, p) : undefined}
        onAddHost={() => nav.setWizardModal(true)}
        onOpenEngines={() => nav.setEnginesModal(true)}
        onRemoveHost={deleteHost}
      />

      <EnginesModal open={nav.enginesModal && !isNonOwner} onClose={() => nav.setEnginesModal(false)} host={activeHost} agents={agents} wsStatus={wsStatus} onFlash={flash} />

      <AccountModal
        open={nav.accountModal}
        onClose={() => nav.setAccountModal(false)}
        user={user}
        hostCount={hosts.length}
        agentCount={agents.length}
        skillCount={nav.enabledSkillsCount}
        activeHost={activeHost}
        hasUpgradeAvailable={!isNonOwner && Boolean(nav.activeUpgradeTarget)}
        uiMode={nav.uiMode}
        onChangeUIMode={onChangeUIMode}
        onOpenHost={() => (activeHost && !isNonOwner ? nav.setHostModal(true) : nav.setWizardModal(true))}
        onOpenSkills={() => nav.setSkillsModal(true)}
        onLogout={logout}
      />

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
      />
      <WorkspaceOverlaySlot identity={user} onRefreshIdentity={async () => { await syncServer(); }} />
    </>
  );
}
