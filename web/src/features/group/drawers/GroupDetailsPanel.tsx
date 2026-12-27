import { Eraser, Pencil, Plus, Trash2 } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar, GroupAvatar } from '@/components/Avatar';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import type { Agent, Host, Thread } from '@/types/musedesk';

export interface GroupDetailsPanelProps {
  host: Host;
  thread: Thread;
  agents: Agent[];
  hostAgents: Agent[];
  isSimple: boolean;
  groupNameInput: string;
  setGroupNameInput: (v: string) => void;
  editingGroupName: boolean;
  setEditingGroupName: (v: boolean) => void;
  confirmClear: boolean;
  setConfirmClear: (v: boolean) => void;
  confirmDelete: boolean;
  setConfirmDelete: (v: boolean) => void;
  onClose: () => void;
  onUpdateGroup: (threadId: string, action: 'add' | 'remove' | 'setLead' | 'rename', agentRawId: string) => void;
  onSetGroupRelayLimit?: (threadId: string, maxTurns: 8 | 15) => void;
  onClearThread?: (threadId: string) => void;
  onDeleteGroup?: (threadId: string) => void;
}

export function GroupDetailsPanel({
  host,
  thread,
  agents,
  hostAgents,
  isSimple,
  groupNameInput,
  setGroupNameInput,
  editingGroupName,
  setEditingGroupName,
  confirmClear,
  setConfirmClear,
  confirmDelete,
  setConfirmDelete,
  onClose,
  onUpdateGroup,
  onSetGroupRelayLimit,
  onClearThread,
  onDeleteGroup,
}: GroupDetailsPanelProps) {
  const { pick } = useT();
  const availableAgents = hostAgents.filter((a) => !thread.members.includes(a.id));

  return (
    <div className="space-y-4">
      <div className="flex flex-col items-center py-2 text-center">
        <GroupAvatar
          members={thread.members.map((id) => agents.find((x) => x.id === id)).filter(Boolean) as Agent[]}
          fallbackName={thread.name}
          size={74}
        />
        {!editingGroupName ? (
          <div className="mt-2.5 flex items-center gap-1.5">
            <span className="text-xl font-bold">{thread.name}</span>
            <button
              type="button"
              onClick={() => {
                setGroupNameInput(thread.name);
                setEditingGroupName(true);
              }}
              title="修改群聊名称"
              className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
            >
              <Pencil size={13} />
            </button>
          </div>
        ) : (
          <div className="mt-3 flex w-full items-center gap-1.5">
            <input
              value={groupNameInput}
              onChange={(e) => setGroupNameInput(e.target.value)}
              className="h-9 min-w-0 flex-1 rounded-xl bg-[var(--fill-2)] px-3 text-sm font-medium outline-none focus:ring-2 focus:ring-[var(--accent)]"
            />
            <button
              type="button"
              disabled={!groupNameInput.trim() || groupNameInput.trim() === thread.name}
              onClick={() => {
                onUpdateGroup(thread.id, 'rename', groupNameInput.trim());
                setEditingGroupName(false);
              }}
              className="h-9 rounded-xl bg-[var(--accent)] px-3 text-xs font-semibold text-white disabled:opacity-40"
            >
              保存
            </button>
            <button
              type="button"
              onClick={() => {
                setGroupNameInput(thread.name);
                setEditingGroupName(false);
              }}
              className="h-9 rounded-xl bg-[var(--fill)] px-2.5 text-xs font-semibold text-[var(--ink-2)]"
            >
              取消
            </button>
          </div>
        )}
        <div className="mt-0.5 text-xs text-[var(--ink-2)]">
          {isSimple
            ? pick(`${thread.members.length} 位成员`, `${thread.members.length} members`)
            : pick(`${thread.members.length} 位成员 · 共用工作目录`, `${thread.members.length} members · Shared workspace`)}
        </div>
      </div>

      <div>
        <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">{pick('成员', 'Members')}</div>
        <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
          {thread.members.map((id) => {
            const a = agents.find((x) => x.id === id);
            if (!a) return null;
            const isLead = thread.lead === id;
            const strengths = a.profile?.strengths ?? [];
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
                          onClick={() => {
                            onUpdateGroup(thread.id, 'setLead', a.rawId);
                            onClose();
                          }}
                          className="rounded-md px-2 py-1 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] dark:text-[#60a5fa]"
                        >
                          {pick('设为组长', 'Set lead')}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateGroup(thread.id, 'remove', a.rawId);
                            onClose();
                          }}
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
                  {strengths.length > 0 && (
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
                  )}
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
            availableAgents.map((a) => {
              const strengths = a.profile?.strengths ?? [];
              return (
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
                    {strengths.length > 0 && (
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
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateGroup(thread.id, 'add', a.rawId);
                      onClose();
                    }}
                    className="mt-0.5 inline-flex h-7.5 w-7.5 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-white"
                    aria-label={pick(`拉 ${a.name} 进群`, `Add ${a.name} to group`)}
                  >
                    <Plus size={15} />
                  </button>
                </div>
              );
            })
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

      {thread.type === 'group' && !thread.workflow && onSetGroupRelayLimit && (
        <div data-testid="group-relay-limit-section" className="space-y-2 pt-2">
          <div className="text-xs font-semibold text-[var(--ink-2)]">{pick('协作轮次上限', 'Relay Turn Limit')}</div>
          <div
            role="radiogroup"
            aria-label={pick('协作轮次上限', 'Relay Turn Limit')}
            data-testid="group-relay-limit-control"
            className="grid grid-cols-2 gap-2 rounded-2xl bg-[var(--fill-2)] p-1.5"
          >
            {([8, 15] as const).map((limit) => {
              const selected = limit === 15 ? thread.relayMaxTurns === 15 : thread.relayMaxTurns !== 15;
              const hostOffline = host.status !== 'online';
              return (
                <button
                  key={limit}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-testid={`group-relay-limit-${limit}`}
                  disabled={hostOffline}
                  onClick={() => {
                    if (hostOffline || selected) return;
                    onSetGroupRelayLimit(thread.id, limit);
                  }}
                  className={`rounded-xl px-3 py-2.5 text-left transition ${
                    selected
                      ? 'bg-[var(--accent)] text-white shadow-xs dark:bg-[#0068d6]'
                      : 'bg-transparent text-[var(--ink)] hover:bg-[var(--fill)]'
                  } ${hostOffline ? 'cursor-not-allowed opacity-55' : ''}`}
                >
                  <div className={`text-xs font-semibold ${selected ? 'text-white' : 'text-[var(--ink)]'}`}>
                    {limit === 8 ? pick('普通协作', 'Standard') : pick('深度讨论', 'Deep Discussion')}
                  </div>
                  <div className={`mt-0.5 text-[11px] ${selected ? 'text-white/85' : 'text-[var(--ink-2)]'}`}>
                    {limit === 8 ? pick('8 轮暂停确认', 'Pause at 8 turns') : pick('15 轮暂停确认', 'Pause at 15 turns')}
                  </div>
                </button>
              );
            })}
          </div>
          <p className="text-xs leading-relaxed text-[var(--ink-2)]">
            {host.status !== 'online'
              ? pick('主机当前离线，恢复在线后可调整协作轮次上限。', 'Host is offline. Reconnect to change the relay turn limit.')
              : pick(
                  '按群内成员实际发言次数计算。达到上限后会展示阶段小结并暂停，你可以随时点“继续 10 轮”接着讨论。',
                  'Counts actual member replies in one relay wave. When reached, the group pauses with a progress summary so you can continue 10 more turns anytime.',
                )}
          </p>
        </div>
      )}

      {(onClearThread || onDeleteGroup) && (
        <div className="space-y-2 pt-2">
          <div className="text-xs font-semibold text-[var(--ink-2)]">{pick('群聊管理', 'Group Management')}</div>
          {onClearThread && (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="flex w-full items-center gap-2.5 rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-left transition hover:bg-[var(--fill)]"
            >
              <Eraser size={15} className="shrink-0 text-amber-500" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-[var(--ink)]">{pick('清空群聊记录', 'Clear Group Chat')}</div>
                <div className="text-xs text-[var(--ink-2)]">
                  {pick('重置全群上下文开启新话题，成员配置保持不变', 'Resets group context for a fresh topic; members stay unchanged')}
                </div>
              </div>
            </button>
          )}
          {onDeleteGroup && (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="flex w-full items-center gap-2.5 rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-left transition hover:bg-red-500/10"
            >
              <Trash2 size={15} className="shrink-0 text-red-500" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-red-500">{pick('解散此群聊', 'Dissolve Group')}</div>
                <div className="text-xs text-[var(--ink-2)]">
                  {pick('仅解散群聊会话，群内 Agent 及其单聊均保留', 'Dissolves only this group thread; all member Agents remain intact')}
                </div>
              </div>
            </button>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmClear}
        tone="warning"
        title={pick('确认清空群聊记录？', 'Clear group conversation?')}
        description={
          isSimple
            ? pick('将重置全群上下文开启新话题，群成员与你的本地文件不受影响。', 'Resets shared group context for a new topic; members and your local files stay untouched.')
            : pick('将重置全群上下文开启新话题，群成员与本地代码不受影响。', 'Resets shared group context for a new topic; members and local code stay intact.')
        }
        confirmLabel={pick('确认清空', 'Clear')}
        onCancel={() => setConfirmClear(false)}
        onConfirm={() => {
          onClearThread?.(thread.id);
          setConfirmClear(false);
          onClose();
        }}
      />

      <ConfirmDialog
        open={confirmDelete}
        tone="danger"
        title={pick(`确认解散「${thread.name}」？`, `Dissolve "${thread.name}"?`)}
        description={pick('仅解散该群聊，群内所有 Agent 及其各自单聊均会完整保留。', 'Only removes this group thread; all individual Agents and DMs remain intact.')}
        confirmLabel={pick('确认解散', 'Dissolve')}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => {
          onDeleteGroup?.(thread.id);
          setConfirmDelete(false);
          onClose();
        }}
      />
    </div>
  );
}
