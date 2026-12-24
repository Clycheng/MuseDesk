import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronRight, Eraser, Pencil, Plus, Shield, Trash2, X, Zap } from 'lucide-react';
import { APPLE_SPRING, ENGINES, ROLES } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { AgentAvatar, EnginePill, GroupAvatar } from '@/components/Avatar';
import type { Agent, DiffState, EngineKey, Host, Thread, WorkspaceInfo } from '@/types/musedesk';

function DrawerShell({
  open,
  onClose,
  title,
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-50 bg-black/25 backdrop-blur-md"
        >
          <motion.div
            initial={{ x: '105%' }}
            animate={{ x: 0 }}
            exit={{ x: '105%' }}
            transition={APPLE_SPRING}
            className="absolute top-3 right-3 bottom-3 flex w-[min(410px,calc(100%-24px))] flex-col overflow-hidden rounded-[26px] bg-[var(--surface-solid)] shadow-[0_32px_70px_-16px_rgba(0,0,0,0.3)] ring-1 ring-black/5 dark:ring-white/10"
          >
            <div className="flex items-center justify-between px-5 pt-4.5 pb-2">
              <span className="text-[17px] font-semibold tracking-tight">{title}</span>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"
                aria-label="关闭"
              >
                <X size={15} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 pb-5">{children}</div>
            {footer && <div className="flex justify-end gap-2.5 border-t border-[var(--sep)] px-5 py-3.5">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function SettingsDrawer({
  open,
  onClose,
  host,
  thread,
  agents,
  threads,
  workspaces = [],
  onSwitchEngine,
  onSetPermission,
  onSetWorkspace,
  onUpdateProfile,
  onClearThread,
  onDeleteAgent,
  onDeleteGroup,
  onGotoThread,
  onUpdateGroup,
}: {
  open: boolean;
  onClose: () => void;
  host: Host | null;
  thread: Thread | null;
  agents: Agent[];
  threads: Thread[];
  workspaces?: WorkspaceInfo[];
  onSwitchEngine: (threadId: string, agentId: string, engine: EngineKey) => void;
  onSetPermission?: (agentId: string, mode: 'auto' | 'ask') => void;
  onSetWorkspace?: (agentId: string, workspacePath: string) => void;
  onUpdateProfile?: (agentId: string, name: string, role: string) => void;
  onClearThread?: (threadId: string) => void;
  onDeleteAgent?: (agentId: string) => void;
  onDeleteGroup?: (threadId: string) => void;
  onGotoThread: (threadId: string) => void;
  onUpdateGroup: (threadId: string, action: 'add' | 'remove' | 'setLead' | 'rename', agentRawId: string) => void;
}) {
  const isDm = thread?.type === 'dm';
  const { pick } = useT();
  const dmAgent = isDm && thread ? agents.find((a) => a.id === thread.agentId) : undefined;
  const [wsInput, setWsInput] = useState(dmAgent?.workspace || '');
  const [nameInput, setNameInput] = useState(dmAgent?.name || '');
  const [roleInput, setRoleInput] = useState(dmAgent?.role || '');
  const [engineInput, setEngineInput] = useState<EngineKey>(dmAgent?.engine || 'Antigravity');
  const [editingProfile, setEditingProfile] = useState(false);
  const [groupNameInput, setGroupNameInput] = useState(thread?.name || '');
  const [editingGroupName, setEditingGroupName] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (open) {
      setConfirmClear(false);
      setConfirmDelete(false);
    }
    if (open && dmAgent) {
      setWsInput(dmAgent.workspace);
      setNameInput(dmAgent.name);
      setRoleInput(dmAgent.role);
      setEngineInput(dmAgent.engine);
      setEditingProfile(false);
    }
    if (open && thread && !isDm) {
      setGroupNameInput(thread.name);
      setEditingGroupName(false);
    }
  }, [open, dmAgent, thread, isDm]);

  if (!thread || !host) return null;

  const hostAgents = agents.filter((a) => a.hostId === host.id);
  const realWorkspaces = workspaces.filter(
    (w) => w.id !== 'ws_shared' && w.rootPath && w.name !== 'Codex 任务区' && w.name !== 'Claude 临时工作区',
  );

  return (
    <DrawerShell open={open} onClose={onClose} title={isDm ? pick('Agent 详情', 'Agent Details') : pick('群聊详情', 'Group Details')}>
      {isDm && dmAgent ? (
        <div className="space-y-4">
          <div className="flex flex-col items-center py-2 text-center">
            <AgentAvatar name={nameInput.trim() || dmAgent.name} grad={dmAgent.grad} size={74} />
            {!editingProfile ? (
              <>
                <div className="mt-2.5 flex items-center gap-1.5">
                  <span className="text-xl font-bold">{dmAgent.name}</span>
                  {onUpdateProfile && (
                    <button
                      type="button"
                      onClick={() => setEditingProfile(true)}
                      title={pick('编辑名称、角色与 AI 引擎', 'Edit name, role & AI engine')}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
                    >
                      <Pencil size={13} />
                    </button>
                  )}
                </div>
                <div className="mt-1 flex items-center gap-2 text-xs text-[var(--ink-2)]">
                  <span>{dmAgent.role}</span>
                  <span>·</span>
                  <EnginePill engine={dmAgent.engine} />
                </div>
              </>
            ) : (
              <div className="mt-3 w-full space-y-2.5 rounded-2xl bg-[var(--fill-2)] p-3.5 text-left">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">{pick('名称', 'Name')}</label>
                  <input
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    placeholder="例如：MuseDesk 负责人"
                    className="h-9 w-full rounded-xl bg-[var(--surface-solid)] px-3 text-sm font-medium outline-none focus:ring-2 focus:ring-[var(--accent)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">{pick('角色 / 职责', 'Role')}</label>
                  <input
                    value={roleInput}
                    onChange={(e) => setRoleInput(e.target.value)}
                    placeholder="例如：全栈开发 / 产品经理"
                    className="h-9 w-full rounded-xl bg-[var(--surface-solid)] px-3 text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]"
                  />
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {ROLES.filter((r) => r.name !== '自定义').map((r) => (
                      <button
                        key={r.name}
                        type="button"
                        onClick={() => setRoleInput(r.name)}
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium transition ${
                          roleInput === r.name
                            ? 'bg-[var(--accent)] text-white'
                            : 'bg-[var(--surface-solid)] text-[var(--ink-2)] hover:text-[var(--ink)]'
                        }`}
                      >
                        {r.name}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">{pick('AI 引擎', 'AI Engine')}</label>
                  <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--surface-solid)] p-1">
                    {ENGINES.map((e) => (
                      <button
                        key={e}
                        type="button"
                        onClick={() => setEngineInput(e)}
                        className={`h-8 rounded-lg text-xs font-semibold transition ${
                          engineInput === e ? 'bg-[var(--accent)] text-white shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                        }`}
                      >
                        {e}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setNameInput(dmAgent.name);
                      setRoleInput(dmAgent.role);
                      setEngineInput(dmAgent.engine);
                      setEditingProfile(false);
                    }}
                    className="h-8 rounded-full bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink-2)]"
                  >
                    {pick('取消', 'Cancel')}
                  </button>
                  <button
                    type="button"
                    disabled={
                      !nameInput.trim() ||
                      (nameInput.trim() === dmAgent.name && roleInput.trim() === dmAgent.role && engineInput === dmAgent.engine)
                    }
                    onClick={() => {
                      if (nameInput.trim() !== dmAgent.name || roleInput.trim() !== dmAgent.role) {
                        onUpdateProfile?.(dmAgent.id, nameInput.trim(), roleInput.trim() || dmAgent.role);
                      }
                      if (engineInput !== dmAgent.engine) {
                        onSwitchEngine(thread.id, dmAgent.id, engineInput);
                      }
                      setEditingProfile(false);
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white disabled:opacity-40"
                  >
                    <Check size={12} strokeWidth={2.8} />
                    {pick('保存修改', 'Save')}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div>
            <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">{pick('AI 引擎', 'AI Engine')}</div>
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--fill)] p-1">
              {ENGINES.map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => onSwitchEngine(thread.id, dmAgent.id, e)}
                  className={`h-8 rounded-lg text-[13px] font-semibold transition ${
                    dmAgent.engine === e ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'
                  }`}
                >
                  {e}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-[var(--ink-2)]">切换引擎后，之前的上下文和当前代码目录都会完整保留。</p>
          </div>

          {onSetPermission && (
            <div>
              <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">{pick('执行权限', 'Execution Mode')}</div>
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--fill)] p-1">
                <button
                  type="button"
                  onClick={() => onSetPermission(dmAgent.id, 'auto')}
                  className={`inline-flex h-8.5 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${
                    (dmAgent.permissionMode ?? 'auto') === 'auto'
                      ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
                      : 'text-[var(--ink-2)]'
                  }`}
                >
                  <Zap size={13} className="text-amber-500" />
                  {pick('自动执行', 'Auto Execute')}
                </button>
                <button
                  type="button"
                  onClick={() => onSetPermission(dmAgent.id, 'ask')}
                  className={`inline-flex h-8.5 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${
                    dmAgent.permissionMode === 'ask'
                      ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
                      : 'text-[var(--ink-2)]'
                  }`}
                >
                  <Shield size={13} className="text-[var(--accent)]" />
                  {pick('手动审批', 'Ask Approval')}
                </button>
              </div>
              <p className="mt-1.5 text-xs text-[var(--ink-2)]">
                自动执行模式下，Agent 可直接运行命令、改文件，不再每步卡住等你点允许。
              </p>
            </div>
          )}

          <div>
            <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">{pick('工作目录', 'Workspace Directory')}</div>
            <div className="space-y-2 rounded-2xl bg-[var(--fill-2)] p-3.5">
              {onSetWorkspace && (
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setWsInput('__general__');
                      onSetWorkspace(dmAgent.id, '__general__');
                    }}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                      dmAgent.workspace.includes('/.musedesk/general')
                        ? 'bg-[var(--accent)] text-white'
                        : 'bg-[var(--surface-solid)] text-[var(--ink-2)] hover:text-[var(--ink)]'
                    }`}
                  >
                    不绑定项目（通用）
                  </button>
                  {realWorkspaces.slice(0, 6).map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => {
                        setWsInput(w.rootPath);
                        onSetWorkspace(dmAgent.id, w.rootPath);
                      }}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                        dmAgent.workspace === w.rootPath
                          ? 'bg-[var(--accent)] text-white'
                          : 'bg-[var(--surface-solid)] text-[var(--ink-2)] hover:text-[var(--ink)]'
                      }`}
                    >
                      {w.name}
                    </button>
                  ))}
                </div>
              )}
              {onSetWorkspace ? (
                <div className="flex gap-1.5">
                  <input
                    value={wsInput}
                    onChange={(e) => setWsInput(e.target.value)}
                    className="h-8.5 min-w-0 flex-1 rounded-xl bg-[var(--surface-solid)] px-2.5 font-mono text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]"
                  />
                  <button
                    type="button"
                    disabled={!wsInput.trim() || wsInput.trim() === dmAgent.workspace}
                    onClick={() => onSetWorkspace(dmAgent.id, wsInput)}
                    className="h-8.5 shrink-0 rounded-xl bg-[var(--accent)] px-3 text-xs font-semibold text-white disabled:opacity-40"
                  >
                    保存
                  </button>
                </div>
              ) : (
                <div className="break-all font-mono text-xs font-medium">{dmAgent.workspace}</div>
              )}
              <div className="text-xs text-[var(--ink-2)]">运行在 {host.name}</div>
            </div>
          </div>

          <div>
            <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">所在群聊</div>
            <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
              {threads.filter((g) => g.type === 'group' && g.members.includes(dmAgent.id)).length === 0 ? (
                <div className="px-4 py-3 text-xs text-[var(--ink-3)]">还没有加入群聊</div>
              ) : (
                threads
                  .filter((g) => g.type === 'group' && g.members.includes(dmAgent.id))
                  .map((g) => (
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
                        members={g.members.map((id) => agents.find((x) => x.id === id)).filter(Boolean) as Agent[]}
                        fallbackName={g.name}
                        size={30}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{g.name}</div>
                        <div className="text-xs text-[var(--ink-2)]">{g.members.length} 位成员</div>
                      </div>
                      <ChevronRight size={15} className="text-[var(--ink-3)]" />
                    </button>
                  ))
              )}
            </div>
          </div>

          {(onClearThread || onDeleteAgent) && (
            <div className="space-y-2 pt-2">
              <div className="text-xs font-semibold text-[var(--ink-2)]">{pick('对话与管理', 'Thread & Management')}</div>
              {onClearThread && (
                <button
                  type="button"
                  onClick={() => {
                    if (!confirmClear) {
                      setConfirmClear(true);
                      setConfirmDelete(false);
                      return;
                    }
                    onClearThread(thread.id);
                    onClose();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-left transition hover:bg-[var(--fill)]"
                >
                  <Eraser size={15} className="shrink-0 text-amber-500" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-[var(--ink)]">
                      {confirmClear ? pick('再点一次，确认清空当前对话', 'Click again to confirm clear') : pick('清空对话记录', 'Clear Conversation')}
                    </div>
                    <div className="text-xs text-[var(--ink-2)]">
                      {pick('重置上下文开启新话题，保留 Agent 与工作目录', 'Start a fresh topic while keeping this Agent and workspace')}
                    </div>
                  </div>
                </button>
              )}
              {onDeleteAgent && (
                <button
                  type="button"
                  onClick={() => {
                    if (!confirmDelete) {
                      setConfirmDelete(true);
                      setConfirmClear(false);
                      return;
                    }
                    onDeleteAgent(dmAgent.id);
                    onClose();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-left transition hover:bg-red-500/10"
                >
                  <Trash2 size={15} className="shrink-0 text-red-500" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-red-500">
                      {confirmDelete
                        ? pick(`再点一次，确认删除「${dmAgent.name}」`, `Click again to delete "${dmAgent.name}"`)
                        : pick('删除此 Agent', 'Delete Agent')}
                    </div>
                    <div className="text-xs text-[var(--ink-2)]">
                      {pick('仅移除该联系人及单聊，不影响本地代码与原生历史', 'Removes only this contact; local code & native history stay intact')}
                    </div>
                  </div>
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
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
                  onClick={() => setEditingGroupName(true)}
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
            <div className="mt-0.5 text-xs text-[var(--ink-2)]">{thread.members.length} 位成员 · 共用工作目录</div>
          </div>

          <div>
            <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">成员</div>
            <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
              {thread.members.map((id) => {
                const a = agents.find((x) => x.id === id);
                if (!a) return null;
                const isLead = thread.lead === id;
                return (
                  <div key={id} className="flex items-center gap-3 px-3.5 py-2.5">
                    <AgentAvatar name={a.name} grad={a.grad} size={34} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-sm font-medium">
                        <span className="truncate">{a.name}</span>
                        {isLead && <span className="rounded-full bg-[var(--fill-strong)] px-2 py-0.5 text-[10.5px]">组长</span>}
                      </div>
                      <div className="text-xs text-[var(--ink-2)]">
                        {a.role} · {a.engine}
                      </div>
                    </div>
                    {!isLead && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateGroup(thread.id, 'setLead', a.rawId);
                            onClose();
                          }}
                          className="rounded-md px-2 py-1 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                        >
                          设为组长
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateGroup(thread.id, 'remove', a.rawId);
                            onClose();
                          }}
                          className="rounded-md px-2 py-1 text-xs font-medium text-red-500 hover:bg-red-500/10"
                        >
                          移出
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">拉人进群</div>
            <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
              {hostAgents.filter((a) => !thread.members.includes(a.id)).length === 0 ? (
                <div className="px-4 py-3 text-xs text-[var(--ink-3)]">当前主机的所有 Agent 都在群里了</div>
              ) : (
                hostAgents
                  .filter((a) => !thread.members.includes(a.id))
                  .map((a) => (
                    <div key={a.id} className="flex items-center gap-3 px-3.5 py-2.5">
                      <AgentAvatar name={a.name} grad={a.grad} size={34} />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium">{a.name}</div>
                        <div className="text-xs text-[var(--ink-2)]">
                          {a.role} · {a.engine}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateGroup(thread.id, 'add', a.rawId);
                          onClose();
                        }}
                        className="inline-flex h-7.5 w-7.5 items-center justify-center rounded-full bg-[var(--accent)] text-white"
                        aria-label={`拉 ${a.name} 进群`}
                      >
                        <Plus size={15} />
                      </button>
                    </div>
                  ))
              )}
            </div>
            <p className="mt-2 text-xs text-[var(--ink-2)]">全群共用一份代码，写入租约保证同一时刻只有一位成员改文件。</p>
          </div>

          {(onClearThread || onDeleteGroup) && (
            <div className="space-y-2 pt-2">
              <div className="text-xs font-semibold text-[var(--ink-2)]">群聊管理</div>
              {onClearThread && (
                <button
                  type="button"
                  onClick={() => {
                    if (!confirmClear) {
                      setConfirmClear(true);
                      setConfirmDelete(false);
                      return;
                    }
                    onClearThread(thread.id);
                    onClose();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-left transition hover:bg-[var(--fill)]"
                >
                  <Eraser size={15} className="shrink-0 text-amber-500" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-[var(--ink)]">
                      {confirmClear ? '再点一次，确认清空群聊记录' : '清空群聊记录'}
                    </div>
                    <div className="text-xs text-[var(--ink-2)]">重置全群上下文开启新话题，成员配置保持不变</div>
                  </div>
                </button>
              )}
              {onDeleteGroup && (
                <button
                  type="button"
                  onClick={() => {
                    if (!confirmDelete) {
                      setConfirmDelete(true);
                      setConfirmClear(false);
                      return;
                    }
                    onDeleteGroup(thread.id);
                    onClose();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-left transition hover:bg-red-500/10"
                >
                  <Trash2 size={15} className="shrink-0 text-red-500" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-red-500">
                      {confirmDelete ? `再点一次，确认解散「${thread.name}」` : '解散此群聊'}
                    </div>
                    <div className="text-xs text-[var(--ink-2)]">仅解散群聊会话，群内 Agent 及其单聊均保留</div>
                  </div>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </DrawerShell>
  );
}

export function DiffDrawer({
  open,
  onClose,
  diff,
  onCommit,
}: {
  open: boolean;
  onClose: () => void;
  diff: DiffState;
  onCommit: () => void;
}) {
  return (
    <DrawerShell
      open={open}
      onClose={onClose}
      title="代码改动"
      footer={
        <>
          <button type="button" onClick={onClose} className="h-9.5 rounded-full bg-[var(--fill)] px-4 text-sm font-semibold">
            关闭
          </button>
          <button
            type="button"
            onClick={() => {
              onCommit();
              onClose();
            }}
            className="h-9.5 rounded-full bg-[var(--accent)] px-4.5 text-sm font-semibold text-white"
          >
            提交代码
          </button>
        </>
      }
    >
      <p className="mb-3 text-xs text-[var(--ink-2)]">
        {diff.loading
          ? '正在向主机获取 Git 状态…'
          : diff.changedFiles.length > 0
            ? `分支 ${diff.branch}，共 ${diff.changedFiles.length} 个改动文件。`
            : `分支 ${diff.branch || 'HEAD'} 干净，暂无未提交改动。`}
      </p>

      <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
        {diff.changedFiles.length === 0 ? (
          <div className="px-4 py-3 text-xs text-[var(--ink-3)]">{diff.loading ? '读取中…' : '暂无未提交改动'}</div>
        ) : (
          diff.changedFiles.map((f) => (
            <div key={f} className="flex items-center justify-between gap-2 px-4 py-2.5">
              <span className="truncate font-mono text-xs font-medium">{f}</span>
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-bold text-amber-500">变更</span>
            </div>
          ))
        )}
      </div>

      <div className="mt-3.5 overflow-x-auto rounded-2xl bg-[#14161f] py-3 font-mono text-xs leading-6 text-zinc-200">
        {diff.diffText ? (
          diff.diffText
            .split('\n')
            .slice(0, 140)
            .map((line, i) => (
              <div
                key={i}
                className={`px-4 whitespace-pre ${
                  line.startsWith('+') && !line.startsWith('+++')
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : line.startsWith('@@')
                      ? 'text-zinc-500'
                      : ''
                }`}
              >
                {line || ' '}
              </div>
            ))
        ) : (
          <div className="px-4 text-zinc-500">{diff.loading ? '等待主机返回 diff…' : '工作区干净'}</div>
        )}
      </div>
    </DrawerShell>
  );
}
