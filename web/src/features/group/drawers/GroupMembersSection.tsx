import { Plus } from 'lucide-react';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar } from '@/components/Avatar';
import { useT } from '@/lib/i18n';
import type { Agent, Thread } from '@/types/musedesk';

export function AgentStrengthTags({ strengths }: { strengths: string[] }) {
  if (strengths.length === 0) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {strengths.slice(0, 3).map((tag) => (
        <span
          key={tag}
          className="rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)] ring-1 ring-black/5 dark:ring-white/10"
        >
          {tag}
        </span>
      ))}
      {strengths.length > 3 && (
        <span className="rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ink-3)]">
          +{strengths.length - 3}
        </span>
      )}
    </div>
  );
}

export interface GroupMembersSectionProps {
  thread: Thread;
  agents: Agent[];
  hostAgents: Agent[];
  isSimple: boolean;
  onClose: () => void;
  onUpdateGroup: (threadId: string, action: 'add' | 'remove' | 'setLead' | 'rename', agentRawId: string) => void;
}

export function GroupMembersSection({
  thread, agents, hostAgents, isSimple, onClose, onUpdateGroup,
}: GroupMembersSectionProps) {
  const { pick } = useT();
  const availableAgents = hostAgents.filter((a) => !thread.members.includes(a.id));

  return (
    <>
      <div>
        <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">{pick('成员', 'Members')}</div>
        <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
          {thread.members.map((id) => {
            const a = agents.find((x) => x.id === id);
            if (!a) return null;
            const isLead = thread.lead === id;
            return (
              <div key={id} className="flex items-start gap-3 px-3.5 py-2.5">
                <span className="shrink-0 pt-0.5">
                  <AgentAvatar name={a.name} grad={a.grad} size={34} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
                      <span className="truncate">{a.name}</span>
                      {isSimple && <AIBadge />}
                      {isLead && (
                        <span className="shrink-0 rounded-full bg-[var(--fill-strong)] px-2 py-0.5 text-[10.5px]">
                          {pick('组长', 'Lead')}
                        </span>
                      )}
                    </div>
                    {!isLead && (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => { onUpdateGroup(thread.id, 'setLead', a.rawId); onClose(); }}
                          className="rounded-md px-2 py-1 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] dark:text-[#60a5fa]"
                        >
                          {pick('设为组长', 'Set lead')}
                        </button>
                        <button
                          type="button"
                          onClick={() => { onUpdateGroup(thread.id, 'remove', a.rawId); onClose(); }}
                          className="rounded-md px-2 py-1 text-xs font-medium text-red-500 hover:bg-red-500/10"
                        >
                          {pick('移出', 'Remove')}
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="text-[11.5px] text-[var(--ink-3)]">{isSimple ? a.role : `${a.role} · ${a.engine}`}</div>
                  {a.profile?.summary && (
                    <div className="mt-0.5 line-clamp-1 text-xs text-[var(--ink-2)]" title={a.profile.summary}>
                      {a.profile.summary}
                    </div>
                  )}
                  <AgentStrengthTags strengths={a.profile?.strengths ?? []} />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div>
        <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">{pick('拉人进群', 'Add Members')}</div>
        <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
          {availableAgents.length === 0 ? (
            <div className="px-4 py-3 text-xs text-[var(--ink-3)]">
              {isSimple
                ? pick('团队成员都已在群里了', 'All team members are already in this group')
                : pick('当前主机的所有 Agent 都在群里了', 'All Agents on this host are already in the group')}
            </div>
          ) : (
            availableAgents.map((a) => (
              <div key={a.id} className="flex items-start gap-3 px-3.5 py-2.5">
                <span className="shrink-0 pt-0.5">
                  <AgentAvatar name={a.name} grad={a.grad} size={34} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-sm font-medium">
                    <span className="truncate">{a.name}</span>
                    {isSimple && <AIBadge />}
                  </div>
                  <div className="text-[11.5px] text-[var(--ink-3)]">{isSimple ? a.role : `${a.role} · ${a.engine}`}</div>
                  {a.profile?.summary && (
                    <div className="mt-0.5 line-clamp-1 text-xs text-[var(--ink-2)]" title={a.profile.summary}>
                      {a.profile.summary}
                    </div>
                  )}
                  <AgentStrengthTags strengths={a.profile?.strengths ?? []} />
                </div>
                <button
                  type="button"
                  onClick={() => { onUpdateGroup(thread.id, 'add', a.rawId); onClose(); }}
                  className="mt-0.5 inline-flex h-7.5 w-7.5 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-white"
                  aria-label={pick(`拉 ${a.name} 进群`, `Add ${a.name} to group`)}
                >
                  <Plus size={15} />
                </button>
              </div>
            ))
          )}
        </div>
        <p className="mt-2 text-xs text-[var(--ink-2)]">
          {isSimple
            ? pick('群内助手共享对话记录，按各自擅长分工协作。', 'Group assistants share context and collaborate by their roles.')
            : pick(
                '全群共用一份代码，写入租约保证同一时刻只有一位成员改文件。',
                'Members share one workspace; a write lease ensures only one member edits files at a time.',
              )}
        </p>
      </div>
    </>
  );
}
