import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Loader2, RefreshCw } from 'lucide-react';
import { APPLE_SPRING, ENGINE_HEX, ENGINES } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { WsConnectionStatus } from '@/lib/ws';
import { QuotaRing } from '@/components/QuotaRing';
import type { Agent, EngineKey, Host } from '@/types/musedesk';

interface DynamicIslandProps {
  authenticated: boolean;
  host: Host | null;
  agents: Agent[];
  flashText: string | null;
  wsStatus?: WsConnectionStatus;
  probingEngines?: boolean;
  onOpenAuth?: () => void;
  onOpenWizard?: () => void;
  onOpenHostDetail?: () => void;
  onOpenAccounts?: (engine?: EngineKey) => void;
  onRefreshQuota?: () => void;
  onSwapEngine?: (from: EngineKey, to: EngineKey) => void;
  activeAccountLabels?: Partial<Record<EngineKey, string>>;
}

export function DynamicIsland({
  authenticated,
  host,
  agents,
  flashText,
  wsStatus = 'connected',
  probingEngines = false,
  onOpenAuth,
  onOpenWizard,
  onOpenHostDetail,
  onOpenAccounts,
  onRefreshQuota,
  onSwapEngine,
  activeAccountLabels,
}: DynamicIslandProps) {
  const { pick } = useT();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (open && rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const waiting = host ? agents.find((a) => a.hostId === host.id && a.status === 'waiting') : undefined;
  const working = host ? agents.filter((a) => a.hostId === host.id && a.status === 'working') : [];
  const lowEngine = host ? ENGINES.find((e) => host.engines[e]?.logged && host.usage[e].used >= 80) : undefined;
  const swapTarget =
    host && lowEngine
      ? ENGINES.filter((e) => e !== lowEngine && host.engines[e]?.logged).sort(
          (a, b) => host.usage[a].used - host.usage[b].used,
        )[0]
      : undefined;
  const lowUsers = host && lowEngine ? agents.filter((a) => a.hostId === host.id && a.engine === lowEngine) : [];

  const handleCompactClick = () => {
    if (!authenticated) {
      onOpenAuth?.();
      return;
    }
    setOpen((v) => !v);
  };

  return (
    <div
      ref={rootRef}
      className="pointer-events-none absolute inset-x-0 top-[max(0.75rem,env(safe-area-inset-top))] z-50 flex justify-center px-3"
    >
      <motion.div
        layout
        transition={APPLE_SPRING}
        className="pointer-events-auto overflow-hidden bg-black text-white shadow-[0_18px_46px_-18px_rgba(0,0,0,0.65)] ring-1 ring-white/15"
        style={{
          borderRadius: open ? 30 : 999,
          width: open ? 'min(400px, calc(100vw - 24px))' : 'auto',
        }}
      >
        {!open ? (
          <button
            type="button"
            onClick={handleCompactClick}
            className="flex h-9.5 max-w-[calc(100vw-130px)] items-center gap-2 px-3 text-[12.5px] font-medium whitespace-nowrap transition hover:bg-white/5 sm:h-10 sm:max-w-none sm:gap-2.5 sm:px-4 sm:text-[13px]"
            aria-expanded={open}
            aria-label={pick('查看 AI 额度和实时状态', 'Inspect AI quotas and live status')}
          >
            {flashText ? (
              <>
                <span className="inline-flex h-4.5 w-4.5 items-center justify-center rounded-full bg-[#30d158] text-black">
                  <Check size={12} strokeWidth={3} />
                </span>
                <span>{flashText}</span>
              </>
            ) : !authenticated ? (
              <>
                <span className="h-2 w-2 rounded-full bg-[#0a84ff] animate-pulse" />
                <span className="text-white/75">{pick('请登录 MuseDesk', 'Sign in to MuseDesk')}</span>
              </>
            ) : !host ? (
              <>
                <span className="h-2 w-2 rounded-full bg-[#0a84ff] animate-pulse" />
                <span>{pick('尚未接入主机 · 等待配对', 'No host paired yet')}</span>
              </>
            ) : wsStatus === 'connecting' || wsStatus === 'reconnecting' ? (
              <>
                <Loader2 size={14} className="animate-spin text-sky-400" />
                <span>
                  {wsStatus === 'reconnecting'
                    ? pick(`正在重连 ${host.name}…`, `Reconnecting ${host.name}…`)
                    : pick(`正在连接 ${host.name}…`, `Connecting ${host.name}…`)}
                </span>
              </>
            ) : host.status !== 'online' ? (
              <>
                <span className="h-2 w-2 rounded-full bg-[#ff9f0a]" />
                <span className="text-white/70">{pick(`${host.name} 离线`, `${host.name} offline`)}</span>
              </>
            ) : probingEngines ? (
              <>
                <Loader2 size={14} className="animate-spin text-sky-400" />
                <span>{pick('正在检测三个终端…', 'Probing local engines…')}</span>
              </>
            ) : waiting ? (
              <>
                <span className="h-2 w-2 rounded-full bg-[#ff9f0a] animate-ping" />
                <span>{pick(`${waiting.name} 等你确认`, `${waiting.name} needs approval`)}</span>
              </>
            ) : working.length > 0 ? (
              <>
                <span className="inline-flex h-3 items-end gap-0.5">
                  <i className="eq-bar block h-full w-0.5 rounded bg-[#0a84ff]" />
                  <i className="eq-bar block h-full w-0.5 rounded bg-[#7d7aff]" />
                  <i className="eq-bar block h-full w-0.5 rounded bg-[#64d2ff]" />
                </span>
                <span>
                  {working.length === 1
                    ? pick(`${working[0].name} 正在工作`, `${working[0].name} working`)
                    : pick(`${working.length} 位 Agent 工作中`, `${working.length} agents working`)}
                </span>
              </>
            ) : (
              <span className="text-white/75">
                {lowEngine
                  ? pick(`${lowEngine} 剩余 ${100 - host.usage[lowEngine].used}%`, `${lowEngine} ${100 - host.usage[lowEngine].used}% left`)
                  : pick(`${host.name} 在线`, `${host.name} online`)}
              </span>
            )}

            {host && (
              <span className="ml-1 inline-flex items-center gap-1.5 border-l border-white/15 pl-2.5">
                {ENGINES.map((e) => {
                  const logged = Boolean(host.engines[e]?.logged);
                  const rem = logged ? Math.max(0, Math.min(100, 100 - host.usage[e].used)) : 0;
                  const ringColor = !logged
                    ? ENGINE_HEX[e]
                    : rem <= 10
                      ? '#ff453a'
                      : rem <= 20
                        ? '#ff9f0a'
                        : ENGINE_HEX[e];
                  return (
                    <QuotaRing
                      key={e}
                      pct={rem}
                      color={ringColor}
                      size={17}
                      stroke={2.6}
                    />
                  );
                })}
              </span>
            )}
          </button>
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key="expanded"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.22 }}
              className="p-4.5"
            >
              {!host ? (
                <div>
                  <div className="mb-2 flex items-baseline justify-between">
                    <span className="text-[16px] font-semibold">{pick('接入主机', 'Connect Host')}</span>
                    <span className="text-xs text-white/50">{pick('尚未配对', 'Not paired')}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3 rounded-2xl bg-white/10 p-3.5 text-[13px] text-white/85">
                    <span>
                      {pick(
                        '配对你的电脑后，这里会实时读取本机三家 AI 客户端的真实额度。',
                        'Pair your machine to see real-time quotas from all three local AI clients.',
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onOpenWizard?.();
                      }}
                      className="shrink-0 rounded-full bg-[#0a84ff] px-3.5 py-1.5 text-xs font-semibold text-white"
                    >
                      {pick('立即接入', 'Connect')}
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  <div className="mb-2 flex items-baseline justify-between">
                    <span className="flex items-center gap-2 text-[16px] font-semibold tracking-tight">
                      <span>{pick('AI 实时额度', 'Live AI Quotas')}</span>
                      {probingEngines && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-2 py-0.5 text-[11px] font-medium text-sky-300">
                          <Loader2 size={11} className="animate-spin" /> {pick('检测中', 'Probing')}
                        </span>
                      )}
                    </span>
                    <span className="text-xs text-white/50">
                      {host.name} ·{' '}
                      {wsStatus === 'connecting' || wsStatus === 'reconnecting'
                        ? pick('连接中…', 'Connecting…')
                        : host.status === 'online'
                          ? pick('在线', 'Online')
                          : pick('离线', 'Offline')}
                    </span>
                  </div>
                  <div className="divide-y divide-white/10">
                    {ENGINES.map((e) => {
                      const logged = host.engines[e]?.logged;
                      const u = host.usage[e];
                      const rem = logged ? Math.max(0, Math.min(100, 100 - u.used)) : 0;
                      const ringColor = !logged
                        ? ENGINE_HEX[e]
                        : rem <= 10
                          ? '#ff453a'
                          : rem <= 20
                            ? '#ff9f0a'
                            : ENGINE_HEX[e];
                      return (
                        <div key={e} className="flex items-center gap-3.5 py-2.5">
                          <QuotaRing pct={rem} color={ringColor} size={44} stroke={4.2} showLabel={logged} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 text-[14.5px] font-semibold">
                              <span>{e}</span>
                              {activeAccountLabels?.[e] && (
                                <span className="max-w-[96px] truncate rounded-full bg-white/12 px-2 py-0.5 text-[10.5px] font-semibold text-sky-300">
                                  {activeAccountLabels[e]}
                                </span>
                              )}
                              <span className="text-xs font-medium text-white/55">
                                {logged ? u.plan : pick('未登录', 'Signed out')}
                              </span>
                              {logged && rem <= 20 && (
                                <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-400">
                                  {pick('余量低', 'Low')}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-xs leading-snug text-white/60">
                              {logged
                                ? u.detail || `${pick('剩余', 'Left')} ${rem}%${u.reset ? ` · ${u.reset}` : ''}`
                                : pick('未在这台主机检测到登录态', 'Not signed in on this host')}
                            </div>
                          </div>
                          {logged ? (
                            <div className="shrink-0 text-right">
                              <div className="text-[16px] font-semibold tabular-nums">{u.today}</div>
                              <div className="text-[11px] text-white/45">{pick('今日回复', 'Today')}</div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setOpen(false);
                                onOpenHostDetail?.();
                              }}
                              className="shrink-0 rounded-full bg-[#0a84ff] px-3 py-1 text-xs font-semibold text-white"
                            >
                              {pick('详情', 'Details')}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {onSwapEngine && lowEngine && swapTarget && lowUsers.length > 0 && (
                    <div className="mt-2 flex items-center justify-between gap-2 rounded-2xl bg-white/10 px-3.5 py-2.5 text-xs text-white/90">
                      <span>
                        {pick(
                          `${lowEngine} 快用完了，${lowUsers.map((a) => a.name).join('、')} 正在用它。`,
                          `${lowEngine} is running low (${lowUsers.map((a) => a.name).join(', ')}).`,
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onSwapEngine(lowEngine, swapTarget);
                          setOpen(false);
                        }}
                        className="shrink-0 rounded-full bg-[#0a84ff] px-3 py-1 font-semibold text-white"
                      >
                        {pick(`换成 ${swapTarget}`, `Switch to ${swapTarget}`)}
                      </button>
                    </div>
                  )}

                  {onOpenAccounts && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onOpenAccounts(lowEngine || 'Codex');
                      }}
                      className="mt-2.5 flex w-full items-center justify-between gap-2 rounded-2xl bg-white/10 px-3.5 py-2.5 text-left text-xs text-white/90 transition hover:bg-white/15"
                    >
                      <div>
                        <div className="font-semibold text-white">{pick('AI 多账号池 · 同引擎轮换', 'AI Account Pool · Multi-Login')}</div>
                        <div className="text-[11px] text-white/55">
                          {pick('添加备用号、查看各号余量、0% 自动切换不断线', 'Add backup logins & auto-rotate on 0% quota')}
                        </div>
                      </div>
                      <span className="shrink-0 rounded-full bg-[#0a84ff] px-3 py-1 font-semibold text-white">
                        {pick('管理', 'Manage')}
                      </span>
                    </button>
                  )}

                  <div className="mt-3 flex items-center justify-between text-[11px] text-white/45">
                    <span>{pick('圆环表示剩余可用额度，读取自本机客户端', 'Rings show remaining local client quota')}</span>
                    {onRefreshQuota && (
                      <button
                        type="button"
                        disabled={probingEngines || host.status !== 'online'}
                        onClick={onRefreshQuota}
                        className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <RefreshCw size={11} className={probingEngines ? 'animate-spin' : ''} />
                        {probingEngines ? pick('检测中…', 'Refreshing…') : pick('刷新额度', 'Refresh')}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        )}
      </motion.div>
    </div>
  );
}
