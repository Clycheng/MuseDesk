import { ChevronRight, Loader2, Sparkles } from 'lucide-react';
import { AgentAvatar } from '@/components/Avatar';
import { ModalShell } from '@/components/ModalShell';
import { CreateAgentEngineSection } from '@/features/agents/modals/CreateAgentEngineSection';
import { CreateAgentProfileSection } from '@/features/agents/modals/CreateAgentProfileSection';
import { CreateAgentRoleAndWorkspaceSection } from '@/features/agents/modals/CreateAgentRoleAndWorkspaceSection';
import { useCreateAgentForm, type CreateAgentModalProps } from '@/features/agents/modals/useCreateAgentForm';

export type { CreateAgentModalProps };

export function CreateAgentModal(props: CreateAgentModalProps) {
  const {
    open, onClose, host, skills = [], wsStatus = 'connected', probingEngines = false,
    creating = false, uiMode = 'geek', onSwitchToGeek, onOpenTalentStudio, onOpenEngines, onRefreshEngines,
  } = props;
  const f = useCreateAgentForm(props);

  return (
    <ModalShell open={open} wide onClose={creating ? () => {} : onClose}>
      <div className="flex flex-col items-center text-center">
        <AgentAvatar name={f.name.trim() || f.activeDefaultName || '?'} rawId={f.name.trim() || f.activeDefaultName || 'new-agent'} size={72} />
        <h2 className="mt-3 text-[21px] font-bold tracking-tight">
          {f.isSimple ? f.pick('雇佣 AI 员工', 'Hire AI Employee') : f.pick('创建 Agent', 'Create Agent')}
        </h2>
        <p className="mt-1 text-sm text-[var(--ink-2)]">
          {f.isSimple
            ? f.pick('雇佣一位长期记住分工与红线的 AI 员工，随时单聊派活或拉进群协作。', 'Hire an AI employee who remembers duties and rules, ready for direct chat or group collaboration.')
            : f.pick('一个 Agent 就是一个长期对话，随时可拉进群或切引擎。', 'Each Agent is a persistent conversation you can invite into groups or switch engines anytime.')}
        </p>
      </div>

      {!f.isSimple && onOpenTalentStudio && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/75 px-3.5 py-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 text-[var(--ink-2)]">
            <Sparkles size={13} className="shrink-0 text-[var(--accent)] dark:text-[#60a5fa]" />
            <span>{f.pick('想用精选员工或喂资料现场创生？', 'Want curated specialists or file-driven genesis?')}</span>
          </span>
          <button
            type="button"
            data-testid="open-talent-studio-from-geek"
            onClick={onOpenTalentStudio}
            className="inline-flex items-center gap-1 font-semibold text-[var(--accent)] hover:underline dark:text-[#60a5fa]"
          >
            <span>{f.pick('打开寻人桌面', 'Open Talent Studio')}</span>
            <ChevronRight size={13} />
          </button>
        </div>
      )}

      <div className="mt-5 space-y-4">
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">
            {f.isSimple ? f.pick('姓名', 'Name') : f.pick('名字', 'Name')}
          </label>
          <input
            value={f.name}
            onChange={(e) => {
              f.setName(e.target.value);
              f.setNameTouched(e.target.value.trim().length > 0);
            }}
            placeholder={
              f.activeDefaultName
                ? f.pick(`例如：${f.activeDefaultName}`, `e.g. ${f.activeDefaultName}`)
                : f.isSimple
                  ? f.pick('输入员工姓名', 'Enter employee name')
                  : f.pick('输入 Agent 名字', 'Enter Agent name')
            }
            className="h-11 w-full rounded-xl bg-[var(--fill-2)] px-3.5 text-[15px] outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
          />
        </div>

        <CreateAgentRoleAndWorkspaceSection
          langKey={f.langKey}
          isSimple={f.isSimple}
          isIsolatedTenant={f.isIsolatedTenant}
          presetKey={f.presetKey}
          officePresets={f.officePresets}
          engineeringPresets={f.engineeringPresets}
          realWorkspaces={f.realWorkspaces}
          workspacePath={f.workspacePath}
          onSelectPreset={f.handleSelectPreset}
          onChangeWorkspacePath={f.setWorkspacePath}
          pick={f.pick}
        />

        <CreateAgentProfileSection
          profile={f.profile}
          profileTouched={f.profileTouched}
          profileExpanded={f.profileExpanded}
          setProfileExpanded={f.setProfileExpanded}
          onChangeProfile={(next) => {
            f.setProfile(next);
            f.setProfileTouched(true);
          }}
          onResetPreset={() => {
            f.setProfile(f.presetSeed(f.activePreset.key));
            f.setProfileTouched(false);
          }}
          activeRoleLabel={f.activeRoleLabel}
          canResetPreset={f.profileTouched && f.activePreset.key !== 'custom'}
          skills={skills}
          uiMode={uiMode}
        />

        <CreateAgentEngineSection
          host={host}
          isSimple={f.isSimple}
          engine={f.engine}
          resolvedEngine={f.resolvedEngine}
          logged={f.logged}
          isConnecting={f.isConnecting}
          hostOnline={f.hostOnline}
          probingEngines={probingEngines}
          wsStatus={wsStatus}
          model={f.model}
          onChangeModel={f.setModel}
          onSelectEngine={(next) => {
            f.setEngine(next);
            f.setModel('');
            f.setEngineTouched(true);
          }}
          onSwitchToGeek={onSwitchToGeek}
          onOpenEngines={onOpenEngines}
          onRefreshEngines={onRefreshEngines}
        />
      </div>

      <div className="mt-6 flex gap-2.5">
        <button
          type="button"
          disabled={creating}
          onClick={onClose}
          className="h-10.5 flex-1 rounded-full bg-[var(--fill)] text-sm font-semibold transition hover:bg-[var(--fill-strong)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-45"
        >
          {f.pick('取消', 'Cancel')}
        </button>
        <button
          type="button"
          data-testid="create-agent-submit-btn"
          disabled={!f.canCreate}
          onClick={f.handleSubmit}
          className="inline-flex h-10.5 flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] text-sm font-semibold text-white shadow-[0_8px_18px_-8px_var(--accent)] transition focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none"
        >
          {(creating || f.isConnecting || probingEngines) && <Loader2 size={15} className="animate-spin" />}
          {f.buttonLabel}
        </button>
      </div>
    </ModalShell>
  );
}
