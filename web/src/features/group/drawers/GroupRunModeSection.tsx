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
  onSetGroupRelayLimit?: (threadId: string, maxTurns: 8 | 15) => void;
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
                    ? pick('不按 10 轮暂停', 'No mid-run pauses')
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
                  '研发/干活群推荐。取消 8/10/15 轮中途拉闸，由 30 轮安全阀与连续无实质进展自动熔断兜底。',
                  'Recommended for delivery groups. Disables 8/10/15-turn mid-run pauses and relies on the 30-turn safety valve and stall detection.',
                )
              : pick(
                  '头脑风暴/方案评审推荐。达到阶段轮次后会展示小结并暂停，等你确认方向后再继续。',
                  'Recommended for brainstorming. Pauses with a progress summary at each checkpoint for your review.',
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
            className="grid grid-cols-2 gap-2 rounded-2xl bg-[var(--fill-2)] p-1.5"
          >
            {([8, 15] as const).map((limit) => {
              const selected = limit === 8 ? thread.relayMaxTurns === 8 : thread.relayMaxTurns !== 8;
              return (
                <button
                  key={limit}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-testid={`group-relay-limit-${limit}`}
                  disabled={hostOffline}
                  onClick={() => {
                    if (hostOffline || selected) return;
                    onSetGroupRelayLimit(thread.id, limit);
                  }}
                  className={`rounded-xl px-3 py-2 text-left transition ${
                    selected
                      ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs ring-1 ring-black/8 dark:ring-white/12'
                      : 'bg-transparent text-[var(--ink-2)] hover:bg-[var(--fill)]'
                  } ${hostOffline ? 'cursor-not-allowed opacity-55' : ''}`}
                >
                  <div className="text-xs font-semibold">
                    {limit === 8 ? pick('紧凑确认', 'Compact') : pick('深度讨论', 'Deep Discussion')}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--ink-2)]">
                    {limit === 8 ? pick('8 轮暂停确认', 'Pause at 8 turns') : pick('15 轮暂停确认', 'Pause at 15 turns')}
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
