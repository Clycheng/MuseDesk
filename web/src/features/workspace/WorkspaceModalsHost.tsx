import { ArchiveModal } from '@/components/ArchiveModal';
import { DocsDrawer } from '@/components/DocsDrawer';
import { EnginesModal } from '@/components/EnginesModal';
import { MemoryDrawer } from '@/components/MemoryDrawer';
import { AccountModal, AddHostWizardModal, CreateAgentModal, CreateGroupModal, HostDetailModal, SkillsModal } from '@/components/Modals';
import { TalentStudio } from '@/components/TalentStudio';
import { ImageLightbox } from '@/features/chat/ImageLightbox';
import { isNonOwnerHost } from '@/features/team/teamApi';
import type { UIMode } from '@/lib/uiMode';
import { AccessGateModal, WorkspaceOverlaySlot } from '@/plugins/edition';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { WorkspaceAttentionState } from './useWorkspaceAttentionEffects';
import type { WorkspaceChatActionsState } from './useWorkspaceChatActions';
import type { WorkspaceModalsAndNavState } from './useWorkspaceModalsAndNav';
import { WorkspaceDrawersAndToolsHost } from './WorkspaceDrawersAndToolsHost';

export interface WorkspaceModalsHostProps {
  nav: WorkspaceModalsAndNavState;
  attention: WorkspaceAttentionState;
  chat: WorkspaceChatActionsState;
  onChangeUIMode: (nextMode: UIMode) => void;
}

