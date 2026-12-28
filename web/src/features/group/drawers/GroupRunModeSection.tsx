import { useT } from '@/lib/i18n';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Host, Thread, ThreadRunMode } from '@/types/musedesk';

export function GroupRunModeSection({
  host,
  thread,
  onSetGroupRelayLimit,
}: {
  host: Host;
  thread: Thread;
  onSetGroupRelayLimit?: (threadId: string, maxTurns: 8 | 15 | 30 | -1) => void;
}) {
  const { pick } = useT();
  const setThreadRunMode = useWorkspaceStore((s) => s.setThreadRunMode);

  if (thread.type !== 'group' || thread.workflow) {
    return null;
  }

  const hostOffline = host.status !== 'online';
  const currentMode: ThreadRunMode = thread.runMode === 'execution' ? 'execution' : 'discussion';

  return (
    <div data-testid="group-relay-limit-section" className="space-y-3 pt-2">
      <div className="space-y-2">
        <div className="text-xs font-semibold text-[var(--ink-2)]">{pick('协作运行模式', 'Collaboration Run Mode')}</div>
        <div
          role="radiogroup"
          aria-label={pick('协作运行模式', 'Collaboration Run Mode')}
          data-testid="group-run-mode-control"
          className="grid grid-cols-2 gap-2 rounded-2xl bg-[var(--fill-2)] p-1.5"
        >
          {(['discussion', 'execution'] as const).map((mode) => {
            const selected = currentMode === mode;
            return (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={selected}
                data-testid={`group-run-mode-${mode}`}
                disabled={hostOffline}
                onClick={() => {
                  if (hostOffline || selected) return;
                  setThreadRunMode(thread.id, mode);
                }}
                className={`rounded-xl px-3 py-2.5 text-left transition ${
                  selected
                    ? 'bg-[var(--accent)] text-white shadow-xs dark:bg-[#0068d6]'
                    : 'bg-transparent text-[var(--ink)] hover:bg-[var(--fill)]'
                } ${hostOffline ? 'cursor-not-allowed opacity-55' : ''}`}
              >
                <div className={`text-xs font-semibold ${selected ? 'text-white' : 'text-[var(--ink)]'}`}>
                  {mode === 'execution' ? pick('持续执行', 'Continuous') : pick('讨论模式', 'Discussion')}
                </div>
                <div className={`mt-0.5 text-[11px] ${selected ? 'text-white/85' : 'text-[var(--ink-2)]'}`}>
                  {mode === 'execution'
                    ? pick('不按轮暂停', 'No mid-run pauses')
                    : pick('阶段暂停确认', 'Checkpoint pauses')}
                </div>
              </button>
            );
          })}
        </div>
        <p className="text-xs leading-relaxed text-[var(--ink-2)]">
          {hostOffline
            ? pick('主机当前离线，恢复在线后可调整协作模式。', 'Host is offline. Reconnect to change the run mode.')
            : currentMode === 'execution'
              ? pick(
                  '研发/干活群推荐。取消 8/15 轮中途拉闸，由 60 轮安全阀、连续无进展自动刹车与额度熔断兜底。',
                  'Recommended for delivery groups. Disables 8/15-turn mid-run pauses and relies on the 60-turn safety valve, stall detection, and quota circuit breaker.',
                )
              : pick(
                  '头脑风暴/方案评审推荐。可按 15/30 轮暂停确认，或直接设为不按轮暂停。',
                  'Recommended for brainstorming. Pause at 15 or 30 turns for review, or disable per-turn pauses.',
                )}
        </p>
      </div>

      {currentMode === 'discussion' && onSetGroupRelayLimit && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-[var(--ink-2)]">{pick('阶段暂停阈值', 'Checkpoint Threshold')}</div>
          <div
            role="radiogroup"
            aria-label={pick('协作轮次上限', 'Relay Turn Limit')}
            data-testid="group-relay-limit-control"
            className="grid grid-cols-3 gap-1.5 rounded-2xl bg-[var(--fill-2)] p-1.5"
          >
            {([15, 30, -1] as const).map((limit) => {
              const selected =
                limit === -1
                  ? thread.relayMaxTurns === -1
                  : limit === 30
                    ? thread.relayMaxTurns === 30
                    : thread.relayMaxTurns !== 30 && thread.relayMaxTurns !== -1;
              return (
                <button
                  key={limit}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-testid={`group-relay-limit-${limit === -1 ? 'unlimited' : limit}`}
                  disabled={hostOffline}
                  onClick={() => {
                    if (hostOffline || selected) return;
                    onSetGroupRelayLimit(thread.id, limit);
                  }}
                  className={`rounded-xl px-2.5 py-2 text-left transition ${
                    selected
                      ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs ring-1 ring-black/8 dark:ring-white/12'
                      : 'bg-transparent text-[var(--ink-2)] hover:bg-[var(--fill)]'
                  } ${hostOffline ? 'cursor-not-allowed opacity-55' : ''}`}
                >
                  <div className="text-xs font-semibold">
                    {limit === -1
                      ? pick('不按轮暂停', 'No Limit')
                      : limit === 30
                        ? pick('30 轮', '30 turns')
                        : pick('15 轮', '15 turns')}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--ink-2)]">
                    {limit === -1
                      ? pick('持续至完成', 'Run to finish')
                      : limit === 30
                        ? pick('长程讨论', 'Extended')
                        : pick('默认讨论', 'Default')}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
