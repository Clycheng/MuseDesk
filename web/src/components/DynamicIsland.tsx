import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLiveCommandCenter } from '@/features/command-center/CommandCenterPopover';
import { APPLE_SPRING, BUILTIN_ENGINES, getCustomHostEngines, isEngineReady } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { WsConnectionStatus } from '@/lib/ws';
import type { Agent, EngineKey, Host } from '@/types/musedesk';
import { DynamicIslandCompactPill } from './DynamicIslandCompactPill';
import { DynamicIslandExpandedPanel } from './DynamicIslandExpandedPanel';

export interface DynamicIslandProps {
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
  authenticated, host, agents, flashText, wsStatus = 'connected', probingEngines = false,
  onOpenAuth, onOpenWizard, onOpenHostDetail, onOpenEngines, onOpenAccounts, onRefreshQuota,
  onSwapEngine, activeAccountLabels,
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
    if (!open) updatePanelPos();
    setOpen((v) => !v);
  };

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
        <DynamicIslandCompactPill
          authenticated={authenticated}
          host={host}
          flashText={flashText}
          wsStatus={wsStatus}
          probingEngines={probingEngines}
          waiting={waiting}
          liveWorkingCount={liveWorkingCount}
          firstWorkingName={firstWorkingName}
          decisionCount={decisionCount}
          hasUrgentDecision={pulseSummary.hasUrgentDecision}
          builtinLoggedCount={builtinLoggedCount}
          readyCustomEngines={readyCustomEngines}
          lowEngine={lowEngine}
        />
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
                style={{ position: 'fixed', top: panelPos.top, left: panelPos.left, width: panelPos.width }}
                className="z-50 max-h-[calc(100dvh-84px)] overflow-y-auto rounded-[28px] bg-black/95 p-4.5 text-white shadow-[0_24px_60px_-16px_rgba(0,0,0,0.75)] ring-1 ring-white/15 backdrop-blur-2xl"
              >
                <DynamicIslandExpandedPanel
                  host={host}
                  wsStatus={wsStatus}
                  probingEngines={probingEngines}
                  pulseSummary={pulseSummary}
                  draftActionBusyById={draftActionBusyById}
                  customEngines={customEngines}
                  lowEngine={lowEngine}
                  swapTarget={swapTarget}
                  lowUsers={lowUsers}
                  activeAccountLabels={activeAccountLabels}
                  onSelectThread={selectThread}
                  onApproveDraft={(id) => approveDraftPlan(id)}
                  onRejectDraft={(id) => rejectDraftPlan(id)}
                  onClose={() => setOpen(false)}
                  onOpenWizard={onOpenWizard}
                  onOpenHostDetail={onOpenHostDetail}
                  onOpenEngines={onOpenEngines}
                  onOpenAccounts={onOpenAccounts}
                  onRefreshQuota={onRefreshQuota}
                  onSwapEngine={onSwapEngine}
                />
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </div>
  );
}
