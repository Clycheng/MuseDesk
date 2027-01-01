import { DEFAULT_VISIBLE_DM_LIMIT, partitionFoldableDms } from '@/features/sidebar/workspaceScope';
import type { Agent, Thread } from '@/types/musedesk';

export interface SimpleTeamAgentEntry {
  a: Agent;
  dm: Thread;
}

export function buildSimpleTeamAgentEntries(
  filteredAgents: Agent[],
  dmOf: (agentId: string) => Thread | undefined,
): SimpleTeamAgentEntry[] {
  return filteredAgents
    .map((a) => ({ a, dm: dmOf(a.id) }))
    .filter((item): item is SimpleTeamAgentEntry => Boolean(item.dm));
}

export function partitionSimpleTeamMembers(
  entries: SimpleTeamAgentEntry[],
  params: { activeThreadId: string | null; search: string; expanded: boolean },
) {
  return partitionFoldableDms(entries, {
    getCandidate: ({ a, dm }) => ({
      threadId: dm.id,
      hasAttention: false,
      isWorking: a.status === 'working' || a.status === 'waiting' || dm.typing.length > 0,
    }),
    activeThreadId: params.activeThreadId,
    search: params.search,
    expanded: params.expanded,
  });
}

export function resolveSimpleGroupMembers(
  group: Pick<Thread, 'members'>,
  agentById: (id: string) => Agent | undefined,
): Agent[] {
  return group.members.map((id) => agentById(id)).filter((a): a is Agent => Boolean(a));
}

export function shouldShowSimpleTeamFoldToggle(params: {
  isFolded: boolean;
  expanded: boolean;
  totalEntries: number;
  search: string;
}): boolean {
  return (
    params.isFolded ||
    (params.expanded && params.totalEntries > DEFAULT_VISIBLE_DM_LIMIT && !params.search.trim())
  );
}
