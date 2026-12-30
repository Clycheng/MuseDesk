import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  ChevronDown,
  History,
  Info,
  Plus,
  Server,
  Sparkles,
  UserPlus,
  Users,
} from 'lucide-react';
import { HostIcon } from '@/components/Avatar';
import {
  formatSharedScopeLabel,
  isIsolatedTenantHost,
  isNonOwnerHost,
  isSharedScopeMemberHost,
} from '@/features/team/teamApi';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { Host, User } from '@/types/musedesk';

export interface SidebarHeaderAndHostMenuProps {
  user: User | null;
  hosts: Host[];
  activeHost: Host | null;
  activeHostId: string | null;
  isSimple: boolean;
  hostMenuOpen: boolean;
  plusOpen: boolean;
  onToggleHostMenu: () => void;
  onCloseHostMenu: () => void;
  onTogglePlusMenu: () => void;
  onClosePlusMenu: () => void;
  onSelectHost: (hostId: string) => void;
  onOpenWizard: () => void;
  onOpenHostDetail: () => void;
  onOpenHireFlow: () => void;
  onOpenGroupModal: () => void;
  onOpenArchiveModal: () => void;
  onFlash: (msg: string) => void;
}

export function SidebarHeaderAndHostMenu({
  user,
  hosts,
  activeHost,
  activeHostId,
  isSimple,
  hostMenuOpen,
  plusOpen,
  onToggleHostMenu,
  onCloseHostMenu,
  onTogglePlusMenu,
  onClosePlusMenu,
  onSelectHost,
  onOpenWizard,
  onOpenHostDetail,
  onOpenHireFlow,
  onOpenGroupModal,
  onOpenArchiveModal,
  onFlash,
}: SidebarHeaderAndHostMenuProps) {
  const { pick, locale } = useT();
  const isZh = locale !== 'en';
  const isSharedMember = isSharedScopeMemberHost(activeHost);
  const isIsolatedTenant = isIsolatedTenantHost(activeHost);
  const isNonOwner = isNonOwnerHost(activeHost);

  return (
    <div className="flex shrink-0 items-center justify-between px-4.5 pt-5 pb-3.5">
      <div>
        <Link to="/" className="inline-flex items-center gap-2.5 transition hover:opacity-85" title="返回 MuseDesk 官网">
          <img src="/logo.svg" alt="" width={34} height={34} className="rounded-[9px] shadow-sm" />
          <span className="text-[23px] font-bold tracking-tight">MuseDesk</span>
        </Link>

        <div className="relative mt-1" onClick={(e) => e.stopPropagation()}>
          {isSimple && activeHost && hosts.length <= 1 ? (
            <div className="-ml-1.5 inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-xs text-[var(--ink-2)]">
              <span
                className={`h-2 w-2 rounded-full ${
                  activeHost.status === 'online' ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'
                }`}
              />
              <span className="max-w-[175px] truncate">{activeHost.name}</span>
              {isIsolatedTenant ? (
                <span data-testid="isolated-tenant-host-badge" className="rounded-full bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:text-violet-300">
                  {pick('独立隔离区', 'Isolated')}
                </span>
              ) : isSharedMember ? (
                <span data-testid="shared-host-badge" className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                  {pick('共享', 'Shared')}
                </span>
              ) : null}
            </div>
          ) : isSimple && !activeHost ? (
            <button
              type="button"
              onClick={() => {
                if (!user) return;
                onOpenWizard();
              }}
              className="-ml-1.5 inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-xs text-[var(--ink-2)] hover:bg-[var(--fill-2)]"
            >
              <span className="h-2 w-2 rounded-full bg-[var(--ink-3)]" />
              <span className="max-w-[165px] truncate">
                {user ? pick('尚未接入电脑', 'No computer connected') : pick('未登录', 'Not signed in')}
              </span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  if (!user) return;
                  onToggleHostMenu();
                }}
                className="-ml-1.5 inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-xs text-[var(--ink-2)] hover:bg-[var(--fill-2)]"
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    activeHost?.status === 'online' ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'
                  }`}
                />
                <span className="max-w-[165px] truncate">
                  {activeHost ? activeHost.name : user ? pick('尚未接入主机', 'No host paired') : pick('未登录', 'Not signed in')}
                </span>
                {isIsolatedTenant ? (
                  <span data-testid="isolated-tenant-host-badge" className="rounded-full bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:text-violet-300">
                    {pick('独立隔离区', 'Isolated')}
                  </span>
                ) : isSharedMember ? (
                  <span data-testid="shared-host-badge" className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                    {pick('共享', 'Shared')}
                  </span>
                ) : null}
                <ChevronDown size={12} className={`transition-transform ${hostMenuOpen ? 'rotate-180' : ''}`} />
              </button>

              <AnimatePresence>
                {hostMenuOpen && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.92, y: -6 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.94, y: -4 }}
                    transition={APPLE_SPRING}
                    className="absolute top-full left-0 z-50 mt-2 w-[272px] rounded-2xl bg-[var(--surface-solid)] p-1.5 shadow-[0_24px_60px_-14px_rgba(0,0,0,0.28)] ring-1 ring-black/8 dark:ring-white/10"
                  >
                    {hosts.length === 0 ? (
                      <div className="px-3 py-2 text-xs text-[var(--ink-3)]">{pick('还没有已接入的主机', 'No paired hosts yet')}</div>
                    ) : (
                      hosts.map((h) => (
                        <button
                          key={h.id}
                          type="button"
                          onClick={() => {
                            onCloseHostMenu();
                            onSelectHost(h.id);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl p-2 text-left hover:bg-[var(--fill-2)]"
                        >
                          <HostIcon kind={h.kind} size={34} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-sm font-semibold">{h.name}</span>
                              {isIsolatedTenantHost(h) ? (
                                <span className="shrink-0 rounded-full bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:text-violet-300">
                                  {pick('独立隔离区', 'Isolated')}
                                </span>
                              ) : isSharedScopeMemberHost(h) ? (
                                <span className="shrink-0 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                  {pick('共享', 'Shared')}
                                </span>
                              ) : null}
                            </div>
                            <div className="truncate text-xs text-[var(--ink-2)]">
                              {h.status === 'online' ? pick('在线', 'Online') : pick('离线', 'Offline')}
                              {isIsolatedTenantHost(h)
                                ? ` · ${pick('独立零知情隔离区', 'Zero-Knowledge Isolated')}`
                                : isSharedScopeMemberHost(h)
                                  ? ` · ${formatSharedScopeLabel(h.sharedScope, isZh)}`
                                  : !isSimple && ` · ${h.os}`}
                            </div>
                          </div>
                          {h.id === activeHostId && <Check size={15} className="text-[var(--accent)]" />}
                        </button>
                      ))
                    )}

                    {!isSimple && !isNonOwner && (
                      <>
                        <div className="my-1.5 h-px bg-[var(--sep)]" />

                        <button
                          type="button"
                          onClick={() => {
                            onCloseHostMenu();
                            onOpenWizard();
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl p-2 text-left text-sm font-semibold hover:bg-[var(--fill-2)]"
                        >
                          <span className="inline-flex h-7.5 w-7.5 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                            <Plus size={15} />
                          </span>
                          接入新主机
                        </button>

                        {activeHost && !isNonOwner && (
                          <button
                            type="button"
                            onClick={() => {
                              onCloseHostMenu();
                              onOpenHostDetail();
                            }}
                            className="flex w-full items-center gap-2.5 rounded-xl p-2 text-left text-sm font-semibold hover:bg-[var(--fill-2)]"
                          >
                            <span className="inline-flex h-7.5 w-7.5 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                              <Info size={15} />
                            </span>
                            主机详情
                          </button>
                        )}

                        <div className="my-1.5 h-px bg-[var(--sep)]" />
                        <Link
                          to="/demo"
                          className="flex w-full items-center gap-2.5 rounded-xl p-2 text-sm font-semibold hover:bg-[var(--fill-2)]"
                        >
                          <span className="inline-flex h-7.5 w-7.5 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                            <Sparkles size={15} />
                          </span>
                          体验交互演示
                        </Link>
                      </>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </>
          )}
        </div>
      </div>

      {!isSharedMember && (
      <div className="relative" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          onClick={() => {
            if (!user) return;
            onTogglePlusMenu();
          }}
          className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-full bg-[var(--accent)] text-white shadow-[0_6px_14px_-6px_var(--accent)] transition hover:brightness-110 active:scale-90"
          aria-label="创建"
        >
          <Plus size={17} className={`transition-transform duration-300 ${plusOpen ? 'rotate-45' : ''}`} />
        </button>

        <AnimatePresence>
          {plusOpen && (
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: -6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: -4 }}
              transition={APPLE_SPRING}
              className="absolute top-full right-0 z-50 mt-2.5 w-[248px] rounded-2xl bg-[var(--surface-solid)] p-1.5 shadow-[0_24px_60px_-14px_rgba(0,0,0,0.28)] ring-1 ring-black/8 dark:ring-white/10"
            >
              <button
                type="button"
                onClick={() => {
                  onClosePlusMenu();
                  if (!activeHost) {
                    onFlash(isSimple ? pick('请先接入你的电脑', 'Please connect your computer first') : '请先接入你的第一台主机');
                    onOpenWizard();
                    return;
                  }
                  onOpenHireFlow();
                }}
                className="flex w-full items-center gap-3 rounded-xl p-2.5 text-left hover:bg-[var(--fill-2)]"
              >
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                  <UserPlus size={18} />
                </span>
                <div>
                  <div className="text-sm font-semibold">
                    {isSimple ? pick('雇佣 AI 员工', 'Hire AI Employee') : pick('创建 Agent', 'Create Agent')}
                  </div>
                  <div className="text-xs text-[var(--ink-2)]">
                    {isSimple
                      ? pick('为团队添一位专注特定岗位的 AI 员工', 'Add a dedicated AI employee for a specific role')
                      : pick('一个 Agent 就是一个对话', 'Each Agent is a persistent conversation')}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClosePlusMenu();
                  if (!activeHost) {
                    onFlash(
                      isSimple
                        ? pick('请先接入你的电脑', 'Please connect your computer first')
                        : pick('请先接入你的第一台主机', 'Please connect your first computer'),
                    );
                    onOpenWizard();
                    return;
                  }
                  onOpenGroupModal();
                }}
                className="flex w-full items-center gap-3 rounded-xl p-2.5 text-left hover:bg-[var(--fill-2)]"
              >
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                  <Users size={18} />
                </span>
                <div>
                  <div className="text-sm font-semibold">{pick('发起群聊', 'New Group Chat')}</div>
                  <div className="text-xs text-[var(--ink-2)]">
                    {isSimple
                      ? pick('拉几位成员进群，分工协作完成一件事', 'Bring team members together to collaborate on a task')
                      : pick('让几个 Agent 一起干活', 'Have multiple Agents work together')}
                  </div>
                </div>
              </button>

              {!isSimple && !isNonOwner && (
                <button
                  type="button"
                  onClick={() => {
                    onClosePlusMenu();
                    if (!activeHost) {
                      onFlash('请先接入你的第一台主机');
                      onOpenWizard();
                      return;
                    }
                    onOpenArchiveModal();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl p-2.5 text-left hover:bg-[var(--fill-2)]"
                >
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 text-amber-500">
                    <History size={18} />
                  </span>
                  <div>
                    <div className="text-sm font-semibold">接管历史会话</div>
                    <div className="text-xs text-[var(--ink-2)]">导入本机 CC / Codex / Antigravity记录</div>
                  </div>
                </button>
              )}

              {(!isSimple || !activeHost) && (
                <>
                  <div className="my-1.5 h-px bg-[var(--sep)]" />

                  <button
                    type="button"
                    onClick={() => {
                      onClosePlusMenu();
                      onOpenWizard();
                    }}
                    className="flex w-full items-center gap-3 rounded-xl p-2.5 text-left hover:bg-[var(--fill-2)]"
                  >
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                      <Server size={18} />
                    </span>
                    <div>
                      <div className="text-sm font-semibold">
                        {isSimple ? pick('接入电脑', 'Connect Computer') : pick('接入主机', 'Connect Host')}
                      </div>
                      <div className="text-xs text-[var(--ink-2)]">
                        {pick('生成配对码连接你的电脑', 'Generate a pair code for your computer')}
                      </div>
                    </div>
                  </button>
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      )}
    </div>
  );
}
