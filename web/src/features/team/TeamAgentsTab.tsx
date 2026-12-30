import { useMemo } from 'react';
import { Bot, MessageSquare, Sparkles, Users } from 'lucide-react';
import { AgentAvatar, EnginePill } from '@/components/Avatar';
import {
  findBestMatchingWorkspace,
  GENERAL_WORKSPACE_ID,
  isRealNamedWorkspace,
} from '@/features/sidebar/workspaceScope';
import { toBackendEngineId } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Agent, EngineInfo, Host, Thread, WorkspaceInfo } from '@/types/musedesk';

export interface TeamAgentsTabProps {
  host: Host;
  workspaces: WorkspaceInfo[];
  agents: Agent[];
  threads: Thread[];
  onClose: () => void;
  onOpenHub?: () => void;
}

interface WorkspaceAgentBucket {
  id: string;
  name: string;
  accentColor: string;
  agents: Agent[];
}

function resolveAgentWorkspaceBucketId(
  agent: Agent,
  dmWorkspaceId: string | undefined,
  realWorkspaceIds: Set<string>,
  workspaces: WorkspaceInfo[],
): string {
  const cleanId = (dmWorkspaceId || '').trim();
  if (cleanId === GENERAL_WORKSPACE_ID || cleanId === 'ws_shared') {
    return GENERAL_WORKSPACE_ID;
  }
  if (cleanId && realWorkspaceIds.has(cleanId)) {
    return cleanId;
  }
  const best = findBestMatchingWorkspace(agent.workspace, workspaces);
  return best ? best.id : GENERAL_WORKSPACE_ID;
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

  const hostAgents = useMemo(() => agents.filter((a) => a.hostId === host.id), [agents, host.id]);

  const engineInfoById = useMemo(() => {
    const map = new Map<string, EngineInfo>();
    for (const info of host.engineCatalog || []) {
      map.set(toBackendEngineId(info.engine), info);
    }
    return map;
  }, [host.engineCatalog]);

  const dmThreadByAgent = useMemo(() => {
    const map = new Map<string, Thread>();
    for (const th of threads) {
      if (th.hostId !== host.id || th.type !== 'dm' || !th.agentId) continue;
      if (!map.has(th.agentId)) map.set(th.agentId, th);
    }
    return map;
  }, [threads, host.id]);

  const groupCountByAgent = useMemo(() => {
    const counts = new Map<string, number>();
    for (const th of threads) {
      if (th.hostId !== host.id || th.type !== 'group') continue;
      const seen = new Set<string>();
      for (const mid of th.members || []) {
        if (!mid || seen.has(mid)) continue;
        seen.add(mid);
        counts.set(mid, (counts.get(mid) || 0) + 1);
      }
    }
    return counts;
  }, [threads, host.id]);

  const buckets = useMemo<WorkspaceAgentBucket[]>(() => {
    const realWorkspaces = workspaces.filter(isRealNamedWorkspace);
    const realIds = new Set(realWorkspaces.map((w) => w.id));
    const bucketMap = new Map<string, WorkspaceAgentBucket>();

    for (const ws of realWorkspaces) {
      bucketMap.set(ws.id, {
        id: ws.id,
        name: ws.name,
        accentColor: ws.accentColor || '#0071e3',
        agents: [],
      });
    }
    bucketMap.set(GENERAL_WORKSPACE_ID, {
      id: GENERAL_WORKSPACE_ID,
      name: pick('通用空间', 'General Workspace'),
      accentColor: '#64748b',
      agents: [],
    });

    for (const agent of hostAgents) {
      const dm = dmThreadByAgent.get(agent.id) || dmThreadByAgent.get(agent.rawId);
      const bucketId = resolveAgentWorkspaceBucketId(agent, dm?.workspaceId, realIds, workspaces);
      const bucket = bucketMap.get(bucketId) || bucketMap.get(GENERAL_WORKSPACE_ID)!;
      bucket.agents.push(agent);
    }

    return Array.from(bucketMap.values()).filter((b) => b.agents.length > 0);
  }, [hostAgents, workspaces, dmThreadByAgent, pick]);

  const handleGoToDm = (agent: Agent) => {
    const dm = dmThreadByAgent.get(agent.id) || dmThreadByAgent.get(agent.rawId);
    if (!dm) return;
    useWorkspaceStore.getState().selectThread(dm.id);
    onClose();
  };

  const renderStatusBadge = (status: Agent['status']) => {
    if (status === 'working') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-sky-600 dark:text-sky-300">
          <span className="h-1.5 w-1.5 rounded-full bg-sky-500 animate-pulse" />
          {pick('执行中', 'Working')}
        </span>
      );
    }
    if (status === 'waiting') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-amber-600 dark:text-amber-300">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
          {pick('待审批', 'Waiting')}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-600 dark:text-emerald-300">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
        {pick('待命', 'Idle')}
      </span>
    );
  };

  const formatPermission = (mode?: Agent['permissionMode']) => {
    if (mode === 'auto') return pick('自动执行', 'Auto');
    if (mode === 'readonly') return pick('只读', 'Read-only');
    return pick('需审批', 'Ask');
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
                  <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: bucket.accentColor }} />
                  <span>{bucket.name}</span>
                  <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ink-2)]">
                    {bucket.agents.length}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                {bucket.agents.map((agent) => {
                  const dm = dmThreadByAgent.get(agent.id) || dmThreadByAgent.get(agent.rawId);
                  const groupsCount =
                    (groupCountByAgent.get(agent.id) || 0) || (groupCountByAgent.get(agent.rawId) || 0);
                  const engineInfo = engineInfoById.get(toBackendEngineId(agent.engine));
                  return (
                    <div
                      key={agent.id}
                      data-testid={`team-agent-row-${agent.rawId || agent.id}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3 py-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <AgentAvatar
                          name={agent.name}
                          grad={agent.grad}
                          rawId={agent.rawId}
                          workspaceName={bucket.name}
                          size={34}
                          status={agent.status}
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-semibold text-[var(--ink)]">{agent.name}</span>
                            <span className="truncate text-[11px] text-[var(--ink-2)]">{agent.role}</span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <EnginePill engine={agent.engine} info={engineInfo} />
                            {renderStatusBadge(agent.status)}
                            <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)]">
                              {formatPermission(agent.permissionMode)}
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
