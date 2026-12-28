import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronRight, Loader2, RefreshCw } from 'lucide-react';
import {
  APPLE_SPRING,
  BUILTIN_ENGINES,
  ENGINE_HEX,
  getCustomHostEngines,
  isClaudeCompatEngine,
  isEngineReady,
  isPluginCliEngine,
  toUIEngineKey,
} from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { WsConnectionStatus } from '@/lib/ws';
import { EngineLogo } from '@/components/Avatar';
import { QuotaRing } from '@/components/QuotaRing';
import { CommandCenterPopover, DynamicIslandDecisionBadge, useLiveCommandCenter } from '@/features/command-center/CommandCenterPopover';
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
  onOpenEngines?: () => void;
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
  onOpenEngines,
  onOpenAccounts,
  onRefreshQuota,
  onSwapEngine,
  activeAccountLabels,
}: DynamicIslandProps) {
  const { pick } = useT();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [panelPos, setPanelPos] = useState<{ top: number; left: number; width: number } | null>(null);

  const updatePanelPos = useCallback(() => {
    if (typeof window === 'undefined' || !buttonRef.current) return;
    const EDGE = 12;
    const vw = window.innerWidth;
    const width = Math.min(416, Math.max(260, vw - EDGE * 2));
    const btnRect = buttonRef.current.getBoundingClientRect();
    const headerRect = rootRef.current?.closest('header')?.getBoundingClientRect();
    const top = Math.max(btnRect.bottom + 8, (headerRect?.bottom ?? btnRect.bottom) + 6);
    const idealLeft = btnRect.left + btnRect.width / 2 - width / 2;
    let minLeft = EDGE;
    let maxLeft = vw - width - EDGE;
    if (headerRect && headerRect.width >= width + EDGE * 2) {
      minLeft = Math.max(EDGE, headerRect.left + EDGE);
      maxLeft = Math.min(vw - width - EDGE, headerRect.right - width - EDGE);
    }
    const left = Math.round(Math.max(minLeft, Math.min(idealLeft, maxLeft)));
    setPanelPos({ top: Math.round(top), left, width: Math.round(width) });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePanelPos();
  }, [open, updatePanelPos]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!rootRef.current?.contains(target) && !panelRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', updatePanelPos);
    window.addEventListener('scroll', updatePanelPos, true);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updatePanelPos);
      window.removeEventListener('scroll', updatePanelPos, true);
    };
  }, [open, updatePanelPos]);

  const waiting = host ? agents.find((a) => a.hostId === host.id && a.status === 'waiting') : undefined;
  const working = host ? agents.filter((a) => a.hostId === host.id && a.status === 'working') : [];
  const { summary: pulseSummary, draftActionBusyById, selectThread, approveDraftPlan, rejectDraftPlan } = useLiveCommandCenter(host?.id, agents);
  const liveWorkingCount = Math.max(working.length, pulseSummary.workingAgents.length);
  const firstWorkingName = working[0]?.name || pulseSummary.workingAgents[0]?.agentName || '';
  const decisionCount = pulseSummary.proposalItems.length;
  const customEngines = getCustomHostEngines(host);
  const readyCustomEngines = customEngines.filter((e) => isEngineReady(host, e.engine));
  const builtinLoggedCount = host ? BUILTIN_ENGINES.filter((e) => host.engines[e]?.logged).length : 0;
  const lowEngine = host ? BUILTIN_ENGINES.find((e) => host.engines[e]?.logged && (host.usage[e]?.used ?? 0) >= 80) : undefined;
  const swapTarget =
    host && lowEngine
      ? BUILTIN_ENGINES.filter((e) => e !== lowEngine && host.engines[e]?.logged).sort(
          (a, b) => (host.usage[a]?.used ?? 0) - (host.usage[b]?.used ?? 0),
        )[0]
      : undefined;
  const lowUsers = host && lowEngine ? agents.filter((a) => a.hostId === host.id && a.engine === lowEngine) : [];

  const handleCompactClick = () => {
    if (!authenticated) {
      onOpenAuth?.();
      return;
    }
    if (!open) {
      updatePanelPos();
    }
    setOpen((v) => !v);
  };

  const compactTextClass = host && !flashText ? 'hidden min-w-0 truncate lg:inline' : 'min-w-0 max-w-[100px] truncate lg:max-w-none';

  return (
    <div ref={rootRef} className="relative z-40 shrink-0">
      <button
        ref={buttonRef}
        type="button"
        onClick={handleCompactClick}
        className="flex h-8.5 items-center gap-1.5 rounded-full bg-black px-2.5 text-[12.5px] font-medium whitespace-nowrap text-white shadow-[0_10px_28px_-14px_rgba(0,0,0,0.65)] ring-1 ring-white/15 transition hover:bg-zinc-900 lg:max-w-[168px] lg:gap-2 lg:px-3 xl:max-w-[240px] 2xl:max-w-[260px]"
        aria-expanded={open}
        aria-label={pick('查看 AI 额度和实时状态', 'Inspect AI quotas and live status')}
      >
        {flashText ? (
          <>
            <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#30d158] text-black">
              <Check size={11} strokeWidth={3} />
            </span>
            <span className="min-w-0 max-w-[96px] truncate sm:max-w-[120px] lg:max-w-none">{flashText}</span>
          </>
        ) : !authenticated ? (
          <>
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#0a84ff] animate-pulse" />
            <span className={`${compactTextClass} text-white/75`}>{pick('请登录 MuseDesk', 'Sign in to MuseDesk')}</span>
          </>
        ) : !host ? (
          <>
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#0a84ff] animate-pulse" />
            <span className={compactTextClass}>{pick('尚未接入主机 · 等待配对', 'No host paired yet')}</span>
          </>
        ) : wsStatus === 'connecting' || wsStatus === 'reconnecting' ? (
          <>
            <Loader2 size={13} className="shrink-0 animate-spin text-sky-400" />
            <span className={compactTextClass}>
              {wsStatus === 'reconnecting'
                ? pick(`正在重连 ${host.name}…`, `Reconnecting ${host.name}…`)
                : pick(`正在连接 ${host.name}…`, `Connecting ${host.name}…`)}
            </span>
          </>
        ) : host.status !== 'online' ? (
          <>
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#ff9f0a]" />
            <span className={`${compactTextClass} text-white/70`}>{pick(`${host.name} 离线`, `${host.name} offline`)}</span>
          </>
        ) : probingEngines ? (
          <>
            <Loader2 size={13} className="shrink-0 animate-spin text-sky-400" />
            <span className={compactTextClass}>{pick('正在检测可用引擎…', 'Probing local engines…')}</span>
          </>
        ) : waiting ? (
          <>
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#ff9f0a] animate-ping" />
            <span className={compactTextClass}>{pick(`${waiting.name} 等你确认`, `${waiting.name} needs approval`)}</span>
          </>
        ) : liveWorkingCount > 0 ? (
          <>
            <span className="inline-flex h-3 shrink-0 items-end gap-0.5">
              <i className="eq-bar block h-full w-0.5 rounded bg-[#0a84ff]" />
              <i className="eq-bar block h-full w-0.5 rounded bg-[#7d7aff]" />
              <i className="eq-bar block h-full w-0.5 rounded bg-[#64d2ff]" />
            </span>
            <span className={compactTextClass}>
              {liveWorkingCount === 1
                ? pick(`${firstWorkingName} 正在工作`, `${firstWorkingName} working`)
                : pick(`${liveWorkingCount} 位员工协同中`, `${liveWorkingCount} agents active`)}
            </span>
          </>
        ) : (
          <>
            <span className={`h-2 w-2 shrink-0 rounded-full ${lowEngine ? 'bg-[#ff9f0a]' : 'bg-[#30d158]'}`} />
            <span className={`${compactTextClass} text-white/75`}>
              {lowEngine
                ? pick(
                    `${lowEngine} 剩余 ${100 - (host.usage[lowEngine]?.used ?? 0)}%`,
                    `${lowEngine} ${100 - (host.usage[lowEngine]?.used ?? 0)}% left`,
                  )
                : builtinLoggedCount === 0 && readyCustomEngines.length > 0
                  ? (() => {
                      const readyCliCount = readyCustomEngines.filter((ce) => isPluginCliEngine(ce)).length;
                      const readyCcCount = readyCustomEngines.filter((ce) => isClaudeCompatEngine(ce)).length;
                      const readyApiCount = readyCustomEngines.length - readyCliCount - readyCcCount;
                      if (readyCcCount > 0 && readyCliCount === 0 && readyApiCount === 0) {
                        return pick(
                          `${host.name} 在线 · ${readyCcCount} 个 CC 直连`,
                          `${host.name} online · ${readyCcCount} CC direct`,
                        );
                      }
                      if (readyCliCount > 0 && readyApiCount === 0 && readyCcCount === 0) {
                        return pick(
                          `${host.name} 在线 · ${readyCliCount} 个插件 CLI`,
                          `${host.name} online · ${readyCliCount} plugin CLI`,
                        );
                      }
                      if (readyApiCount > 0 && readyCliCount === 0 && readyCcCount === 0) {
                        return pick(
                          `${host.name} 在线 · ${readyApiCount} 个 API`,
                          `${host.name} online · ${readyApiCount} API`,
                        );
                      }
                      return pick(
                        `${host.name} 在线 · ${readyCustomEngines.length} 个自定义引擎`,
                        `${host.name} online · ${readyCustomEngines.length} custom`,
                      );
                    })()
                  : pick(`${host.name} 在线`, `${host.name} online`)}
            </span>
          </>
        )}

        {host && <DynamicIslandDecisionBadge count={decisionCount} urgent={pulseSummary.hasUrgentDecision} />}

        {host && (
          <span
            className={`${
              flashText
                ? 'hidden lg:ml-0.5 lg:inline-flex lg:border-l lg:border-white/15 lg:pl-2'
                : 'inline-flex lg:ml-0.5 lg:border-l lg:border-white/15 lg:pl-2'
            } shrink-0 items-center gap-1.5`}
          >
            {BUILTIN_ENGINES.map((e) => {
              const logged = Boolean(host.engines[e]?.logged);
              const rem = logged ? Math.max(0, Math.min(100, 100 - (host.usage[e]?.used ?? 0))) : 0;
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
                  size={16}
                  stroke={2.5}
                />
              );
            })}
            {readyCustomEngines.length > 0 && (
              <span
                data-testid="dynamic-island-api-badge"
                className="inline-flex h-4 max-w-[28px] shrink-0 items-center justify-center rounded-full bg-sky-500/25 px-1 text-[10px] font-bold text-sky-300 tabular-nums"
              >
                +{readyCustomEngines.length}
              </span>
            )}
          </span>
        )}
      </button>

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && panelPos && (
              <motion.div
                ref={panelRef}
                key="expanded"
                data-dynamic-island-panel="true"
                initial={{ opacity: 0, y: -6, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.96 }}
                transition={APPLE_SPRING}
                style={{
                  position: 'fixed',
                  top: panelPos.top,
                  left: panelPos.left,
                  width: panelPos.width,
                }}
                className="z-50 max-h-[calc(100dvh-84px)] overflow-y-auto rounded-[28px] bg-black/95 p-4.5 text-white shadow-[0_24px_60px_-16px_rgba(0,0,0,0.75)] ring-1 ring-white/15 backdrop-blur-2xl"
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
                <CommandCenterPopover summary={pulseSummary} draftActionBusyById={draftActionBusyById} hostOffline={host.status !== 'online' || wsStatus !== 'connected'} onSelectThread={selectThread} onApproveDraft={(id) => approveDraftPlan(id)} onRejectDraft={(id) => rejectDraftPlan(id)} onClose={() => setOpen(false)} />
                <div className="mb-2 flex items-baseline justify-between">
                  <span className="flex items-center gap-2 text-[16px] font-semibold tracking-tight">
                    <span>{pick('AI 实时状态', 'Live AI Status')}</span>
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
                <div className="mb-1 text-[11px] font-semibold tracking-wide text-white/45">
                  {pick('本地订阅终端', 'Local Subscription CLIs')}
                </div>
                <div className="divide-y divide-white/10">
                  {BUILTIN_ENGINES.map((e) => {
                    const logged = host.engines[e]?.logged;
                    const u = host.usage[e] || { plan: '未登录', used: 0, reset: '', today: 0 };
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

                {/* Custom API Engines section (distinct from subscription quota rings) */}
                {(customEngines.length > 0 || onOpenEngines) && (
                  <div className="mt-2.5 border-t border-white/10 pt-2.5">
                    {customEngines.length === 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          onOpenEngines?.();
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-2xl bg-white/10 px-3.5 py-2.5 text-left text-xs text-white/90 transition hover:bg-white/15"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-white">
                            {pick('扩展引擎（兼容 API / 本机插件 CLI）', 'Custom Engines (API & Plugin CLI)')}
                          </div>
                          <div className="text-[11px] text-white/55">
                            {pick('支持 DeepSeek / Kimi API 与本机 CLI 工具，密钥仅存本机', 'Connect DeepSeek/Kimi APIs or local CLIs; secrets stay local')}
                          </div>
                        </div>
                        <span className="shrink-0 rounded-full bg-[#0a84ff] px-3 py-1 font-semibold text-white">
                          {pick('去配置', 'Configure')}
                        </span>
                      </button>
                    ) : (
                      <div>
                        <div className="mb-1.5 flex items-center justify-between">
                          <span className="text-[11px] font-semibold tracking-wide text-white/45">
                            {pick('扩展引擎（API / 插件 CLI）', 'Custom Engines (API & Plugin CLI)')}
                          </span>
                          {onOpenEngines && (
                            <button
                              type="button"
                              onClick={() => {
                                setOpen(false);
                                onOpenEngines();
                              }}
                              className="inline-flex items-center gap-0.5 text-xs font-semibold text-sky-400 hover:text-sky-300"
                            >
                              {pick('管理', 'Manage')}
                              <ChevronRight size={13} />
                            </button>
                          )}
                        </div>
                        <div className="divide-y divide-white/10">
                          {customEngines.map((ce) => {
                            const uiKey = toUIEngineKey(ce.engine);
                            const ready = isEngineReady(host, ce.engine);
                            const today = host.usage[uiKey]?.today ?? 0;
                            const isCli = isPluginCliEngine(ce);
                            const isCc = isClaudeCompatEngine(ce);
                            const protoLbl = isCc
                              ? 'CC 直连'
                              : isCli
                                ? pick('本机 CLI', 'Plugin CLI')
                                : ce.kind === 'api_anthropic'
                                  ? 'Anthropic API'
                                  : 'OpenAI API';
                            const subtitle = isCli
                              ? `${ce.command || ce.accountLabel || ce.engine}${ce.version ? ` · ${ce.version}` : ''} · ${protoLbl}`
                              : `${ce.model || ce.accountLabel || protoLbl} · ${protoLbl}`;
                            return (
                              <div
                                key={ce.engine}
                                data-testid={`dynamic-island-custom-engine-${ce.engine}`}
                                className="flex items-center gap-3 py-2"
                              >
                                <EngineLogo engine={uiKey} provider={ce.provider} kind={ce.kind} size="sm" />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2 text-[13.5px] font-semibold">
                                    <span className="truncate">{ce.displayName || uiKey}</span>
                                    <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-white/65">
                                      <span className={`h-1.5 w-1.5 rounded-full ${ready ? 'bg-[#30d158]' : 'bg-white/35'}`} />
                                      {ready
                                        ? pick('就绪', 'Ready')
                                        : ce.enabled === false
                                          ? pick('已停用', 'Disabled')
                                          : isCli && ce.installed === false
                                            ? pick('未找到命令', 'Command not found')
                                            : pick('未就绪', 'Unavailable')}
                                    </span>
                                  </div>
                                  <div className="mt-0.5 truncate text-[11.5px] text-white/55">
                                    {subtitle}
                                  </div>
                                </div>
                                <div className="shrink-0 text-right">
                                  <div className="text-[15px] font-semibold tabular-nums">{today}</div>
                                  <div className="text-[10.5px] text-white/45">{pick('今日回复', 'Today')}</div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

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
                  <span>{pick('圆环仅表示本地订阅额度', 'Rings show local subscription quota only')}</span>
                  {onRefreshQuota && (
                    <button
                      type="button"
                      disabled={probingEngines || host.status !== 'online'}
                      onClick={onRefreshQuota}
                      className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <RefreshCw size={11} className={probingEngines ? 'animate-spin' : ''} />
                      {probingEngines ? pick('检测中…', 'Refreshing…') : pick('刷新状态', 'Refresh')}
                    </button>
                  )}
                </div>
              </div>
            )}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </div>
  );
}
