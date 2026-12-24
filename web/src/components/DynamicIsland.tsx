import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Loader2, RefreshCw } from 'lucide-react';
import { APPLE_SPRING, ENGINE_HEX, ENGINES } from '@/lib/constants';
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
  onRefreshQuota?: () => void;
  onSwapEngine?: (from: EngineKey, to: EngineKey) => void;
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
  onRefreshQuota,
  onSwapEngine,
}: DynamicIslandProps) {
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
            aria-label="查看 AI 额度和实时状态"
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
                <span className="text-white/75">请登录 MuseDesk</span>
              </>
            ) : !host ? (
              <>
                <span className="h-2 w-2 rounded-full bg-[#0a84ff] animate-pulse" />
                <span>尚未接入主机 · 等待配对</span>
              </>
            ) : wsStatus === 'connecting' || wsStatus === 'reconnecting' ? (
              <>
                <Loader2 size={14} className="animate-spin text-sky-400" />
                <span>{wsStatus === 'reconnecting' ? `正在重连 ${host.name}…` : `正在连接 ${host.name}…`}</span>
              </>
            ) : host.status !== 'online' ? (
              <>
                <span className="h-2 w-2 rounded-full bg-[#ff9f0a]" />
                <span className="text-white/70">{host.name} 离线</span>
              </>
            ) : probingEngines ? (
              <>
                <Loader2 size={14} className="animate-spin text-sky-400" />
                <span>正在检测三个终端…</span>
              </>
            ) : waiting ? (
              <>
                <span className="h-2 w-2 rounded-full bg-[#ff9f0a] animate-ping" />
                <span>{waiting.name} 等你确认</span>
              </>
            ) : working.length > 0 ? (
              <>
                <span className="inline-flex h-3 items-end gap-0.5">
                  <i className="eq-bar block h-full w-0.5 rounded bg-[#0a84ff]" />
                  <i className="eq-bar block h-full w-0.5 rounded bg-[#7d7aff]" />
                  <i className="eq-bar block h-full w-0.5 rounded bg-[#64d2ff]" />
                </span>
                <span>{working.length === 1 ? `${working[0].name} 正在工作` : `${working.length} 位 Agent 工作中`}</span>
              </>
            ) : (
              <span className="text-white/75">
                {lowEngine ? `${lowEngine} 剩余 ${100 - host.usage[lowEngine].used}%` : `${host.name} 在线`}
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
                    <span className="text-[16px] font-semibold">接入主机</span>
                    <span className="text-xs text-white/50">尚未配对</span>
                  </div>
                  <div className="flex items-center justify-between gap-3 rounded-2xl bg-white/10 p-3.5 text-[13px] text-white/85">
                    <span>配对你的电脑后，这里会实时读取本机三家 AI 客户端的真实额度。</span>
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onOpenWizard?.();
                      }}
                      className="shrink-0 rounded-full bg-[#0a84ff] px-3.5 py-1.5 text-xs font-semibold text-white"
                    >
                      立即接入
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  <div className="mb-2 flex items-baseline justify-between">
                    <span className="flex items-center gap-2 text-[16px] font-semibold tracking-tight">
                      <span>AI 实时额度</span>
                      {probingEngines && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-2 py-0.5 text-[11px] font-medium text-sky-300">
                          <Loader2 size={11} className="animate-spin" /> 检测中
                        </span>
                      )}
                    </span>
                    <span className="text-xs text-white/50">
                      {host.name} ·{' '}
                      {wsStatus === 'connecting' || wsStatus === 'reconnecting'
                        ? '连接中…'
                        : host.status === 'online'
                          ? '在线'
                          : '离线'}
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
                              <span className="text-xs font-medium text-white/55">{logged ? u.plan : '未登录'}</span>
                              {logged && rem <= 20 && (
                                <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-400">
                                  余量低
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-xs leading-snug text-white/60">
                              {logged
                                ? u.detail || `剩余 ${rem}%${u.reset ? ` · ${u.reset}` : ''}`
                                : '未在这台主机检测到登录态'}
                            </div>
                          </div>
                          {logged ? (
                            <div className="shrink-0 text-right">
                              <div className="text-[16px] font-semibold tabular-nums">{u.today}</div>
                              <div className="text-[11px] text-white/45">今日回复</div>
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
                              详情
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {onSwapEngine && lowEngine && swapTarget && lowUsers.length > 0 && (
                    <div className="mt-2 flex items-center justify-between gap-2 rounded-2xl bg-white/10 px-3.5 py-2.5 text-xs text-white/90">
                      <span>
                        {lowEngine} 快用完了，{lowUsers.map((a) => a.name).join('、')} 正在用它。
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onSwapEngine(lowEngine, swapTarget);
                          setOpen(false);
                        }}
                        className="shrink-0 rounded-full bg-[#0a84ff] px-3 py-1 font-semibold text-white"
                      >
                        换成 {swapTarget}
                      </button>
                    </div>
                  )}

                  <div className="mt-3 flex items-center justify-between text-[11px] text-white/45">
                    <span>圆环表示剩余可用额度，读取自本机客户端</span>
                    {onRefreshQuota && (
                      <button
                        type="button"
                        disabled={probingEngines || host.status !== 'online'}
                        onClick={onRefreshQuota}
                        className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <RefreshCw size={11} className={probingEngines ? 'animate-spin' : ''} />
                        {probingEngines ? '检测中…' : '刷新额度'}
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
