import {
  findBestMatchingWorkspace,
  GENERAL_WORKSPACE_ID,
  isRealNamedWorkspace,
} from '@/features/sidebar/workspaceScope';
import { toBackendEngineId } from '@/lib/constants';
import type { Agent, EngineInfo, Host, Thread, WorkspaceInfo } from '@/types/musedesk';

export type PickTextFn = (zh: string, en: string) => string;

export interface WorkspaceAgentBucket {
  id: string;
  name: string;
  accentColor: string;
  agents: Agent[];
}

export interface TeamAgentsViewModel {
  hostAgents: Agent[];
  engineInfoById: Map<string, EngineInfo>;
  dmThreadByAgent: Map<string, Thread>;
  groupCountByAgent: Map<string, number>;
  buckets: WorkspaceAgentBucket[];
}

export interface AgentStatusBadgeMeta {
  pillCls: string;
  dotCls: string;
  label: string;
}

export function resolveAgentWorkspaceBucketId(
  agent: Agent,
  dmWorkspaceId: string | undefined,
  realWorkspaceIds: Set<string>,
  workspaces: WorkspaceInfo[],
): string {
  const cleanId = (dmWorkspaceId || '').trim();
  if (cleanId === GENERAL_WORKSPACE_ID || cleanId === 'ws_shared') return GENERAL_WORKSPACE_ID;
  if (cleanId && realWorkspaceIds.has(cleanId)) return cleanId;
  const best = findBestMatchingWorkspace(agent.workspace, workspaces);
  return best ? best.id : GENERAL_WORKSPACE_ID;
}

export function buildTeamAgentsViewModel(
  host: Host,
  workspaces: WorkspaceInfo[],
  agents: Agent[],
  threads: Thread[],
  generalWorkspaceLabel: string,
): TeamAgentsViewModel {
  const hostAgents = agents.filter((a) => a.hostId === host.id);

  const engineInfoById = new Map<string, EngineInfo>();
  for (const info of host.engineCatalog || []) {
    engineInfoById.set(toBackendEngineId(info.engine), info);
  }

  const dmThreadByAgent = new Map<string, Thread>();
  const groupCountByAgent = new Map<string, number>();
  for (const th of threads) {
    if (th.hostId !== host.id) continue;
    if (th.type === 'dm' && th.agentId) {
      if (!dmThreadByAgent.has(th.agentId)) dmThreadByAgent.set(th.agentId, th);
    } else if (th.type === 'group') {
      const seen = new Set<string>();
      for (const mid of th.members || []) {
        if (!mid || seen.has(mid)) continue;
        seen.add(mid);
        groupCountByAgent.set(mid, (groupCountByAgent.get(mid) || 0) + 1);
      }
    }
  }

  const realWorkspaces = workspaces.filter(isRealNamedWorkspace);
  const realIds = new Set(realWorkspaces.map((w) => w.id));
  const bucketMap = new Map<string, WorkspaceAgentBucket>();
  for (const ws of realWorkspaces) {
    bucketMap.set(ws.id, { id: ws.id, name: ws.name, accentColor: ws.accentColor || '#0071e3', agents: [] });
  }
  bucketMap.set(GENERAL_WORKSPACE_ID, {
    id: GENERAL_WORKSPACE_ID,
    name: generalWorkspaceLabel,
    accentColor: '#64748b',
    agents: [],
  });

  for (const agent of hostAgents) {
    const dm = dmThreadByAgent.get(agent.id) || dmThreadByAgent.get(agent.rawId);
    const bucketId = resolveAgentWorkspaceBucketId(agent, dm?.workspaceId, realIds, workspaces);
    const bucket = bucketMap.get(bucketId) || bucketMap.get(GENERAL_WORKSPACE_ID)!;
    bucket.agents.push(agent);
  }

  return {
    hostAgents,
    engineInfoById,
    dmThreadByAgent,
    groupCountByAgent,
    buckets: Array.from(bucketMap.values()).filter((b) => b.agents.length > 0),
  };
}

export function getAgentStatusBadgeMeta(status: Agent['status'], pick: PickTextFn): AgentStatusBadgeMeta {
  if (status === 'working') {
    return { pillCls: 'bg-sky-500/15 text-sky-600 dark:text-sky-300', dotCls: 'bg-sky-500 animate-pulse', label: pick('执行中', 'Working') };
  }
  if (status === 'waiting') {
    return { pillCls: 'bg-amber-500/15 text-amber-600 dark:text-amber-300', dotCls: 'bg-amber-500', label: pick('待审批', 'Waiting') };
  }
  return { pillCls: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-300', dotCls: 'bg-emerald-500', label: pick('待命', 'Idle') };
}

export function getAgentPermissionLabels(mode: Agent['permissionMode'] | undefined, pick: PickTextFn): string {
  if (mode === 'auto') return pick('自动执行', 'Auto');
  if (mode === 'readonly') return pick('只读', 'Read-only');
  return pick('需审批', 'Ask');
}
