import { ChevronRight, Loader2, RefreshCw } from 'lucide-react';
import { EngineLogo } from '@/components/Avatar';
import { QuotaRing } from '@/components/QuotaRing';
import { CommandCenterPopover } from '@/features/command-center/CommandCenterPopover';
import type { LivePulseSummary } from '@/features/command-center/livePulse';
import {
  BUILTIN_ENGINES, ENGINE_HEX, type getCustomHostEngines, isClaudeCompatEngine,
  isEngineReady, isPluginCliEngine, toUIEngineKey,
} from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { WsConnectionStatus } from '@/lib/ws';
import type { DraftActionBusyState } from '@/stores/slices/wsDispatchDrafts';
import type { Agent, EngineKey, Host } from '@/types/musedesk';

export interface DynamicIslandExpandedPanelProps {
  host: Host | null;
  wsStatus: WsConnectionStatus;
  probingEngines: boolean;
  pulseSummary: LivePulseSummary;
  draftActionBusyById: Record<string, DraftActionBusyState>;
  customEngines: ReturnType<typeof getCustomHostEngines>;
  lowEngine?: EngineKey;
  swapTarget?: EngineKey;
  lowUsers: Agent[];
  activeAccountLabels?: Partial<Record<EngineKey, string>>;
  onSelectThread: (threadId: string) => void;
  onApproveDraft: (id: string) => void;
  onRejectDraft: (id: string) => void;
  onClose: () => void;
  onOpenWizard?: () => void;
  onOpenHostDetail?: () => void;
  onOpenEngines?: () => void;
  onOpenAccounts?: (engine?: EngineKey) => void;
  onRefreshQuota?: () => void;
  onSwapEngine?: (from: EngineKey, to: EngineKey) => void;
}

