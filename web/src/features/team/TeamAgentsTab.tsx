import { useMemo } from 'react';
import { Bot, MessageSquare, Sparkles, Users } from 'lucide-react';
import { AgentAvatar, EnginePill } from '@/components/Avatar';
import { toBackendEngineId } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, Host, Thread, WorkspaceInfo } from '@/types/musedesk';
import {
  buildTeamAgentsViewModel,
  getAgentPermissionLabels,
  getAgentStatusBadgeMeta,
} from './teamAgentsHelpers';

export interface TeamAgentsTabProps {
  host: Host;
  workspaces: WorkspaceInfo[];
  agents: Agent[];
  threads: Thread[];
  onClose: () => void;
  onOpenHub?: () => void;
}

export function TeamAgentsTab({
  host,
  workspaces,
  agents,
  threads,
  onClose,
  onOpenHub,
}: TeamAgentsTabProps) {
  const { pick } = useT();
  const generalLabel = pick('通用空间', 'General Workspace');

  const { hostAgents, engineInfoById, dmThreadByAgent, groupCountByAgent, buckets } = useMemo(
    () => buildTeamAgentsViewModel(host, workspaces, agents, threads, generalLabel),
    [host, workspaces, agents, threads, generalLabel],
  );

  const handleGoToDm = (agent: Agent) => {
    const dm = dmThreadByAgent.get(agent.id) || dmThreadByAgent.get(agent.rawId);
    if (!dm) return;
    useWorkspaceStore.getState().selectThread(dm.id);
    onClose();
  };

  return (
    <div data-testid="team-agents-tab" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/60 px-3.5 py-2.5">
        <div className="flex items-center gap-2 text-xs text-[var(--ink-2)]">
          <Bot size={14} className="shrink-0 text-[var(--accent)]" />
          <span>
            {pick(
              `共 ${hostAgents.length} 位 AI 员工，分布在 ${buckets.length} 个隔离空间`,
              `${hostAgents.length} AI agents across ${buckets.length} isolated workspaces`,
            )}
          </span>
        </div>
        {onOpenHub && (
          <button
            type="button"
            data-testid="team-agents-open-hub-btn"
            onClick={onOpenHub}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3 text-xs font-semibold text-white transition hover:brightness-110"
          >
            <Sparkles size={13} />
            {pick('Hub 一键扩编', 'Hire from Hub')}
          </button>
        )}
      </div>

      {buckets.length === 0 ? (
        <div
          data-testid="team-agents-empty"
          className="rounded-2xl border border-dashed border-[var(--sep)] px-4 py-8 text-center text-xs text-[var(--ink-3)]"
        >
          <p>{pick('当前主机尚未配置 AI 员工，可前往 Hub 广场一键导入现成班底。', 'No AI agents yet on this host.')}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {buckets.map((bucket) => (
            <section key={bucket.id} data-testid={`team-agents-workspace-${bucket.id}`} className="space-y-2">
              <div className="flex items-center justify-between px-0.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: bucket.accentColor }} />
                  <span>{bucket.name}</span>
                  <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ink-2)]">
                    {bucket.agents.length}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                {bucket.agents.map((agent) => {
                  const dm = dmThreadByAgent.get(agent.id) || dmThreadByAgent.get(agent.rawId);
                  const groupsCount = (groupCountByAgent.get(agent.id) || 0) || (groupCountByAgent.get(agent.rawId) || 0);
                  const engineInfo = engineInfoById.get(toBackendEngineId(agent.engine));
                  const badge = getAgentStatusBadgeMeta(agent.status, pick);
                  return (
                    <div
                      key={agent.id}
                      data-testid={`team-agent-row-${agent.rawId || agent.id}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 py-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <AgentAvatar
                          name={agent.name} grad={agent.grad} rawId={agent.rawId}
                          workspaceName={bucket.name} size={34} status={agent.status}
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-semibold text-[var(--ink)]">{agent.name}</span>
                            <span className="truncate text-[11px] text-[var(--ink-2)]">{agent.role}</span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <EnginePill engine={agent.engine} info={engineInfo} />
                            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${badge.pillCls}`}>
                              <span className={`h-1.5 w-1.5 rounded-full ${badge.dotCls}`} />
                              {badge.label}
                            </span>
                            <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)]">
                              {getAgentPermissionLabels(agent.permissionMode, pick)}
                            </span>
                            <span className="inline-flex items-center gap-1 text-[10.5px] text-[var(--ink-3)]">
                              <Users size={11} />
                              {pick(`${groupsCount} 个群`, `${groupsCount} groups`)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        data-testid={`agent-goto-dm-${agent.rawId || agent.id}`}
                        disabled={!dm}
                        onClick={() => handleGoToDm(agent)}
                        className="inline-flex h-7.5 shrink-0 items-center gap-1 rounded-full bg-[var(--fill)] px-3 text-[11px] font-semibold text-[var(--ink)] transition hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] disabled:opacity-45"
                      >
                        <MessageSquare size={12} />
                        {pick('去对话', 'Chat')}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
