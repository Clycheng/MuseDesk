import {
  AUTOPILOT_MAX_TURNS_OPTIONS,
  AUTOPILOT_MAX_WAVES_OPTIONS,
} from '@/features/group/drawers/groupAutopilotHelpers';
import { useT } from '@/lib/i18n';
import type { ThreadAutopilotConfig, ThreadAutopilotState, ThreadRunStatus } from '@/types/musedesk';

export const AUTOPILOT_FAILURE_LIMIT_OPTIONS = [2, 3, 5] as const;
export const AUTOPILOT_COOLDOWN_OPTIONS = [30, 60, 120, 300] as const;

export function formatAutopilotCooldownOption(sec: number, isZh: boolean): string {
  if (sec >= 120 && sec % 60 === 0) {
    const mins = sec / 60;
    return isZh ? `${mins} 分钟` : `${mins}m`;
  }
  return isZh ? `${sec} 秒` : `${sec}s`;
}

export function hasAutopilotBreakerTripped(
  autopilot: ThreadAutopilotState,
  runStatus?: ThreadRunStatus,
): boolean {
  return (
    autopilot.consecutiveFailures > 0 ||
    autopilot.handoffStreak > 0 ||
    Boolean(autopilot.lastStopReason?.trim()) ||
    runStatus === 'stalled'
  );
}

export interface GroupAutopilotBudgetPanelProps {
  autopilot: ThreadAutopilotState;
  hostOffline: boolean;
  onUpdateConfig: (patch: Partial<ThreadAutopilotConfig>) => void;
}

export function GroupAutopilotBudgetPanel({
  autopilot,
  hostOffline,
  onUpdateConfig,
}: GroupAutopilotBudgetPanelProps) {
  const { pick, locale } = useT();
  const isZh = locale === 'zh-CN';

  const rows = [
    {
      key: 'waves' as const,
      label: pick('每日最大波次', 'Max Waves / Day'),
      gridCls: 'grid-cols-4',
      options: AUTOPILOT_MAX_WAVES_OPTIONS,
      current: autopilot.config.maxWavesPerDay,
      format: (n: number) => (isZh ? `${n} 波` : `${n}`),
      onSelect: (n: number) => onUpdateConfig({ maxWavesPerDay: n }),
    },
    {
      key: 'turns' as const,
      label: pick('单波轮次上限', 'Max Turns / Wave'),
      gridCls: 'grid-cols-3',
      options: AUTOPILOT_MAX_TURNS_OPTIONS,
      current: autopilot.config.maxTurnsPerWave,
      format: (n: number) => (isZh ? `${n} 轮` : `${n} turns`),
      onSelect: (n: number) => onUpdateConfig({ maxTurnsPerWave: n }),
    },
    {
      key: 'failures' as const,
      label: pick('连续失败熔断阈值', 'Failure Breaker Limit'),
      gridCls: 'grid-cols-3',
      options: AUTOPILOT_FAILURE_LIMIT_OPTIONS,
      current: autopilot.config.maxConsecutiveFailures,
      format: (n: number) => (isZh ? `${n} 次` : `${n}`),
      onSelect: (n: number) => onUpdateConfig({ maxConsecutiveFailures: n }),
    },
    {
      key: 'cooldown' as const,
      label: pick('波次冷却间隔', 'Wave Cooldown'),
      gridCls: 'grid-cols-4',
      options: AUTOPILOT_COOLDOWN_OPTIONS,
      current: autopilot.config.cooldownSec,
      format: (n: number) => formatAutopilotCooldownOption(n, isZh),
      onSelect: (n: number) => onUpdateConfig({ cooldownSec: n }),
    },
  ];

  return (
    <div data-testid="group-autopilot-budget-panel" className="space-y-2.5">
      {rows.map((row) => (
        <div key={row.key} className="space-y-1">
          <div className="text-[11px] text-[var(--ink-2)]">{row.label}</div>
          <div className={`grid ${row.gridCls} gap-1.5`}>
            {row.options.map((n) => (
              <button
                key={n}
                type="button"
                data-testid={`group-autopilot-${row.key}-${n}`}
                disabled={hostOffline}
                onClick={() => !hostOffline && row.current !== n && row.onSelect(n)}
                className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                  row.current === n
                    ? 'bg-[var(--accent)] text-white'
                    : 'bg-[var(--surface-solid)] text-[var(--ink)] hover:bg-[var(--fill)]'
                } ${hostOffline ? 'cursor-not-allowed opacity-50' : ''}`}
              >
                {row.format(n)}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
