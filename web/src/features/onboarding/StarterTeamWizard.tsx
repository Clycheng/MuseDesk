import { useMemo, useState } from 'react';
import { AlertCircle, ArrowRight, Check, History, Loader2, Plug, Sparkles, UserPlus } from 'lucide-react';
import { AgentAvatar } from '@/components/Avatar';
import {
  buildStarterTeamCreatePayload,
  STARTER_TEAM_PRESETS,
  type StarterTeamTemplateId,
} from '@/features/onboarding/starterTeamLogic';
import { getFirstReadyEngine } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { getWorkflowTemplateById, resolveTemplateLineup } from '@/lib/workflowTemplates';
import type {
  Agent,
  ArchiveStats,
  GroupWorkflowCreateInput,
  Host,
  WorkflowAutoHirePreset,
  WorkspaceInfo,
} from '@/types/musedesk';

export {
  buildStarterTeamCreatePayload,
  shouldShowStarterTeamWizard,
  STARTER_TEAM_PRESETS,
  type StarterTeamCreatePayload,
  type StarterTeamPresetMeta,
  type StarterTeamTemplateId,
} from '@/features/onboarding/starterTeamLogic';

export interface StarterTeamWizardProps {
  activeHost: Host;
  hostAgents: Agent[];
  activeWorkspace: WorkspaceInfo | null;
  archiveStats: ArchiveStats;
  creatingGroup: boolean;
  createGroupError: string | null;
  onCreateGroup: (
    name: string,
    memberRawIds: string[],
    leadRawId: string,
    workspacePath?: string,
    workflow?: GroupWorkflowCreateInput,
    autoHirePresets?: WorkflowAutoHirePreset[],
  ) => boolean;
  onClearCreateGroupError: () => void;
  onOpenEngines: () => void;
  onOpenArchive: () => void;
  onSkipToManual: () => void;
}

