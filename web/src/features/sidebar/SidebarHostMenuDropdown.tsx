import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown, Info, Plus, Sparkles } from 'lucide-react';
import { HostIcon } from '@/components/Avatar';
import { formatSharedScopeLabel, isIsolatedTenantHost, isSharedScopeMemberHost } from '@/features/team/teamApi';
import { APPLE_SPRING } from '@/lib/constants';
import type { Host, User } from '@/types/musedesk';

export interface SidebarHostMenuDropdownProps {
  user: User | null;
  hosts: Host[];
  activeHost: Host | null;
  activeHostId: string | null;
  isSimple: boolean;
  isZh: boolean;
  isSharedMember: boolean;
  isIsolatedTenant: boolean;
  isNonOwner: boolean;
  hostMenuOpen: boolean;
  onToggleHostMenu: () => void;
  onCloseHostMenu: () => void;
  onSelectHost: (hostId: string) => void;
  onOpenWizard: () => void;
  onOpenHostDetail: () => void;
  pick: (zh: string, en: string) => string;
}

export function SidebarHostMenuDropdown({
  user, hosts, activeHost, activeHostId, isSimple, isZh,
  isSharedMember, isIsolatedTenant, isNonOwner, hostMenuOpen,
  onToggleHostMenu, onCloseHostMenu, onSelectHost, onOpenWizard, onOpenHostDetail, pick,
}: SidebarHostMenuDropdownProps) {
  const roleBadge = isIsolatedTenant ? (
    <span data-testid="isolated-tenant-host-badge" className="rounded-full bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:text-violet-300">
      {pick('独立隔离区', 'Isolated')}
    </span>
  ) : isSharedMember ? (
    <span data-testid="shared-host-badge" className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
      {pick('共享', 'Shared')}
    </span>
  ) : null;

  return (
    <div className="relative mt-1" onClick={(e) => e.stopPropagation()}>
      {isSimple && activeHost && hosts.length <= 1 ? (
        <div className="-ml-1.5 inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-xs text-[var(--ink-2)]">
          <span className={`h-2 w-2 rounded-full ${activeHost.status === 'online' ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
          <span className="max-w-[175px] truncate">{activeHost.name}</span>
          {roleBadge}
        </div>
      ) : isSimple && !activeHost ? (
        <button
          type="button"
          onClick={() => { if (user) onOpenWizard(); }}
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
            onClick={() => { if (user) onToggleHostMenu(); }}
            className="-ml-1.5 inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-xs text-[var(--ink-2)] hover:bg-[var(--fill-2)]"
          >
            <span className={`h-2 w-2 rounded-full ${activeHost?.status === 'online' ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
            <span className="max-w-[165px] truncate">
              {activeHost ? activeHost.name : user ? pick('尚未接入主机', 'No host paired') : pick('未登录', 'Not signed in')}
            </span>
            {roleBadge}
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
                      onClick={() => { onCloseHostMenu(); onSelectHost(h.id); }}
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
                      onClick={() => { onCloseHostMenu(); onOpenWizard(); }}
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
                        onClick={() => { onCloseHostMenu(); onOpenHostDetail(); }}
                        className="flex w-full items-center gap-2.5 rounded-xl p-2 text-left text-sm font-semibold hover:bg-[var(--fill-2)]"
                      >
                        <span className="inline-flex h-7.5 w-7.5 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                          <Info size={15} />
                        </span>
                        主机详情
                      </button>
                    )}

                    <div className="my-1.5 h-px bg-[var(--sep)]" />
                    <Link to="/demo" className="flex w-full items-center gap-2.5 rounded-xl p-2 text-sm font-semibold hover:bg-[var(--fill-2)]">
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
  );
}
