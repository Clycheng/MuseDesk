import { useState } from 'react';
import { Check, Copy, History, Loader2, Plug, Sparkles, UserPlus } from 'lucide-react';
import {
  getEngineDisplayName,
  getHostEngineList,
  isBuiltinEngine,
  isEngineReady,
} from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import type { WsConnectionStatus } from '@/lib/ws';
import type { GenesisSessionView } from '@/stores/useWorkspaceStore';
import { HostIcon } from '@/components/Avatar';
import { TalentStudio } from '@/components/TalentStudio';
import { shouldShowStarterTeamWizard, StarterTeamWizard } from '@/features/onboarding/StarterTeamWizard';
export { EmptyDmWelcomeView } from '@/features/chat/EmptyDmWelcomeView';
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

export function OfflineHostState({
  activeHost,
  isSimple,
  startCmd,
  copiedStart,
  onCopyStart,
  onRecheck,
  onSwitchToGeek,
  onOpenHostModal,
}: {
  activeHost: Host;
  isSimple: boolean;
  startCmd: string;
  copiedStart: boolean;
  onCopyStart: () => void;
  onRecheck: () => void;
  onSwitchToGeek: () => void;
  onOpenHostModal: () => void;
}) {
  const { pick } = useT();

  if (isSimple) {
    return (
      <div className="mx-auto flex max-w-[520px] flex-col items-center pt-14 text-center">
        <HostIcon kind={activeHost.kind} size={64} />
        <h2 className="mt-4 text-[22px] font-bold">
          {pick(`${activeHost.name} 当前离线`, `${activeHost.name} is offline`)}
        </h2>
        <p className="mt-1.5 text-sm leading-relaxed text-[var(--ink-2)]">
          {pick(
            '你的电脑当前未连接，请先在电脑端启动 MuseDesk 连接，上线后这里会自动恢复。',
            'Your computer is currently offline. Start MuseDesk on that machine to reconnect automatically.',
          )}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2.5">
          <button
            type="button"
            onClick={onRecheck}
            className="h-10.5 rounded-full bg-[var(--accent)] px-5 text-sm font-semibold text-white"
          >
            {pick('重新检测状态', 'Re-check Status')}
          </button>
          <button
            type="button"
            onClick={onSwitchToGeek}
            className="h-10.5 rounded-full bg-[var(--fill)] px-5 text-sm font-semibold"
          >
            {pick('切换到极客模式查看配置指引', 'Switch to Geek mode for setup guide')}
          </button>
        </div>
      </div>
    );
  }

  const all = getHostEngineList(activeHost);
  const visible = all.slice(0, 6);
  const extra = all.length - visible.length;

  return (
    <div className="mx-auto flex max-w-[540px] flex-col items-center pt-12 text-center">
      <HostIcon kind={activeHost.kind} size={64} />
      <h2 className="mt-4 text-[22px] font-bold">{activeHost.name} 当前离线</h2>
      <p className="mt-1.5 text-sm leading-relaxed text-[var(--ink-2)]">
        请在你的电脑终端启动 musedesk-node 守护进程，启动后页面会自动重连并同步 Agent 和真实额度。
      </p>
      <div className="mt-5 flex w-full items-center gap-3 rounded-2xl bg-[#14161f] p-3.5 text-left font-mono text-xs text-zinc-100 shadow-md">
        <code className="min-w-0 flex-1 break-words whitespace-pre-wrap">
          <span className="text-zinc-500">$ </span>
          {startCmd}
        </code>
        <button
          type="button"
          onClick={onCopyStart}
          className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 font-sans text-xs font-semibold ${
            copiedStart ? 'bg-[#30d158] text-black' : 'bg-white/15 text-white'
          }`}
        >
          {copiedStart ? <Check size={12} /> : <Copy size={12} />}
          {copiedStart ? '已复制' : '复制'}
        </button>
      </div>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {visible.map((info) => {
          const ok = isEngineReady(activeHost, info.engine);
          const label = getEngineDisplayName(activeHost, info.engine, isBuiltinEngine(info.engine));
          return (
            <span key={info.engine} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill-2)] px-3 py-1 text-xs font-semibold">
              <span className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
              {label} · {ok ? (isBuiltinEngine(info.engine) ? pick('已登录', 'Signed in') : pick('就绪', 'Ready')) : pick('未就绪', 'Unavailable')}
            </span>
          );
        })}
        {extra > 0 && (
          <span className="inline-flex items-center rounded-full bg-[var(--fill)] px-2.5 py-1 text-xs font-semibold text-[var(--ink-2)]">
            +{extra}
          </span>
        )}
      </div>
      <div className="mt-6 flex gap-2.5">
        <button type="button" onClick={onRecheck} className="h-10.5 rounded-full bg-[var(--accent)] px-5 text-sm font-semibold text-white">
          重新检测状态
        </button>
        <button type="button" onClick={onOpenHostModal} className="h-10.5 rounded-full bg-[var(--fill)] px-5 text-sm font-semibold">
          主机详情
        </button>
      </div>
    </div>
  );
}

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
  const [wizardSkipped, setWizardSkipped] = useState(false);

  const canUseStarterWizard =
    Boolean(onCreateGroup) &&
    shouldShowStarterTeamWizard({
      hostStatus: activeHost.status,
      wsStatus,
      probingEngines,
      totalHostAgents: hostAgents.length,
      totalHostGroups,
      skipped: false,
    });

  if (canUseStarterWizard && !wizardSkipped && onCreateGroup) {
    return (
      <StarterTeamWizard
        activeHost={activeHost}
        hostAgents={hostAgents}
        activeWorkspace={activeWorkspace}
        archiveStats={archiveStats}
        creatingGroup={creatingGroup}
        createGroupError={createGroupError}
        onCreateGroup={onCreateGroup}
        onClearCreateGroupError={onClearCreateGroupError || (() => {})}
        onOpenEngines={onOpenEngines}
        onOpenArchive={onOpenArchive}
        onSkipToManual={() => setWizardSkipped(true)}
      />
    );
  }

  if (isSimple) {
    return (
      <>
        {canUseStarterWizard && wizardSkipped && (
          <div className="mb-2 flex justify-end">
            <button
              type="button"
              data-testid="starter-reopen-btn"
              onClick={() => setWizardSkipped(false)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 text-xs font-semibold text-[var(--accent)] hover:brightness-95"
            >
              <Sparkles size={13} />
              <span>{pick('使用预设团队 1 键组建', 'Use Starter Team Wizard')}</span>
            </button>
          </div>
        )}
        <TalentStudio
          variant="embedded"
          open
          host={activeHost}
          agents={hostAgents}
          skills={skills}
          wsStatus={wsStatus}
          uiMode={uiMode}
          defaultWorkspacePath={activeWorkspace?.rootPath || ''}
          genesisSession={activeGenesis}
          onClose={() => {}}
          onSwitchToGeek={onSwitchToGeek}
          onOpenManualCreate={onOpenManualCreate}
          onOpenEngines={onOpenEngines}
          onOpenWizard={onOpenWizard}
          onTriggerNodeUpgrade={onTriggerNodeUpgrade}
          canOnlineUpgrade={canOnlineUpgrade}
          onCreateCurated={onCreateCurated}
          onStartGenesis={onStartGenesis}
          onConfirmGenesis={onConfirmGenesis}
          onCancelGenesis={onCancelGenesis}
          onMinimizeGenesis={onMinimizeGenesis}
          onResumeGenesisView={onResumeGenesisView}
        />
      </>
    );
  }

  const all = getHostEngineList(activeHost);
  const visible = all.slice(0, 6);
  const extra = all.length - visible.length;

  return (
    <div className="mx-auto flex max-w-[540px] flex-col items-center pt-14 text-center">
      <span className="inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
        <UserPlus size={30} />
      </span>
      <h2 className="mt-4 text-[22px] font-bold">{activeHost.name} 已在线，准备就绪</h2>
      <p className="mt-1.5 text-sm text-[var(--ink-2)]">
        这台主机还没有 Agent。创建你的第一个 Agent，它会直接使用本机已登录的 AI 引擎和代码目录为你干活。
      </p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {visible.map((info) => {
          const ok = isEngineReady(activeHost, info.engine);
          const label = getEngineDisplayName(activeHost, info.engine, isBuiltinEngine(info.engine));
          return (
            <span key={info.engine} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill-2)] px-3 py-1 text-xs font-semibold">
              {probingEngines ? (
                <Loader2 size={11} className="animate-spin text-[var(--accent)]" />
              ) : (
                <span className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
              )}
              {label} ·{' '}
              {probingEngines
                ? pick('检测中…', 'Probing…')
                : ok
                  ? isBuiltinEngine(info.engine)
                    ? pick('已登录', 'Signed in')
                    : pick('就绪', 'Ready')
                  : isBuiltinEngine(info.engine)
                    ? pick('未登录', 'Signed out')
                    : info.enabled === false
                      ? pick('已停用', 'Disabled')
                      : pick('未就绪', 'Unavailable')}
            </span>
          );
        })}
        {extra > 0 && (
          <span className="inline-flex items-center rounded-full bg-[var(--fill)] px-2.5 py-1 text-xs font-semibold text-[var(--ink-2)]">
            +{extra}
          </span>
        )}
      </div>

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
              type="button"
              onClick={onOpenArchive}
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
        {canUseStarterWizard && wizardSkipped && (
          <button
            type="button"
            data-testid="starter-reopen-btn"
            onClick={() => setWizardSkipped(false)}
            className="inline-flex h-10.5 items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-4 text-sm font-semibold text-[var(--accent)]"
          >
            <Sparkles size={14} />
            <span>{pick('使用预设团队', 'Starter Team')}</span>
          </button>
        )}
        <button
          type="button"
          disabled={wsStatus !== 'connected' || probingEngines}
          onClick={onOpenManualCreate}
          className="inline-flex h-10.5 items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 text-sm font-semibold text-white shadow-[0_8px_18px_-8px_var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          {(wsStatus !== 'connected' || probingEngines) && <Loader2 size={15} className="animate-spin" />}
          {wsStatus !== 'connected' ? '连接主机中…' : probingEngines ? '检测终端中…' : '创建新 Agent'}
        </button>
        <button type="button" onClick={onOpenSkills} className="h-10.5 rounded-full bg-[var(--fill)] px-5 text-sm font-semibold">
          {pick('配置全局技能', 'Global Skills')}
        </button>
        <button
          type="button"
          onClick={onOpenEngines}
          className="inline-flex h-10.5 items-center gap-1.5 rounded-full bg-[var(--fill)] px-4 text-sm font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
        >
          <Plug size={14} className="text-[var(--accent)]" />
          <span>{pick('管理模型与引擎', 'Manage Models & Engines')}</span>
        </button>
      </div>
    </div>
  );
}
