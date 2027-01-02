import { AlertTriangle, ChevronDown, ChevronRight, Loader2, OctagonX, Play, RotateCcw, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GroupAutopilotBudgetPanel, hasAutopilotBreakerTripped } from '@/features/group/drawers/GroupAutopilotBudgetPanel';
import { GroupAutopilotConstitutionModal } from '@/features/group/drawers/GroupAutopilotConstitutionModal';
import { GroupAutopilotConstitutionPanel } from '@/features/group/drawers/GroupAutopilotConstitutionPanel';
import { GroupAutopilotHistoryPanel } from '@/features/group/drawers/GroupAutopilotHistoryPanel';
import {
  DEFAULT_AUTOPILOT_CONSTITUTION_PATH, formatAutopilotHeaderBadge,
  formatAutopilotMetrics, formatAutopilotNotice, resolveThreadAutopilot,
} from '@/features/group/drawers/groupAutopilotHelpers';
import { useT } from '@/lib/i18n';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Host, Thread, ThreadAutopilotConfig } from '@/types/musedesk';

export function GroupAutopilotSection({ host, thread }: { host: Host; thread: Thread }) {
  const { pick, locale } = useT();
  const isZh = locale === 'zh-CN';
  const setThreadAutopilot = useWorkspaceStore((s) => s.setThreadAutopilot);
  const initAutopilotConstitution = useWorkspaceStore((s) => s.initAutopilotConstitution);
  const readAutopilotConstitution = useWorkspaceStore((s) => s.readAutopilotConstitution);
  const saveAutopilotConstitution = useWorkspaceStore((s) => s.saveAutopilotConstitution);
  const triggerAutopilotWave = useWorkspaceStore((s) => s.triggerAutopilotWave);
  const previewAutopilotSignals = useWorkspaceStore((s) => s.previewAutopilotSignals);
  const constitutionDoc = useWorkspaceStore((s) => s.autopilotConstitutionByThread[thread.id]);
  const flash = useWorkspaceStore((s) => s.flash);
  const interruptThread = useWorkspaceStore((s) => s.interruptThread);
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [triggering, setTriggering] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const triggerTimerRef = useRef<number | null>(null);

  const autopilot = useMemo(() => resolveThreadAutopilot(thread.autopilot), [thread.autopilot]);
  const cooldownUntilMs = autopilot.cooldownUntilMs ?? 0;
  const isRunning = thread.typing.length > 0 || thread.runStatus === 'running';

  useEffect(() => {
    if (cooldownUntilMs <= Date.now()) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      const cur = Date.now();
      setNowMs(cur);
      if (cur >= cooldownUntilMs) window.clearInterval(id);
    }, 1000);
    return () => window.clearInterval(id);
  }, [cooldownUntilMs]);

  useEffect(() => { setEditorOpen(false); }, [thread.id]);
  useEffect(() => {
    if (triggerTimerRef.current !== null) { window.clearTimeout(triggerTimerRef.current); triggerTimerRef.current = null; }
    setTriggering(false);
  }, [thread.id, thread.autopilot, isRunning]);
  useEffect(() => () => { if (triggerTimerRef.current !== null) window.clearTimeout(triggerTimerRef.current); }, []);

  const handleReadConstitution = useCallback((p: string) => readAutopilotConstitution(thread.id, p), [readAutopilotConstitution, thread.id]);
  const handleSaveConstitution = useCallback((p: string, c: string, sha: string) => saveAutopilotConstitution(thread.id, p, c, sha), [saveAutopilotConstitution, thread.id]);
  const handleCloseEditor = useCallback(() => setEditorOpen(false), []);
  const handlePreviewSignals = useCallback(() => previewAutopilotSignals(thread.id), [previewAutopilotSignals, thread.id]);
  const handleUpdateConfig = useCallback((patch: Partial<ThreadAutopilotConfig>) => setThreadAutopilot(thread.id, autopilot.enabled, patch), [autopilot.enabled, setThreadAutopilot, thread.id]);

  if (thread.type !== 'group' || thread.workflow) return null;

  const constitutionPath = autopilot.config.constitutionPath || DEFAULT_AUTOPILOT_CONSTITUTION_PATH;
  const hostOffline = host.status !== 'online';
  const canStop = !hostOffline && (autopilot.enabled || isRunning);
  const dailyLimitReached = autopilot.wavesToday >= autopilot.config.maxWavesPerDay;
  const canTriggerWave = autopilot.enabled && !hostOffline && !isRunning && !dailyLimitReached && !triggering;
  const showResetBreaker = hasAutopilotBreakerTripped(autopilot, thread.runStatus);
  const canResetBreaker = showResetBreaker && !hostOffline && !isRunning && !triggering;
  const notice = formatAutopilotNotice(autopilot, nowMs, isZh);
  const headerBadge = formatAutopilotHeaderBadge(autopilot, nowMs, isZh);
  const isCooling = headerBadge?.kind === 'cooldown';

  const handleWaveCommand = (resetOnly: boolean) => {
    if (resetOnly ? !canResetBreaker : !canTriggerWave) return;
    if (!triggerAutopilotWave(thread.id, { resetBreakers: true, resetOnly })) return;
    setTriggering(true);
    if (triggerTimerRef.current !== null) window.clearTimeout(triggerTimerRef.current);
    triggerTimerRef.current = window.setTimeout(() => { triggerTimerRef.current = null; setTriggering(false); }, 4000);
  };

  return (
    <div data-testid="group-autopilot-section" className="space-y-2.5 pt-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink-2)]">
          <Sparkles size={13} className="text-[var(--accent)]" />
          <span>{pick('全自动进化（Wave Autopilot）', 'Wave Autopilot')}</span>
        </div>
        <button
          type="button" role="switch" aria-checked={autopilot.enabled}
          aria-label={pick('全自动进化开关', 'Toggle Wave Autopilot')}
          data-testid="group-autopilot-toggle" disabled={hostOffline}
          onClick={() => !hostOffline && setThreadAutopilot(thread.id, !autopilot.enabled)}
          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${autopilot.enabled ? 'bg-[var(--accent)]' : 'bg-[var(--fill-strong)]'} ${hostOffline ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}
        >
          <span className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow-xs transition ${autopilot.enabled ? 'translate-x-5.5' : 'translate-x-0.5'}`} />
        </button>
      </div>

      <div className="space-y-2.5 rounded-2xl bg-[var(--fill-2)] p-3">
        <div className="flex items-center justify-between gap-2">
          <span
            data-testid="group-autopilot-status-pill"
            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${isCooling ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : autopilot.enabled ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-[var(--fill)] text-[var(--ink-2)]'}`}
          >
            {isCooling
              ? pick(`冷却中 · ${headerBadge.cooldownRemainingSec}s 后续波`, `Cooling · ${headerBadge.cooldownRemainingSec}s to next wave`)
              : autopilot.enabled ? pick('已开启 · 持续波次推进', 'Active · Auto-Wave') : pick('未开启', 'Off')}
          </span>
          <button
            type="button" data-testid="group-autopilot-stop-btn" disabled={!canStop}
            onClick={() => { if (!canStop) return; interruptThread(thread.id); setThreadAutopilot(thread.id, false); }}
            className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-semibold transition ${canStop ? 'bg-red-500/12 text-red-600 hover:bg-red-500/20 dark:text-red-400' : 'cursor-not-allowed bg-[var(--fill)] text-[var(--ink-2)] opacity-50'}`}
          >
            <OctagonX size={13} /><span>{pick('立即停止', 'Stop Now')}</span>
          </button>
        </div>

        <div data-testid="group-autopilot-metrics" className="text-xs font-medium text-[var(--ink)]">{formatAutopilotMetrics(autopilot, isZh)}</div>

        {(autopilot.enabled || showResetBreaker) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {autopilot.enabled && (
              <button
                type="button" data-testid="group-autopilot-trigger-btn" disabled={!canTriggerWave}
                title={dailyLimitReached ? pick('已达今日最大波次上限，请调高预算或等待次日重置', 'Daily wave limit reached. Raise Max Waves / Day or wait for reset.') : undefined}
                onClick={() => handleWaveCommand(false)}
                className="inline-flex h-7 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-2.5 text-[11px] font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {triggering ? <Loader2 size={11} className="animate-spin" /> : <Play size={11} />}
                <span>{pick('立即开跑下一波', 'Start Next Wave')}</span>
              </button>
            )}
            {showResetBreaker && (
              <button
                type="button" data-testid="group-autopilot-reset-breaker-btn" disabled={!canResetBreaker}
                onClick={() => handleWaveCommand(true)}
                className="inline-flex h-7 items-center gap-1.5 rounded-xl bg-[var(--surface-solid)] px-2.5 text-[11px] font-semibold text-[var(--ink)] ring-1 ring-black/8 transition hover:bg-[var(--fill)] disabled:cursor-not-allowed disabled:opacity-45 dark:ring-white/12"
              >
                <RotateCcw size={11} className="text-amber-600 dark:text-amber-400" />
                <span>{pick('解除熔断', 'Reset Breaker')}</span>
              </button>
            )}
          </div>
        )}

        {notice && (
          <div data-testid="group-autopilot-notice" className={`flex items-start gap-1.5 rounded-xl px-2.5 py-2 text-[11px] leading-relaxed ${notice.kind === 'cooldown' ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300' : 'bg-red-500/10 text-red-600 dark:text-red-300'}`}>
            <AlertTriangle size={13} className="mt-0.5 shrink-0" /><span className="min-w-0 break-words">{notice.text}</span>
          </div>
        )}

        <p className="text-[11px] leading-relaxed text-[var(--ink-2)]">
          {hostOffline
            ? pick('主机当前离线，恢复在线后可开关全自动进化。', 'Host is offline. Reconnect to control Wave Autopilot.')
            : pick('开启后自动切入持续执行，按 WAVE_DONE 重置波次计数，并受每日波次、单波轮次、连续失败与宿主机水位 4 道熔断保护。', 'Auto-switches to Continuous Execution, resets per-wave counters on WAVE_DONE, and enforces 4 local circuit breakers.')}
        </p>

        <div className="border-t border-[var(--border)] pt-2">
          <button type="button" data-testid="group-autopilot-budget-toggle" onClick={() => setBudgetOpen((v) => !v)} className="flex w-full items-center justify-between text-[11px] font-semibold text-[var(--ink-2)] hover:text-[var(--ink)]">
            <span>{pick('预算与安全阀配置', 'Budget & Guardrails')}</span>{budgetOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>

          {budgetOpen && (
            <div className="mt-2.5 space-y-2.5">
              <GroupAutopilotBudgetPanel autopilot={autopilot} hostOffline={hostOffline} onUpdateConfig={handleUpdateConfig} />
              <GroupAutopilotConstitutionPanel
                key={thread.id} autopilot={autopilot} initialized={Boolean(thread.autopilot)} hostOffline={hostOffline}
                onSaveConstitutionPath={(p) => handleUpdateConfig({ constitutionPath: p })}
                onInitConstitution={(p) => initAutopilotConstitution(thread.id, p)}
                onOpenConstitutionEditor={() => setEditorOpen(true)}
                onPreviewSignals={handlePreviewSignals}
              />
              <GroupAutopilotHistoryPanel recentWaves={autopilot.recentWaves} groupName={thread.name} autopilot={autopilot} onFlash={flash} />
            </div>
          )}
        </div>
      </div>
      {editorOpen && (
        <GroupAutopilotConstitutionModal
          key={`${thread.id}:${constitutionPath}`} constitutionPath={constitutionPath}
          hostOffline={hostOffline} doc={constitutionDoc}
          onRead={handleReadConstitution} onSave={handleSaveConstitution} onFlash={flash} onClose={handleCloseEditor}
        />
      )}
    </div>
  );
}