export function DynamicIslandExpandedPanel({
  host, wsStatus, probingEngines, pulseSummary, draftActionBusyById, customEngines, lowEngine, swapTarget,
  lowUsers, activeAccountLabels, onSelectThread, onApproveDraft, onRejectDraft, onClose, onOpenWizard,
  onOpenHostDetail, onOpenEngines, onOpenAccounts, onRefreshQuota, onSwapEngine,
}: DynamicIslandExpandedPanelProps) {
  const { pick } = useT();

  if (!host) {
    return (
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
            onClick={() => { onClose(); onOpenWizard?.(); }}
            className="shrink-0 rounded-full bg-[#0a84ff] px-3.5 py-1.5 text-xs font-semibold text-white"
          >
            {pick('立即接入', 'Connect')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <CommandCenterPopover
        summary={pulseSummary} draftActionBusyById={draftActionBusyById}
        hostOffline={host.status !== 'online' || wsStatus !== 'connected'}
        onSelectThread={onSelectThread} onApproveDraft={onApproveDraft} onRejectDraft={onRejectDraft} onClose={onClose}
      />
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
          const ringColor = !logged ? ENGINE_HEX[e] : rem <= 10 ? '#ff453a' : rem <= 20 ? '#ff9f0a' : ENGINE_HEX[e];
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
                  <span className="text-xs font-medium text-white/55">{logged ? u.plan : pick('未登录', 'Signed out')}</span>
                  {logged && rem <= 20 && (
                    <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-400">{pick('余量低', 'Low')}</span>
                  )}
                </div>
                <div className="mt-0.5 text-xs leading-snug text-white/60">
                  {logged ? u.detail || `${pick('剩余', 'Left')} ${rem}%${u.reset ? ` · ${u.reset}` : ''}` : pick('未在这台主机检测到登录态', 'Not signed in on this host')}
                </div>
              </div>
              {logged ? (
                <div className="shrink-0 text-right">
                  <div className="text-[16px] font-semibold tabular-nums">{u.today}</div>
                  <div className="text-[11px] text-white/45">{pick('今日回复', 'Today')}</div>
                </div>
              ) : (
                <button type="button" onClick={() => { onClose(); onOpenHostDetail?.(); }} className="shrink-0 rounded-full bg-[#0a84ff] px-3 py-1 text-xs font-semibold text-white">
                  {pick('详情', 'Details')}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {(customEngines.length > 0 || onOpenEngines) && (
        <div className="mt-2.5 border-t border-white/10 pt-2.5">
          {customEngines.length === 0 ? (
            <button type="button" onClick={() => { onClose(); onOpenEngines?.(); }} className="flex w-full items-center justify-between gap-2 rounded-2xl bg-white/10 px-3.5 py-2.5 text-left text-xs text-white/90 transition hover:bg-white/15">
              <div className="min-w-0">
                <div className="font-semibold text-white">{pick('扩展引擎（兼容 API / 本机插件 CLI）', 'Custom Engines (API & Plugin CLI)')}</div>
                <div className="text-[11px] text-white/55">{pick('支持 DeepSeek / Kimi API 与本机 CLI 工具，密钥仅存本机', 'Connect DeepSeek/Kimi APIs or local CLIs; secrets stay local')}</div>
              </div>
              <span className="shrink-0 rounded-full bg-[#0a84ff] px-3 py-1 font-semibold text-white">{pick('去配置', 'Configure')}</span>
            </button>
          ) : (
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-semibold tracking-wide text-white/45">{pick('扩展引擎（API / 插件 CLI）', 'Custom Engines (API & Plugin CLI)')}</span>
                {onOpenEngines && (
                  <button type="button" onClick={() => { onClose(); onOpenEngines(); }} className="inline-flex items-center gap-0.5 text-xs font-semibold text-sky-400 hover:text-sky-300">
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
                  const protoLbl = isClaudeCompatEngine(ce) ? 'CC 直连' : isCli ? pick('本机 CLI', 'Plugin CLI') : ce.kind === 'api_anthropic' ? 'Anthropic API' : 'OpenAI API';
                  const subtitle = isCli ? `${ce.command || ce.accountLabel || ce.engine}${ce.version ? ` · ${ce.version}` : ''} · ${protoLbl}` : `${ce.model || ce.accountLabel || protoLbl} · ${protoLbl}`;
                  return (
                    <div key={ce.engine} data-testid={`dynamic-island-custom-engine-${ce.engine}`} className="flex items-center gap-3 py-2">
                      <EngineLogo engine={uiKey} provider={ce.provider} kind={ce.kind} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-[13.5px] font-semibold">
                          <span className="truncate">{ce.displayName || uiKey}</span>
                          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-white/65">
                            <span className={`h-1.5 w-1.5 rounded-full ${ready ? 'bg-[#30d158]' : 'bg-white/35'}`} />
                            {ready ? pick('就绪', 'Ready') : ce.enabled === false ? pick('已停用', 'Disabled') : isCli && ce.installed === false ? pick('未找到命令', 'Command not found') : pick('未就绪', 'Unavailable')}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[11.5px] text-white/55">{subtitle}</div>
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
          <span>{pick(`${lowEngine} 快用完了，${lowUsers.map((a) => a.name).join('、')} 正在用它。`, `${lowEngine} is running low (${lowUsers.map((a) => a.name).join(', ')}).`)}</span>
          <button type="button" onClick={() => { onSwapEngine(lowEngine, swapTarget); onClose(); }} className="shrink-0 rounded-full bg-[#0a84ff] px-3 py-1 font-semibold text-white">
            {pick(`换成 ${swapTarget}`, `Switch to ${swapTarget}`)}
          </button>
        </div>
      )}

      {onOpenAccounts && (
        <button type="button" onClick={() => { onClose(); onOpenAccounts(lowEngine || 'Codex'); }} className="mt-2.5 flex w-full items-center justify-between gap-2 rounded-2xl bg-white/10 px-3.5 py-2.5 text-left text-xs text-white/90 transition hover:bg-white/15">
          <div>
            <div className="font-semibold text-white">{pick('AI 多账号池 · 同引擎轮换', 'AI Account Pool · Multi-Login')}</div>
            <div className="text-[11px] text-white/55">{pick('添加备用号、查看各号余量、0% 自动切换不断线', 'Add backup logins & auto-rotate on 0% quota')}</div>
          </div>
          <span className="shrink-0 rounded-full bg-[#0a84ff] px-3 py-1 font-semibold text-white">{pick('管理', 'Manage')}</span>
        </button>
      )}

      <div className="mt-3 flex items-center justify-between text-[11px] text-white/45">
        <span>{pick('圆环仅表示本地订阅额度', 'Rings show local subscription quota only')}</span>
        {onRefreshQuota && (
          <button type="button" disabled={probingEngines || host.status !== 'online'} onClick={onRefreshQuota} className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 disabled:cursor-not-allowed disabled:opacity-45">
            <RefreshCw size={11} className={probingEngines ? 'animate-spin' : ''} />
            {probingEngines ? pick('检测中…', 'Refreshing…') : pick('刷新状态', 'Refresh')}
          </button>
        )}
      </div>
    </div>
  );
}
