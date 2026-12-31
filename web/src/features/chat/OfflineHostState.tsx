import { Check, Copy, Loader2 } from 'lucide-react';
import { getEngineDisplayName, getHostEngineList, isBuiltinEngine, isEngineReady } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { HostIcon } from '@/components/Avatar';
import type { Host } from '@/types/musedesk';

export function HostEngineStatusPills({
  activeHost,
  probingEngines = false,
  showDetailedOfflineStatus = false,
  className = 'mt-5',
}: {
  activeHost: Host;
  probingEngines?: boolean;
  showDetailedOfflineStatus?: boolean;
  className?: string;
}) {
  const { pick } = useT();
  const all = getHostEngineList(activeHost);
  const visible = all.slice(0, 6);
  const extra = all.length - visible.length;

  return (
    <div className={`${className} flex flex-wrap justify-center gap-2`}>
      {visible.map((info) => {
        const ok = isEngineReady(activeHost, info.engine);
        const builtin = isBuiltinEngine(info.engine);
        const label = getEngineDisplayName(activeHost, info.engine, builtin);
        const statusText = probingEngines
          ? pick('检测中…', 'Probing…')
          : ok
            ? builtin
              ? pick('已登录', 'Signed in')
              : pick('就绪', 'Ready')
            : showDetailedOfflineStatus
              ? builtin
                ? pick('未登录', 'Signed out')
                : info.enabled === false
                  ? pick('已停用', 'Disabled')
                  : pick('未就绪', 'Unavailable')
              : pick('未就绪', 'Unavailable');
        return (
          <span key={info.engine} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill-2)] px-3 py-1 text-xs font-semibold">
            {probingEngines ? (
              <Loader2 size={11} className="animate-spin text-[var(--accent)]" />
            ) : (
              <span className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
            )}
            {label} · {statusText}
          </span>
        );
      })}
      {extra > 0 && (
        <span className="inline-flex items-center rounded-full bg-[var(--fill)] px-2.5 py-1 text-xs font-semibold text-[var(--ink-2)]">
          +{extra}
        </span>
      )}
    </div>
  );
}

export function OfflineHostState({
  activeHost,
  isSimple,
  startCmd,
  copiedStart,
  onCopyStart,
  onRecheck,
  onSwitchToGeek,
  onOpenHostModal,
}: {
  activeHost: Host;
  isSimple: boolean;
  startCmd: string;
  copiedStart: boolean;
  onCopyStart: () => void;
  onRecheck: () => void;
  onSwitchToGeek: () => void;
  onOpenHostModal: () => void;
}) {
  const { pick } = useT();

  if (isSimple) {
    return (
      <div className="mx-auto flex max-w-[520px] flex-col items-center pt-14 text-center">
        <HostIcon kind={activeHost.kind} size={64} />
        <h2 className="mt-4 text-[22px] font-bold">
          {pick(`${activeHost.name} 当前离线`, `${activeHost.name} is offline`)}
        </h2>
        <p className="mt-1.5 text-sm leading-relaxed text-[var(--ink-2)]">
          {pick(
            '你的电脑当前未连接，请先在电脑端启动 MuseDesk 连接，上线后这里会自动恢复。',
            'Your computer is currently offline. Start MuseDesk on that machine to reconnect automatically.',
          )}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2.5">
          <button type="button" onClick={onRecheck} className="h-10.5 rounded-full bg-[var(--accent)] px-5 text-sm font-semibold text-white">
            {pick('重新检测状态', 'Re-check Status')}
          </button>
          <button type="button" onClick={onSwitchToGeek} className="h-10.5 rounded-full bg-[var(--fill)] px-5 text-sm font-semibold">
            {pick('切换到极客模式查看配置指引', 'Switch to Geek mode for setup guide')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-[540px] flex-col items-center pt-12 text-center">
      <HostIcon kind={activeHost.kind} size={64} />
      <h2 className="mt-4 text-[22px] font-bold">{activeHost.name} 当前离线</h2>
      <p className="mt-1.5 text-sm leading-relaxed text-[var(--ink-2)]">
        请在你的电脑终端启动 musedesk-node 守护进程，启动后页面会自动重连并同步 Agent 和真实额度。
      </p>
      <div className="mt-5 flex w-full items-center gap-3 rounded-2xl bg-[#14161f] p-3.5 text-left font-mono text-xs text-zinc-100 shadow-md">
        <code className="min-w-0 flex-1 break-words whitespace-pre-wrap">
          <span className="text-zinc-500">$ </span>
          {startCmd}
        </code>
        <button
          type="button"
          onClick={onCopyStart}
          className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 font-sans text-xs font-semibold ${
            copiedStart ? 'bg-[#30d158] text-black' : 'bg-white/15 text-white'
          }`}
        >
          {copiedStart ? <Check size={12} /> : <Copy size={12} />}
          {copiedStart ? '已复制' : '复制'}
        </button>
      </div>
      <HostEngineStatusPills activeHost={activeHost} className="mt-5" />
      <div className="mt-6 flex gap-2.5">
        <button type="button" onClick={onRecheck} className="h-10.5 rounded-full bg-[var(--accent)] px-5 text-sm font-semibold text-white">
          重新检测状态
        </button>
        <button type="button" onClick={onOpenHostModal} className="h-10.5 rounded-full bg-[var(--fill)] px-5 text-sm font-semibold">
          主机详情
        </button>
      </div>
    </div>
  );
}
