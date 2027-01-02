import { Eraser, Pencil, Trash2 } from 'lucide-react';
import { GroupAvatar } from '@/components/Avatar';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { GroupAutopilotSection } from '@/features/group/drawers/GroupAutopilotSection';
import { GroupMembersSection } from '@/features/group/drawers/GroupMembersSection';
import { GroupRunModeSection } from '@/features/group/drawers/GroupRunModeSection';
import { useT } from '@/lib/i18n';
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
  onSetGroupRelayLimit?: (threadId: string, maxTurns: 8 | 15 | 30 | -1) => void;
  onClearThread?: (threadId: string) => void;
  onDeleteGroup?: (threadId: string) => void;
}

export function GroupDetailsPanel({
  host, thread, agents, hostAgents, isSimple, groupNameInput, setGroupNameInput,
  editingGroupName, setEditingGroupName, confirmClear, setConfirmClear,
  confirmDelete, setConfirmDelete, onClose, onUpdateGroup,
  onSetGroupRelayLimit, onClearThread, onDeleteGroup,
}: GroupDetailsPanelProps) {
  const { pick } = useT();

  return (
    <div className="space-y-4">
      <div className="flex flex-col items-center py-2 text-center">
        <GroupAvatar
          threadId={thread.rawId || thread.id}
          members={thread.members.map((id) => agents.find((x) => x.id === id)).filter(Boolean) as Agent[]}
          fallbackName={thread.name}
          size={74}
        />
        {!editingGroupName ? (
          <div className="mt-2.5 flex items-center gap-1.5">
            <span className="text-xl font-bold">{thread.name}</span>
            <button
              type="button"
              onClick={() => { setGroupNameInput(thread.name); setEditingGroupName(true); }}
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
              onClick={() => { onUpdateGroup(thread.id, 'rename', groupNameInput.trim()); setEditingGroupName(false); }}
              className="h-9 rounded-xl bg-[var(--accent)] px-3 text-xs font-semibold text-white disabled:opacity-40"
            >
              保存
            </button>
            <button
              type="button"
              onClick={() => { setGroupNameInput(thread.name); setEditingGroupName(false); }}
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

      <GroupMembersSection
        thread={thread}
        agents={agents}
        hostAgents={hostAgents}
        isSimple={isSimple}
        onClose={onClose}
        onUpdateGroup={onUpdateGroup}
      />

      <GroupRunModeSection host={host} thread={thread} onSetGroupRelayLimit={onSetGroupRelayLimit} />

      <GroupAutopilotSection host={host} thread={thread} />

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
        onConfirm={() => { onClearThread?.(thread.id); setConfirmClear(false); onClose(); }}
      />

      <ConfirmDialog
        open={confirmDelete}
        tone="danger"
        title={pick(`确认解散「${thread.name}」？`, `Dissolve "${thread.name}"?`)}
        description={pick('仅解散该群聊，群内所有 Agent 及其各自单聊均会完整保留。', 'Only removes this group thread; all individual Agents and DMs remain intact.')}
        confirmLabel={pick('确认解散', 'Dissolve')}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => { onDeleteGroup?.(thread.id); setConfirmDelete(false); onClose(); }}
      />
    </div>
  );
}