export function StarterTeamWizard({
  activeHost,
  hostAgents,
  activeWorkspace,
  archiveStats,
  creatingGroup,
  createGroupError,
  onCreateGroup,
  onClearCreateGroupError,
  onOpenEngines,
  onOpenArchive,
  onSkipToManual,
}: StarterTeamWizardProps) {
  const { pick, locale } = useT();
  const [selectedId, setSelectedId] = useState<StarterTeamTemplateId>('tpl-content-studio');
  const hasReadyEngine = Boolean(useMemo(() => getFirstReadyEngine(activeHost), [activeHost]));

  const presetCards = useMemo(
    () =>
      STARTER_TEAM_PRESETS.map((meta) => {
        const tpl = getWorkflowTemplateById(meta.templateId);
        return { meta, lineup: tpl ? resolveTemplateLineup(tpl, hostAgents, locale) : null };
      }),
    [hostAgents, locale],
  );

  const handleLaunch = () => {
    if (creatingGroup || !hasReadyEngine) return;
    onClearCreateGroupError();
    const payload = buildStarterTeamCreatePayload({
      templateId: selectedId,
      existingAgents: hostAgents,
      locale,
      workspacePath: activeWorkspace?.rootPath,
    });
    if (!payload) return;
    onCreateGroup(
      payload.finalName,
      payload.memberRawIds,
      payload.leadRawId,
      payload.workspacePath,
      payload.workflow,
      payload.autoHirePresets,
    );
  };

  return (
    <div data-testid="starter-team-wizard" className="mx-auto flex w-full max-w-[660px] flex-col gap-4 pt-6 pb-8 sm:pt-10">
      <div className="text-center">
        <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
          <Sparkles size={22} />
        </span>
        <h2 className="mt-3 text-[20px] font-bold sm:text-[22px]">
          {pick(`欢迎连上 ${activeHost.name}，1 键组建你的初始 AI 团队`, `Welcome to ${activeHost.name} — Launch your starter AI team`)}
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-[var(--ink-2)] sm:text-sm">
          {pick(
            '选一套开箱即用协作组，自动配齐成员、群聊与关键拍板节点；文件与密钥全留本机。',
            'Pick a ready-made squad to auto-hire members, create the group, and enable sign-off checkpoints locally.',
          )}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {presetCards.map(({ meta, lineup }) => {
          const active = selectedId === meta.templateId;
          return (
            <button
              key={meta.templateId}
              type="button"
              data-testid={`starter-preset-${meta.templateId}`}
              aria-pressed={active}
              onClick={() => {
                onClearCreateGroupError();
                setSelectedId(meta.templateId);
              }}
              className={`flex flex-col rounded-2xl border p-4 text-left transition ${
                active
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)]/55 ring-2 ring-[var(--accent)]/25'
                  : 'border-[var(--sep)] bg-[var(--surface-solid)] hover:border-[var(--ink-3)]/40'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-full bg-[var(--fill)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]">
                  {pick(meta.badgeZh, meta.badgeEn)}
                </span>
                {active && (
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--accent)] text-white">
                    <Check size={12} strokeWidth={3} />
                  </span>
                )}
              </div>
              <div className="mt-2.5 text-[15px] font-bold text-[var(--ink)]">{pick(meta.titleZh, meta.titleEn)}</div>
              <p className="mt-1 text-xs leading-relaxed text-[var(--ink-2)]">{pick(meta.subtitleZh, meta.subtitleEn)}</p>
              {lineup && (
                <div className="mt-3 flex flex-wrap items-center gap-1.5 pt-1">
                  {lineup.resolvedSteps.map((rs, idx) => (
                    <span
                      key={`${meta.templateId}-${rs.step.stepId}-${idx}`}
                      className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink)] ring-1 ring-[var(--sep)]"
                    >
                      <AgentAvatar name={rs.displayName} rawId={rs.step.presetId} grad={rs.grad} size={16} />
                      <span>{rs.displayName}</span>
                    </span>
                  ))}
                </div>
              )}
            </button>
          );
        })}
      </div>

      {!hasReadyEngine && (
        <div
          data-testid="starter-no-engine-notice"
          className="flex flex-col gap-2.5 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs text-amber-900 sm:flex-row sm:items-center sm:justify-between dark:text-amber-200"
        >
          <div className="flex items-start gap-2">
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            <span>
              {pick(
                '当前主机尚未检测到已登录或就绪的 AI 引擎，请先配置后再一键建团（无需 Claude Code / Codex，直连 DeepSeek / Kimi / 通义千问 Key 也能开团）。',
                'No ready AI engine detected on this host yet. Configure an engine first — no Claude Code or Codex required; DeepSeek / Kimi / Qwen API keys work out of the box.',
              )}
            </span>
          </div>
          <button
            type="button"
            data-testid="starter-open-engines-btn"
            onClick={onOpenEngines}
            className="inline-flex min-h-[40px] w-full shrink-0 items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white sm:w-auto"
          >
            <Plug size={13} />
            <span>{pick('先配置或登录 AI 引擎', 'Configure AI Engine')}</span>
          </button>
        </div>
      )}

      {createGroupError && (
        <div
          data-testid="starter-create-error"
          role="alert"
          className="flex items-start gap-2 rounded-2xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300"
        >
          <AlertCircle size={15} className="mt-0.5 shrink-0" />
          <span className="min-w-0 flex-1 break-words">{createGroupError}</span>
        </div>
      )}

      <div className="flex flex-col items-center gap-2.5 pt-1">
        <button
          type="button"
          data-testid="starter-launch-btn"
          disabled={creatingGroup || !hasReadyEngine}
          aria-busy={creatingGroup || undefined}
          onClick={handleLaunch}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] px-6 text-sm font-semibold text-white shadow-[0_8px_20px_-8px_var(--accent)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:min-w-[260px]"
        >
          {creatingGroup ? <Loader2 size={15} className="animate-spin" /> : <ArrowRight size={15} />}
          <span>{creatingGroup ? pick('正在组建并进入群聊…', 'Creating squad…') : pick('1 键组建并进入群聊', 'Launch Squad & Open Chat')}</span>
        </button>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-1 text-xs text-[var(--ink-2)]">
          <button
            type="button"
            data-testid="starter-skip-btn"
            onClick={onSkipToManual}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-full px-3 font-medium transition hover:bg-[var(--fill)] hover:text-[var(--ink)]"
          >
            <UserPlus size={13} />
            <span>{pick('跳过，手动创建单个成员', 'Skip, create individual member')}</span>
          </button>
          {archiveStats.sessionCount > 0 && (
            <button
              type="button"
              data-testid="starter-open-archive-btn"
              onClick={onOpenArchive}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-full px-3 font-medium text-[var(--accent)] transition hover:bg-[var(--accent-soft)]"
            >
              <History size={13} />
              <span>{pick(`浏览已索引历史会话 (${archiveStats.sessionCount})`, `Browse history (${archiveStats.sessionCount})`)}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
