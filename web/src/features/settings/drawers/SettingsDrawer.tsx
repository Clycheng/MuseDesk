import { Check } from 'lucide-react';
import { AgentAvatar } from '@/components/Avatar';
import { DrawerShell } from '@/components/DrawerShell';
import { GroupDetailsPanel } from '@/features/group/drawers/GroupDetailsPanel';
import { AgentConfirmDialogs } from '@/features/settings/drawers/AgentConfirmDialogs';
import { AgentDrawerReadHeader } from '@/features/settings/drawers/AgentDrawerReadHeader';
import { AgentEditForm } from '@/features/settings/drawers/AgentEditForm';
import { AgentReadSections } from '@/features/settings/drawers/AgentReadView';
import {
  useSettingsDrawerDraft,
  type SettingsDrawerProps,
} from '@/features/settings/drawers/useSettingsDrawerDraft';
import { useT } from '@/lib/i18n';

export type { SettingsDrawerProps };

export function SettingsDrawer(props: SettingsDrawerProps) {
  const {
    open,
    onClose,
    host,
    thread,
    agents,
    threads,
    skills = [],
    uiMode = 'geek',
    canDirectSendExample = true,
    exampleDisabledReason = null,
    onRunExamplePrompt,
    onSetPermission,
    onSetWorkspace,
    onSetPlatformAdmin,
    onClearThread,
    onDeleteAgent,
    onDeleteGroup,
    onGotoThread,
    onUpdateGroup,
    onSetGroupRelayLimit,
    onShareEmployee,
  } = props;
  const { pick } = useT();
  const d = useSettingsDrawerDraft(props);

  if (!thread || !host) return null;

  const editFooter =
    d.isDm && d.dmAgent && d.editingProfile ? (
      <>
        <button
          type="button"
          onClick={d.resetProfileDraft}
          className="h-9.5 rounded-full bg-[var(--fill)] px-4 text-xs font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          {pick('取消', 'Cancel')}
        </button>
        <button
          type="button"
          disabled={!d.nameInput.trim() || !d.hasProfileChanges || !d.modelValid}
          onClick={d.handleSaveProfile}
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
        d.isDm
          ? d.isSimple
            ? pick('员工简历', 'Employee Profile')
            : pick('Agent 详情', 'Agent Details')
          : pick('群聊详情', 'Group Details')
      }
      footer={editFooter}
    >
      {d.isDm && d.dmAgent ? (
        <div className="space-y-4">
          <div className="flex flex-col items-center py-2 text-center">
            <AgentAvatar name={(d.editingProfile ? d.nameInput.trim() : '') || d.dmAgent.name} grad={d.dmAgent.grad} size={74} />
            {!d.editingProfile ? (
              <AgentDrawerReadHeader host={host} dmAgent={d.dmAgent} isSimple={d.isSimple} onEdit={() => d.enterProfileEdit(false)} />
            ) : (
              <AgentEditForm
                host={host}
                agents={agents}
                skills={skills}
                uiMode={uiMode}
                isSimple={d.isSimple}
                nameInput={d.nameInput}
                setNameInput={d.setNameInput}
                roleInput={d.roleInput}
                setRoleInput={d.setRoleInput}
                engineInput={d.engineInput}
                setEngineInput={d.setEngineInput}
                modelInput={d.modelInput}
                setModelInput={d.setModelInput}
                permInput={d.permInput}
                setPermInput={d.setPermInput}
                wsInput={d.wsInput}
                setWsInput={d.setWsInput}
                profileDraft={d.profileDraft}
                setProfileDraft={d.setProfileDraft}
                trustedDraft={d.trustedDraft}
                setTrustedDraft={d.setTrustedDraft}
                partnerSearch={d.partnerSearch}
                setPartnerSearch={d.setPartnerSearch}
                normalizedDraftTrusted={d.normalizedDraftTrusted}
                hostPartnerCandidates={d.hostPartnerCandidates}
                realWorkspaces={d.realWorkspaces}
                currentPerm={d.currentPerm}
                canSetPermission={Boolean(onSetPermission)}
                canSetWorkspace={Boolean(onSetWorkspace)}
                profileEditorAnchorRef={d.profileEditorAnchorRef}
                trustedPartnersAnchorRef={d.trustedPartnersAnchorRef}
              />
            )}
          </div>

          <AgentReadSections
            host={host}
            dmAgent={d.dmAgent}
            agents={agents}
            threads={threads}
            skills={skills}
            uiMode={uiMode}
            isSimple={d.isSimple}
            editingProfile={d.editingProfile}
            currentPerm={d.currentPerm}
            activeTrustedThreads={d.activeTrustedThreads}
            canDirectSendExample={canDirectSendExample}
            exampleDisabledReason={exampleDisabledReason}
            onClose={onClose}
            onEnterProfileEdit={d.enterProfileEdit}
            onRunExamplePrompt={onRunExamplePrompt}
            onSetPlatformAdmin={onSetPlatformAdmin}
            onRequestConfirmPlatformAdmin={() => d.setConfirmPlatformAdmin(true)}
            onShareEmployee={onShareEmployee}
            onGotoThread={onGotoThread}
            onRequestClear={() => d.setConfirmClear(true)}
            onRequestDelete={() => d.setConfirmDelete(true)}
            canClearThread={Boolean(onClearThread)}
            canDeleteAgent={Boolean(onDeleteAgent)}
          />

          <AgentConfirmDialogs
            thread={thread}
            dmAgent={d.dmAgent}
            agents={agents}
            isSimple={d.isSimple}
            confirmClear={d.confirmClear}
            setConfirmClear={d.setConfirmClear}
            confirmDelete={d.confirmDelete}
            setConfirmDelete={d.setConfirmDelete}
            confirmPlatformAdmin={d.confirmPlatformAdmin}
            setConfirmPlatformAdmin={d.setConfirmPlatformAdmin}
            onClearThread={onClearThread}
            onDeleteAgent={onDeleteAgent}
            onSetPlatformAdmin={onSetPlatformAdmin}
            onClose={onClose}
          />
        </div>
      ) : (
        <GroupDetailsPanel
          host={host}
          thread={thread}
          agents={agents}
          hostAgents={d.hostAgents}
          isSimple={d.isSimple}
          groupNameInput={d.groupNameInput}
          setGroupNameInput={d.setGroupNameInput}
          editingGroupName={d.editingGroupName}
          setEditingGroupName={d.setEditingGroupName}
          confirmClear={d.confirmClear}
          setConfirmClear={d.setConfirmClear}
          confirmDelete={d.confirmDelete}
          setConfirmDelete={d.setConfirmDelete}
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
