import { AlertTriangle, ChevronDown, ChevronRight, OctagonX, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { GroupAutopilotConstitutionModal } from '@/features/group/drawers/GroupAutopilotConstitutionModal';
import { GroupAutopilotConstitutionPanel } from '@/features/group/drawers/GroupAutopilotConstitutionPanel';
import { GroupAutopilotHistoryPanel } from '@/features/group/drawers/GroupAutopilotHistoryPanel';
import {
  AUTOPILOT_MAX_TURNS_OPTIONS, AUTOPILOT_MAX_WAVES_OPTIONS, DEFAULT_AUTOPILOT_CONSTITUTION_PATH,
  formatAutopilotHeaderBadge, formatAutopilotMetrics, formatAutopilotNotice, resolveThreadAutopilot,
} from '@/features/group/drawers/groupAutopilotHelpers';
import { useT } from '@/lib/i18n';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Host, Thread } from '@/types/musedesk';

export function GroupAutopilotSection({ host, thread }: { host: Host; thread: Thread }) {
  const { pick, locale } = useT();
  const isZh = locale === 'zh-CN';
  const setThreadAutopilot = useWorkspaceStore((s) => s.setThreadAutopilot);
  const initAutopilotConstitution = useWorkspaceStore((s) => s.initAutopilotConstitution);
  const readAutopilotConstitution = useWorkspaceStore((s) => s.readAutopilotConstitution);
  const saveAutopilotConstitution = useWorkspaceStore((s) => s.saveAutopilotConstitution);
  const constitutionDoc = useWorkspaceStore((s) => s.autopilotConstitutionByThread[thread.id]);
  const flash = useWorkspaceStore((s) => s.flash);
  const interruptThread = useWorkspaceStore((s) => s.interruptThread);
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const autopilot = resolveThreadAutopilot(thread.autopilot);
  const cooldownUntilMs = autopilot.cooldownUntilMs ?? 0;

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
  const handleReadConstitution = useCallback((p: string) => readAutopilotConstitution(thread.id, p), [readAutopilotConstitution, thread.id]);
  const handleSaveConstitution = useCallback((p: string, c: string, sha: string) => saveAutopilotConstitution(thread.id, p, c, sha), [saveAutopilotConstitution, thread.id]);
  const handleCloseEditor = useCallback(() => setEditorOpen(false), []);

  if (thread.type !== 'group' || thread.workflow) return null;

  const constitutionPath = autopilot.config.constitutionPath || DEFAULT_AUTOPILOT_CONSTITUTION_PATH;

  const hostOffline = host.status !== 'online';
  const isRunning = thread.typing.length > 0 || thread.runStatus === 'running';
  const canStop = !hostOffline && (autopilot.enabled || isRunning);
  const notice = formatAutopilotNotice(autopilot, nowMs, isZh);
  const headerBadge = formatAutopilotHeaderBadge(autopilot, nowMs, isZh);
  const isCooling = headerBadge?.kind === 'cooldown';
  const budgetRows = [
    {
      key: 'waves' as const, label: pick('每日最大波次', 'Max Waves / Day'), gridCls: 'grid-cols-4',
      options: AUTOPILOT_MAX_WAVES_OPTIONS, current: autopilot.config.maxWavesPerDay,
      format: (n: number) => (isZh ? `${n} 波` : `${n}`),
      onSelect: (n: number) => setThreadAutopilot(thread.id, autopilot.enabled, { maxWavesPerDay: n }),
    },
    {
      key: 'turns' as const, label: pick('单波轮次上限', 'Max Turns / Wave'), gridCls: 'grid-cols-3',
      options: AUTOPILOT_MAX_TURNS_OPTIONS, current: autopilot.config.maxTurnsPerWave,
      format: (n: number) => (isZh ? `${n} 轮` : `${n} turns`),
      onSelect: (n: number) => setThreadAutopilot(thread.id, autopilot.enabled, { maxTurnsPerWave: n }),
    },
  ];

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
              : autopilot.enabled
                ? pick('已开启 · 持续波次推进', 'Active · Auto-Wave')
                : pick('未开启', 'Off')}
          </span>
          <button
            type="button" data-testid="group-autopilot-stop-btn" disabled={!canStop}
            onClick={() => {
              if (!canStop) return;
              interruptThread(thread.id);
              setThreadAutopilot(thread.id, false);
            }}
            className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-semibold transition ${canStop ? 'bg-red-500/12 text-red-600 hover:bg-red-500/20 dark:text-red-400' : 'cursor-not-allowed bg-[var(--fill)] text-[var(--ink-2)] opacity-50'}`}
          >
            <OctagonX size={13} />
            <span>{pick('立即停止', 'Stop Now')}</span>
          </button>
        </div>

        <div data-testid="group-autopilot-metrics" className="text-xs font-medium text-[var(--ink)]">
          {formatAutopilotMetrics(autopilot, isZh)}
        </div>

        {notice && (
          <div
            data-testid="group-autopilot-notice"
            className={`flex items-start gap-1.5 rounded-xl px-2.5 py-2 text-[11px] leading-relaxed ${notice.kind === 'cooldown' ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300' : 'bg-red-500/10 text-red-600 dark:text-red-300'}`}
          >
            <AlertTriangle size={13} className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">{notice.text}</span>
          </div>
        )}

        <p className="text-[11px] leading-relaxed text-[var(--ink-2)]">
          {hostOffline
            ? pick('主机当前离线，恢复在线后可开关全自动进化。', 'Host is offline. Reconnect to control Wave Autopilot.')
            : pick(
                '开启后自动切入持续执行，按 WAVE_DONE 重置波次计数，并受每日波次、单波轮次、连续失败与宿主机水位 4 道熔断保护。',
                'Auto-switches to Continuous Execution, resets per-wave counters on WAVE_DONE, and enforces 4 local circuit breakers.',
              )}
        </p>

        <div className="border-t border-[var(--border)] pt-2">
          <button
            type="button" data-testid="group-autopilot-budget-toggle"
            onClick={() => setBudgetOpen((v) => !v)}
            className="flex w-full items-center justify-between text-[11px] font-semibold text-[var(--ink-2)] hover:text-[var(--ink)]"
          >
            <span>{pick('预算与安全阀配置', 'Budget & Guardrails')}</span>
            {budgetOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>

          {budgetOpen && (
            <div className="mt-2.5 space-y-2.5">
              {budgetRows.map((row) => (
                <div key={row.key} className="space-y-1">
                  <div className="text-[11px] text-[var(--ink-2)]">{row.label}</div>
                  <div className={`grid ${row.gridCls} gap-1.5`}>
                    {row.options.map((n) => (
                      <button
                        key={n} type="button" data-testid={`group-autopilot-${row.key}-${n}`} disabled={hostOffline}
                        onClick={() => !hostOffline && row.current !== n && row.onSelect(n)}
                        className={`rounded-lg py-1.5 text-xs font-semibold transition ${row.current === n ? 'bg-[var(--accent)] text-white' : 'bg-[var(--surface-solid)] text-[var(--ink)] hover:bg-[var(--fill)]'} ${hostOffline ? 'cursor-not-allowed opacity-50' : ''}`}
                      >
                        {row.format(n)}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              <div className="text-[11px] text-[var(--ink-2)]">
                {pick(
                  `连续失败 ${autopilot.config.maxConsecutiveFailures} 次自动熔断 · 冷却 ${autopilot.config.cooldownSec} 秒`,
                  `Trips after ${autopilot.config.maxConsecutiveFailures} consecutive failures · ${autopilot.config.cooldownSec}s cooldown`,
                )}
              </div>
              <GroupAutopilotConstitutionPanel
                key={thread.id}
                autopilot={autopilot}
                initialized={Boolean(thread.autopilot)}
                hostOffline={hostOffline}
                onSaveConstitutionPath={(constitutionPath) => setThreadAutopilot(thread.id, autopilot.enabled, { constitutionPath })}
                onInitConstitution={(constitutionPath) => initAutopilotConstitution(thread.id, constitutionPath)}
                onOpenConstitutionEditor={() => setEditorOpen(true)}
              />
              <GroupAutopilotHistoryPanel recentWaves={autopilot.recentWaves} />
            </div>
          )}
        </div>
      </div>
      {editorOpen && (
        <GroupAutopilotConstitutionModal
          key={`${thread.id}:${constitutionPath}`}
          constitutionPath={constitutionPath}
          hostOffline={hostOffline} doc={constitutionDoc}
          onRead={handleReadConstitution} onSave={handleSaveConstitution}
          onFlash={flash} onClose={handleCloseEditor}
        />
      )}
    </div>
  );
}
