import { useState } from 'react';
import { History, Loader2, Plug, Sparkles, UserPlus } from 'lucide-react';
import { getFirstReadyEngine } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import type { WsConnectionStatus } from '@/lib/ws';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import { TalentStudio } from '@/components/TalentStudio';
import { FirstSquadAhaCard } from '@/features/chat/FirstSquadAhaCard';
import { HostEngineStatusPills } from '@/features/chat/OfflineHostState';
import { ZeroEngineQuickSetupCard } from '@/features/chat/ZeroEngineQuickSetupCard';
import { shouldShowStarterTeamWizard, StarterTeamWizard } from '@/features/onboarding/StarterTeamWizard';
import type {
  Agent,
  AgentProfile,
  ArchiveStats,
  EngineKey,
  GenesisBasePresetInput,
  GenesisMode,
  GroupWorkflowCreateInput,
  Host,
  Skill,
  WorkflowAutoHirePreset,
  WorkspaceInfo,
} from '@/types/musedesk';
import type { GenesisPendingFile } from '@/lib/genesisDraft';

export { EmptyDmWelcomeView } from '@/features/chat/EmptyDmWelcomeView';
export { OfflineHostState } from '@/features/chat/OfflineHostState';

export function OnlineEmptyHostState(props: {
  activeHost: Host;
  hostAgents: Agent[];
  totalHostGroups?: number;
  creatingGroup?: boolean;
  createGroupError?: string | null;
  skills: Skill[];
  wsStatus: WsConnectionStatus;
  probingEngines: boolean;
  uiMode: UIMode;
  isSimple: boolean;
  activeWorkspace: WorkspaceInfo | null;
  activeGenesis: GenesisSessionView | undefined;
  archiveStats: ArchiveStats;
  canOnlineUpgrade: boolean;
  onSwitchToGeek: () => void;
  onOpenManualCreate: () => void;
  onOpenEngines: () => void;
  onOpenWizard: () => void;
  onOpenSkills: () => void;
  onOpenArchive: () => void;
  onOpenDocs: () => void;
  onTriggerNodeUpgrade: () => void;
  onCreateGroup?: (name: string, memberRawIds: string[], leadRawId: string, workspacePath?: string, workflow?: GroupWorkflowCreateInput, autoHirePresets?: WorkflowAutoHirePreset[]) => boolean;
  onClearCreateGroupError?: () => void;
  onCreateCurated: (n: string, r: string, e: EngineKey, wsPath?: string, profile?: AgentProfile, greeting?: string) => boolean;
  onStartGenesis: (payload: { mode: GenesisMode; prompt: string; engine?: EngineKey; locale: string; basePreset?: GenesisBasePresetInput; files?: GenesisPendingFile[] }) => Promise<boolean>;
  onConfirmGenesis: (payload: { genesisId: string; name: string; role: string; engine?: EngineKey; workspacePath?: string; greeting?: string; profile: AgentProfile; includeCustomSkill?: boolean }) => boolean;
  onCancelGenesis: (gid?: string) => void;
  onMinimizeGenesis: () => void;
  onResumeGenesisView: () => void;
}) {
  const {
    activeHost, hostAgents, totalHostGroups = 0, creatingGroup = false, createGroupError = null,
    skills, wsStatus, probingEngines, uiMode, isSimple, activeWorkspace, activeGenesis, archiveStats, canOnlineUpgrade,
    onSwitchToGeek, onOpenManualCreate, onOpenEngines, onOpenWizard, onOpenSkills, onOpenArchive, onOpenDocs,
    onTriggerNodeUpgrade, onCreateGroup, onClearCreateGroupError, onCreateCurated, onStartGenesis, onConfirmGenesis,
    onCancelGenesis, onMinimizeGenesis, onResumeGenesisView,
  } = props;
  const { pick } = useT();
  const [wizardMode, setWizardMode] = useState<'aha' | 'starter' | 'manual'>('aha');
  const hasReadyEngine = getFirstReadyEngine(activeHost) !== null;
  const hostConnectedReady = activeHost.status === 'online' && wsStatus === 'connected' && !probingEngines;
  const showZeroEngineQuickSetup = hostConnectedReady && !hasReadyEngine;

  const canUseStarterWizard =
    Boolean(onCreateGroup) &&
    shouldShowStarterTeamWizard({
      hostStatus: activeHost.status, wsStatus, probingEngines,
      totalHostAgents: hostAgents.length, totalHostGroups, skipped: false,
    });

  if (showZeroEngineQuickSetup) {
    return (
      <div className="mx-auto flex w-full max-w-[640px] flex-col items-center gap-4 pt-8 text-center">
        <ZeroEngineQuickSetupCard hostOnline={wsStatus === 'connected'} onOpenEngines={onOpenEngines} />
        <HostEngineStatusPills activeHost={activeHost} probingEngines={probingEngines} showDetailedOfflineStatus />
      </div>
    );
  }

  if (canUseStarterWizard && hasReadyEngine && wizardMode === 'aha' && onCreateGroup) {
    return (
      <div className="mx-auto flex w-full max-w-[640px] flex-col items-center gap-4 pt-8 text-center">
        <FirstSquadAhaCard
          activeHost={activeHost} activeWorkspace={activeWorkspace} creatingGroup={creatingGroup}
          createGroupError={createGroupError} onCreateGroup={onCreateGroup}
          onClearCreateGroupError={onClearCreateGroupError}
          onSwitchToStarterWizard={() => setWizardMode('starter')}
          onSkipToManual={() => setWizardMode('manual')}
        />
        <HostEngineStatusPills activeHost={activeHost} probingEngines={probingEngines} showDetailedOfflineStatus />
      </div>
    );
  }

  if (canUseStarterWizard && wizardMode === 'starter' && onCreateGroup) {
    return (
      <StarterTeamWizard
        activeHost={activeHost} hostAgents={hostAgents} activeWorkspace={activeWorkspace}
        archiveStats={archiveStats} creatingGroup={creatingGroup} createGroupError={createGroupError}
        onCreateGroup={onCreateGroup} onClearCreateGroupError={onClearCreateGroupError || (() => {})}
        onOpenEngines={onOpenEngines} onOpenArchive={onOpenArchive} onSkipToManual={() => setWizardMode('manual')}
      />
    );
  }

  if (isSimple) {
    return (
      <>
        {canUseStarterWizard && wizardMode === 'manual' && (
          <div className="mb-2 flex justify-end">
            <button
              type="button" data-testid="starter-reopen-btn" onClick={() => setWizardMode('aha')}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 text-xs font-semibold text-[var(--accent)] hover:brightness-95"
            >
              <Sparkles size={13} />
              <span>{pick('使用 3 人 AI 小组 1 键组建', 'Use 3-Agent Squad Wizard')}</span>
            </button>
          </div>
        )}
        <TalentStudio
          variant="embedded" open host={activeHost} agents={hostAgents} skills={skills}
          wsStatus={wsStatus} uiMode={uiMode} defaultWorkspacePath={activeWorkspace?.rootPath || ''}
          genesisSession={activeGenesis} onClose={() => {}} onSwitchToGeek={onSwitchToGeek}
          onOpenManualCreate={onOpenManualCreate} onOpenEngines={onOpenEngines} onOpenWizard={onOpenWizard}
          onTriggerNodeUpgrade={onTriggerNodeUpgrade} canOnlineUpgrade={canOnlineUpgrade}
          onCreateCurated={onCreateCurated} onStartGenesis={onStartGenesis} onConfirmGenesis={onConfirmGenesis}
          onCancelGenesis={onCancelGenesis} onMinimizeGenesis={onMinimizeGenesis} onResumeGenesisView={onResumeGenesisView}
        />
      </>
    );
  }

  return (
    <div className="mx-auto flex max-w-[540px] flex-col items-center pt-14 text-center">
      <span className="inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
        <UserPlus size={30} />
      </span>
      <h2 className="mt-4 text-[22px] font-bold">{activeHost.name} 已在线，准备就绪</h2>
      <p className="mt-1.5 text-sm text-[var(--ink-2)]">
        这台主机还没有 Agent。创建你的第一个 Agent，它会直接使用本机已登录的 AI 引擎和代码目录为你干活。
      </p>
      <HostEngineStatusPills activeHost={activeHost} probingEngines={probingEngines} showDetailedOfflineStatus className="mt-4" />

      {archiveStats.sessionCount > 0 && (
        <div className="mt-5 w-full rounded-2xl bg-[var(--surface-solid)] p-4 text-left shadow-sm ring-1 ring-black/6 dark:ring-white/10">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold">
              <History size={16} className="text-[var(--accent)]" />
              已为你汇总本机历史记录
            </div>
            <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--accent)]">
              {archiveStats.sessionCount} 条会话 · {archiveStats.docCount} 份文档
            </span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-[var(--ink-2)]">
            已按项目只读索引 {archiveStats.workspaceCount} 个工作区（Claude {archiveStats.byEngine?.claude || 0} / Codex{' '}
            {archiveStats.byEngine?.codex || 0} / Antigravity {archiveStats.byEngine?.antigravity || 0}）。点开即可预览并一键原引擎续聊或跨引擎接手。
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button" onClick={onOpenArchive}
              className="h-9 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white shadow-[0_6px_14px_-6px_var(--accent)]"
            >
              浏览并接管历史会话
            </button>
            <button type="button" onClick={onOpenDocs} className="h-9 rounded-full bg-[var(--fill)] px-4 text-xs font-semibold">
              查看共享文档 ({archiveStats.docCount})
            </button>
          </div>
        </div>
      )}

      <div className="mt-6 flex flex-wrap justify-center gap-2.5">
        {canUseStarterWizard && wizardMode === 'manual' && (
          <button
            type="button" data-testid="starter-reopen-btn" onClick={() => setWizardMode('aha')}
            className="inline-flex h-10.5 items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-4 text-sm font-semibold text-[var(--accent)]"
          >
            <Sparkles size={14} />
            <span>{pick('使用 3 人小组', '3-Agent Squad')}</span>
          </button>
        )}
        <button
          type="button" disabled={wsStatus !== 'connected' || probingEngines} onClick={onOpenManualCreate}
          className="inline-flex h-10.5 items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 text-sm font-semibold text-white shadow-[0_8px_18px_-8px_var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          {(wsStatus !== 'connected' || probingEngines) && <Loader2 size={15} className="animate-spin" />}
          {wsStatus !== 'connected' ? '连接主机中…' : probingEngines ? '检测终端中…' : '创建新 Agent'}
        </button>
        <button type="button" onClick={onOpenSkills} className="h-10.5 rounded-full bg-[var(--fill)] px-5 text-sm font-semibold">
          {pick('配置全局技能', 'Global Skills')}
        </button>
        <button
          type="button" onClick={onOpenEngines}
          className="inline-flex h-10.5 items-center gap-1.5 rounded-full bg-[var(--fill)] px-4 text-sm font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
        >
          <Plug size={14} className="text-[var(--accent)]" />
          <span>{pick('管理模型与引擎', 'Manage Models & Engines')}</span>
        </button>
      </div>
    </div>
  );
}
