import type { WeixinPollDecision } from '@/lib/weixinQrPoll';
import type { Agent, Thread } from '@/types/musedesk';
import type { ChannelsSnapshot, ChannelStatusItem, WeixinQrData, WeixinQrState } from './channelsTypes';

export const QUICK_SLASH_COMMANDS = [
  '/agents', '/switch 1', '/use codex', '/use claude', '/use antigravity', '/quota', '/stop', '允许 / 拒绝',
] as const;

export type PickTextFn = (zh: string, en: string) => string;

export interface ChannelStatusPillSpec {
  kind: 'unlinked' | 'connected' | 'connecting' | 'error' | 'paused';
  label: string;
  className: string;
  showDot?: boolean;
  showSpinner?: boolean;
}

export interface WeixinPollUiUpdate {
  nextState?: WeixinQrState;
  msg: string;
  applySnap?: boolean;
}

export function resolveChannelStatusPill(st: ChannelStatusItem | undefined, pick: PickTextFn): ChannelStatusPillSpec {
  if (!st || st.state === 'disabled' || !st.configured) {
    return { kind: 'unlinked', label: pick('未接入', 'Not Linked'), className: 'rounded-full bg-[var(--fill)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]' };
  }
  if (st.state === 'connected') {
    return { kind: 'connected', label: pick('已连通', 'Connected'), className: 'inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400', showDot: true };
  }
  if (st.state === 'connecting') {
    return { kind: 'connecting', label: pick('连接中', 'Connecting'), className: 'inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-600 dark:text-sky-400', showSpinner: true };
  }
  const isError = st.state === 'error';
  return {
    kind: isError ? 'error' : 'paused',
    label: isError ? pick('异常', 'Error') : pick('已暂停', 'Paused'),
    className: 'rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-600 dark:text-amber-400',
  };
}

export function formatChannelThreadLabel(th: Thread, agents: Agent[]): string {
  if (th.type === 'group') return `${th.name || '群聊'} (群)`;
  const ag = agents.find((a) => a.id === th.agentId);
  return ag ? `${ag.name} · ${ag.engine}` : th.name || th.rawId;
}

export function buildDefaultThreadOptions(threads: Thread[], agents: Agent[], pick: PickTextFn): Array<{ value: string; label: string }> {
  return [
    { value: '', label: pick('自动选择首个对话', 'Auto (first thread)') },
    ...threads.map((th) => ({ value: th.rawId, label: formatChannelThreadLabel(th, agents) })),
  ];
}

export function extractFeishuFormSync(snap: ChannelsSnapshot): { enabled: boolean; appId?: string; domain: 'feishu' | 'lark' } | null {
  if (!snap.feishu) return null;
  return {
    enabled: Boolean(snap.feishu.enabled || !snap.feishu.appId),
    appId: snap.feishu.appId || undefined,
    domain: snap.feishu.domain === 'lark' ? 'lark' : 'feishu',
  };
}

export function extractWeixinQrPayload(body: Record<string, unknown>): { ok: true; data: WeixinQrData } | { ok: false; error: string } {
  if (!body.ok) return { ok: false, error: String(body.error || '获取微信二维码失败') };
  return { ok: true, data: { qrcode: String(body.qrcode || ''), imgUrl: String(body.qrcodeImgUrl || ''), baseUrl: String(body.baseUrl || '') } };
}

export function mapWeixinPollDecision(decision: WeixinPollDecision, pick: PickTextFn): WeixinPollUiUpdate | null {
  if (decision.kind === 'ignore' || decision.kind === 'wait') return null;
  if (decision.kind === 'error') {
    return {
      nextState: decision.retrying ? undefined : 'error',
      msg: decision.retrying
        ? pick(`扫码状态检查暂遇波动（${decision.error}），正在自动重试…`, `Poll error (${decision.error}), retrying…`)
        : decision.error,
    };
  }
  if (decision.kind === 'scaned') {
    return { nextState: 'scaned', msg: pick('已扫码，请在手机微信上点击「确认登录」…', 'Scanned! Please tap Confirm in WeChat…') };
  }
  if (decision.kind === 'confirmed') {
    return {
      nextState: 'confirmed',
      msg: pick('✅ 微信 ClawBot 绑定成功！现在直接在微信发消息即可指挥本机 AI。', '✅ WeChat ClawBot linked! Message your bot in WeChat anytime.'),
      applySnap: true,
    };
  }
  return { nextState: 'expired', msg: pick('二维码已过期，请点击重新生成。', 'QR expired, click to regenerate.') };
}
