import { ChevronRight, Eraser, Pencil, Share2, Trash2 } from 'lucide-react';
import { getEngineInfo } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { GroupAvatar } from '@/components/Avatar';
import { AgentProfileCard } from '@/components/AgentProfileCard';
import { AgentConfigSummaryCard, PlatformAdminToggleCard } from '@/features/settings/drawers/AgentReadConfigAndAdmin';
import { TrustedPartnersReadSection } from '@/features/settings/drawers/TrustedPartnersSection';
import type { Agent, Host, Skill, Thread } from '@/types/musedesk';

export interface AgentReadSectionsProps {
  host: Host;
  dmAgent: Agent;
  agents: Agent[];
  threads: Thread[];
  skills: Skill[];
  uiMode: UIMode;
  isSimple: boolean;
  editingProfile: boolean;
  currentPerm: 'auto' | 'ask' | 'readonly';
  activeTrustedThreads: Thread[];
  canDirectSendExample: boolean;
  exampleDisabledReason: 'offline' | 'busy' | null;
  onClose: () => void;
  onEnterProfileEdit: (scrollTarget: false | 'profile' | 'partners') => void;
  onRunExamplePrompt?: (prompt: string, mode: 'send' | 'fill') => void;
  onSetPlatformAdmin?: (agentId: string, enabled: boolean) => void;
  onRequestConfirmPlatformAdmin: () => void;
  onShareEmployee?: (agent: Agent) => void;
  onGotoThread: (threadId: string) => void;
  onRequestClear: () => void;
  onRequestDelete: () => void;
  canClearThread: boolean;
  canDeleteAgent: boolean;
}

export function AgentReadSections({
  host, dmAgent, agents, threads, skills, uiMode, isSimple, editingProfile, currentPerm,
  activeTrustedThreads, canDirectSendExample, exampleDisabledReason, onClose, onEnterProfileEdit,
  onRunExamplePrompt, onSetPlatformAdmin, onRequestConfirmPlatformAdmin, onShareEmployee,
  onGotoThread, onRequestClear, onRequestDelete, canClearThread, canDeleteAgent,
}: AgentReadSectionsProps) {
  const { pick } = useT();
  const existingAdmin = agents.find((a) => a.hostId === dmAgent.hostId && a.id !== dmAgent.id && a.isPlatformAdmin);
  const joinedGroups = threads.filter((g) => g.type === 'group' && g.members.includes(dmAgent.id));

  return (
    <>
      {!editingProfile && (
        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--ink-2)]">
              {isSimple ? pick('员工简历', 'Employee Profile') : pick('能力名片', 'Ability Profile')}
            </span>
            <div className="flex items-center gap-1.5">
              {onShareEmployee && (
                <button
                  type="button" data-testid="drawer-share-employee-btn" onClick={() => onShareEmployee(dmAgent)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
                >
                  <Share2 size={11} />{pick('分享名片', 'Share Card')}
                </button>
              )}
              <button
                type="button" onClick={() => onEnterProfileEdit('profile')}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
              >
                <Pencil size={11} />{pick('编辑', 'Edit')}
              </button>
            </div>
          </div>
          <AgentProfileCard
            agent={dmAgent} variant="drawer" uiMode={uiMode} engineInfo={getEngineInfo(host, dmAgent.engine)}
            skills={skills} canDirectSend={canDirectSendExample} disabledReason={exampleDisabledReason}
            onRunPrompt={(prompt, mode) => { onClose(); onRunExamplePrompt?.(prompt, mode); }}
            onEditProfile={() => onEnterProfileEdit('profile')}
          />
        </div>
      )}

      {!editingProfile && !isSimple && (
        <AgentConfigSummaryCard
          host={host} dmAgent={dmAgent} currentPerm={currentPerm}
          onEnterEdit={() => onEnterProfileEdit(false)}
        />
      )}

      {!editingProfile && onSetPlatformAdmin && (
        <PlatformAdminToggleCard
          dmAgent={dmAgent} existingAdmin={existingAdmin} isSimple={isSimple}
          onSetPlatformAdmin={onSetPlatformAdmin} onRequestConfirmPlatformAdmin={onRequestConfirmPlatformAdmin}
        />
      )}

      {!editingProfile && (
        <TrustedPartnersReadSection
          agents={agents} isSimple={isSimple} currentPerm={currentPerm}
          activeTrustedThreads={activeTrustedThreads} onEditPartners={() => onEnterProfileEdit('partners')}
        />
      )}

      <div>
        <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">{pick('所在群聊', 'Groups')}</div>
        <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
          {joinedGroups.length === 0 ? (
            <div className="px-4 py-3 text-xs text-[var(--ink-3)]">{pick('还没有加入群聊', 'Not in any group yet')}</div>
          ) : (
            joinedGroups.map((g) => (
              <button
                key={g.id} type="button" onClick={() => { onClose(); onGotoThread(g.id); }}
                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[var(--fill)]"
              >
                <GroupAvatar
                  threadId={g.rawId || g.id}
                  members={g.members.map((id) => agents.find((x) => x.id === id)).filter((x): x is Agent => Boolean(x))}
                  fallbackName={g.name}
                  size={30}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{g.name}</div>
                  <div className="text-xs text-[var(--ink-2)]">{pick(`${g.members.length} 位成员`, `${g.members.length} members`)}</div>
                </div>
                <ChevronRight size={15} className="text-[var(--ink-3)]" />
              </button>
            ))
          )}
        </div>
      </div>

      {(canClearThread || canDeleteAgent) && (
        <div className="space-y-2 pt-2">
          <div className="text-xs font-semibold text-[var(--ink-2)]">{pick('对话与管理', 'Thread & Management')}</div>
          {canClearThread && (
            <button
              type="button" onClick={onRequestClear}
              className="flex w-full items-center gap-2.5 rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-left transition hover:bg-[var(--fill)]"
            >
              <Eraser size={15} className="shrink-0 text-amber-500" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-[var(--ink)]">{pick('清空对话记录', 'Clear Conversation')}</div>
                <div className="text-xs text-[var(--ink-2)]">
                  {isSimple
                    ? pick('重置上下文开启新话题，保留当前成员', 'Start a fresh topic while keeping this member')
                    : pick('重置上下文开启新话题，保留 Agent 与工作目录', 'Start a fresh topic while keeping this Agent and workspace')}
                </div>
              </div>
            </button>
          )}
          {canDeleteAgent && (
            <button
              type="button" onClick={onRequestDelete}
              className="flex w-full items-center gap-2.5 rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-left transition hover:bg-red-500/10"
            >
              <Trash2 size={15} className="shrink-0 text-red-500" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-red-500">
                  {isSimple ? pick('移除此员工', 'Remove Employee') : pick('删除此 Agent', 'Delete Agent')}
                </div>
                <div className="text-xs text-[var(--ink-2)]">
                  {isSimple
                    ? pick('仅移除这位员工和单聊记录，你的本地文件不受影响', 'Removes only this employee and chat; your local files stay untouched')
                    : pick('只移除这个联系人和单聊记录，不会动本地代码和原终端的历史记录', 'Removes only this contact and chat; your local code and terminal history stay intact')}
                </div>
              </div>
            </button>
          )}
        </div>
      )}
    </>
  );
}