export function WorkspaceModalsHost({ nav, attention, chat, onChangeUIMode }: WorkspaceModalsHostProps) {
  const s = useWorkspaceStore();
  const { activeHost, activeThread } = nav;
  const isNonOwner = isNonOwnerHost(activeHost);

  return (
    <>
      <ImageLightbox
        url={nav.lightboxUrl}
        urls={nav.lightboxUrls}
        activeIndex={nav.lightboxIndex}
        onSelectIndex={nav.selectLightboxIndex}
        onClose={() => nav.setLightboxUrl(null)}
      />

      {s.booted && !s.user && (
        <AccessGateModal
          defaultMode={s.initialized ? 'login' : 'register'}
          onSuccess={async (u) => {
            s.setUser(u);
            await s.syncServer();
            s.flash(`欢迎，${u.displayName || u.email}`);
          }}
        />
      )}

      <CreateAgentModal
        open={nav.agentModal}
        onClose={() => nav.setAgentModal(false)}
        host={activeHost}
        existingCount={nav.hostAgents.length}
        workspaces={s.workspaces}
        skills={s.skills}
        defaultWorkspacePath={nav.activeWorkspace?.rootPath || ''}
        wsStatus={s.wsStatus}
        probingEngines={s.probingEngines}
        creating={s.creatingAgent}
        uiMode={nav.uiMode}
        onSwitchToGeek={() => onChangeUIMode('geek')}
        onOpenTalentStudio={() => {
          nav.setAgentModal(false);
          if (activeHost) s.setGenesisMinimized(activeHost.id, false);
          nav.setTalentStudioOpen(true);
        }}
        onOpenEngines={isNonOwner ? undefined : () => nav.setEnginesModal(true)}
        onRefreshEngines={isNonOwner ? undefined : s.refreshQuotas}
        onCreate={(n, r, e, wsPath, profile, model) => s.createAgent(n, r, e, wsPath, profile, undefined, model)}
      />

      <TalentStudio
        variant="modal"
        open={nav.talentStudioOpen}
        host={activeHost}
        agents={nav.hostAgents}
        skills={s.skills}
        wsStatus={s.wsStatus}
        uiMode={nav.uiMode}
        defaultWorkspacePath={nav.activeWorkspace?.rootPath || ''}
        genesisSession={nav.activeGenesis}
        onClose={() => nav.setTalentStudioOpen(false)}
        onSwitchToGeek={() => { nav.setTalentStudioOpen(false); onChangeUIMode('geek'); }}
        onOpenManualCreate={() => { nav.setTalentStudioOpen(false); nav.setAgentModal(true); }}
        onOpenEngines={() => { if (!isNonOwner) nav.setEnginesModal(true); }}
        onOpenWizard={() => { nav.setTalentStudioOpen(false); nav.setWizardModal(true); }}
        onTriggerNodeUpgrade={activeHost && !isNonOwner ? () => s.triggerNodeUpgrade(activeHost.id) : undefined}
        canOnlineUpgrade={Boolean(!isNonOwner && nav.activeUpgradeTarget && s.wsStatus === 'connected')}
        onCreateCurated={(n, r, e, wsPath, profile, greeting) => s.createAgent(n, r, e, wsPath, profile, greeting)}
        onStartGenesis={(payload) => (activeHost ? s.startGenesis(activeHost.id, payload) : Promise.resolve(false))}
        onConfirmGenesis={(payload) => (activeHost ? s.confirmGenesis(activeHost.id, payload) : false)}
        onCancelGenesis={(gid) => activeHost && s.cancelGenesis(activeHost.id, gid)}
        onMinimizeGenesis={() => {
          if (activeHost) s.setGenesisMinimized(activeHost.id, true);
          nav.setTalentStudioOpen(false);
        }}
        onResumeGenesisView={() => activeHost && s.setGenesisMinimized(activeHost.id, false)}
      />

      <ArchiveModal
        open={nav.archiveModal && !isNonOwner}
        onClose={() => nav.setArchiveModal(false)}
        host={activeHost}
        workspaces={s.workspaces}
        stats={s.archiveStats}
        sessions={s.archiveSessions}
        loading={s.archiveLoading}
        preview={s.archivePreview}
        adoptingSessionId={s.adoptingSessionId}
        initialWorkspaceId={s.selectedWorkspaceId}
        onList={s.listArchive}
        onScan={s.scanArchive}
        onPreview={s.previewSession}
        onAdopt={s.adoptSession}
      />

      <DocsDrawer
        open={nav.docsOpen}
        onClose={() => nav.setDocsOpen(false)}
        workspaces={s.workspaces}
        activeWorkspaceId={nav.activeDocsWorkspaceId}
        docs={s.sharedDocs}
        reader={s.docReader}
        isNonOwner={isNonOwner}
        onRead={s.readDoc}
        onClearReader={s.clearDocReader}
        onPin={s.pinDoc}
        onSave={s.saveDoc}
        onOpenLocalFile={(p) => s.openLocalFile(p)}
      />

      <MemoryDrawer
        open={nav.showMemory}
        onClose={() => nav.setShowMemory(false)}
        threadId={activeThread?.id ?? null}
        threadName={nav.activeThreadTitle}
        workspaceName={nav.activeWorkspace?.name}
        memory={nav.activeMemory}
        handoffLoading={Boolean(nav.activeHandoffLoading)}
        onRefresh={() => activeThread && s.fetchThreadMemory(activeThread.id)}
        onUpsert={(p) => activeThread && s.upsertMemoryItem(activeThread.id, p)}
        onDelete={(id) => activeThread && s.deleteMemoryItem(activeThread.id, id)}
        onToggleLock={(id, locked) => activeThread && s.toggleMemoryLock(activeThread.id, id, locked)}
        onSetStatus={(id, status) => activeThread && s.setMemoryItemStatus(activeThread.id, id, status)}
        onHandoff={() => activeThread && s.triggerContextHandoff(activeThread.id)}
        onToggleAutoHandoff={(en) => activeThread && s.setAutoHandoff(activeThread.id, en)}
      />

      <CreateGroupModal
        open={nav.groupModal}
        onClose={() => { s.clearCreateGroupError(); nav.setGroupModal(false); }}
        agents={nav.hostAgents}
        host={activeHost}
        workspaceName={nav.activeWorkspace?.name}
        wsStatus={s.wsStatus}
        creating={s.creatingGroup}
        createError={s.createGroupError}
        onClearCreateError={s.clearCreateGroupError}
        uiMode={nav.uiMode}
        onOpenEngines={isNonOwner ? undefined : () => nav.setEnginesModal(true)}
        onOpenTalentStudio={() => nav.openHireFlow()}
        onCreate={(n, members, lead, workflow, autoHires) => s.createGroup(n, members, lead, undefined, workflow, autoHires)}
      />

      <SkillsModal open={nav.skillsModal} onClose={() => nav.setSkillsModal(false)} skills={s.skills} uiMode={nav.uiMode} onInstall={s.installSkill} onToggle={s.toggleSkill} onDelete={s.deleteSkill} />
      <AddHostWizardModal open={nav.wizardModal} onClose={() => nav.setWizardModal(false)} existingHostIds={s.hosts.map((h) => h.id)} uiMode={nav.uiMode} onPaired={async (hostId) => { await s.syncServer(hostId); }} onCreateAgent={() => nav.openHireFlow()} />

      <HostDetailModal
        open={nav.hostModal && !isNonOwner}
        onClose={() => { nav.setHostModal(false); nav.setHostDetailFocus('default'); }}
        host={activeHost}
        agentCount={nav.hostAgents.length}
        enabledSkillCount={nav.enabledSkillsCount}
        uiMode={nav.uiMode}
        upgradeTarget={nav.activeUpgradeTarget}
        upgradeState={nav.activeUpgradeState}
        diagnosticsState={activeHost ? s.hostDiagnosticsByHostId[activeHost.id] : undefined}
        maintenanceState={activeHost ? s.hostMaintenanceByHostId[activeHost.id] : undefined}
        focusMaintenance={nav.hostDetailFocus === 'maintenance'}
        onTriggerUpgrade={activeHost ? () => s.triggerNodeUpgrade(activeHost.id) : undefined}
        onRequestDiagnostics={activeHost ? () => s.requestHostDiagnostics(activeHost.id) : undefined}
        onRequestMaintenanceStatus={activeHost ? () => s.requestMaintenanceStatus(activeHost.id) : undefined}
        onRunMaintenanceDryRun={activeHost ? (inc) => s.runMaintenanceDryRun(activeHost.id, inc) : undefined}
        onRunMaintenanceClean={activeHost ? () => s.runMaintenanceClean(activeHost.id) : undefined}
        onUpdateMaintenanceConfig={activeHost ? (p) => s.updateMaintenanceConfig(activeHost.id, p) : undefined}
        onAddHost={() => nav.setWizardModal(true)}
        onOpenEngines={() => nav.setEnginesModal(true)}
        onRemoveHost={s.deleteHost}
      />

      <EnginesModal open={nav.enginesModal && !isNonOwner} onClose={() => nav.setEnginesModal(false)} host={activeHost} agents={s.agents} wsStatus={s.wsStatus} onFlash={s.flash} />
      <AccountModal open={nav.accountModal} onClose={() => nav.setAccountModal(false)} user={s.user} hostCount={s.hosts.length} agentCount={s.agents.length} skillCount={nav.enabledSkillsCount} activeHost={activeHost} hasUpgradeAvailable={!isNonOwner && Boolean(nav.activeUpgradeTarget)} uiMode={nav.uiMode} onChangeUIMode={onChangeUIMode} onOpenHost={() => (activeHost && !isNonOwner ? nav.setHostModal(true) : nav.setWizardModal(true))} onOpenSkills={() => nav.setSkillsModal(true)} onLogout={s.logout} />
      <WorkspaceDrawersAndToolsHost nav={nav} attention={attention} chat={chat} isNonOwner={isNonOwner} />
      <WorkspaceOverlaySlot identity={s.user} onRefreshIdentity={async () => { await s.syncServer(); }} />
    </>
  );
}
