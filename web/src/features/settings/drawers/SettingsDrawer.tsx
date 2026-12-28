import { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { normalizeAgentProfile } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { AgentAvatar } from '@/components/Avatar';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DrawerShell } from '@/components/DrawerShell';
import { AgentDrawerReadHeader } from '@/features/settings/drawers/AgentDrawerReadHeader';
import { AgentEditForm } from '@/features/settings/drawers/AgentEditForm';
import { AgentReadSections } from '@/features/settings/drawers/AgentReadView';
import { PlatformAdminConfirmDialog } from '@/features/settings/drawers/PlatformAdminConfirmDialog';
import { cloneDraftProfile, computeHasProfileChanges, computeTrustedRelayState, filterRealWorkspaces, isGeneralWorkspacePath } from '@/features/settings/drawers/settingsDrawerHelpers';
import { GroupDetailsPanel } from '@/features/group/drawers/GroupDetailsPanel';
import type { Agent, AgentProfile, EngineKey, Host, Skill, Thread, WorkspaceInfo } from '@/types/musedesk';

export function SettingsDrawer({
  open,
  onClose,
  host,
  thread,
  agents,
  threads,
  workspaces = [],
  skills = [],
  initialEditProfile = false,
  uiMode = 'geek',
  canDirectSendExample = true,
  exampleDisabledReason = null,
  onRunExamplePrompt,
  onSwitchEngine,
  onSetPermission,
  onSetWorkspace,
  onUpdateProfile,
  onSetPlatformAdmin,
  onClearThread,
  onDeleteAgent,
  onDeleteGroup,
  onGotoThread,
  onUpdateGroup,
  onSetGroupRelayLimit,
  onShareEmployee,
}: {
  open: boolean;
  onClose: () => void;
  host: Host | null;
  thread: Thread | null;
  agents: Agent[];
  threads: Thread[];
  workspaces?: WorkspaceInfo[];
  skills?: Skill[];
  initialEditProfile?: boolean;
  uiMode?: UIMode;
  canDirectSendExample?: boolean;
  exampleDisabledReason?: 'offline' | 'busy' | null;
  onRunExamplePrompt?: (prompt: string, mode: 'send' | 'fill') => void;
  onSwitchEngine: (threadId: string, agentId: string, engine: EngineKey) => void;
  onSetPermission?: (agentId: string, mode: 'auto' | 'ask' | 'readonly') => void;
  onSetWorkspace?: (agentId: string, workspacePath: string) => void;
  onUpdateProfile?: (
    agentId: string,
    name: string,
    role: string,
    profile?: AgentProfile | null,
    includeProfile?: boolean,
    trustedRelayTargets?: string[],
    includeTrustedRelayTargets?: boolean,
  ) => void;
  onSetPlatformAdmin?: (agentId: string, enabled: boolean) => void;
  onClearThread?: (threadId: string) => void;
  onDeleteAgent?: (agentId: string) => void;
  onDeleteGroup?: (threadId: string) => void;
  onGotoThread: (threadId: string) => void;
  onUpdateGroup: (threadId: string, action: 'add' | 'remove' | 'setLead' | 'rename', agentRawId: string) => void;
  onSetGroupRelayLimit?: (threadId: string, maxTurns: 8 | 15 | 30 | -1) => void;
  onShareEmployee?: (agent: Agent) => void;
}) {
  const isDm = thread?.type === 'dm';
  const isSimple = uiMode === 'simple';
  const { pick } = useT();
  const dmAgent = isDm && thread ? agents.find((a) => a.id === thread.agentId) : undefined;

  const [wsInput, setWsInput] = useState(dmAgent?.workspace || '');
  const [nameInput, setNameInput] = useState(dmAgent?.name || '');
  const [roleInput, setRoleInput] = useState(dmAgent?.role || '');
  const [engineInput, setEngineInput] = useState<EngineKey>(dmAgent?.engine || 'Antigravity');
  const [permInput, setPermInput] = useState<'auto' | 'ask' | 'readonly'>(dmAgent?.permissionMode ?? 'auto');
  const [profileDraft, setProfileDraft] = useState<AgentProfile>(() => cloneDraftProfile(dmAgent?.profile));
  const [trustedDraft, setTrustedDraft] = useState<string[]>(() => [...(dmAgent?.trustedRelayTargets ?? [])]);
  const [partnerSearch, setPartnerSearch] = useState('');
  const [editingProfile, setEditingProfile] = useState(false);
  const [groupNameInput, setGroupNameInput] = useState(thread?.name || '');
  const [editingGroupName, setEditingGroupName] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmPlatformAdmin, setConfirmPlatformAdmin] = useState(false);
  const profileEditorAnchorRef = useRef<HTMLDivElement>(null);
  const trustedPartnersAnchorRef = useRef<HTMLDivElement>(null);
  const initSessionKeyRef = useRef<string | null>(null);

  const syncDraftFromAgent = (agent: Agent) => {
    setWsInput(agent.workspace);
    setNameInput(agent.name);
    setRoleInput(agent.role);
    setEngineInput(agent.engine);
    setPermInput(agent.permissionMode ?? 'auto');
    setProfileDraft(cloneDraftProfile(agent.profile));
    setTrustedDraft([...(agent.trustedRelayTargets ?? [])]);
    setPartnerSearch('');
  };

  useEffect(() => {
    if (!open) {
      initSessionKeyRef.current = null;
      return;
    }
    const sessionKey = `${thread?.id ?? ''}:${dmAgent?.id ?? ''}`;
    if (initSessionKeyRef.current === sessionKey) {
      return;
    }
    initSessionKeyRef.current = sessionKey;
    setConfirmClear(false);
    setConfirmDelete(false);
    setConfirmPlatformAdmin(false);
    if (dmAgent) {
      syncDraftFromAgent(dmAgent);
      const startEditing = Boolean(initialEditProfile);
      setEditingProfile(startEditing);
      if (startEditing) {
        const timer = window.setTimeout(() => {
          profileEditorAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 60);
        return () => window.clearTimeout(timer);
      }
    } else if (thread && !isDm) {
      setGroupNameInput(thread.name);
      setEditingGroupName(false);
    }
  }, [open, thread?.id, dmAgent?.id, isDm, initialEditProfile]);

  useEffect(() => {
    if (!confirmPlatformAdmin) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setConfirmPlatformAdmin(false);
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [confirmPlatformAdmin]);

  if (!thread || !host) return null;

  const hostAgents = agents.filter((a) => a.hostId === host.id);
  const hostPartnerCandidates = threads.filter((t) => t.hostId === host.id && t.id !== thread.id);
  const { normalizedDraftTrusted, hasStaleSavedTrusted, trustedChanged, activeTrustedThreads } =
    computeTrustedRelayState(dmAgent, trustedDraft, hostPartnerCandidates);
  const realWorkspaces = filterRealWorkspaces(workspaces);
  const currentPerm = dmAgent?.permissionMode ?? 'auto';
  const { profileChanged, hasProfileChanges } = computeHasProfileChanges({
    dmAgent,
    isSimple,
    nameInput,
    roleInput,
    engineInput,
    permInput,
    wsInput,
    profileDraft,
    trustedChanged,
  });

  const resetProfileDraft = () => {
    if (!dmAgent) return;
    syncDraftFromAgent(dmAgent);
    setEditingProfile(false);
  };

  const enterProfileEdit = (scrollTarget: false | 'profile' | 'partners' = false) => {
    if (dmAgent) syncDraftFromAgent(dmAgent);
    setEditingProfile(true);
    if (scrollTarget === 'profile') {
      window.setTimeout(() => profileEditorAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    } else if (scrollTarget === 'partners') {
      window.setTimeout(() => trustedPartnersAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    }
  };

  const handleSaveProfile = () => {
    if (!dmAgent || !nameInput.trim() || !hasProfileChanges) return;
    const shouldPersistTrusted = trustedChanged || hasStaleSavedTrusted;
    if (nameInput.trim() !== dmAgent.name || roleInput.trim() !== dmAgent.role || profileChanged || trustedChanged) {
      onUpdateProfile?.(
        dmAgent.id,
        nameInput.trim(),
        roleInput.trim() || dmAgent.role,
        profileChanged ? (normalizeAgentProfile(profileDraft) ?? null) : undefined,
        profileChanged,
        shouldPersistTrusted ? normalizedDraftTrusted : undefined,
        shouldPersistTrusted,
      );
    }
    if (!isSimple) {
      if (engineInput !== dmAgent.engine) onSwitchEngine(thread.id, dmAgent.id, engineInput);
      if (onSetPermission && permInput !== currentPerm) onSetPermission(dmAgent.id, permInput);
      const nextWs = wsInput.trim() || '__general__';
      if (onSetWorkspace && nextWs !== dmAgent.workspace && !(nextWs === '__general__' && isGeneralWorkspacePath(dmAgent.workspace))) {
        onSetWorkspace(dmAgent.id, nextWs);
      }
    }
    setEditingProfile(false);
  };

  const editFooter =
    isDm && dmAgent && editingProfile ? (
      <>
        <button
          type="button"
          onClick={resetProfileDraft}
          className="h-9.5 rounded-full bg-[var(--fill)] px-4 text-xs font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          {pick('取消', 'Cancel')}
        </button>
        <button
          type="button"
          disabled={!nameInput.trim() || !hasProfileChanges}
          onClick={handleSaveProfile}
          className="inline-flex h-9.5 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4.5 text-xs font-semibold text-white transition focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-40"
        >
          <Check size={13} strokeWidth={2.8} />
          {pick('保存修改', 'Save Changes')}
        </button>
      </>
    ) : undefined;

  return (
    <DrawerShell
      open={open}
      onClose={onClose}
      title={
        isDm
          ? isSimple
            ? pick('员工简历', 'Employee Profile')
            : pick('Agent 详情', 'Agent Details')
          : pick('群聊详情', 'Group Details')
      }
      footer={editFooter}
    >
      {isDm && dmAgent ? (
        <div className="space-y-4">
          <div className="flex flex-col items-center py-2 text-center">
            <AgentAvatar name={(editingProfile ? nameInput.trim() : '') || dmAgent.name} grad={dmAgent.grad} size={74} />
            {!editingProfile ? (
              <AgentDrawerReadHeader
                host={host}
                dmAgent={dmAgent}
                isSimple={isSimple}
                onEdit={() => enterProfileEdit(false)}
              />
            ) : (
              <AgentEditForm
                host={host}
                agents={agents}
                skills={skills}
                uiMode={uiMode}
                isSimple={isSimple}
                nameInput={nameInput}
                setNameInput={setNameInput}
                roleInput={roleInput}
                setRoleInput={setRoleInput}
                engineInput={engineInput}
                setEngineInput={setEngineInput}
                permInput={permInput}
                setPermInput={setPermInput}
                wsInput={wsInput}
                setWsInput={setWsInput}
                profileDraft={profileDraft}
                setProfileDraft={setProfileDraft}
                trustedDraft={trustedDraft}
                setTrustedDraft={setTrustedDraft}
                partnerSearch={partnerSearch}
                setPartnerSearch={setPartnerSearch}
                normalizedDraftTrusted={normalizedDraftTrusted}
                hostPartnerCandidates={hostPartnerCandidates}
                realWorkspaces={realWorkspaces}
                currentPerm={currentPerm}
                canSetPermission={Boolean(onSetPermission)}
                canSetWorkspace={Boolean(onSetWorkspace)}
                profileEditorAnchorRef={profileEditorAnchorRef}
                trustedPartnersAnchorRef={trustedPartnersAnchorRef}
              />
            )}
          </div>

          <AgentReadSections
            host={host}
            dmAgent={dmAgent}
            agents={agents}
            threads={threads}
            skills={skills}
            uiMode={uiMode}
            isSimple={isSimple}
            editingProfile={editingProfile}
            currentPerm={currentPerm}
            activeTrustedThreads={activeTrustedThreads}
            canDirectSendExample={canDirectSendExample}
            exampleDisabledReason={exampleDisabledReason}
            onClose={onClose}
            onEnterProfileEdit={enterProfileEdit}
            onRunExamplePrompt={onRunExamplePrompt}
            onSetPlatformAdmin={onSetPlatformAdmin}
            onRequestConfirmPlatformAdmin={() => setConfirmPlatformAdmin(true)}
            onShareEmployee={onShareEmployee}
            onGotoThread={onGotoThread}
            onRequestClear={() => setConfirmClear(true)}
            onRequestDelete={() => setConfirmDelete(true)}
            canClearThread={Boolean(onClearThread)}
            canDeleteAgent={Boolean(onDeleteAgent)}
          />

          <ConfirmDialog
            open={confirmClear}
            tone="warning"
            title={pick('确认清空当前对话？', 'Clear this conversation?')}
            description={
              isSimple
                ? pick('会清空这段对话重新开始，员工简历和你的本地文件不受影响。', 'Clears this conversation to start fresh; employee profile and local files stay untouched.')
                : pick('会清空这段对话重新开始，Agent 设置和本地代码都不会受影响。', 'Clears this conversation to start fresh; your Agent settings and local code stay intact.')
            }
            confirmLabel={pick('确认清空', 'Clear')}
            onCancel={() => setConfirmClear(false)}
            onConfirm={() => {
              onClearThread?.(thread.id);
              setConfirmClear(false);
              onClose();
            }}
          />

          <ConfirmDialog
            open={confirmDelete}
            tone="danger"
            title={
              isSimple
                ? pick(`确认移除「${dmAgent.name}」？`, `Remove "${dmAgent.name}"?`)
                : pick(`确认删除「${dmAgent.name}」？`, `Delete "${dmAgent.name}"?`)
            }
            description={
              isSimple
                ? pick('仅移除这位员工和单聊记录，你的本地文件不受影响。', 'Removes only this employee and chat. Your local files stay untouched.')
                : pick('只移除这个联系人和单聊记录，不会删除本地代码仓库和原终端的历史记录。', 'Removes only this Agent contact and thread. Your local code and terminal history stay intact.')
            }
            confirmLabel={isSimple ? pick('确认移除', 'Remove') : pick('确认删除', 'Delete')}
            onCancel={() => setConfirmDelete(false)}
            onConfirm={() => {
              onDeleteAgent?.(dmAgent.id);
              setConfirmDelete(false);
              onClose();
            }}
          />

          <PlatformAdminConfirmDialog
            open={confirmPlatformAdmin}
            dmAgent={dmAgent}
            existingAdmin={agents.find((a) => a.hostId === dmAgent.hostId && a.id !== dmAgent.id && a.isPlatformAdmin)}
            isSimple={isSimple}
            onClose={() => setConfirmPlatformAdmin(false)}
            onConfirm={() => {
              onSetPlatformAdmin?.(dmAgent.id, true);
              setConfirmPlatformAdmin(false);
            }}
          />
        </div>
      ) : (
        <GroupDetailsPanel
          host={host}
          thread={thread}
          agents={agents}
          hostAgents={hostAgents}
          isSimple={isSimple}
          groupNameInput={groupNameInput}
          setGroupNameInput={setGroupNameInput}
          editingGroupName={editingGroupName}
          setEditingGroupName={setEditingGroupName}
          confirmClear={confirmClear}
          setConfirmClear={setConfirmClear}
          confirmDelete={confirmDelete}
          setConfirmDelete={setConfirmDelete}
          onClose={onClose}
          onUpdateGroup={onUpdateGroup}
          onSetGroupRelayLimit={onSetGroupRelayLimit}
          onClearThread={onClearThread}
          onDeleteGroup={onDeleteGroup}
        />
      )}
    </DrawerShell>
  );
}
