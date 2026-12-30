import { Check, Loader2 } from 'lucide-react';
import { QuotaRing } from '@/components/QuotaRing';
import { DynamicIslandDecisionBadge } from '@/features/command-center/CommandCenterPopover';
import { BUILTIN_ENGINES, ENGINE_HEX, type getCustomHostEngines, isClaudeCompatEngine, isPluginCliEngine } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { WsConnectionStatus } from '@/lib/ws';
import type { Agent, EngineKey, Host } from '@/types/musedesk';

type CustomEngineList = ReturnType<typeof getCustomHostEngines>;

export interface DynamicIslandCompactPillProps {
  authenticated: boolean;
  host: Host | null;
  flashText: string | null;
  wsStatus: WsConnectionStatus;
  probingEngines: boolean;
  waiting?: Agent;
  liveWorkingCount: number;
  firstWorkingName: string;
  decisionCount: number;
  hasUrgentDecision: boolean;
  builtinLoggedCount: number;
  readyCustomEngines: CustomEngineList;
  lowEngine?: EngineKey;
}

function formatCustomOnlineLabel(
  hostName: string,
  readyCustomEngines: CustomEngineList,
  pick: (zh: string, en: string) => string,
): string {
  const readyCliCount = readyCustomEngines.filter((ce) => isPluginCliEngine(ce)).length;
  const readyCcCount = readyCustomEngines.filter((ce) => isClaudeCompatEngine(ce)).length;
  const readyApiCount = readyCustomEngines.length - readyCliCount - readyCcCount;
  if (readyCcCount > 0 && readyCliCount === 0 && readyApiCount === 0) {
    return pick(`${hostName} 在线 · ${readyCcCount} 个 CC 直连`, `${hostName} online · ${readyCcCount} CC direct`);
  }
  if (readyCliCount > 0 && readyApiCount === 0 && readyCcCount === 0) {
    return pick(`${hostName} 在线 · ${readyCliCount} 个插件 CLI`, `${hostName} online · ${readyCliCount} plugin CLI`);
  }
  if (readyApiCount > 0 && readyCliCount === 0 && readyCcCount === 0) {
    return pick(`${hostName} 在线 · ${readyApiCount} 个 API`, `${hostName} online · ${readyApiCount} API`);
  }
  return pick(`${hostName} 在线 · ${readyCustomEngines.length} 个自定义引擎`, `${hostName} online · ${readyCustomEngines.length} custom`);
}

export function DynamicIslandCompactPill({
  authenticated, host, flashText, wsStatus, probingEngines, waiting, liveWorkingCount,
  firstWorkingName, decisionCount, hasUrgentDecision, builtinLoggedCount, readyCustomEngines, lowEngine,
}: DynamicIslandCompactPillProps) {
  const { pick } = useT();
  const compactTextClass = host && !flashText ? 'hidden min-w-0 truncate lg:inline' : 'min-w-0 max-w-[100px] truncate lg:max-w-none';

  return (
    <>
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
              ? pick(`${lowEngine} 剩余 ${100 - (host.usage[lowEngine]?.used ?? 0)}%`, `${lowEngine} ${100 - (host.usage[lowEngine]?.used ?? 0)}% left`)
              : builtinLoggedCount === 0 && readyCustomEngines.length > 0
                ? formatCustomOnlineLabel(host.name, readyCustomEngines, pick)
                : pick(`${host.name} 在线`, `${host.name} online`)}
          </span>
        </>
      )}

      {host && <DynamicIslandDecisionBadge count={decisionCount} urgent={hasUrgentDecision} />}

      {host && (
        <span className={`${flashText ? 'hidden lg:ml-0.5 lg:inline-flex lg:border-l lg:border-white/15 lg:pl-2' : 'inline-flex lg:ml-0.5 lg:border-l lg:border-white/15 lg:pl-2'} shrink-0 items-center gap-1.5`}>
          {BUILTIN_ENGINES.map((e) => {
            const logged = Boolean(host.engines[e]?.logged);
            const rem = logged ? Math.max(0, Math.min(100, 100 - (host.usage[e]?.used ?? 0))) : 0;
            const ringColor = !logged ? ENGINE_HEX[e] : rem <= 10 ? '#ff453a' : rem <= 20 ? '#ff9f0a' : ENGINE_HEX[e];
            return <QuotaRing key={e} pct={rem} color={ringColor} size={16} stroke={2.5} />;
          })}
          {readyCustomEngines.length > 0 && (
            <span data-testid="dynamic-island-api-badge" className="inline-flex h-4 max-w-[28px] shrink-0 items-center justify-center rounded-full bg-sky-500/25 px-1 text-[10px] font-bold text-sky-300 tabular-nums">
              +{readyCustomEngines.length}
            </span>
          )}
        </span>
      )}
    </>
  );
}
