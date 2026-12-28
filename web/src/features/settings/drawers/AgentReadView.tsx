import {
  ChevronRight,
  Eraser,
  FolderOpen,
  Info,
  Lock,
  Pencil,
  Share2,
  Shield,
  ShieldCheck,
  Trash2,
  Zap,
} from 'lucide-react';
import { getEngineInfo, isBuiltinEngine } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { EnginePill, GroupAvatar } from '@/components/Avatar';
import { AgentProfileCard } from '@/components/AgentProfileCard';
import { isGeneralWorkspacePath } from '@/features/settings/drawers/settingsDrawerHelpers';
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
  host,
  dmAgent,
  agents,
  threads,
  skills,
  uiMode,
  isSimple,
  editingProfile,
  currentPerm,
  activeTrustedThreads,
  canDirectSendExample,
  exampleDisabledReason,
  onClose,
  onEnterProfileEdit,
  onRunExamplePrompt,
  onSetPlatformAdmin,
  onRequestConfirmPlatformAdmin,
  onShareEmployee,
  onGotoThread,
  onRequestClear,
  onRequestDelete,
  canClearThread,
  canDeleteAgent,
}: AgentReadSectionsProps) {
  const { pick } = useT();
  const isAdmin = Boolean(dmAgent.isPlatformAdmin);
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
                  type="button"
                  data-testid="drawer-share-employee-btn"
                  onClick={() => onShareEmployee(dmAgent)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
                >
                  <Share2 size={11} />
                  {pick('分享名片', 'Share Card')}
                </button>
              )}
              <button
                type="button"
                onClick={() => onEnterProfileEdit('profile')}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
              >
                <Pencil size={11} />
                {pick('编辑', 'Edit')}
              </button>
            </div>
          </div>
          <AgentProfileCard
            agent={dmAgent}
            variant="drawer"
            uiMode={uiMode}
            engineInfo={getEngineInfo(host, dmAgent.engine)}
            skills={skills}
            canDirectSend={canDirectSendExample}
            disabledReason={exampleDisabledReason}
            onRunPrompt={(prompt, mode) => {
              onClose();
              onRunExamplePrompt?.(prompt, mode);
            }}
            onEditProfile={() => onEnterProfileEdit('profile')}
          />
        </div>
      )}

      {!editingProfile && !isSimple && (
        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--ink-2)]">{pick('Agent 配置', 'Agent Configuration')}</span>
            <button
              type="button"
              onClick={() => onEnterProfileEdit(false)}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
            >
              <Pencil size={11} />
              {pick('修改', 'Edit')}
            </button>
          </div>
          <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
            <div className="flex items-center justify-between gap-2 px-4 py-3">
              <span className="shrink-0 text-xs font-medium text-[var(--ink-2)]">{pick('AI 引擎', 'AI Engine')}</span>
              {(() => {
                const info = getEngineInfo(host, dmAgent.engine);
                return (
                  <div className="flex min-w-0 items-center gap-2">
                    {info?.model && !isBuiltinEngine(dmAgent.engine) && (
                      <span className="truncate font-mono text-[11px] text-[var(--ink-3)]">{info.model}</span>
                    )}
                    <EnginePill engine={dmAgent.engine} info={info} />
                  </div>
                );
              })()}
            </div>
            <div className="flex items-center justify-between px-4 py-3">
              <span className="text-xs font-medium text-[var(--ink-2)]">{pick('执行权限', 'Execution Mode')}</span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                  currentPerm === 'readonly'
                    ? 'bg-emerald-500/12 text-[#065f46] dark:bg-emerald-500/18 dark:text-[#6ee7b7]'
                    : currentPerm === 'ask'
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] dark:text-[#60a5fa]'
                      : 'bg-amber-500/14 text-amber-800 dark:bg-amber-500/18 dark:text-amber-300'
                }`}
              >
                {currentPerm === 'readonly' ? (
                  <>
                    <Lock size={12} />
                    {pick('只读', 'Read-only')}
                  </>
                ) : currentPerm === 'ask' ? (
                  <>
                    <Shield size={12} />
                    {pick('手动审批', 'Ask Approval')}
                  </>
                ) : (
                  <>
                    <Zap size={12} />
                    {pick('自动执行', 'Auto Execute')}
                  </>
                )}
              </span>
            </div>
            <div className="space-y-1 px-4 py-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[var(--ink-2)]">{pick('工作目录', 'Workspace Directory')}</span>
                <span className="text-[11px] text-[var(--ink-3)]">{pick(`运行在 ${host.name}`, `Running on ${host.name}`)}</span>
              </div>
              <div className="flex items-start gap-1.5 pt-0.5 font-mono text-xs font-medium break-all text-[var(--ink)]">
                <FolderOpen size={13} className="mt-0.5 shrink-0 text-[var(--ink-3)]" />
                <span>
                  {isGeneralWorkspacePath(dmAgent.workspace)
                    ? pick('不绑定项目（通用目录）', 'General (Unbound)')
                    : dmAgent.workspace}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {!editingProfile && onSetPlatformAdmin && (
        <div
          data-testid="platform-admin-section"
          className={`space-y-2 rounded-2xl border px-4 py-3.5 transition ${
            isAdmin
              ? 'border-indigo-500/30 bg-indigo-500/[0.06] dark:border-indigo-400/25 dark:bg-indigo-500/12'
              : 'border-[var(--sep)] bg-[var(--fill-2)]'
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-[#eef2ff] text-[#3730a3] dark:bg-indigo-500/20 dark:text-[#c7d2fe]">
                <ShieldCheck size={14} aria-hidden="true" />
              </span>
              <span className="truncate text-sm font-semibold text-[var(--ink)]">
                {isSimple ? pick('平台总管权限', 'Platform Manager') : pick('平台秘书（控制面 MCP）', 'Platform Secretary (Control Plane)')}
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={isAdmin}
              data-testid="platform-admin-switch"
              onClick={() => {
                if (isAdmin) {
                  onSetPlatformAdmin(dmAgent.id, false);
                } else {
                  onRequestConfirmPlatformAdmin();
                }
              }}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                isAdmin ? 'bg-[var(--accent)] dark:bg-[#0068d6]' : 'bg-[var(--fill-strong)]'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                  isAdmin ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
          <p className="text-xs leading-relaxed text-[var(--ink-2)]">
            {isSimple
              ? pick(
                  '开启后，你可以直接发消息让 TA 帮你新建员工、配技能和拉项目群（每次创建前都会先请你确认）。',
                  'When enabled, ask this member to create employees, assign skills, and start project groups—with your approval before every change.',
                )
              : pick(
                  '开启后向该 Agent 注入平台只读查询与批量编排工具，严守单账号与审批护栏。',
                  'Exposes read-only inventory and batch orchestration tools to this Agent, enforced by single-account and approval guards.',
                )}
          </p>
          {!isAdmin && existingAdmin && (
            <div className="flex items-start gap-1.5 rounded-xl bg-[var(--surface-solid)]/80 px-2.5 py-2 text-[11.5px] leading-relaxed text-[var(--ink-2)] ring-1 ring-black/5 dark:ring-white/8">
              <Info size={13} className="mt-0.5 shrink-0 text-[#3730a3] dark:text-[#c7d2fe]" />
              <span>
                {isSimple
                  ? pick(
                      `当前由「${existingAdmin.name}」担任平台总管，开启将自动移交权限。`,
                      `Currently assigned to "${existingAdmin.name}" (enabling transfers the role).`,
                    )
                  : pick(
                      `当前平台秘书为「${existingAdmin.name}」，开启将自动移交权限。`,
                      `Current secretary: "${existingAdmin.name}" (enabling transfers access).`,
                    )}
              </span>
            </div>
          )}
        </div>
      )}

      {!editingProfile && (
        <TrustedPartnersReadSection
          agents={agents}
          isSimple={isSimple}
          currentPerm={currentPerm}
          activeTrustedThreads={activeTrustedThreads}
          onEditPartners={() => onEnterProfileEdit('partners')}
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
                key={g.id}
                type="button"
                onClick={() => {
                  onClose();
                  onGotoThread(g.id);
                }}
                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[var(--fill)]"
              >
                <GroupAvatar
                  threadId={g.rawId || g.id}
                  members={g.members.map((id) => agents.find((x) => x.id === id)).filter(Boolean) as Agent[]}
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
              type="button"
              onClick={onRequestClear}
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
              type="button"
              onClick={onRequestDelete}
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
